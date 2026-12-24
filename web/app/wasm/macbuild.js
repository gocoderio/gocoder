// A worker that makes a Mac app of a Wails app: Go's compiler, assembler and linker, and the command in mac/, run
// here as WebAssembly on files in memory. js/macapp.js starts it, and ends it after each build to free the memory.
// It starts helpers, which are this file too, to compile several packages at once.
//
// It is sent { files, page, frontend, name, proxy, time }: files and page are texts or bytes by their names. It
// answers with { progress, done, total } any number of times, and then { zip, app, steps }, { errors, file },
// or { failed }. What it downloads and compiles stays in the browser's caches, so the next build does only
// what changed.
importScripts('gobuild.js') // the files in memory, and get's unpacking

const MADE = 'gocoder-mac-packages' // compiled packages of apps, by their keys
const GOT = 'gocoder-mac-files'     // what comes from GoCoder's site, by its hash, and zips of modules
const MODULES = 'https://proxy.golang.org/'
const SITE = self.origin // a trial version runs this from a blob: address, which means nothing to a cache
const MOST_KEPT = 1500 // compiled packages, of all apps

// Go asks for the names in a folder, which building GoCoder does not need.
fs.readdir = later(function (path) {
  const start = resolve(path).replace(/\/$/, '') + '/'
  const names = new Set()
  for (const all of [files.keys(), folders]) for (const name of all) if (name.startsWith(start) && name.length > start.length) names.add(name.slice(start.length).split('/')[0])
  return Array.from(names)
})
function folder(path) {
  for (let at = path; at !== '' && !folders.has(at); at = at.slice(0, at.lastIndexOf('/'))) folders.add(at)
}
function putIn(path, data) {
  folder(path.slice(0, path.lastIndexOf('/')))
  put(path, data)
}
function take(path) {
  const file = files.get(path)
  return file.data.slice(0, file.size)
}

async function unpack(data) {
  if (!(data[0] === 0x1f && data[1] === 0x8b)) return data
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
}

// kept gives what a cache has at an address, or puts there what make gives. Without room it goes on.
async function kept(cache, address, make) {
  const store = await caches.open(cache).catch(function () { return null })
  const found = store && await store.match(address)
  if (found) return new Uint8Array(await found.arrayBuffer())
  const data = await make()
  if (store) await store.put(address, new Response(data)).catch(function () {})
  return data
}
const ofSite = async function (file) {
  return unpack(await kept(GOT, SITE + '/' + file.file + '?v=' + file.hash, async function () {
    const response = await fetch('/' + file.file + '?v=' + file.hash)
    if (!response.ok) throw new Error('/' + file.file + ': the server answered ' + response.status)
    return new Uint8Array(await response.arrayBuffer())
  }))
}

// run runs one of Go's tools for the Mac: { ok, printed, ms }.
async function run(name, module, args, plain) {
  const began = performance.now()
  printed = ''
  const go = new Go()
  if (plain) go.argv = [name].concat(args)
  else {
    put('/tmp/args', args.map(function (arg) { return arg.replaceAll('\\', '\\\\').replaceAll('\n', '\\n') }).join('\n') + '\n')
    go.argv = [name, '@/tmp/args']
  }
  go.env = { GOOS: 'darwin', GOARCH: 'arm64', HOME: '/', PWD: '/src', TMPDIR: '/tmp' }
  let code = 0
  go.exit = function (c) { code = c }
  await go.run(await WebAssembly.instantiate(module, go.importObject))
  go._scheduledTimeouts.forEach(function (id) { clearTimeout(id) }) // those of a program that has ended would fail
  return { ok: code === 0, printed: printed, ms: Math.round(performance.now() - began) }
}

// join adds files that the assembler made to a compiled package, as go tool pack does.
function join(archive, objects) {
  const parts = [archive]
  for (const [name, data] of objects) {
    const head = name.slice(0, 16).padEnd(16) + '0'.padEnd(12) + '0'.padEnd(6) + '0'.padEnd(6) + '644'.padEnd(8) + String(data.length).padEnd(10) + '`\n'
    parts.push(new TextEncoder().encode(head), data)
    if (data.length % 2) parts.push(new Uint8Array(1))
  }
  const all = new Uint8Array(parts.reduce(function (sum, p) { return sum + p.length }, 0))
  let at = 0
  for (const p of parts) { all.set(p, at); at += p.length }
  return all
}

// compile makes a package of its files, which are there: { ok, archive, printed, ms }.
async function compile(step, modules, config) {
  const out = '/tmp/package.a'
  const trim = step.dir + '=>' + step.from
  const inDir = function (name) { return step.dir + '/' + name }
  put('/tmp/importcfg', step.imports.map(function (path) { return 'packagefile ' + path + '=/packages/' + path + '.a' }).join('\n') + '\n')
  let ms = 0
  const asm = ['-p', step.path, '-trimpath', trim, '-I', step.dir, '-I', '/include', '-D', 'GOOS_darwin', '-D', 'GOARCH_arm64', '-shared']
  if (step.asm) {
    const made = await run('asm', modules.asm, asm.concat(['-gensymabis', '-o', '/tmp/symabis'], step.asm.map(inDir)))
    if (!made.ok) return made
    ms += made.ms
  }
  const made = await run('compile', modules.compile, ['-o', out, '-trimpath', trim, '-p', step.path, '-lang=' + step.lang, '-goversion', config.goVersion,
    '-c=1', '-shared', '-dwarf=false', '-nolocalimports', '-importcfg', '/tmp/importcfg', '-pack']
    .concat(step.asm ? ['-symabis', '/tmp/symabis', '-asmhdr', inDir('go_asm.h')] : ['-complete'], step.embed ? ['-embedcfg', step.embed] : [], step.go.map(inDir)))
  if (!made.ok) return made
  const objects = []
  for (const name of step.asm || []) {
    const one = await run('asm', modules.asm, asm.concat(['-o', '/tmp/asm.o', inDir(name)]))
    if (!one.ok) return one
    ms += one.ms
    objects.push([name.replace(/\.s$/, '.o'), take('/tmp/asm.o')])
  }
  return { ok: true, archive: objects.length > 0 ? join(take(out), objects) : take(out), ms: ms + made.ms }
}

// A helper is sent the modules once, and then a step at a time, with its files and the packages that it imports
// which the helper has not had yet.
let helper = null
async function help(message) {
  if (message.modules) {
    helper = message
    for (const [name, text] of Object.entries(message.config.include)) putIn('/include/' + name, text)
    return null
  }
  for (const [path, data] of Object.entries(message.files)) putIn(path, data)
  for (const [path, data] of Object.entries(message.packages)) putIn('/packages/' + path + '.a', data)
  const result = await compile(message.step, helper.modules, helper.config)
  for (const path of Array.from(files.keys())) if (path.startsWith(message.step.dir + '/')) files.delete(path)
  return result
}

// compileAll compiles the steps with helpers, each once what it imports is there. packages has the compiled ones.
async function compileAll(steps, packages, modules, config, told) {
  const waiting = new Set(steps)
  const todo = new Set(steps.map(function (s) { return s.path }))
  const count = Math.min(steps.length, 4, Math.max(1, (navigator.hardwareConcurrency || 4) - 2))
  const helpers = Array.from({ length: count }, function () { return { worker: new Worker(self.location.href), had: new Set(), busy: false } })
  try {
    return await new Promise(function (done, fail) {
      const give = function () {
        for (const h of helpers) {
          if (h.busy) continue
          const step = Array.from(waiting).find(function (s) { return s.imports.every(function (path) { return !todo.has(path) }) })
          if (!step) return
          waiting.delete(step)
          h.busy = true
          const own = {}
          for (const [path, file] of files) if (path.startsWith(step.dir + '/')) own[path] = file.data.slice(0, file.size)
          const needed = {}
          step.imports.forEach(function (path) {
            if (path === 'unsafe' || h.had.has(path)) return
            h.had.add(path)
            needed[path] = packages.get(path).slice() // a copy: a part of a large file would go with all of it
          })
          h.worker.onmessage = function (event) {
            h.busy = false
            const result = event.data
            if (result.failed) return fail(new Error(result.failed))
            if (!result.ok) return done({ step: step, printed: result.printed })
            packages.set(step.path, result.archive)
            todo.delete(step.path)
            told(step, result)
            if (todo.size === 0) return done(null)
            give()
          }
          h.worker.postMessage({ step: step, files: own, packages: needed })
        }
      }
      helpers.forEach(function (h) {
        h.worker.onerror = function (event) { fail(new Error(event.message || 'a helper of wasm/macbuild.js stopped')) }
        h.worker.postMessage({ modules: { compile: modules.compile, asm: modules.asm }, config: { goVersion: config.goVersion, include: config.include } })
      })
      give()
    })
  } finally { helpers.forEach(function (h) { h.worker.terminate() }) }
}

// sums: start (a test takes these functions from here)
// sumsOf gives what a go.sum says: 'module version' -> its hashes. Those of a go.mod alone are not of a zip.
function sumsOf(text) {
  const sums = new Map()
  text.split('\n').forEach(function (line) {
    const [module, version, hash] = line.trim().split(/\s+/)
    if (!hash || !hash.startsWith('h1:') || version.endsWith('/go.mod')) return
    sums.set(module + ' ' + version, (sums.get(module + ' ' + version) || []).concat([hash]))
  })
  return sums
}
// sumOf is the hash of the zip of a module, as in go.sum: that of the list of its files, each with its own hash. It
// refuses each zip that Go could read in another way than it does, such as one with more files than its end says: that
// would have the right hash, and other code.
async function sumOf(zip) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.length)
  const broken = function () { return new Error('the zip of the module cannot be read') }
  const hex = async function (data) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), function (b) { return b.toString(16).padStart(2, '0') }).join('') }
  let end = zip.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0 || end + 22 + view.getUint16(end + 20, true) !== zip.length) throw broken()
  const files = new Map()
  const count = view.getUint16(end + 10, true)
  const size = view.getUint32(end + 12, true)
  let at = view.getUint32(end + 16, true)
  // Go looks for the end of a zip64 with these numbers, which can name another list.
  if (at + size !== end || count === 0xffff || size === 0xffff) throw broken()
  for (let left = count; left > 0; left--) {
    if (at + 46 > end || view.getUint32(at, true) !== 0x02014b50) throw broken()
    const method = view.getUint16(at + 10, true)
    const long = view.getUint16(at + 28, true)
    const name = new TextDecoder().decode(zip.subarray(at + 46, at + 46 + long))
    const local = view.getUint32(at + 42, true)
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
    const data = zip.subarray(start, start + view.getUint32(at + 20, true))
    if (files.has(name) || name.includes('\n') || method !== 0 && method !== 8) throw broken()
    files.set(name, await hex(method === 0 ? data : await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()))
    at += 46 + long + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  if (at !== end) throw broken()
  const list = Array.from(files.keys()).sort().map(function (name) { return files.get(name) + '  ' + name + '\n' }).join('')
  const whole = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(list)))
  return 'h1:' + btoa(String.fromCharCode.apply(null, whole))
}
// checked says of the zip of a module, name@version, whether it is 'right', or 'unknown' when go.sum does not have it.
// Another one, or one that cannot be read, such as a download that was cut off, is 'wrong', and drop throws it away.
async function checked(name, zip, sums, drop) {
  const want = sums.get(name.replace('@', ' '))
  const sum = await sumOf(zip).catch(function () { return '' })
  if (sum && !want) return 'unknown'
  if (sum && want.includes(sum)) return 'right'
  await drop()
  return 'wrong'
}
// sums: end

const say = function (progress, done, total) { postMessage({ progress: progress, done: done, total: total }) }

async function make(o) {
  const began = performance.now()
  const times = []
  let lap = began
  const timed = function (name) { times.push({ name: name, ms: Math.round(performance.now() - lap) }); lap = performance.now() }
  const answer = await fetch('/mac/build.json', { cache: 'no-cache' })
  if (!answer.ok) throw new Error('this GoCoder has no parts for Mac apps: /mac/build.json answered ' + answer.status)
  const config = await answer.json()
  const core = config.parts.filter(function (p) { return !p.rest })
  const tools = Object.values(config.tools)
  say('getting the parts for the Mac (' + Math.round(tools.concat(core).reduce(function (sum, f) { return sum + f.bytes }, 0) / 1e6) + ' MB, the first time)')
  const modules = {}
  const packages = new Map([['unsafe', new Uint8Array(0)]])
  const addPart = async function (part) {
    const data = await ofSite({ file: 'mac/' + part.file, hash: part.hash })
    for (const [path, [offset, length]] of Object.entries(part.packages)) packages.set(path, data.subarray(offset, offset + length))
  }
  await Promise.all(Object.entries(config.tools).map(async function ([name, file]) { modules[name] = await WebAssembly.compile(await ofSite(file)) }).concat(core.map(addPart)))
  timed('get the parts')

  for (const name of ['/app', '/page', '/modules', '/bridge', '/work']) folder(name)
  for (const [name, data] of Object.entries(o.files)) putIn('/app/' + name, data)
  for (const [name, data] of Object.entries(o.page)) putIn('/page/' + name, data)
  put('/bridge/go.mod', config.bridge)
  const settings = { app: '/app', bridge: '/bridge', frontend: o.frontend, page: '/page', modules: '/modules', out: '/work', arch: 'arm64', tags: config.tags,
    tool: config.goVersion + ' ' + config.tools.compile.hash, toolTags: config.toolTags, release: config.release,
    ready: config.parts.flatMap(function (p) { return Object.keys(p.packages) }) }
  const tool = async function (what, given) {
    put('/tmp/settings.json', JSON.stringify(given))
    const done = await run('mac', modules.mac, [what, '/tmp/settings.json', '/tmp/answer.json'], true)
    if (!done.ok) return { errors: done.printed.trim() || 'mac ' + what + ' failed' }
    return JSON.parse(new TextDecoder().decode(take('/tmp/answer.json')))
  }
  say('finding what the app needs')
  const sums = sumsOf(o.files['go.sum'] ? new TextDecoder().decode(o.files['go.sum']) : '')
  const unchecked = [] // the modules that go.sum does not have
  let plan
  for (let i = 0; ; i++) {
    plan = await tool('plan', settings)
    if (plan.errors) return plan
    if (!plan.missing) break
    if (i === 100) throw new Error('the modules of the app do not come to an end')
    say('getting ' + plan.missing.length + (plan.missing.length === 1 ? ' module' : ' modules') + ' of the app')
    const wrong = []
    await Promise.all(plan.missing.map(async function (name) {
      const address = MODULES + plan.names[name] + '.zip'
      const zip = await kept(GOT, address, async function () {
        // As modules.go does: proxy.golang.org sends some files from an address that a web page may not ask.
        let response = await fetch(address).catch(function () { return null })
        if (!response && o.proxy) response = await fetch(o.proxy + address).catch(function () { return null })
        if (!response) throw new Error('could not download ' + name + '. Are you online?')
        if (!response.ok) throw new Error('could not download ' + name + ': the server answered ' + response.status)
        return new Uint8Array(await response.arrayBuffer())
      })
      // As the go command does: a module is what the app was made with, and not something else with its name. One that
      // was kept is checked too, as go.sum can be another.
      const is = await checked(name, zip, sums, function () { return caches.open(GOT).then(function (cache) { return cache.delete(address) }).catch(function () {}) })
      if (is === 'unknown') unchecked.push(name)
      if (is === 'wrong') wrong.push(name)
      put('/modules/' + plan.names[name].replaceAll('/', '_') + '.zip', zip)
    }))
    if (wrong.length > 0) return { errors: 'what was downloaded for ' + wrong.sort().join(', ') + ' is not what go.sum says, or cannot be read, so it was thrown away and nothing was built. Try again; if it stays so, look at go.sum, or at where the module comes from', unsafe: true }
  }
  timed('find what it needs')

  // A package of the rest of Go's library can need others there, so all of it comes when one is used.
  const rest = config.parts.filter(function (p) { return p.rest && plan.steps.some(function (s) { return s.imports.some(function (path) { return p.packages[path] }) }) })
  if (rest.length > 0) {
    say('getting the rest of Go\'s library (' + Math.round(rest[0].bytes / 1e6) + ' MB, the first time)')
    await Promise.all(rest.map(addPart))
    timed('get the rest')
  }

  const store = await caches.open(MADE).catch(function () { return null })
  const missing = []
  await Promise.all(plan.steps.map(async function (step) {
    const found = store && await store.match(SITE + '/mac/package/' + step.key)
    if (found) packages.set(step.path, new Uint8Array(await found.arrayBuffer()))
    else missing.push(step)
  }))
  missing.sort(function (a, b) { return plan.steps.indexOf(a) - plan.steps.indexOf(b) })
  let done = plan.steps.length - missing.length
  say('compiling', done, plan.steps.length)
  if (missing.length > 0) {
    const slowest = []
    const broken = await compileAll(missing, packages, modules, config, function (step, result) {
      slowest.push({ name: step.path, ms: result.ms })
      say('compiling', ++done, plan.steps.length)
      if (store) store.put(SITE + '/mac/package/' + step.key, new Response(result.archive)).catch(function () {})
    })
    if (broken) return { errors: broken.printed.replaceAll(broken.step.dir + '/', '').trim(), package: broken.step.path === 'main' ? '' : broken.step.path, needsC: plan.needsC }
    timed('compile ' + missing.length + ' of ' + plan.steps.length + ' packages')
    times[times.length - 1].slowest = slowest.sort(function (a, b) { return b.ms - a.ms }).slice(0, 8)
    if (store) store.keys().then(function (keys) { return Promise.all(keys.slice(0, -MOST_KEPT).map(function (key) { return store.delete(key) })) }).catch(function () {})
  }

  say('linking', done, plan.steps.length)
  for (const path of Array.from(files.keys())) if (/^\/(modules|work|page)\//.test(path)) files.delete(path)
  const list = []
  for (const [path, data] of packages) {
    if (path === 'unsafe') continue
    if (path !== 'main') list.push('packagefile ' + path + '=/packages/' + path + '.a')
    files.set('/packages/' + path + '.a', { data: data, size: data.length }) // not copied: nothing writes them
  }
  put('/tmp/linkcfg', list.join('\n') + '\n')
  const linked = await run('link', modules.link, ['-o', '/tmp/program', '-importcfg', '/tmp/linkcfg', '-buildmode=pie', '-buildid=', '-s', '-w', '/packages/main.a'])
  if (!linked.ok) return { errors: linked.printed.trim(), needsC: plan.needsC }
  timed('link')
  say('packing the app', done, plan.steps.length)
  const app = await tool('pack', { app: '/app', name: o.name, program: '/tmp/program', time: o.time, zip: '/tmp/app.zip' })
  if (app.errors) return app
  timed('pack')
  return { zip: take('/tmp/app.zip'), app: app, steps: times, needsC: plan.needsC, unchecked: unchecked.sort(), packages: { all: plan.steps.length, compiled: missing.length }, wails: config.wails, ms: Math.round(performance.now() - began) }
}

onmessage = async function (event) {
  const helps = event.data.modules || event.data.step
  try {
    const result = helps ? await help(event.data) : await make(event.data)
    if (result) postMessage(result, result.zip ? [result.zip.buffer] : result.archive ? [result.archive.buffer] : [])
  } catch (err) {
    postMessage({ failed: String(err && err.message || err) + (printed ? '\n' + printed : '') })
  }
}
