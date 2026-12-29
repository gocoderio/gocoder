// The compiler of js/cc.js: Clang 22 and its linker, which are WebAssembly too, on files in memory. Nothing of a
// project is sent anywhere, and this worker asks for nothing from the network. js/cc.js ends it after a while, to
// free its memory, or at once when the person clicks Stop.
//
// It is sent { client, parts } once: the script of @yowasp/clang and its other files. Then each { build } is answered
// with { wasm, log, compiled, reused, steps }, or { failed: { kind, message }, log }.
let clang = null
const kept = new Map()     // key of a compiled file -> { names, needs: [[file, hash]], object, log }
const KEPT_MOST = 64 << 20 // bytes of compiled files
let keptBytes = 0

const decoder = new TextDecoder()
const encoder = new TextEncoder()
const bytesOf = function (data) { return typeof data === 'string' ? encoder.encode(data) : data }

async function hashOf(data) {
  const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', bytesOf(data)))
  return Array.from(sum, function (b) { return b.toString(16).padStart(2, '0') }).join('')
}

// load starts the module. It wants its files from beside itself: it gets those that came with it.
async function load(client, parts) {
  const HERE = 'https://clang.invalid/'
  const network = self.fetch
  self.fetch = async function (url) {
    const name = String(url && url.href || url)
    const data = name.startsWith(HERE) ? parts[name.slice(HERE.length)] : undefined
    if (data === undefined) throw new Error('the compiler has no ' + name)
    return new Response(data, { headers: { 'content-type': name.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream', 'content-length': String(data.length) } })
  }
  const address = URL.createObjectURL(new Blob([client.replaceAll('import.meta.url', JSON.stringify(HERE + 'bundle.js'))], { type: 'text/javascript' }))
  try {
    clang = await import(address)
    await clang.runLLVM(null, {}, { fetchProgress: function () {} }) // gets all of them now
  } finally {
    URL.revokeObjectURL(address)
    self.fetch = network
  }
}

// tree makes the folders in folders that the compiler wants of { 'a/b.c': data }.
function tree(files) {
  const root = Object.create(null)
  Object.keys(files).forEach(function (path) {
    const parts = path.split('/')
    const name = parts.pop()
    let at = root
    parts.forEach(function (part) { at = at[part] = at[part] || Object.create(null) })
    at[name] = files[path]
  })
  return root
}

// tool runs clang or the linker: { ok, log, files }. A mistake in the program is no exception.
async function tool(args, files) {
  let log = ''
  const text = new TextDecoder()
  const write = function (bytes) { if (bytes) log += text.decode(bytes, { stream: true }) }
  const options = { stdout: write, stderr: write, fetchProgress: function () {} }
  try {
    return { ok: true, files: await clang.runClang(args, files, options), log: log }
  } catch (err) {
    if (!(err instanceof clang.Exit)) throw err
    return { ok: false, files: err.files, log: log }
  }
}

// needsOf reads the files that a source was made from, of what the compiler writes with -MD.
function needsOf(text) {
  return text.replace(/\\\r?\n/g, ' ').replace(/^[^:]*:/, '').split(/(?<!\\)\s+/).filter(Boolean)
    .map(function (name) { return name.replace(/\\(.)/g, '$1').replace(/\$\$/g, '$').replace(/^\.\//, '') })
}
function normal(path) {
  const parts = []
  path.split('/').forEach(function (part) { if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part) })
  return parts.join('/')
}

// compile makes the object of one source, or takes the one from before when nothing that it was made from has changed,
// and no file has come or gone, as a new header can stand before another one.
async function compile(build, unit, files, hashes, names) {
  const key = [build.project, build.version, unit.file, unit.flags.join('\0')].join('\n')
  const before = kept.get(key)
  if (before && before.names === names && before.needs.every(function (need) { return hashes[need[0]] === need[1] })) {
    kept.delete(key)
    kept.set(key, before) // the newest last
    return { ok: true, object: before.object, log: before.log, reused: true }
  }
  const got = await tool([unit.cpp ? 'clang++' : 'clang'].concat(unit.flags, ['-c', '-MD', '-MF', 'gocoder.d', unit.file.startsWith('-') ? './' + unit.file : unit.file, '-o', 'gocoder.o']), files)
  if (!got.ok) return { ok: false, log: got.log }
  const object = got.files['gocoder.o']
  const needs = needsOf(typeof got.files['gocoder.d'] === 'string' ? got.files['gocoder.d'] : decoder.decode(got.files['gocoder.d']))
    .map(normal).filter(function (name) { return hashes[name] !== undefined }).map(function (name) { return [name, hashes[name]] })
  if (before) { kept.delete(key); keptBytes -= before.object.length }
  // The compiler does not say which files .incbin puts in, so such a source is compiled each time.
  if ([unit.file].concat(needs.map(function (need) { return need[0] })).some(function (name) { return decoder.decode(bytesOf(build.files[name])).includes('incbin') })) return { ok: true, object: object, log: got.log, reused: false }
  kept.set(key, { names: names, needs: needs, object: object, log: got.log })
  keptBytes += object.length
  for (const [old, entry] of kept) {
    if (keptBytes <= KEPT_MOST || old === key) break
    kept.delete(old)
    keptBytes -= entry.object.length
  }
  return { ok: true, object: object, log: got.log, reused: false }
}

async function make(build) {
  const began = performance.now()
  const hashes = {}
  await Promise.all(Object.keys(build.files).map(async function (name) { hashes[name] = await hashOf(build.files[name]) }))
  const names = await hashOf(Object.keys(build.files).sort().join('\n'))
  const files = tree(build.files)
  const objects = {}
  const steps = []
  let log = ''
  let failed = false
  let reused = 0
  for (const [i, unit] of build.units.entries()) {
    postMessage({ progress: 'Compiling ' + unit.file + (build.units.length > 1 ? ' (' + (i + 1) + ' of ' + build.units.length + ')' : '') + ' …' })
    const start = performance.now()
    const made = await compile(build, unit, files, hashes, names)
    log += made.log
    steps.push({ name: unit.file, ms: Math.round(performance.now() - start), reused: Boolean(made.reused) })
    if (made.reused) reused++
    if (made.ok) objects['gocoder-' + i + '.o'] = made.object
    else failed = true // the errors of the other files too
  }
  if (failed) return { failed: { kind: 'compile' }, log: log, steps: steps }
  postMessage({ progress: 'Linking …' })
  const start = performance.now()
  const linked = await tool([build.units.some(function (unit) { return unit.cpp }) ? 'clang++' : 'clang'].concat(Object.keys(objects), build.link, ['-o', 'gocoder.wasm']), objects)
  log += linked.log
  steps.push({ name: 'link', ms: Math.round(performance.now() - start), reused: false })
  if (!linked.ok) return { failed: { kind: 'link' }, log: log, steps: steps }
  return { wasm: linked.files['gocoder.wasm'].slice(), log: log, steps: steps, compiled: build.units.length - reused, reused: reused, ms: Math.round(performance.now() - began) }
}

self.onmessage = async function (event) {
  try {
    if (event.data.client) {
      await load(event.data.client, event.data.parts)
      return postMessage({ ready: true })
    }
    const made = await make(event.data.build)
    postMessage(made, made.wasm ? [made.wasm.buffer] : [])
  } catch (err) {
    postMessage({ failed: { kind: 'internal', message: String(err && err.message || err) }, log: '' })
  }
}
