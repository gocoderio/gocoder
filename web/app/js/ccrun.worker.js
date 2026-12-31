// Runs one program that js/cc.worker.js made, in a worker of its own: js/cc.js ends the worker when the program has
// ended, takes too long, or is stopped. A program in WebAssembly can only call what it is given, and that is the
// small WASI layer below: its arguments, its input, the time, random numbers, and the files of a copy of the project
// in memory. There is no network, no page, and nothing that it writes comes into the project.
//
// It is sent { wasm, name, args, stdin, files, folder, limits: { output, files } }. It answers with { out, fd } for
// what the program prints, and then { ended: { exitCode, trap, limit, inside, files, megabytes, ms } }.
const OK = 0, ACCES = 2, BADF = 8, EXIST = 20, INVAL = 28, ISDIR = 31, NOENT = 44, NOSPC = 51, NOSYS = 52, NOTDIR = 54, NOTEMPTY = 55, SPIPE = 70, NOTCAPABLE = 76, MFILE = 33, NAMETOOLONG = 37
// What a program may make: files and folders, the characters of their paths together and of one, and files open at once.
const MOST_NODES = 20000, MOST_NAMES = 4 << 20, LONGEST = 4096, MOST_OPEN = 1000
const encoder = new TextEncoder()
const decoder = new TextDecoder()

class Ended extends Error {}

// insideOf gives the functions of the program that a crash was in, innermost first, from the stack as the browser writes
// it: sum, Book::cancel. Those of the C++ library and of what starts and ends a program are left out.
function insideOf(stack) {
  return stack.split('\n').map(function (line) {
    const m = /^\s*at (.+) \(\S*wasm\S*\)$/.exec(line) || /^(.+?)@.*wasm/.exec(line)
    if (!m) return ''
    const full = m[1].replace(/^\S*wasm-function\[(.*)\]$/, '$1').replace(/^[\w-]+\.wasm\./, '').replaceAll('(anonymous namespace)::', '').replace(/\[abi:\w+\]/g, '')
    // without what stands in < > and the parameters
    let name = ''
    let deep = 0
    for (const c of full) {
      if (c === '(' && deep === 0 && !name.endsWith('operator')) break
      if (c === '<') deep++
      if (deep === 0) name += c
      if (c === '>' && deep > 0) deep--
    }
    name = name.trim()
    if (/(^| )operator (new|delete)(\[\])?$/.test(name)) return '' // that of the library; in C a function may be called delete
    return name.split(' ').pop() // a template has its type before it
  }).filter(function (name) { return name && !/^(std::|__|gocoder_|\d+$|wasm-function|(_start|abort|undefined)$)/.test(name) }).slice(0, 8)
}

// disk is the copy of the project. A path is as in the project, without a / at its start; '' is the project itself.
function disk(files, most) {
  const nodes = new Map([['', { dir: true }]]) // path -> { dir } or { data, size }
  let used = 0
  const addFolders = function (path) {
    for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) nodes.set(path.slice(0, at), { dir: true })
  }
  Object.keys(files).forEach(function (path) {
    addFolders(path)
    nodes.set(path, { data: files[path], size: files[path].length })
  })
  const had = nodes.size // those of the project do not count
  let names = 0
  // What a node takes is kept with it, so that exactly that comes back: counted, the bytes of its data, and named, those
  // of its path. What came with the project has neither. A file that is deleted while it is open takes its room until
  // it is closed.
  const settle = function (node) {
    if (!node.gone || node.open > 0) return
    used -= node.counted || 0
    node.counted = 0
  }
  const drop = function (path) {
    const node = nodes.get(path)
    if (!node) return
    nodes.delete(path)
    names -= node.named || 0
    node.named = 0
    node.gone = true
    settle(node)
  }
  return {
    nodes: nodes,
    // add puts a file or folder that the program makes at path, and gives the error when it has made too much.
    add: function (path, node) {
      if (path.length > LONGEST) return NAMETOOLONG
      if (nodes.size - had >= MOST_NODES || names + path.length > MOST_NAMES) return NOSPC
      names += node.named = path.length
      nodes.set(path, node)
      return OK
    },
    remove: drop,
    // move gives a file, or a folder with all in it, another path, in place of what is there: all of it or nothing.
    move: function (from, to) {
      const all = Array.from(nodes.keys()).filter(function (name) { return name === from || name.startsWith(from + '/') })
      const longer = to.length - from.length
      if (all.some(function (name) { return name.length + longer > LONGEST })) return NAMETOOLONG
      const there = nodes.get(to)
      const more = all.reduce(function (sum, name) { return sum + name.length + longer - (nodes.get(name).named || 0) }, 0)
      if (names - (there && there.named || 0) + more > MOST_NAMES) return NOSPC
      drop(to)
      names += more
      all.forEach(function (name) {
        const node = nodes.get(name)
        node.named = name.length + longer
        nodes.delete(name)
        nodes.set(to + name.slice(from.length), node)
      })
      return OK
    },
    opened: function (node) { node.open = (node.open || 0) + 1 },
    closed: function (node) { if (node) { node.open--; settle(node) } },
    // grow makes room in a file, and says whether there is any left.
    grow: function (node, size) {
      if (size <= node.data.length) return true
      const room = Math.max(size, Math.min(node.data.length * 2, node.data.length + (4 << 20)), 256)
      const more = room - (node.counted || 0)
      if (used + more > most) return false
      used += more
      node.counted = room
      const data = new Uint8Array(room)
      data.set(node.data.subarray(0, node.size))
      node.data = data
      return true
    },
    list: function (path) {
      const start = path === '' ? '' : path + '/'
      return Array.from(nodes.keys()).filter(function (name) { return name !== '' && name.startsWith(start) && !name.slice(start.length).includes('/') })
        .map(function (name) { return name.slice(start.length) }).sort()
    },
  }
}

// at finds the path that a program means with path in the folder dir, or null when it is outside the project.
function pathAt(dir, path) {
  const parts = dir === '' ? [] : dir.split('/')
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.join('/')
}

// wasi makes the functions for a program. memory() is its memory, once it has some.
function wasi(options, memory, print) {
  const store = disk(options.files, options.limits.files)
  const changed = new Set()
  const args = [options.name].concat(options.args).map(function (arg) { return encoder.encode(arg + '\0') })
  const input = options.stdin
  let inputAt = 0
  const open = new Map([[0, { std: true, stream: 0 }], [1, { std: true, stream: 1 }], [2, { std: true, stream: 2 }], [3, { path: options.folder, node: store.nodes.get(options.folder), base: true }]])
  let next = 4
  const view = function () { return new DataView(memory().buffer) }
  const bytes = function (at, length) { return new Uint8Array(memory().buffer, at, length) }
  const text = function (at, length) { return decoder.decode(bytes(at, length)) }
  const parts = function (at, count) {
    const v = view()
    const out = []
    for (let i = 0; i < count; i++) out.push([v.getUint32(at + i * 8, true), v.getUint32(at + i * 8 + 4, true)])
    return out
  }
  const kindOf = function (node) { return node.dir ? 3 : 4 }
  let numbers = 1
  const numberOf = function (node) { return BigInt(node.number = node.number || ++numbers) } // each file has its own, by which programs know it
  const stat = function (at, node) {
    const v = view()
    bytes(at, 64).fill(0)
    v.setBigUint64(at, 1n, true)
    v.setBigUint64(at + 8, node ? numberOf(node) : 1n, true)
    v.setUint8(at + 16, node ? kindOf(node) : 2)
    v.setBigUint64(at + 24, 1n, true)
    v.setBigUint64(at + 32, BigInt(node && !node.dir ? node.size : 0), true)
    return OK
  }
  const list = function (values, to, buffer) {
    const v = view()
    values.forEach(function (value) {
      v.setUint32(to, buffer, true)
      bytes(buffer, value.length).set(value)
      to += 4
      buffer += value.length
    })
    return OK
  }
  const sizes = function (values, count, size) {
    view().setUint32(count, values.length, true)
    view().setUint32(size, values.reduce(function (sum, value) { return sum + value.length }, 0), true)
    return OK
  }
  // where gives the path that a call of the program means: { path }, or { error }.
  const where = function (fd, at, length) {
    const from = open.get(fd)
    if (!from) return { error: BADF }
    if (from.std || !from.node.dir) return { error: NOTDIR }
    const path = pathAt(from.path, text(at, length))
    return path === null ? { error: NOTCAPABLE } : { path: path }
  }
  const folderOf = function (path) { return store.nodes.get(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '') }
  const read = function (fd, iovs, count, position, result) {
    const file = open.get(fd)
    if (!file) return BADF
    if (file.std && file.stream !== 0) return BADF // a program can move it to another number
    if (file.node && file.node.dir) return ISDIR
    if (file.node && !file.read) return BADF
    const data = file.std ? input : file.node.data.subarray(0, file.node.size)
    let at = position !== null ? position : file.std ? inputAt : file.at
    let total = 0
    for (const [to, length] of parts(iovs, count)) {
      const n = Math.max(0, Math.min(length, data.length - at))
      if (n > 0) bytes(to, n).set(data.subarray(at, at + n))
      at += n
      total += n
      if (n < length) break
    }
    if (position === null) { if (file.std) inputAt = at; else file.at = at }
    view().setUint32(result, total, true)
    return OK
  }
  const write = function (fd, iovs, count, position, result) {
    const file = open.get(fd)
    if (!file || file.std && file.stream === 0) return BADF
    let total = 0
    if (file.std) {
      for (const [from, length] of parts(iovs, count)) {
        if (length > 0) print(file.stream, bytes(from, length))
        total += length
      }
    } else {
      if (file.node.dir) return ISDIR
      if (!file.write) return BADF
      let at = position !== null ? position : file.append ? file.node.size : file.at
      for (const [from, length] of parts(iovs, count)) {
        if (!store.grow(file.node, at + length)) return NOSPC
        if (at > file.node.size) file.node.data.fill(0, file.node.size, at)
        file.node.data.set(bytes(from, length), at)
        at += length
        total += length
        file.node.size = Math.max(file.node.size, at)
      }
      if (position === null) file.at = at
      changed.add(file.path)
    }
    view().setUint32(result, total, true)
    return OK
  }
  const time = function (clock) { return BigInt(Math.round((clock === 0 ? performance.timeOrigin + performance.now() : performance.now()) * 1e6)) }
  let sleeper = null // a memory that Atomics can wait on, where the browser has it
  const sleep = function (ms) {
    if (sleeper === null) {
      try { sleeper = new Int32Array(new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }).buffer); Atomics.wait(sleeper, 0, 0, 0) } catch (err) { sleeper = false }
    }
    const until = performance.now() + ms
    if (sleeper) Atomics.wait(sleeper, 0, 0, ms)
    while (performance.now() < until) { /* it has nothing else to do */ }
  }
  const remove = function (fd, at, length, folder) {
    const to = where(fd, at, length)
    if (to.error) return to.error
    const node = store.nodes.get(to.path)
    if (!node) return NOENT
    if (to.path === '') return ACCES
    if (folder && !node.dir) return NOTDIR
    if (!folder && node.dir) return ISDIR
    if (folder && store.list(to.path).length > 0) return NOTEMPTY
    store.remove(to.path)
    changed.delete(to.path)
    return OK
  }
  const nothing = function (fd) { return open.has(fd) ? OK : BADF }
  const calls = {
    args_get: function (to, buffer) { return list(args, to, buffer) },
    args_sizes_get: function (count, size) { return sizes(args, count, size) },
    environ_get: function () { return OK },
    environ_sizes_get: function (count, size) { return sizes([], count, size) },
    clock_res_get: function (clock, result) { view().setBigUint64(result, 1000n, true); return OK },
    clock_time_get: function (clock, precision, result) { view().setBigUint64(result, time(clock), true); return OK },
    random_get: function (at, length) {
      for (let i = 0; i < length; i += 65536) crypto.getRandomValues(bytes(at + i, Math.min(65536, length - i)))
      return OK
    },
    proc_exit: function (code) { throw Object.assign(new Ended('exit'), { code: code }) },
    sched_yield: function () { return OK },
    poll_oneoff: function (from, to, count, result) {
      if (count === 0) return INVAL
      const asked = []
      for (let i = 0; i < count; i++) {
        const v = view()
        const at = from + i * 48
        const kind = v.getUint8(at + 8)
        const one = { data: v.getBigUint64(at, true), kind: kind, ms: 0 }
        if (kind === 0) {
          const timeout = v.getBigUint64(at + 24, true)
          one.ms = Math.max(0, Number(v.getUint16(at + 40, true) & 1 ? timeout - time(v.getUint32(at + 16, true)) : timeout) / 1e6)
        }
        asked.push(one)
      }
      const least = Math.min.apply(null, asked.map(function (one) { return one.ms }))
      if (least > 0) { print.flush(); sleep(least) }
      const done = asked.filter(function (one) { return one.ms <= least })
      const v = view()
      done.forEach(function (one, i) {
        const at = to + i * 32
        bytes(at, 32).fill(0)
        v.setBigUint64(at, one.data, true)
        v.setUint8(at + 10, one.kind)
        if (one.kind === 1) v.setBigUint64(at + 16, BigInt(input.length - inputAt), true)
      })
      v.setUint32(result, done.length, true)
      return OK
    },
    fd_advise: nothing, fd_datasync: nothing, fd_sync: nothing,
    fd_allocate: function () { return NOSYS },
    fd_close: function (fd) {
      if (!open.has(fd)) return BADF
      const file = open.get(fd)
      open.delete(fd)
      store.closed(file.node)
      return OK
    },
    fd_fdstat_get: function (fd, result) {
      const file = open.get(fd)
      if (!file) return BADF
      const v = view()
      bytes(result, 24).fill(0)
      v.setUint8(result, file.std ? 2 : kindOf(file.node))
      v.setUint16(result + 2, file.append ? 1 : 0, true)
      // Without the rights to seek and tell, as for a terminal: then libc writes line by line.
      const rights = file.std ? 0x1fffffffn & ~0x24n : 0x1fffffffn
      v.setBigUint64(result + 8, rights, true)
      v.setBigUint64(result + 16, rights, true)
      return OK
    },
    fd_fdstat_set_flags: function (fd, flags) {
      const file = open.get(fd)
      if (!file) return BADF
      file.append = Boolean(flags & 1)
      return OK
    },
    fd_filestat_get: function (fd, result) { const file = open.get(fd); return file ? stat(result, file.node) : BADF },
    fd_filestat_set_size: function (fd, size) {
      const file = open.get(fd)
      if (!file || file.std || file.node.dir || !file.write) return BADF
      size = Number(size)
      if (!store.grow(file.node, size)) return NOSPC
      if (size > file.node.size) file.node.data.fill(0, file.node.size, size)
      file.node.size = size
      changed.add(file.path)
      return OK
    },
    fd_filestat_set_times: nothing,
    fd_prestat_get: function (fd, result) {
      if (!open.has(fd) || !open.get(fd).base) return BADF
      view().setUint32(result, 0, true)
      view().setUint32(result + 4, 1, true)
      return OK
    },
    fd_prestat_dir_name: function (fd, at, length) {
      if (!open.has(fd) || !open.get(fd).base) return BADF
      if (length < 1) return INVAL
      bytes(at, 1)[0] = 47 // /
      return OK
    },
    fd_read: function (fd, iovs, count, result) { return read(fd, iovs, count, null, result) },
    fd_pread: function (fd, iovs, count, position, result) { return open.has(fd) && open.get(fd).std ? SPIPE : read(fd, iovs, count, Number(position), result) },
    fd_write: function (fd, iovs, count, result) { return write(fd, iovs, count, null, result) },
    fd_pwrite: function (fd, iovs, count, position, result) { return open.has(fd) && open.get(fd).std ? SPIPE : write(fd, iovs, count, Number(position), result) },
    fd_seek: function (fd, offset, from, result) {
      const file = open.get(fd)
      if (!file) return BADF
      if (file.std) return SPIPE
      const at = Number(offset) + (from === 0 ? 0 : from === 1 ? file.at : file.node.size || 0)
      if (from > 2 || at < 0) return INVAL
      file.at = at
      view().setBigUint64(result, BigInt(at), true)
      return OK
    },
    fd_tell: function (fd, result) {
      const file = open.get(fd)
      if (!file) return BADF
      if (file.std) return SPIPE
      view().setBigUint64(result, BigInt(file.at), true)
      return OK
    },
    fd_renumber: function (from, to) {
      if (!open.has(from) || !open.has(to)) return BADF
      if (from === to) return OK
      const before = open.get(to)
      open.set(to, open.get(from))
      open.delete(from)
      store.closed(before.node)
      return OK
    },
    fd_readdir: function (fd, buffer, length, cookie, result) {
      const file = open.get(fd)
      if (!file) return BADF
      if (file.std || !file.node.dir) return NOTDIR
      if (cookie === 0n || !file.names) file.names = ['.', '..'].concat(store.list(file.path)) // as it was when the reading began
      let used = 0
      for (let i = Number(cookie); i < file.names.length && used < length; i++) {
        const name = encoder.encode(file.names[i])
        const entry = new Uint8Array(24 + name.length)
        const v = new DataView(entry.buffer)
        const node = store.nodes.get(pathAt(file.path, file.names[i]) || '') || { dir: true }
        v.setBigUint64(0, BigInt(i + 1), true)
        v.setBigUint64(8, numberOf(node), true)
        v.setUint32(16, name.length, true)
        v.setUint8(20, kindOf(node))
        entry.set(name, 24)
        const part = entry.subarray(0, Math.min(entry.length, length - used)) // libc asks again when it is cut
        bytes(buffer + used, part.length).set(part)
        used += part.length
      }
      view().setUint32(result, used, true)
      return OK
    },
    path_open: function (fd, follow, at, length, how, rights, inherit, flags, result) {
      const to = where(fd, at, length)
      if (to.error) return to.error
      if (open.size >= MOST_OPEN) return MFILE // before anything is made or emptied
      const wantsWrite = (rights & 64n) !== 0n
      let node = store.nodes.get(to.path)
      if (node && how & 1 && how & 4) return EXIST
      if (node && how & 2 && !node.dir) return NOTDIR
      if (node && node.dir && (how & 8 || wantsWrite && !(how & 2))) return ISDIR
      if (!node) {
        if (!(how & 1)) return NOENT
        const folder = folderOf(to.path)
        if (!folder) return NOENT
        if (!folder.dir) return NOTDIR
        node = { data: new Uint8Array(0), size: 0 }
        const error = store.add(to.path, node)
        if (error) return error
        changed.add(to.path)
      } else if (how & 8) {
        node.size = 0
        changed.add(to.path)
      }
      store.opened(node)
      open.set(next, { path: to.path, node: node, at: 0, read: (rights & 2n) !== 0n, write: wantsWrite, append: Boolean(flags & 1) })
      view().setUint32(result, next++, true)
      return OK
    },
    path_filestat_get: function (fd, follow, at, length, result) {
      const to = where(fd, at, length)
      if (to.error) return to.error
      const node = store.nodes.get(to.path)
      return node ? stat(result, node) : NOENT
    },
    path_create_directory: function (fd, at, length) {
      const to = where(fd, at, length)
      if (to.error) return to.error
      if (store.nodes.has(to.path)) return EXIST
      const folder = folderOf(to.path)
      if (!folder) return NOENT
      if (!folder.dir) return NOTDIR
      return store.add(to.path, { dir: true })
    },
    path_remove_directory: function (fd, at, length) { return remove(fd, at, length, true) },
    path_unlink_file: function (fd, at, length) { return remove(fd, at, length, false) },
    path_rename: function (fd, at, length, toFd, toAt, toLength) {
      const from = where(fd, at, length)
      if (from.error) return from.error
      const to = where(toFd, toAt, toLength)
      if (to.error) return to.error
      const node = store.nodes.get(from.path)
      const there = store.nodes.get(to.path)
      if (!node || !folderOf(to.path)) return NOENT
      if (from.path === to.path) return OK
      if (from.path === '' || to.path === '' || to.path.startsWith(from.path + '/')) return INVAL
      if (there && there.dir !== node.dir) return there.dir ? ISDIR : NOTDIR
      if (there && there.dir && store.list(to.path).length > 0) return NOTEMPTY
      const error = store.move(from.path, to.path)
      if (error) return error
      Array.from(changed).filter(function (name) { return name.startsWith(from.path + '/') }).forEach(function (name) {
        changed.delete(name)
        changed.add(to.path + name.slice(from.path.length))
      })
      changed.delete(from.path)
      Array.from(store.nodes.keys()).filter(function (name) { return (name === to.path || name.startsWith(to.path + '/')) && !store.nodes.get(name).dir }).forEach(function (name) { changed.add(name) })
      return OK
    },
    path_filestat_set_times: function () { return OK },
  }
  // files gives what the program made or changed: the names and sizes, and the first ones with what is in them.
  calls.files = function () {
    let room = 1 << 20
    return Array.from(changed).filter(function (path) { return store.nodes.has(path) }).sort().slice(0, 200).map(function (path) {
      const node = store.nodes.get(path)
      const file = { path: path, bytes: node.size }
      if (node.size <= room) { file.data = node.data.slice(0, node.size); room -= node.size }
      return file
    })
  }
  return calls
}

self.onmessage = async function (event) {
  const options = event.data
  let memory = null
  // What it prints goes to the page at once, as a loop that never ends could not send it later. Only after 20000 times
  // does it go in larger parts, so that it does not flood the page.
  let waiting = []
  let size = 0
  let total = 0
  let sent = 0
  let last = 0
  const flush = function () {
    if (waiting.length === 0) return
    waiting.forEach(function (part) { postMessage({ out: part.data, fd: part.fd }) })
    waiting = []
    size = 0
    sent++
    last = performance.now()
  }
  const print = function (fd, data) {
    const room = options.limits.output - total
    const part = data.slice(0, Math.max(0, room))
    total += data.length
    const before = waiting[waiting.length - 1]
    if (before && before.fd === fd) {
      const both = new Uint8Array(before.data.length + part.length)
      both.set(before.data)
      both.set(part, before.data.length)
      before.data = both
    } else if (part.length > 0) {
      waiting.push({ fd: fd, data: part })
    }
    size += part.length
    if (sent < 20000 || size > 16384 || performance.now() - last > 50) flush()
    if (total > options.limits.output) throw Object.assign(new Ended('output'), { limit: 'output' })
  }
  print.flush = flush
  const began = performance.now()
  const ended = { exitCode: 0 }
  let calls = null
  try {
    const module = await WebAssembly.compile(options.wasm)
    calls = wasi(options, function () { return memory }, print)
    const given = {}
    WebAssembly.Module.imports(module).forEach(function (part) {
      const known = part.module === 'wasi_snapshot_preview1' && part.kind === 'function' && Object.prototype.hasOwnProperty.call(calls, part.name) && part.name !== 'files'
      given[part.module] = given[part.module] || {}
      given[part.module][part.name] = known ? calls[part.name] : function () { return NOSYS } // such as a socket
    })
    const instance = await WebAssembly.instantiate(module, given)
    memory = instance.exports.memory
    postMessage({ started: true })
    instance.exports._start()
  } catch (err) {
    if (err instanceof Ended) {
      if (err.limit) { ended.limit = err.limit; ended.exitCode = null } else ended.exitCode = err.code & 255 // as a terminal shows it
    } else {
      ended.exitCode = null
      ended.trap = String(err && err.message || err)
      ended.inside = insideOf(String(err && err.stack || ''))
    }
  }
  flush()
  ended.ms = Math.round(performance.now() - began)
  ended.megabytes = memory ? Math.round(memory.buffer.byteLength / (1 << 20)) : 0
  ended.files = calls ? calls.files() : []
  postMessage({ ended: ended })
}
