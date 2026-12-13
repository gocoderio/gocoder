// easyfs.js: an in-memory file system for Go programs running in the browser.
//
// Go compiled with GOOS=js GOARCH=wasm sends every file operation (os.Open,
// os.WriteFile, os.ReadDir, ...) to globalThis.fs, which it expects to behave
// like Node.js's fs module. In a browser there is none, and wasm_exec.js puts
// in a stub that fails with "not implemented". Load this script before calling
// go.run and those operations work, in memory.
//
// The page can use the same files through globalThis.easyfs, for example to
// add files before the program starts or to read what it wrote.
//
// https://github.com/gocoderio/easyfs - Apache License 2.0
(function () {
	"use strict";

	const S_IFDIR = 0o040000, S_IFREG = 0o100000;
	const constants = { O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128, O_TRUNC: 512, O_APPEND: 1024, O_DIRECTORY: 65536 };
	const encoder = new TextEncoder(), decoder = new TextDecoder();

	const nodes = new Map(); // absolute path -> node
	const fds = new Map();   // file descriptor -> { path, node, pos, flags }
	let nextIno = 1, nextFd = 3, cwd = "/";
	let hidden = new Set(); // paths that Go programs do not see in a listing now: easyfs.hide
	const pending = { 1: "", 2: "" }; // console output not yet ended by a newline
	const outputDecoders = { 1: new TextDecoder(), 2: new TextDecoder() }; // a character can be split across writes

	const fsError = (code, path) => Object.assign(new Error(code + ": " + path), { code });

	// Paths

	function resolve(path) {
		const parts = [];
		for (const p of ((path.startsWith("/") ? "" : cwd + "/") + path).split("/")) {
			if (p === "" || p === ".") continue;
			if (p === "..") parts.pop(); else parts.push(p);
		}
		return "/" + parts.join("/");
	}
	const parentOf = p => p.slice(0, p.lastIndexOf("/")) || "/";
	const baseOf = p => p.slice(p.lastIndexOf("/") + 1);

	// Nodes

	function newNode(dir, mode) {
		const t = Date.now();
		return {
			dir, data: dir ? null : new Uint8Array(0), children: dir ? new Set() : null,
			mode: (dir ? S_IFDIR : S_IFREG) | (mode & 0o7777), ino: nextIno++, atimeMs: t, mtimeMs: t, ctimeMs: t,
		};
	}
	function lookup(path) {
		const p = resolve(path), n = nodes.get(p);
		if (!n) throw fsError("ENOENT", path);
		return [p, n];
	}
	function create(path, dir, mode) {
		const p = resolve(path);
		if (nodes.has(p)) throw fsError("EEXIST", path);
		const parent = nodes.get(parentOf(p));
		if (!parent) throw fsError("ENOENT", path);
		if (!parent.dir) throw fsError("ENOTDIR", path);
		const n = newNode(dir, mode);
		nodes.set(p, n);
		parent.children.add(baseOf(p));
		parent.mtimeMs = Date.now();
		return [p, n];
	}
	function detach(p) {
		nodes.delete(p);
		const parent = nodes.get(parentOf(p));
		parent.children.delete(baseOf(p));
		parent.mtimeMs = Date.now();
	}
	// Removes a name from its parent directory (for rename, which moves the node itself).
	function detachName(p) {
		const parent = nodes.get(parentOf(p));
		parent.children.delete(baseOf(p));
		parent.mtimeMs = Date.now();
	}
	function statOf(n) {
		const size = n.dir ? 0 : n.data.length;
		return {
			dev: 1, ino: n.ino, mode: n.mode, nlink: 1, uid: 0, gid: 0, rdev: 0,
			size, blksize: 4096, blocks: Math.ceil(size / 512),
			atimeMs: n.atimeMs, mtimeMs: n.mtimeMs, ctimeMs: n.ctimeMs,
			isDirectory: () => n.dir, isFile: () => !n.dir, isSymbolicLink: () => false,
		};
	}
	// n.data is the start of a buffer that can be larger: a file that grows gets room for as much
	// again, so that a program which writes it in many small parts does not copy it each time.
	function resize(n, size) {
		const old = n.data.length, room = n.data.buffer.byteLength;
		if (size === old) return;
		if (size <= room && size >= room / 4) {
			n.data = new Uint8Array(n.data.buffer, 0, size);
			if (size > old) n.data.fill(0, old); // it may have had more in it before
		} else {
			const data = new Uint8Array(new ArrayBuffer(size > old && old > 0 ? Math.max(size, 2 * old) : size), 0, size);
			data.set(n.data.subarray(0, Math.min(size, old)));
			n.data = data;
		}
		n.mtimeMs = n.ctimeMs = Date.now();
	}
	function writeAt(n, buf, at) {
		if (at + buf.length > n.data.length) resize(n, at + buf.length);
		n.data.set(buf, at);
		n.mtimeMs = n.ctimeMs = Date.now();
	}
	function setMode(n, mode) {
		n.mode = (n.mode & ~0o7777) | (mode & 0o7777);
		n.ctimeMs = Date.now();
	}
	function openFile(fd) {
		const f = fds.get(fd);
		if (!f) throw fsError("EBADF", "file descriptor " + fd);
		return f;
	}

	// Standard output and error go to easyfs.onOutput if the page set it,
	// otherwise to the console one line at a time.
	function writeOutput(fd, buf) {
		const text = outputDecoders[fd].decode(buf, { stream: true });
		if (typeof easyfs.onOutput === "function") {
			easyfs.onOutput(text, fd);
			return;
		}
		pending[fd] += text;
		const nl = pending[fd].lastIndexOf("\n");
		if (nl !== -1) {
			(fd === 2 ? console.error : console.log)(pending[fd].substring(0, nl));
			pending[fd] = pending[fd].substring(nl + 1);
		}
	}

	// Turns fn(args) into fn(args, callback), passing file system errors to the callback.
	const withCallback = fn => (...args) => {
		const callback = args.pop();
		let result;
		try {
			result = fn(...args);
		} catch (e) {
			if (!e.code) throw e;
			callback(e);
			return;
		}
		callback(null, result);
	};

	// The part of Node's fs API that Go's syscall package uses (src/syscall/fs_js.go).
	const fs = {
		constants,
		writeSync(fd, buf) {
			if (fd === 1 || fd === 2) {
				writeOutput(fd, buf);
				return buf.length;
			}
			const f = openFile(fd);
			const at = f.flags & constants.O_APPEND ? f.node.data.length : f.pos;
			writeAt(f.node, buf, at);
			f.pos = at + buf.length;
			return buf.length;
		},
		open: withCallback((path, flags, mode) => {
			let p = resolve(path), n = nodes.get(p);
			if (n && (flags & constants.O_CREAT) && (flags & constants.O_EXCL)) throw fsError("EEXIST", path);
			if (!n) {
				if (!(flags & constants.O_CREAT)) throw fsError("ENOENT", path);
				[p, n] = create(path, false, mode);
			}
			if (n.dir && (flags & 3) !== constants.O_RDONLY) throw fsError("EISDIR", path);
			if ((flags & constants.O_DIRECTORY) && !n.dir) throw fsError("ENOTDIR", path);
			if ((flags & constants.O_TRUNC) && !n.dir) resize(n, 0);
			const fd = nextFd++;
			fds.set(fd, { path: p, node: n, pos: 0, flags });
			return fd;
		}),
		close: withCallback(fd => { openFile(fd); fds.delete(fd); }),
		read: withCallback((fd, buf, offset, length, position) => {
			const f = openFile(fd);
			if (f.node.dir) throw fsError("EISDIR", f.path);
			const at = position === null ? f.pos : position;
			const n = Math.max(0, Math.min(length, f.node.data.length - at));
			buf.set(f.node.data.subarray(at, at + n), offset);
			if (position === null) f.pos += n;
			return n;
		}),
		write: withCallback((fd, buf, offset, length, position) => {
			const chunk = buf.subarray(offset, offset + length);
			if (position === null) return fs.writeSync(fd, chunk);
			writeAt(openFile(fd).node, chunk, position);
			return length;
		}),
		fstat: withCallback(fd => statOf(openFile(fd).node)),
		stat: withCallback(path => statOf(lookup(path)[1])),
		lstat: withCallback(path => statOf(lookup(path)[1])),
		mkdir: withCallback((path, mode) => { create(path, true, mode); }),
		readdir: withCallback(path => {
			const [p, n] = lookup(path);
			if (!n.dir) throw fsError("ENOTDIR", path);
			return [...n.children].filter(c => !hidden.has((p === "/" ? "" : p) + "/" + c)).sort();
		}),
		unlink: withCallback(path => {
			const [p, n] = lookup(path);
			if (n.dir) throw fsError("EISDIR", path);
			detach(p);
		}),
		rmdir: withCallback(path => {
			const [p, n] = lookup(path);
			if (!n.dir) throw fsError("ENOTDIR", path);
			if (n.children.size) throw fsError("ENOTEMPTY", path);
			if (p === "/") throw fsError("EBUSY", path);
			detach(p);
		}),
		rename: withCallback((from, to) => {
			const [src, n] = lookup(from);
			const dst = resolve(to);
			if (dst === src) return;
			if (dst.startsWith(src + "/")) throw fsError("EINVAL", to);
			const parent = nodes.get(parentOf(dst));
			if (!parent) throw fsError("ENOENT", to);
			if (!parent.dir) throw fsError("ENOTDIR", to);
			const existing = nodes.get(dst);
			if (existing) {
				if (existing.dir && !n.dir) throw fsError("EISDIR", to);
				if (!existing.dir && n.dir) throw fsError("ENOTDIR", to);
				if (existing.dir && existing.children.size) throw fsError("ENOTEMPTY", to);
				detach(dst);
			}
			const moved = (p) => p === src || p.startsWith(src + "/");
			for (const [p, node] of [...nodes]) {
				if (moved(p)) {
					nodes.delete(p);
					nodes.set(dst + p.slice(src.length), node);
				}
			}
			detachName(src);
			parent.children.add(baseOf(dst));
			parent.mtimeMs = Date.now();
			for (const f of fds.values()) if (moved(f.path)) f.path = dst + f.path.slice(src.length);
		}),
		truncate: withCallback((path, len) => {
			const n = lookup(path)[1];
			if (n.dir) throw fsError("EISDIR", path);
			resize(n, len);
		}),
		ftruncate: withCallback((fd, len) => { resize(openFile(fd).node, len); }),
		chmod: withCallback((path, mode) => { setMode(lookup(path)[1], mode); }),
		fchmod: withCallback((fd, mode) => { setMode(openFile(fd).node, mode); }),
		utimes: withCallback((path, atime, mtime) => {
			const n = lookup(path)[1];
			n.atimeMs = atime * 1000;
			n.mtimeMs = mtime * 1000;
		}),
		chown: withCallback(path => { lookup(path); }),
		fchown: withCallback(fd => { openFile(fd); }),
		lchown: withCallback(path => { lookup(path); }),
		fsync: withCallback(fd => { openFile(fd); }),
		readlink: withCallback(path => { lookup(path); throw fsError("EINVAL", path); }), // there are no symlinks
		symlink: withCallback((target, path) => { throw fsError("ENOSYS", path); }),
		link: withCallback((existing, path) => { throw fsError("ENOSYS", path); }),
	};

	// The part of Node's process object that Go's syscall package uses.
	const processAPI = {
		getuid: () => 0, getgid: () => 0, geteuid: () => 0, getegid: () => 0, getgroups: () => [0],
		pid: 1, ppid: 0,
		umask: () => 0o022,
		cwd: () => cwd,
		chdir(path) {
			const p = resolve(path), n = nodes.get(p);
			if (!n) throw fsError("ENOENT", path);
			if (!n.dir) throw fsError("ENOTDIR", path);
			cwd = p;
		},
	};

	// The page's own API. Paths are absolute or relative to Go's working directory.
	const easyfs = {
		// Called with (text, fd) for everything the program writes to standard
		// output (fd 1) or standard error (fd 2). When not set, output goes to the console.
		onOutput: null,

		// writeFile creates or replaces a file, creating its parent directories.
		// data is a string, a Uint8Array or an ArrayBuffer.
		writeFile(path, data) {
			const p = resolve(path);
			easyfs.mkdir(parentOf(p));
			const existing = nodes.get(p);
			if (existing && existing.dir) throw fsError("EISDIR", path);
			const n = existing || create(p, false, 0o644)[1];
			const bytes = typeof data === "string" ? encoder.encode(data) : new Uint8Array(data);
			resize(n, 0);
			writeAt(n, bytes, 0);
		},
		// readFile returns a file's contents as a Uint8Array.
		readFile(path) {
			const n = lookup(path)[1];
			if (n.dir) throw fsError("EISDIR", path);
			return n.data.slice();
		},
		// readTextFile returns a file's contents as a string.
		readTextFile(path) {
			return decoder.decode(easyfs.readFile(path));
		},
		// readdir returns the sorted names in a directory.
		readdir(path) {
			const n = lookup(path)[1];
			if (!n.dir) throw fsError("ENOTDIR", path);
			return [...n.children].sort();
		},
		// mkdir creates a directory and any missing parents.
		mkdir(path) {
			const parts = resolve(path).split("/").filter(Boolean);
			for (let i = 1; i <= parts.length; i++) {
				const d = "/" + parts.slice(0, i).join("/");
				const n = nodes.get(d);
				if (!n) create(d, true, 0o755);
				else if (!n.dir) throw fsError("ENOTDIR", d);
			}
		},
		// hide leaves paths out of the listings that Go programs get, until it is called again. The files
		// stay, and the page still lists them.
		hide(paths) {
			hidden = new Set(paths.map(resolve));
		},
		// remove deletes a file, or a directory and everything in it.
		remove(path) {
			const p = lookup(path)[0];
			if (p === "/") throw fsError("EBUSY", path);
			for (const q of [...nodes.keys()]) if (q.startsWith(p + "/")) nodes.delete(q);
			detach(p);
		},
		exists(path) {
			return nodes.has(resolve(path));
		},
		// stat returns { isDirectory, size, mode, modified } for a file or directory.
		stat(path) {
			const n = lookup(path)[1];
			return { isDirectory: n.dir, size: n.dir ? 0 : n.data.length, mode: n.mode & 0o7777, modified: new Date(n.mtimeMs) };
		},
	};

	nodes.set("/", newNode(true, 0o755));
	easyfs.mkdir("/tmp"); // os.TempDir()

	globalThis.fs = fs;
	globalThis.process = Object.assign(globalThis.process || {}, processAPI);
	globalThis.easyfs = easyfs;
})();
