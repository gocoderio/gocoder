// A worker that compiles GoCoder: it runs Go's own compiler and linker, which are WebAssembly too,
// on files in memory. js/self.js starts it, and ends it after each build to free the memory.
//
// It is sent { goFiles }, the text of GoCoder's Go files by their names, or { packages }, for the
// compiled tests of a project (see buildPackages). It answers with
// { progress } any number of times, and then { wasm, steps }, { errors, steps } (the text that the
// compiler or the linker printed), or { failed }.

const files = new Map() // path -> { data, size }: data can have room for more
const folders = new Set(['/', '/tmp', '/src', '/packages'])
const open = new Map() // file descriptor -> { file, at }
let lastFd = 10
let printed = ''

function put(path, data) {
  if (typeof data === 'string') data = new TextEncoder().encode(data)
  files.set(path, { data: data, size: data.length })
}

function fsError(code) {
  const err = new Error(code)
  err.code = code
  return err
}

function resolve(path) {
  if (path === '.') return '/src'
  return path.startsWith('/') ? path : '/src/' + path.replace(/^\.\//, '')
}

function room(file, size) {
  if (size <= file.data.length) return
  const data = new Uint8Array(Math.max(size, file.data.length * 2))
  data.set(file.data.subarray(0, file.size))
  file.data = data
}

function stats(file) {
  return { dev: 1, ino: 0, mode: file ? 0o100644 : 0o40755, nlink: 1, uid: 0, gid: 0, rdev: 0, size: file ? file.size : 0,
    blksize: 4096, blocks: 0, atimeMs: 0, mtimeMs: 0, ctimeMs: 0, isDirectory: function () { return !file } }
}

function fileAt(path) {
  const file = files.get(resolve(path))
  if (!file) throw fsError('ENOENT')
  return file
}

function statAt(path) {
  return folders.has(resolve(path)) ? stats(null) : stats(fileAt(path))
}

function write(fd, data, offset, length, position) {
  const bytes = data.subarray(offset, offset + length)
  if (fd === 1 || fd === 2) {
    printed += new TextDecoder().decode(bytes)
    return length
  }
  const handle = open.get(fd)
  const at = position === null ? handle.at : position
  room(handle.file, at + length)
  handle.file.data.set(bytes, at)
  handle.file.size = Math.max(handle.file.size, at + length)
  if (position === null) handle.at += length
  return length
}

// later makes a function like those of Node.js: the last argument is called with the error or the result.
function later(fn) {
  return function (...args) {
    const callback = args.pop()
    let err = null
    let result
    try {
      result = fn(...args)
    } catch (e) {
      err = e.code ? e : Object.assign(e, { code: 'EIO' })
    }
    queueMicrotask(function () { callback(err, result) })
  }
}

const nothing = later(function () {})
const O = { O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128, O_TRUNC: 512, O_APPEND: 1024, O_DIRECTORY: 65536 }
globalThis.fs = {
  constants: O,
  open: later(function (path, flags) {
    path = resolve(path)
    let file = files.get(path) || null
    if (!file && !folders.has(path)) {
      if (!(flags & O.O_CREAT)) throw fsError('ENOENT')
      file = { data: new Uint8Array(65536), size: 0 }
      files.set(path, file)
    } else if (flags & O.O_CREAT && flags & O.O_EXCL) {
      throw fsError('EEXIST')
    } else if (flags & O.O_TRUNC) {
      file.size = 0
    }
    open.set(++lastFd, { file: file, at: 0 })
    return lastFd
  }),
  read: later(function (fd, buffer, offset, length, position) {
    const handle = open.get(fd)
    const at = position === null ? handle.at : position
    const n = Math.max(0, Math.min(length, handle.file.size - at))
    buffer.set(handle.file.data.subarray(at, at + n), offset)
    if (position === null) handle.at += n
    return n
  }),
  write: later(write),
  writeSync: function (fd, data) { return write(fd, data, 0, data.length, null) },
  close: later(function (fd) { open.delete(fd) }),
  fstat: later(function (fd) { return stats(open.get(fd).file) }),
  stat: later(statAt),
  lstat: later(statAt),
  ftruncate: later(function (fd, size) {
    const file = open.get(fd).file
    room(file, size)
    file.size = size
  }),
  unlink: later(function (path) { fileAt(path); files.delete(resolve(path)) }),
  rename: later(function (from, to) { files.set(resolve(to), fileAt(from)); files.delete(resolve(from)) }),
  mkdir: later(function (path) { folders.add(resolve(path)) }),
  rmdir: later(function (path) { folders.delete(resolve(path)) }),
  readdir: later(function () { return [] }),
  readlink: later(function () { throw fsError('EINVAL') }),
  fsync: nothing, chmod: nothing, fchmod: nothing, chown: nothing, fchown: nothing, lchown: nothing, utimes: nothing,
}
const zero = function () { return 0 }
globalThis.process = { pid: 1, ppid: 1, getuid: zero, getgid: zero, geteuid: zero, getegid: zero, getgroups: function () { return [] },
  umask: zero, cwd: function () { return '/src' }, chdir: function () {} }
globalThis.path = { resolve: function (...parts) { return parts.join('/') } }
importScripts('wasm_exec.js')

// The address has the hash of the file, so the browser need not ask for it again.
async function get(file) {
  const response = await fetch('/self/' + file.file + '?v=' + file.hash, { cache: 'force-cache' })
  if (!response.ok) throw new Error('/self/' + file.file + ': the server answered ' + response.status)
  const data = new Uint8Array(await response.arrayBuffer())
  if (!(data[0] === 0x1f && data[1] === 0x8b)) return data // not packed, or the browser has unpacked it
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
}

// runTool runs the compiler or the linker. The arguments go in a file, as they can be too long
// for the place where Go expects them.
async function runTool(name, module, args) {
  const began = performance.now()
  printed = ''
  put('/tmp/args', args.map(function (arg) { return arg.replaceAll('\\', '\\\\') }).join('\n') + '\n')
  const go = new Go()
  go.argv = [name, '@/tmp/args']
  go.env = { GOOS: 'js', GOARCH: 'wasm', HOME: '/', PWD: '/src', TMPDIR: '/tmp' }
  let code = 0
  go.exit = function (c) { code = c }
  const instance = await WebAssembly.instantiate(await module, go.importObject)
  await go.run(instance)
  return { ok: code === 0, step: { name: name, ms: Math.round(performance.now() - began), megabytes: Math.round(instance.exports.mem.buffer.byteLength / (1 << 20)) } }
}

// prepare gets the compiler, the linker and the compiled packages, and puts the packages in the files:
// { config, modules, zip, packages }, where packages are the lines of an importcfg for them.
async function prepare(config, needZip = true) {
  if (!config) config = await (await fetch('/self/build.json', { cache: 'no-cache' })).json()
  const all = [config.tools.compile, config.tools.link, config.zip].concat(config.parts)
  const bytes = all.reduce(function (sum, file) { return sum + file.bytes }, 0)
  postMessage({ progress: 'getting the compiler and the packages (' + Math.round(bytes / 1e6) + ' MB, the first time)' })
  const compile = get(config.tools.compile).then(bytes => WebAssembly.compile(bytes))
  const link = get(config.tools.link).then(bytes => WebAssembly.compile(bytes))
  const [modules, zip, ...parts] = await Promise.all([
    Promise.all([compile, link]).then(([compile, link]) => ({ compile, link })),
    needZip ? get(config.zip) : null, ...config.parts.map(get)
  ])
  const packages = []
  config.parts.forEach(function (part, i) {
    for (const [path, [offset, length]] of Object.entries(part.packages)) {
      put('/packages/' + path + '.a', parts[i].subarray(offset, offset + length))
      packages.push('packagefile ' + path + '=/packages/' + path + '.a')
    }
  })
  return { config: config, modules: modules, zip: zip, packages: packages }
}

async function build(goFiles) {
  const began = performance.now()
  const { config, modules, zip, packages } = await prepare()
  const steps = [{ name: 'get', ms: Math.round(performance.now() - began) }]

  // The files and flags are those that the go command gives to the compiler and the linker.
  for (const [name, text] of Object.entries(goFiles)) put('/src/' + name, text)
  put('/src/src.zip', zip)
  put('/tmp/embed', JSON.stringify({ Patterns: { 'src.zip': ['src.zip'] }, Files: { 'src.zip': '/src/src.zip' } }))
  put('/tmp/packages', packages.join('\n') + '\n')
  put('/tmp/all', 'packagefile ' + config.module + '=/tmp/main.a\n' + packages.join('\n') + '\nmodinfo ' + config.modinfo + '\n')
  postMessage({ progress: 'compiling' })
  const compiled = await runTool('compile', modules.compile, ['-o', '/tmp/main.a', '-trimpath', '/src=>' + config.module, '-p', 'main', '-lang=' + config.lang,
    '-complete', '-dwarf=false', '-goversion', config.goVersion, '-c=1', '-nolocalimports', '-importcfg', '/tmp/packages', '-embedcfg', '/tmp/embed', '-pack']
    .concat(Object.keys(goFiles).sort().map(function (name) { return './' + name })))
  steps.push(compiled.step)
  if (!compiled.ok) return { errors: printed, steps: steps }
  postMessage({ progress: 'linking' })
  const linked = await runTool('link', modules.link, ['-o', '/tmp/gocoder.wasm', '-importcfg', '/tmp/all', '-buildmode=exe', '-s', '-w', '-buildid=', '/tmp/main.a'])
  steps.push(linked.step)
  if (!linked.ok) return { errors: printed, steps: steps }
  const made = files.get('/tmp/gocoder.wasm')
  return { wasm: made.data.slice(0, made.size), steps: steps }
}

// buildPackages compiles packages, each { path, name, files, lang }, in their order: each can import
// those before it and the compiled packages of GoCoder, which are most of the standard library. The
// last is package main, which the linker makes a program of. This is what go test does for a package
// and its tests. It answers like build, and with package, the one that did not compile.
async function buildPackages(list, manifest) {
  const began = performance.now()
  const { config, modules, packages } = await prepare(manifest, false)
  const steps = [{ name: 'get', ms: Math.round(performance.now() - began) }]
  const made = []
  for (let i = 0; i < list.length; i++) {
    const p = list[i]
    const dir = '/src/p' + i
    folders.add(dir)
    const names = Object.keys(p.files).sort()
    for (const name of names) put(dir + '/' + name, p.files[name])
    put('/tmp/importcfg', packages.concat(made).join('\n') + '\n')
    const out = '/tmp/p' + i + '.a'
    const path = p.name === 'main' ? 'main' : p.path
    postMessage({ progress: 'compiling ' + path })
    const compiled = await runTool('compile', modules.compile, ['-o', out, '-trimpath', dir + '=>' + p.path, '-p', path, '-lang=' + (p.lang || config.lang),
      '-complete', '-dwarf=false', '-goversion', config.goVersion, '-c=1', '-nolocalimports', '-importcfg', '/tmp/importcfg', '-pack']
      .concat(names.map(function (name) { return './p' + i + '/' + name }))) // relative: errors name them so
    compiled.step.name = 'compile ' + path
    steps.push(compiled.step)
    if (!compiled.ok) return { errors: printed, steps: steps, package: p.path }
    made.push('packagefile ' + path + '=' + out)
  }
  postMessage({ progress: 'linking' })
  put('/tmp/linkcfg', packages.concat(made).join('\n') + '\n')
  const linked = await runTool('link', modules.link, ['-o', '/tmp/out.wasm', '-importcfg', '/tmp/linkcfg', '-buildmode=exe', '-s', '-w', '-buildid=', '/tmp/p' + (list.length - 1) + '.a'])
  steps.push(linked.step)
  if (!linked.ok) return { errors: printed, steps: steps }
  const wasm = files.get('/tmp/out.wasm')
  return { wasm: wasm.data.slice(0, wasm.size), steps: steps }
}

onmessage = async function (event) {
  try {
    const result = event.data.packages ? await buildPackages(event.data.packages, event.data.config) : await build(event.data.goFiles)
    postMessage(result, result.wasm ? [result.wasm.buffer] : [])
  } catch (err) {
    postMessage({ failed: String(err && err.message || err) + (printed ? '\n' + printed : '') })
  }
}
