// GoCoder builds GoCoder: gocoder.self in index.html, which web/llms.txt describes, and Run in the
// project "gocoder".
//
// The project has GoCoder's own source, which scripts/selfbuild.go puts on the site. A build shows
// the changed page at /preview/app/, in this browser only: preview/sw.js gives the files from a cache.
// When the Go files differ from those of the site, they are compiled first, by wasm/gobuild.js.
// The preview keeps its files in a database of its own (wasm/filestore.js).

const SELF = PROJECTS + '/gocoder'
const SELF_WAIT = 25000 // milliseconds that a call waits for a build when it does not say
const IN_PREVIEW = location.pathname.startsWith('/preview/')

// The build that runs, or the last one: { done, result, progress, onProgress }.
let selfBuild = null

if (IN_PREVIEW) document.title = 'Preview of GoCoder'

async function siteSource() {
  const response = await fetch('/self/source.json', { cache: 'no-cache' })
  if (!response.ok || !/json/.test(response.headers.get('Content-Type'))) {
    throw new ApiError('missing', 'this site does not have the source of GoCoder', 'scripts/build.sh puts it there.')
  }
  return response.json()
}

// selfBase returns the source that the project was made from, which changes are relative to.
async function selfBase() {
  const kept = await (await caches.open('gocoder-self')).match('/self/source.json')
  return kept ? kept.json() : siteSource()
}

// isSelf tells whether the folder is the project with GoCoder's source, or in it.
function isSelf(folder) {
  folder = trimSlashes(folder)
  return (folder === SELF || folder.startsWith(SELF + '/')) && fileStore.isApiFolder('/' + SELF) && easyfs.exists('/' + SELF + '/web/app/index.html')
}

function selfFiles() {
  fileStore.saveEditor() // the user may be changing one
  const files = {}
  projectFiles(SELF).forEach(function (name) { files[name] = easyfs.readTextFile('/' + SELF + '/' + name) })
  return files
}

function changedFrom(base, files) {
  return Array.from(new Set(Object.keys(base).concat(Object.keys(files)))).filter(function (name) { return base[name] !== files[name] }).sort()
}

// openSelf makes the project "gocoder", or leaves it as it is when it is there. With fresh it has
// the source of this site again, without the changes.
async function openSelf(fresh) {
  const there = easyfs.exists('/' + SELF)
  if (there && !isSelf(SELF)) {
    throw new ApiError('exists', '/' + SELF + ' is there already, and is not GoCoder\'s source', 'Rename or delete it first.')
  }
  if (there && !fresh) {
    const files = selfFiles()
    const changed = changedFrom(await selfBase(), files)
    const site = await siteSource()
    const result = { ok: true, error: null, project: 'gocoder', path: '/' + SELF, files: Object.keys(files), changed: changed }
    if (changedFrom(await selfBase(), site).length > 0) {
      result.hint = 'GoCoder has changed since this project was made. gocoder.self.open({ fresh: true }) takes the new source, and drops the changes in the project.'
    }
    return savedTo(result)
  }
  const source = await siteSource()
  if (there) {
    const old = projectFiles(SELF).filter(function (name) { return source[name] === undefined })
    fileStore.saveEditor()
    old.forEach(function (name) { removeFile(SELF, name) })
  } else {
    makeProject('gocoder')
  }
  writeProject(SELF, source)
  closeRemoved()
  await (await caches.open('gocoder-self')).put('/self/source.json', new Response(JSON.stringify(source), { headers: { 'Content-Type': 'application/json' } }))
  return savedTo({ ok: true, error: null, project: 'gocoder', path: '/' + SELF, files: Object.keys(source), changed: [] })
}

// GoCoder's Go files are those in the folder itself, without the tests.
function goFilesOf(files) {
  return Object.fromEntries(Object.entries(files).filter(function ([name]) { return /^[^/]+\.go$/.test(name) && !name.endsWith('_test.go') }))
}

async function hashOf(text) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return Array.from(digest.slice(0, 5), function (byte) { return byte.toString(16).padStart(2, '0') }).join('')
}

// scriptErrors finds the scripts that do not parse, which would leave the page without them.
function scriptErrors(files) {
  const AsyncFunction = (async function () {}).constructor
  const errors = []
  for (const [name, text] of Object.entries(files)) {
    if (!name.endsWith('.js')) continue
    try {
      new AsyncFunction(text)
    } catch (err) {
      errors.push({ file: name, line: null, column: null, message: String(err) })
    }
  }
  return errors
}

// goErrors makes a list of what the compiler printed, like the errors of gocoder.run.
function goErrors(text, files) {
  const errors = []
  for (const line of text.split('\n')) {
    const m = /^(?:\.\/|\/src\/)?([^\s:]+\.go):(\d+)(?::(\d+))?: (.*)$/.exec(line)
    if (m) {
      const source = (files[m[1]] || '').split('\n')[m[2] - 1]
      errors.push(Object.assign({ file: m[1], line: Number(m[2]), column: m[3] ? Number(m[3]) : null, message: m[4] }, source === undefined ? {} : { source: source }))
    } else if (line.startsWith('\t') && errors.length > 0) {
      errors[errors.length - 1].message += '\n' + line.trim()
    }
  }
  return errors
}

// compileSelf resolves to what gobuild.js answers.
function compileSelf(goFiles, onProgress) {
  const worker = new Worker(new URL('wasm/gobuild.js', location.href))
  return new Promise(function (resolve, reject) {
    worker.onmessage = function (event) {
      if (event.data.progress) onProgress(event.data.progress)
      else if (event.data.failed) reject(new ApiError('internal', event.data.failed, 'It can be too little memory: linking takes about 1 GB. Close other tabs, and try again.'))
      else resolve(event.data)
    }
    worker.onerror = function (event) { reject(new Error(event.message || 'the worker wasm/gobuild.js did not start')) }
    worker.postMessage({ goFiles: goFiles })
  }).finally(function () { worker.terminate() })
}

// previewReady resolves when /preview/ is served by preview/sw.js.
async function previewReady() {
  if (!navigator.serviceWorker) throw new ApiError('unsupported', 'this browser does not allow the preview here', 'It needs a service worker, which a private window may not have.')
  // A browser can have the API and still refuse to register: a private window, or the browser built
  // into an app, may not allow service workers. The build itself has worked by now, so say that.
  let registration
  try {
    registration = await navigator.serviceWorker.register('/preview/sw.js')
  } catch (err) {
    throw new ApiError('unsupported', 'GoCoder was built, but this browser does not allow the preview here: it refused the service worker (' + err.message + ')',
      'Open GoCoder in Chrome, Safari or Firefox, in a window that is not private, and build again to see the preview.')
  }
  const worker = registration.installing || registration.waiting
  if (!worker) return
  await new Promise(function (resolve, reject) {
    const check = function () {
      if (worker.state === 'activated') resolve()
      if (worker.state === 'redundant') reject(new Error('preview/sw.js did not start'))
    }
    worker.addEventListener('statechange', check)
    check()
  })
}

// isSiteProgram tells whether a compiled GoCoder is the same, byte for byte, as that of the site.
async function isSiteProgram(wasm) {
  const response = await fetch('/app/wasm/gocoder.wasm.gz', { cache: 'no-cache' })
  let own = new Uint8Array(await response.arrayBuffer())
  if (own[0] === 0x1f && own[1] === 0x8b) own = new Uint8Array(await new Response(new Blob([own]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
  return own.length === wasm.length && own.every(function (byte, i) { return byte === wasm[i] })
}

// buildSelf makes the preview. With compile it also compiles Go files that are those of the site, and
// then the result has same: whether that gives the same program as the site has.
async function buildSelf(onProgress, compile) {
  const began = performance.now()
  if (!isSelf(SELF)) throw new ApiError('missing', 'there is no project with the source of GoCoder', 'gocoder.self.open() makes it.')
  const files = selfFiles()
  const site = await siteSource()
  const result = { ok: false, error: null, changed: changedFrom(await selfBase(), files), compiled: false }
  const fail = function (kind, message, errors) {
    result.error = { kind: kind, message: message, errors: errors }
    result.ms = Math.round(performance.now() - began)
    return result
  }
  if (files['web/app/index.html'] === undefined) return fail('missing', 'web/app/index.html is not there', [])
  const broken = scriptErrors(files)
  if (broken.length > 0) return fail('script', broken[0].file + ': ' + broken[0].message, broken)

  const preview = await caches.open('gocoder-preview')
  const WASM = '/preview/app/wasm/gocoder.wasm.gz'
  const goFiles = goFilesOf(files)
  let wasm = null // the program, when it is a new one
  let keep = false // whether the one of the last build is still right
  const goChanged = changedFrom(goFilesOf(site), goFiles).length > 0
  if (goChanged || compile) {
    const key = await hashOf(JSON.stringify(goFiles) + await (await fetch('/self/build.json', { cache: 'no-cache' })).text())
    const last = await preview.match(WASM)
    keep = goChanged && Boolean(last) && last.headers.get('X-Source') === key
    if (!keep) {
      const made = await compileSelf(goFiles, onProgress)
      result.steps = made.steps
      if (!made.wasm) {
        const errors = goErrors(made.errors, goFiles)
        if (/could not import/.test(made.errors)) result.hint = 'Only the packages that GoCoder uses already can be imported here. Others need a build with scripts/build.sh.'
        return fail('compile', made.errors.trim(), errors)
      }
      if (!goChanged) result.same = await isSiteProgram(made.wasm)
      // Not packed: the page takes it as it is too, and this is faster.
      wasm = new Response(made.wasm, { headers: { 'Content-Type': 'application/octet-stream', 'X-Source': key } })
    }
    result.compiled = !keep
  }

  onProgress('making the preview')
  result.version = 'preview-' + await hashOf(JSON.stringify(files))
  for (const request of await preview.keys()) {
    if (!(keep && new URL(request.url).pathname === WASM)) await preview.delete(request)
  }
  if (wasm) await preview.put(WASM, wasm)
  const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', txt: 'text/plain', md: 'text/plain' }
  for (const [name, text] of Object.entries(files)) {
    const path = name.startsWith('web/') ? name.slice('web/'.length) : name.startsWith('scripts/') ? name.slice('scripts/'.length) : null
    if (path === null) continue
    const body = name === 'web/app/index.html' ? text.replace("const GOCODER_VERSION = 'not built'", "const GOCODER_VERSION = '" + result.version + "'") : text
    await preview.put('/preview/' + path, new Response(body, { headers: { 'Content-Type': (types[path.split('.').pop()] || 'text/plain') + '; charset=utf-8', 'Cache-Control': 'no-store' } }))
  }
  await previewReady()
  result.ok = true
  result.url = location.origin + '/preview/app/'
  result.hint = 'Open or reload url in this browser to try it. gocoder there is the changed one, with files of its own.'
  result.ms = Math.round(performance.now() - began)
  return result
}

// startSelfBuild starts a build, after the one that runs, if any.
function startSelfBuild(compile) {
  const before = selfBuild && !selfBuild.result ? selfBuild.done : Promise.resolve()
  const build = { began: performance.now(), result: null, progress: 'starting', onProgress: null }
  build.done = before.then(function () {
    return buildSelf(function (text) {
      build.progress = text
      if (build.onProgress) build.onProgress(text)
    }, compile)
  }).catch(failure).then(function (result) { return build.result = result })
  selfBuild = build
  return build
}

async function waitForSelf(build, ms) {
  if (ms === undefined) ms = SELF_WAIT
  if (!(Number.isFinite(ms) && ms >= 0)) throw new TypeError('gocoder.self: wait is a number of milliseconds')
  await Promise.race([build.done, new Promise(function (resolve) { setTimeout(resolve, ms) })])
  return build.result || { ok: false, running: true, step: build.progress, ms: Math.round(performance.now() - build.began), hint: 'It is not ready yet: call gocoder.self.wait() until running is not there.' }
}

// selfApi makes gocoder.self.
function selfApi() {
  const api = function (fn) {
    return async function (options) {
      await engineFirstReady
      try {
        return await fn(options)
      } catch (err) {
        return failure(err)
      }
    }
  }
  return {
    open: api(function (options) { return openSelf(Boolean(options && options.fresh)) }),
    build: api(function (options) { return waitForSelf(startSelfBuild(Boolean(options && options.compile)), options && options.wait) }),
    wait: api(function (ms) {
      if (!selfBuild) throw new ApiError('missing', 'there was no build', 'gocoder.self.build() starts one.')
      return waitForSelf(selfBuild, ms)
    }),
  }
}

// runSelf is what Run does in the project "gocoder": it builds GoCoder, and links to the preview.
async function runSelf() {
  const output = document.querySelector('#output')
  const status = document.querySelector('#status')
  const button = document.querySelector('#runButton')
  const line = function (text, color) {
    const div = document.createElement('div')
    div.style.flexBasis = '100%'
    if (color) div.style.color = color
    div.textContent = text
    output.appendChild(div)
    return div
  }
  output.textContent = ''
  status.textContent = ''
  button.disabled = true
  try {
    const unchanged = changedFrom(await selfBase(), selfFiles()).length === 0
    const build = startSelfBuild(unchanged) // without a change, show that it can
    build.onProgress = function (text) { line('GoCoder builds GoCoder: ' + text + ' ...') }
    const result = await build.done
    if (!result.ok) {
      line(result.error.message, 'brown')
      if (result.hint) line(result.hint)
      return
    }
    if (result.steps) line(result.steps.map(function (step) { return step.name + ' ' + (step.ms / 1000).toFixed(1) + ' s' }).join(', '))
    if (result.same) line('GoCoder has compiled GoCoder. It is the same, byte for byte, as the one that you are using.')
    else line(result.changed.length === 0 ? 'Nothing is changed.' : 'Changed: ' + result.changed.join(', '))
    const link = document.createElement('a')
    link.href = result.url
    link.target = 'gocoder-preview'
    link.textContent = 'Open the GoCoder that you built'
    line('').appendChild(link)
    status.textContent = Math.round(result.ms / 100) / 10 + 's'
  } finally {
    button.disabled = false
  }
}

// showSelf is the example "Build GoCoder in GoCoder".
async function showSelf() {
  const output = document.querySelector('#output')
  try {
    await openSelf(false)
    showFiles()
    pathOpen(SELF + '/gocoder_wasm.go')
    output.textContent = 'This is the source of GoCoder. Change it, and Run compiles it here, in your browser, and shows the GoCoder that comes out. The first time it gets the compiler, about 60 MB.'
  } catch (err) {
    output.textContent = err.message + (err.hint ? '. ' + err.hint : '')
  }
}
