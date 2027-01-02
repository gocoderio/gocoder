// GoCoder builds GoCoder: gocoder.self in index.html, which web/llms.txt describes, and Run in the
// project "gocoder".
//
// The project has GoCoder's own source, which scripts/selfbuild.go puts on the site. A build shows
// the changed page at /preview/app/, in this browser only: preview/sw.js gives the files from a cache,
// or, in a browser that does not run it, preview/app/index.html writes the page from that cache.
// When the Go files differ from those of the site, they are compiled first, by wasm/gobuild.js.
// The preview keeps its files in a database of its own (wasm/filestore.js).

const SELF = PROJECTS + '/gocoder'
const SELF_WAIT = 25000 // milliseconds that a call waits for a build when it does not say
const IN_PREVIEW = location.pathname.startsWith('/preview/')

// The build that runs, or the last one: { done, result, progress, onProgress }.
let selfBuild = null
let selfJob = null // the last long call that was given a wait: see selfLater

if (IN_PREVIEW) document.title = 'Preview of GoCoder'

async function siteSource() {
  const response = await fetch('/self/source.json', { cache: 'no-cache' })
  if (!response.ok || !/json/.test(response.headers.get('Content-Type'))) {
    throw new ApiError('missing', 'this site does not have the source of GoCoder', 'scripts/build.sh puts it there.')
  }
  return response.json()
}

// rules: start
// selfBase returns the source that the project was made from, which changes are relative to.
async function selfBase() {
  if (typeof pushingBase !== 'undefined' && pushingBase) return { ...pushingBase }
  const kept = await (await caches.open('gocoder-self')).match('/self/source.json')
  const site = await siteSource()
  if (!kept) return site
  const base = await kept.json()
  // While this site is the one of when base was kept, base can be newer, with commits that are not
  // deployed: then a file that is as on the site can be one whose commit the person undoes.
  if (kept.headers.get('X-Site') === await hashOf(JSON.stringify(site))) return base
  // The site was deployed since. A file that is as GoCoder has it now is no change, also when the project
  // was made from an older GoCoder: it was committed another way, such as with gocoder.repo.commit.
  let files = {}
  try { files = selfFiles() } catch (err) {}
  for (const name of new Set(Object.keys(site).concat(Object.keys(base)))) {
    if (files[name] === site[name]) {
      if (site[name] === undefined) delete base[name]
      else base[name] = site[name]
    }
  }
  return base
}

// keepSelfBase keeps source as what changes are counted from, with which site this was on.
async function keepSelfBase(source, revision) {
  const site = await hashOf(JSON.stringify(await siteSource()))
  await (await caches.open('gocoder-self')).put('/self/source.json', new Response(JSON.stringify(source), { headers: { 'Content-Type': 'application/json', 'X-Site': site, 'X-Revision': revision || '' } }))
}

// isSelf tells whether the folder is the project with GoCoder's source, or in it.
function isSelf(folder) {
  folder = trimSlashes(folder)
  return (folder === SELF || folder.startsWith(SELF + '/')) && fileStore.isApiFolder('/' + SELF) && easyfs.exists('/' + SELF + '/web/app/index.html')
}

// selfFiles gives the files of the project, without .gocoder/, such as the person's own rules: they are
// not GoCoder's source, and must not be committed to it.
function selfFiles() {
  fileStore.saveEditor() // the user may be changing one
  const files = {}
  projectFiles(SELF).forEach(function (name) { if (!name.startsWith('.gocoder/')) files[name] = easyfs.readTextFile('/' + SELF + '/' + name) })
  return files
}

function changedFrom(base, files) {
  return Array.from(new Set(Object.keys(base).concat(Object.keys(files)))).filter(function (name) { return base[name] !== files[name] }).sort()
}

// versionOf is the version of changes, a list of [file, before, after]: a whole hash, as an approval counts on it.
async function versionOf(changes) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(changes)))
  return Array.from(new Uint8Array(digest), function (byte) { return byte.toString(16).padStart(2, '0') }).join('')
}

// selfVersion is the version of the changes from base to files: another one when any file changes.
function selfVersion(base, files) {
  return versionOf(changedFrom(base, files).map(function (file) {
    return [file, base[file] === undefined ? null : base[file], files[file] === undefined ? null : files[file]]
  }))
}

// rules: end
// putSelf writes files of the project "gocoder" and removes others, for the page itself: Get latest and Discard.
// They put in what is on GitHub, or was there before, so they need no round with an approved plan (planGate).
function putSelf(write, remove) {
  if (Object.keys(write).length) writeProject(SELF, write)
  if (remove.length === 0) return
  fileStore.saveEditor() // now, or it would make a file again
  remove.forEach(function (file) { removeFile(SELF, file) })
  fileStore.changed()
  closeRemoved()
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
    const old = projectFiles(SELF).filter(function (name) { return source[name] === undefined && !name.startsWith('.gocoder/') })
    fileStore.saveEditor()
    old.forEach(function (name) { removeFile(SELF, name) })
  } else {
    makeProject('gocoder')
  }
  writeProject(SELF, source)
  closeRemoved()
  await keepSelfBase(source)
  return savedTo({ ok: true, error: null, project: 'gocoder', path: '/' + SELF, files: Object.keys(source), changed: [] })
}

// GoCoder's Go files are those in the folder itself, without the tests.
function goFilesOf(files) {
  return Object.fromEntries(Object.entries(files).filter(function ([name]) { return /^[^/]+\.go$/.test(name) && !name.endsWith('_test.go') }))
}

// isBrowserGo tells whether a Go file is one for the browser, and not for other systems, as
// gocoder_native.go is, by its build line.
function isBrowserGo(text) {
  return !/^\/\/go:build .*(!wasm|!js|ignore)/m.test(text.split('\n').slice(0, 5).join('\n'))
}

async function hashOf(text) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
  return Array.from(digest.slice(0, 5), function (byte) { return byte.toString(16).padStart(2, '0') }).join('')
}

// scriptErrors finds the scripts that do not parse, which would leave the page without them.
async function scriptErrors(files) {
  const AsyncFunction = (async function () {}).constructor
  const errors = []
  for (const [name, text] of Object.entries(files)) {
    if (!name.endsWith('.js')) continue
    try {
      if (name === 'commit/worker.js' || name === 'commit/relay.js') {
        const compiler = await loadEsbuild()
        await compiler.transform(text, {loader:'js',format:'esm',sourcefile:name})
      } else new AsyncFunction(text)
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

// previewReady resolves when /preview/ can show the build: with preview/sw.js where the browser runs
// it. Some do not allow service workers, such as a private window or the browser built into an app,
// even when they have the API. There preview/app/index.html shows the build instead.
async function previewReady() {
  if (!navigator.serviceWorker) return
  let registration
  try {
    registration = await navigator.serviceWorker.register('/preview/sw.js')
  } catch (err) {
    return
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

function verifyBuild(diff, version, commit) {
  if (!diff.ok || diff.truncated || !version || diff.version !== version || !commit || diff.commit !== commit || diff.repo !== 'gocoderio/gocoder') {
    throw new ApiError('changed', 'Cannot verify this GoCoder build. Check the revision and complete diff.')
  }
}
async function checkoutSource({ project, version: expected, commit, go }) {
  const diff = await gocoder.repo.diff(project, { max: 2000000 })
  const checkout = await repoChanges(project)
  const version = await repoVersion(checkout)
  verifyBuild(diff, expected, commit)
  verifyBuild(diff, version, checkout.meta.commit)
  const assets = {}
  const changed = new Set([...checkout.changed, ...checkout.added])
  const files = {}
  for (const [file, sha] of Object.entries(checkout.now)) {
    if (!/^(web\/app\/|web\/llms\.txt$|scripts\/check-projects\.js$|[^/]+\.go$|commit\/(worker\.js|relay\.js|page\.html|contributions\/worker\.mjs)$)/.test(file)) continue
    const bytes = easyfs.readFile('/' + checkout.dir + '/' + file).slice()
    if (await blobSha(bytes) !== sha) throw new ApiError('changed', file + ' changed during the build')
    if (/\.(html|go|js|mjs|css|txt)$/.test(file)) {
      const source = textOf(bytes)
      if (typeof source !== 'string') throw new Error('Cannot read build source ' + file)
      files[file] = source
    } else if (changed.has(file)) assets[file] = bytes
  }
  const outside = Object.keys(checkout.now).filter(path =>
    !(go && /^[^/]+_test\.go$/.test(path)) && !/^web\/app\/js\/[^/]+\.test\.js$/.test(path) &&
    /(?:_test\.go|\.(?:test|spec)\.[cm]?[jt]sx?)$/.test(path)).sort()
  return { files, diff, outside, assets, deleted: checkout.deleted }
}

// Record deletions explicitly so the preview cannot fall back to deployed bytes.
async function previewAssets(cache, { assets = {}, deleted = [] }) {
  const types = { png: 'image/png', gif: 'image/gif', jpg: 'image/jpeg', jpeg: 'image/jpeg', ico: 'image/x-icon', webp: 'image/webp', svg: 'image/svg+xml', woff: 'font/woff', woff2: 'font/woff2', json: 'application/json', wasm: 'application/wasm', md: 'text/plain' }
  for (const [file, bytes] of Object.entries(assets)) {
    const type = types[file.split('.').pop().toLowerCase()] || 'application/octet-stream'
    await cache.put('/preview/' + file.slice(4), new Response(bytes, { headers: { 'Content-Type': type } }))
  }
  for (const file of deleted) {
    if (file.startsWith('web/app/') || file === 'web/llms.txt' || file === 'scripts/check-projects.js') {
      await cache.put('/preview/' + file.slice(file.indexOf('/') + 1), new Response('Deleted in checkout', { status: 404 }))
    }
  }
}

// buildSelf makes the preview. With compile it also compiles Go files that are those of the site, and
// then the result has same: whether that gives the same program as the site has.
async function buildSelf(onProgress, compile, build) {
  const began = performance.now()
  if (!build && !isSelf(SELF)) throw new ApiError('missing', 'there is no project with the source of GoCoder', 'gocoder.self.open() makes it.')
  const files = build ? build.files : selfFiles()
  const site = await siteSource()
  const result = { ok: false, error: null, changed: build ? build.diff.files.map(f => f.file) : changedFrom(await selfBase(), files), compiled: false }
  const fail = function (kind, message, errors) {
    result.error = { kind: kind, message: message, errors: errors }
    result.ms = Math.round(performance.now() - began)
    return result
  }
  if (files['web/app/index.html'] === undefined) return fail('missing', 'web/app/index.html is not there', [])
  const broken = await scriptErrors(files)
  if (broken.length > 0) return fail('script', broken[0].file + ': ' + broken[0].message, broken)

  const WASM = '/preview/app/wasm/gocoder.wasm.gz'
  const goFiles = build ? Object.fromEntries(Object.entries(goFilesOf(files)).filter(([, text]) => isBrowserGo(text))) : goFilesOf(files)
  let wasm = null // the program, when it is a new one
  let keep = false // whether the one of the last build is still right
  const goChanged = changedFrom(goFilesOf(site), goFiles).length > 0
  if (goChanged || compile) {
    const key = await hashOf(JSON.stringify(goFiles) + await (await fetch('/self/build.json', { cache: 'no-cache' })).text())
    const last = await (await caches.open('gocoder-preview')).match(WASM)
    keep = goChanged && Boolean(last) && last.headers.get('X-Source') === key
    if (keep) wasm = last
    else {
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
  // Reuse the original cache name. A previous run can clean its own handle
  // without deleting entries in the replacement cache.
  result.version = 'preview-' + (build ? crypto.randomUUID() : await hashOf(JSON.stringify(files)))
  await caches.delete('gocoder-preview')
  const preview = await caches.open('gocoder-preview')
  if (build) build.preview = { cache: preview, version: result.version }
  if (wasm) await preview.put(WASM, wasm)
  // What it was built from: the bar of a build with the person's files tells from it whether it is deployed.
  const headers = { 'Content-Type': 'application/json' }
  if (build) headers['X-Checkout'] = result.version
  await preview.put('/preview/source.json', new Response(JSON.stringify(files), { headers }))
  await preview.put('/preview/site.json', new Response(JSON.stringify(site), { headers: { 'Content-Type': 'application/json' } })) // see compareSite
  const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', txt: 'text/plain', md: 'text/plain' }
  for (const [name, text] of Object.entries(files)) {
    const path = name.startsWith('web/') ? name.slice('web/'.length) : name.startsWith('scripts/') ? name.slice('scripts/'.length) : null
    if (path === null) continue
    const body = name === 'web/app/index.html' ? text.replace("const GOCODER_VERSION = 'not built'", "const GOCODER_VERSION = '" + result.version + "'") : text
    await preview.put('/preview/' + path, new Response(body, { headers: { 'Content-Type': (types[path.split('.').pop()] || 'text/plain') + '; charset=utf-8', 'Cache-Control': 'no-store' } }))
  }
  if (build) await previewAssets(preview, build)
  await previewReady()
  result.ok = true
  result.url = location.origin + '/preview/app/'
  result.hint = 'Open or reload url in this browser to try it. gocoder there is the changed one, with files of its own.'
  result.ms = Math.round(performance.now() - began)
  return result
}

// startSelfBuild starts a build, after the one that runs, if any.
function startSelfBuild(compile, checkout) {
  const before = selfBuild && !selfBuild.result ? selfBuild.done : Promise.resolve()
  const build = { began: performance.now(), result: null, progress: 'starting', onProgress: null }
  build.done = before.then(function () {
    return buildSelf(function (text) {
      build.progress = text
      if (build.onProgress) build.onProgress(text)
    }, compile, checkout)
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

// A long call, such as try, jsTest and goTest, does not have to be waited for in one go, which a page
// that an agent drives cannot always do: with the option wait it resolves after that many milliseconds
// with running: true, goes on, and gocoder.self.wait() gives its result, as for a build.
function startSelfJob(name, promise) {
  const job = { name: name, began: performance.now(), ended: null, result: null }
  job.done = Promise.resolve(promise).catch(failure).then(function (result) {
    job.ended = performance.now()
    if (typeof window.agentCallEnded === 'function') window.agentCallEnded('self.' + name, result) // js/agentview.js
    return job.result = result
  })
  selfJob = job
  return job
}

async function waitForSelfJob(job, ms) {
  if (ms === undefined) ms = SELF_WAIT
  if (!(Number.isFinite(ms) && ms >= 0)) throw new TypeError('gocoder.self: wait is a number of milliseconds')
  await Promise.race([job.done, new Promise(function (resolve) { setTimeout(resolve, ms) })])
  return job.result || { ok: false, running: true, step: job.name, ms: Math.round(performance.now() - job.began), hint: 'It is not ready yet: call gocoder.self.wait() until running is not there.' }
}

// selfLater makes fn, a long call, take the option wait. Without it the call is as it was.
function selfLater(name, fn) {
  return function (options) {
    if (!options || options.wait === undefined) return fn(options)
    if (!(Number.isFinite(options.wait) && options.wait >= 0)) throw new TypeError('gocoder.self.' + name + ': wait is a number of milliseconds')
    return waitForSelfJob(startSelfJob(name, new Promise(function (resolve) { resolve(fn(options)) })), options.wait)
  }
}

// selfWaitsFor tells what gocoder.self.wait() waits for: the last job, whose builds are part of it,
// unless a build was started after that job ended.
function selfWaitsFor(job, build) {
  if (!job) return build || null
  if (!build || job.ended === null || build.began <= job.ended) return job
  return build
}

// selfApi makes gocoder.self.
function selfApi() {
  const api = function (fn) {
    return async function (options) {
      await engineFirstReady
      try {
        notInPreview()
        return await fn(options)
      } catch (err) {
        return failure(err)
      }
    }
  }
  return {
    touched: api(touchedSelf),
    open: api(function (options) { return openSelf(Boolean(options && options.fresh)) }),
    build: api(function (options) { return waitForSelf(startSelfBuild(Boolean(options && options.compile)), options && options.wait) }),
    wait: api(function (ms) {
      const last = selfWaitsFor(selfJob, selfBuild)
      if (!last) throw new ApiError('missing', 'there was no build', 'gocoder.self.build() starts one.')
      return last === selfBuild ? waitForSelf(selfBuild, ms) : waitForSelfJob(last, ms)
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

// notInPreview stops a call of gocoder.self in the preview: it keeps a copy of the files of its own,
// which is not the project that is changed and committed.
function notInPreview() {
  if (IN_PREVIEW && !globalThis.gocoderUsesRealFiles) {
    throw new ApiError('preview', 'this is the preview of GoCoder, whose files are a copy of their own',
      'Call gocoder.self in GoCoder itself, at /app/. gocoder.self.try checks the preview from there.')
  }
}

// Test pages and their descendants must not provide tools to the editor tab.
function previewFrame() {
  const frame = document.createElement('iframe')
  frame.allow = "tools 'none'"
  return frame
}

// openPreview resolves to a frame of this page with the preview in it, once its gocoder is there.
function previewChanged() {
  return new ApiError('preview_changed', 'Another build replaced the preview. Retry the checks.')
}
function openPreview(ms, expected) {
  return new Promise(function (resolve, reject) {
    const frame = previewFrame()
    frame.src = '/preview/app/?' + Date.now()
    frame.title = 'the preview that gocoder.self.try checks'
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    // In the window, though not seen: the browser gives a frame that is out of it, and the frames in it,
    // their timers only once a second, and does not draw them, which made checks and tests slow.
    frame.style.cssText = 'position: fixed; left: 0; top: 0; width: 1024px; height: 768px; border: 0; opacity: 0; pointer-events: none; z-index: -1'
    document.body.appendChild(frame)
    const began = Date.now()
    const poll = setInterval(function () {
      let api = null
      // Not before the page is all there: js/agentview.js puts itself around the calls once it is.
      try { api = frame.contentDocument.readyState === 'complete' && frame.contentWindow.gocoder } catch (err) {}
      if (expected && api?.version && api.version !== expected) {
        clearInterval(poll)
        frame.remove()
        reject(previewChanged())
      } else if (api && String(api.version).startsWith('preview-')) {
        clearInterval(poll)
        resolve(frame)
      } else if (Date.now() - began > ms) {
        clearInterval(poll)
        frame.remove()
        reject(new ApiError('preview', 'the preview did not start in ' + ms / 1000 + ' seconds'))
      }
    }, 100)
  })
}

// sameFiles makes the folder toDir of the files to the same as fromDir is in from, both an easyfs, such
// as this page's and the preview's: it writes only the files that differ, and removes those that are
// not in from. It returns { files, copied, removed }, so that a large project is copied once.
function sameFiles(from, fromDir, to, toDir) {
  const list = function (fs, dir) {
    const found = []
    const look = function (folder) {
      for (const name of fs.readdir(folder)) {
        if (fs.stat(folder + '/' + name).isDirectory) look(folder + '/' + name)
        else if (!name.startsWith('zz_gocoder_')) found.push((folder + '/' + name).slice(dir.length)) // GoCoder's own, while a program loads
      }
    }
    if (fs.exists(dir)) look(dir)
    return found
  }
  const names = list(from, fromDir)
  const wanted = new Set(names)
  const result = { files: names.length, copied: 0, removed: 0 }
  for (const name of list(to, toDir)) {
    if (wanted.has(name)) continue
    to.remove(toDir + name)
    result.removed++
  }
  for (const name of names) {
    const data = from.readFile(fromDir + name)
    const there = to.exists(toDir + name) ? to.stat(toDir + name) : null
    if (there && !there.isDirectory && there.size === data.length) {
      const has = to.readFile(toDir + name)
      let same = true
      for (let i = 0; same && i < data.length; i++) same = data[i] === has[i]
      if (same) continue
    }
    if (there && there.isDirectory) to.remove(toDir + name) // a folder where the file is to be
    to.writeFile(toDir + name, data)
    result.copied++
  }
  if (!to.exists(toDir)) to.mkdir(toDir)
  return result
}

function selfCheckResult(value, requireOk) {
  const saved = value === undefined ? null : JSON.parse(JSON.stringify(value))
  if (requireOk === true && (!saved || typeof saved !== 'object' || Array.isArray(saved) || saved.ok !== true)) {
    return { ok: false, value: saved, error: { kind: 'check', message: 'requireOk needs the check to return an object with ok: true. See check.value.' } }
  }
  return { ok: true, value: saved }
}

// trySelf is one round of changing GoCoder, in one call: options.edits change its source as
// gocoder.projects.edit does, a build makes the preview, options.check runs in that preview, in a
// frame of this page, and the result has the diff to review and how long each step took. check is a
// function, or the text of the body of an async function, that gets the preview's gocoder; what it
// returns is in check.value, and what it throws makes the round fail.
async function trySelf(options) {
  options = options || {}
  notInPreview()
  if (options.requireOk === true && options.check === undefined) throw new TypeError('gocoder.self.try: requireOk needs a check')
  if (options.check !== undefined && typeof options.check !== 'function' && typeof options.check !== 'string') {
    throw new TypeError('gocoder.self.try: check is a function, such as async function (gocoder) { ... }, or the text of its body')
  }
  if (options.project !== undefined && options.check === undefined) throw new TypeError('gocoder.self.try: project gives a project to check, so it needs check')
  const projectDir = options.project === undefined ? null : '/' + ownProject(options.project)
  const began = performance.now()
  const timing = {}
  let lap = performance.now()
  const step = function (name) {
    timing[name] = Math.round(performance.now() - lap)
    lap = performance.now()
  }
  const result = { ok: false, error: null, timing: timing }
  const end = function (error) {
    result.error = error || null
    result.ok = !error
    timing.total = Math.round(performance.now() - began)
    return result
  }
  if (options.files !== undefined) {
    const written = await gocoder.projects.write('gocoder', options.files)
    step('write')
    if (!written.ok) return end(written.error)
  }
  if (options.patch !== undefined) {
    const patched = await gocoder.projects.patch('gocoder', options.patch)
    step('patch')
    if (!patched.ok) return end(patched.error)
    result.patched = patched.patched
  }
  if (options.edits !== undefined) {
    const edited = await gocoder.projects.edit('gocoder', options.edits)
    step('edit')
    if (!edited.ok) return end(edited.error)
    result.edited = edited.edited
  }
  const built = await gocoder.self.build({ wait: 300000 })
  step('build')
  result.build = { ok: built.ok, compiled: built.compiled, version: built.version, steps: built.steps, error: built.error }
  if (built.running) return end({ kind: 'timeout', message: 'the build is still going: gocoder.self.wait() waits for it' })
  if (!built.ok) return end(built.error)
  if (options.check !== undefined) {
    const frame = await openPreview(60000)
    step('preview')
    try {
      if (projectDir) {
        // The preview keeps its files, so the project is copied whole only the first time.
        await frame.contentWindow.gocoder.ready
        const theirs = frame.contentWindow.eval('({ easyfs: easyfs, fileStore: fileStore })')
        result.project = Object.assign({ name: options.project }, sameFiles(easyfs, projectDir, theirs.easyfs, projectDir))
        theirs.fileStore.addApiFolder(projectDir)
        await theirs.fileStore.save()
        step('project')
      }
      const source = typeof options.check === 'function' ? options.check.toString() : 'async function (gocoder) {\n' + options.check + '\n}'
      const value = await frame.contentWindow.eval('(' + source + ')')(frame.contentWindow.gocoder)
      result.check = selfCheckResult(value, options.requireOk)
    } catch (err) {
      result.check = { ok: false, error: { kind: 'check', message: String(err && err.message || err) } }
    } finally {
      frame.remove()
    }
    step('check')
  }
  if (options.goTest) {
    const tested = await goTestSelf({ run: typeof options.goTest === 'string' ? options.goTest : undefined })
    step('goTest')
    result.goTest = { ok: tested.ok, passed: (tested.tests || []).filter(function (t) { return t.result === 'pass' }).length,
      failed: (tested.tests || []).filter(function (t) { return t.result === 'fail' }).map(function (t) { return { name: t.name, output: t.output } }),
      skipped: tested.skipped, error: tested.error, timing: tested.timing }
  }
  if (options.jsTest) {
    const tested = await jsTestSelf({ build: false, run: typeof options.jsTest === 'string' ? options.jsTest : undefined })
    step('jsTest')
    result.jsTest = { ok: tested.ok, passed: tested.passed, failed: tested.failed, slowest: tested.slowest, error: tested.error, timing: tested.timing }
  }
  const diff = await diffSelf({ show: options.show === true, max: options.max })
  result.diff = { files: diff.files, truncated: diff.truncated }
  if (options.diff === true) result.diff.diff = diff.diff
  if (diff.shown) result.diff.shown = true
  step('diff')
  return end(result.check && !result.check.ok ? result.check.error : result.goTest && !result.goTest.ok ? result.goTest.error : result.jsTest && !result.jsTest.ok ? result.jsTest.error : null)
}

// touchedSelf asks the code what the changes to GoCoder touch: { functions, tests, loose, more }, as reach in
// js/tscode.worker.js tells it. It knows JavaScript only.
async function touchedSelf() {
  if (!isSelf(SELF)) throw new ApiError('missing', 'there is no project with the source of GoCoder', 'gocoder.self.open() makes it.')
  const got = await gocoder.self.diff({ max: 2000000 })
  if (!got.ok) return got
  if (got.truncated) throw new ApiError('input', 'the changes are too long')
  return Object.assign({ ok: true, error: null }, await tsCode.uses(SELF, { changed: changedLines(got.diff) }))
}
// changedLines gives from a diff the lines of each script that are new, and those where some are gone.
function changedLines(diff) {
  const changed = {}
  let file = ''
  let line = 0
  let head = true // the lines between two files
  diff.split('\n').forEach(function (text) {
    const at = /^@@ -\S+ \+(\d+)/.exec(text)
    if (/^--- (a\/|\/dev\/null)/.test(text)) head = true
    if (head && text.startsWith('+++ ')) file = text.startsWith('+++ b/') ? text.slice(6) : ''
    if (at) {
      head = false
      line = Number(at[1])
    } else if (!head && file && /\.(js|html)$/.test(file)) {
      if (text[0] === '+' || text[0] === '-') (changed[file] = changed[file] || []).push(line)
      if (text[0] !== '-') line++
    }
  })
  return changed
}

// testsNow is how far the tests of GoCoder are, and testsSay says it, for the person (js/reviewer.js).
let testsNow = null // { what: 'page' or 'Go', done, total }
function testsSay() {
  if (!testsNow) return ''
  if (testsNow.what === 'Go') return 'the page tests are done, and now the Go tests run, which takes about half a minute'
  return testsNow.total ? testsNow.done + ' of ' + testsNow.total + ' page tests are done' : 'the page tests start'
}

// jsTestSelf runs GoCoder's JavaScript tests: the files web/app/js/*.test.js of the project "gocoder".
// They run in a preview of a build of the project, in a frame, where they see the page's own functions.
// Each file calls test(name, function (t) { ... }), which may be async, with t.equal, t.deepEqual, t.ok,
// t.match and t.throws. options.run, a regular expression, picks the tests by name. options.build
// false uses the last build, as self.try does after its own.
function fixedTestWait(diff) {
  let file = '', hunk = false
  for (const line of diff.split('\n')) {
    if (line.startsWith('--- ')) hunk = false
    if (!hunk && line.startsWith('+++ ')) file = line.slice(4).replace(/^b\//, '')
    if (line.startsWith('@@ ')) hunk = true
    if (!hunk || !file.endsWith('.test.js') || !line.startsWith('+')) continue
    if (/\bt\s*\.\s*wait\s*\(\s*(?!0\s*\))[^\s)]|\b(?:sleep|delay)\s*\(\s*[1-9]|\bsetTimeout\s*\(\s*\w+\s*,\s*[1-9]/.test(line)) return file
  }
  return ''
}

function pageTestGroups(names, parallel) {
  // Agent view uses the webpage fixtures.
  // Keep the compiler fixtures together after protocol exploration so the third preview stays useful.
  const web = [], model = [], other = []
  for (const file of names) {
    if (parallel && /\/(reviewproto|tscode|tstest|wails)\.test\.js$/.test(file)) model.push(file)
    else if (parallel && /\/(webpage|agentview)\.test\.js$/.test(file)) web.push(file)
    else other.push(file)
  }
  return [web, model, other].filter(group => group.length)
}

async function finishPageTest(undo, start, clock) {
  for (const fn of undo.splice(0).reverse()) {
    try { await fn() } catch (err) {}
  }
  return Math.round(clock.now() - start)
}

// The caller can share one console row across parallel suites. Display errors never change results.
async function visibleTests(suite, options, run) {
  let finish
  if (!options?.onTestProgress) try { finish = roundTestOutput(suite) } catch {}
  function show(detail) {
    try { (options?.onTestProgress || finish?.progress)?.(suite, detail) } catch {}
  }
  let result, error
  try {
    show(suite === 'Go' ? 'Reading local tests' : 'Preparing preview')
    result = await run(options, show)
    return result
  } catch (err) {
    error = err.message
    throw err
  } finally {
    try {
      const count = state => result?.tests?.filter(t => t.result === state).length || 0
      const failed = result?.failed?.length || count('fail')
      show(result?.ok ? 'Finished' : 'Failed')
      finish?.(result && { ok: result.ok, page: result.passed, go: count('pass'), skipped: result.skipped?.length, problems: [result.error?.message].filter(Boolean) }, failed, error)
    } catch {}
  }
}
function jsTestSelf(options) { return visibleTests('Browser', options, runBrowserChecks) }
async function checkoutStillCurrent(version) {
  const cache = await caches.open('gocoder-preview')
  const source = await cache.match('/preview/source.json')
  if (source?.headers.get('X-Checkout') !== version) throw previewChanged()
}

async function clearCheckout(build) {
  if (!build.preview) return
  const { cache, version } = build.preview
  const source = await cache.match('/preview/source.json')
  if (source && source.headers.get('X-Checkout') !== version) return
  await Promise.all((await cache.keys()).map(key => cache.delete(key)))
}

async function runBrowserChecks(options, showProgress, build) {
  if (!build) return checkPages(options, showProgress)
  try {
    return await checkPages(options, showProgress, build)
  } finally {
    // A timed-out build may still be publishing files.
    if (build.job && !build.job.result) build.job.done.then(() => clearCheckout(build)).catch(console.error)
    else await clearCheckout(build)
  }
}
async function checkPages(options, showProgress, build) {
  options = options || {}
  notInPreview()
  if (!build && !isSelf(SELF)) throw new ApiError('missing', 'there is no project with the source of GoCoder', 'gocoder.self.open() makes it.')
  const began = performance.now()
  const timing = {}
  const files = build ? build.files : selfFiles()
  const patch = build ? build.diff : await diffSelf({ max: 2000000 })
  const sleepFile = fixedTestWait(patch.diff || '')
  if (sleepFile) throw new ApiError('test', sleepFile + ' adds a fixed wait. Use a controlled clock or wait for an event.')
  const progress = testsNow = { what: 'page', done: 0, total: 0 }
  const names = Object.keys(files).filter(function (f) { return /^web\/app\/js\/[^/]+\.test\.js$/.test(f) }).sort()
  if (names.length === 0) throw new ApiError('missing', 'there are no JavaScript tests', 'They are files web/app/js/name.test.js in the project "gocoder": see jsTestSelf in web/app/js/self.js.')
  const run = options.run === undefined ? null : new RegExp(options.run)
  if (build || options.build !== false) {
    const job = startSelfBuild(false, build)
    if (build) build.job = job
    const built = await waitForSelf(job, 300000)
    if (!built.ok) return built
    timing.build = Math.round(performance.now() - began)
  }
  let lap = performance.now()
  const results = []
  const parallel = options.parallel !== false && !run && !options.only && names.some(f => f.endsWith('/webpage.test.js'))
  let missing = [] // names of tests that there are not
  // where finds the line of file in a stack, as the frame names a test file by its sourceURL.
  const where = function (err, file) {
    const m = new RegExp(file.replace(/[.]/g, '\\.') + ':(\\d+)').exec(String(err && err.stack || ''))
    return m ? Number(m[1]) : null
  }
  const failure = function (err, file) {
    return { message: String(err && err.message || err), file: file, line: where(err, file) }
  }
  // Each page has its own DOM, test stubs, undo stack and storage. Keep each file together.
  async function lane(group) {
  const frame = await openPreview(60000, build?.preview.version)
  if (timing.preview === undefined) {
    timing.preview = Math.round(performance.now() - lap)
    lap = performance.now()
  }
  try {
    const win = frame.contentWindow
    // The preview shares the storage of this site with the person's tab. The tests get a copy of it,
    // so that what they keep, such as a round, is not the person's, and goes with the frame.
    const kept = new Map()
    for (let i = 0; i < win.localStorage.length; i++) kept.set(win.localStorage.key(i), win.localStorage.getItem(win.localStorage.key(i)))
    // The session storage is of the tab, so the frame shares it with this page: the tests get one of their
    // own, empty, so that what their pages keep (js/webpage.js) is not put with the person's.
    const session = new Map()
    Object.defineProperty(win, 'sessionStorage', { configurable: true, value: {
      getItem: function (key) { return session.has(String(key)) ? session.get(String(key)) : null },
      setItem: function (key, value) { session.set(String(key), String(value)) },
      removeItem: function (key) { session.delete(String(key)) },
      clear: function () { session.clear() },
      key: function (i) { const keys = Array.from(session.keys()); return i < keys.length ? keys[i] : null },
      get length() { return session.size },
    } })
    Object.defineProperty(win, 'localStorage', { configurable: true, value: {
      getItem: function (key) { return kept.has(String(key)) ? kept.get(String(key)) : null },
      setItem: function (key, value) { kept.set(String(key), String(value)) },
      removeItem: function (key) { kept.delete(String(key)) },
      clear: function () { kept.clear() },
      key: function (i) { const keys = Array.from(kept.keys()); return i < keys.length ? keys[i] : null },
      get length() { return kept.size },
    } })
    const tests = []
    let file = ''
    win.test = function (name, fn) { tests.push({ name: String(name), fn: fn, file: file }) }
    for (file of group) {
      try {
        win.eval(files[file] + '\n//# sourceURL=' + file)
      } catch (err) {
        progress.total++
        progress.done++
        results.push({ name: file, file: file, ok: false, ms: 0, error: failure(err, file) })
      }
    }
    delete win.test
    const show = function (value) {
      let text
      try { text = JSON.stringify(value) } catch (err) { text = String(value) }
      return text === undefined ? String(value) : text.length > 300 ? text.slice(0, 300) + '…' : text
    }
    const fail = function (message, fallback) { throw new Error(message ? message + ': ' + fallback : fallback) }
    const t = {
      equal: function (got, want, message) { if (got !== want) fail(message, 'got ' + show(got) + ', want ' + show(want)) },
      deepEqual: function (got, want, message) { if (show(got) !== show(want) || JSON.stringify(got) !== JSON.stringify(want)) fail(message, 'got ' + show(got) + ', want ' + show(want)) },
      ok: function (value, message) { if (!value) fail(message, 'got ' + show(value) + ', want a true value') },
      match: function (text, re, message) { if (!re.test(String(text))) fail(message, show(text) + ' does not match ' + re) },
      throws: function (fn, re, message) {
        try { fn() } catch (err) {
          if (re && !re.test(String(err && err.message || err))) fail(message, 'it threw ' + show(String(err && err.message || err)) + ', which does not match ' + re)
          return
        }
        fail(message, 'it did not throw')
      },
      // For tests of the page: stub puts value in object[key] for the test, and after puts back what
      // was there; after(fn) calls fn when the test ends, also when it fails.
      stub: function (object, key, value) {
        const had = Object.prototype.hasOwnProperty.call(object, key)
        const old = object[key]
        undo.push(function () { if (had) object[key] = old; else delete object[key] })
        object[key] = value
      },
      after: function (fn) { undo.push(fn) },
      // box is where an element is, or the first that a selector finds, in whole pixels: { top, left, width, height }.
      box: function (element, message) {
        if (typeof element === 'string') element = win.document.querySelector(element)
        if (!element) fail(message, 'there is no such element')
        const r = element.getBoundingClientRect()
        return { top: Math.round(r.top), left: Math.round(r.left), width: Math.round(r.width), height: Math.round(r.height) }
      },
      click: function (selector, message) {
        const element = win.document.querySelector(selector)
        if (!element) fail(message, 'there is no ' + selector)
        element.click()
        return element
      },
      wait: function (ms) { return new Promise(function (resolve) { setTimeout(resolve, ms || 0) }) },
      // until waits until fn returns a true value, for at most ms (3000).
      until: async function (fn, ms, message) {
        const end = Date.now() + (ms || 3000)
        while (!fn()) {
          if (Date.now() > end) fail(message, 'it did not happen in ' + (ms || 3000) + ' ms')
          await new Promise(function (resolve) { setTimeout(resolve, 20) })
        }
      },
    }
    let undo = []
    const only = options.only || null // { files, names }: the tests of these files, and these
    const chosen = tests.filter(function (test) { return (!run || run.test(test.name)) && (!only || only.files.includes(test.file) || only.names.includes(test.name)) })
    if (only) missing = only.names.filter(function (name) { return !tests.some(function (test) { return test.name === name }) })
    progress.total += chosen.length
    // Simulated picker changes belong to one test, never to the next test or the editor.
    const picker = win.eval('projectBar')
    const clearFixture = () => { if (picker.active()) picker.selectPath('') }
    clearFixture()
    for (const test of chosen) {
      showProgress(progress.done + '/' + progress.total + ' complete · ' + test.name)
      undo.push(clearFixture)
      const result = { name: test.name, file: test.file, ok: true }
      const start = performance.now()
      try {
        await Promise.race([Promise.resolve().then(function () { return test.fn(t) }),
          new Promise(function (resolve, reject) { setTimeout(function () { reject(new Error('it took more than 10 seconds')) }, 10000) })])
      } catch (err) {
        result.ok = false
        result.error = failure(err, test.file)
      }
      result.ms = await finishPageTest(undo, start, performance)
      results.push(result)
      progress.done++
    }
  } finally {
    frame.remove()
  }
  }
  if (build) await checkoutStillCurrent(build.preview.version)
  const lanes = await Promise.allSettled(pageTestGroups(names, parallel).map(lane))
  if (build) await checkoutStillCurrent(build.preview.version)
  for (const result of lanes) if (result.status === 'rejected') throw result.reason
  timing.run = Math.round(performance.now() - lap)
  timing.total = Math.round(performance.now() - began)
  const durations = slowestTests(results, results.length)
  const failed = results.filter(function (r) { return !r.ok })
  const result = { ok: failed.length === 0, error: null, passed: results.length - failed.length,
    failed: failed.map(function (r) { return { name: r.name, file: r.error.file, line: r.error.line, message: r.error.message } }), slowest: durations.slice(0, 5), durations, files: names, timing: timing }
  if (failed.length) result.error = { kind: 'test', message: failed.length + ' of ' + results.length + ' JavaScript tests failed: ' + failed.map(function (r) { return r.name }).join(', ') }
  if (results.length === 0) result.hint = 'No test has a name that matches run.'
  if (missing.length > 0) result.missing = missing
  return result
}

// slowestTests gives the n results of tests that took longest, slowest first, as { name, file, ms }.
function slowestTests(results, n) {
  return results.slice().sort(function (a, b) { return b.ms - a.ms }).slice(0, n).map(function (r) { return { name: r.name, file: r.file, ms: r.ms } })
}

// useSelf makes the preview the GoCoder that this browser uses, with the person's own files, so that
// a change can be used, and worked on further, before it is deployed. A backup of the saved files is
// made first, which gocoder.self.restore() puts back. /app/ stays the deployed GoCoder.
async function verifyTrial() {
  const cache = await caches.open('gocoder-preview')
  const source = await cache.match('/preview/source.json')
  if (!source || source.headers.has('X-Checkout') || !isSelf(SELF) ||
      changedFrom(await source.json(), selfFiles()).length || !await cache.match('/preview/app/index.html')) {
    throw new ApiError('missing', 'Rebuild the current GoCoder project before using real files.')
  }
}
async function useSelf(options) {
  options = options || {}
  notInPreview()
  await verifyTrial()
  const files = await fileStore.backup()
  const at = new Date().toISOString()
  localStorage.setItem('gocoder-backup', at)
  const url = '/preview/app/?files=real'
  if (options.go) {
    await verifyTrial()
    location.assign(url)
  }
  return { ok: true, error: null, url: url, backup: { files: files, at: at },
    hint: (options.go ? 'This tab opens ' + url + ' now.' : 'Open ' + url + ' in this tab, or pass { go: true }.') +
      ' Use one tab at a time with these files. /app/ is the deployed GoCoder, and gocoder.self.restore() puts back the files as they were at ' + at + '.' }
}

// restoreSelf puts back the files of the backup that gocoder.self.use made, and loads the page again.
async function restoreSelf() {
  notInPreview()
  const at = localStorage.getItem('gocoder-backup')
  if (!at) throw new ApiError('missing', 'there is no backup of the files', 'gocoder.self.use() makes one.')
  await fileStore.restore()
  return { ok: true, error: null, at: at, hint: 'The files are put back as they were at ' + at + ', and the page loads again.' }
}

// notDeployed lists the files in which a build, built, differs from the deployed GoCoder, site. Go files that
// are not for a browser, such as most tests, are in the source of the site and never in a project here
// (see syncSelf): that a build does not have them is no difference.
function notDeployed(site, built) {
  return changedFrom(site, built).filter(function (file) { return built[file] !== undefined || !file.endsWith('.go') || isBrowserGo(site[file]) })
}

// compareSite compares a build with the deployed GoCoder, site: { files, newer }. files are those in which they
// differ, and newer says who changed since the build was made on a site with the source madeOn: '' when they are
// the same, 'site', 'tab', or 'both', and then nobody can tell from the files which is newer. madeOn is null for
// a build from before it was kept.
function compareSite(madeOn, site, built) {
  const files = notDeployed(site, built)
  const newer = files.length === 0 ? ''
    : madeOn === null || changedFrom(madeOn, site).length === 0 ? 'tab'
      : files.every(function (file) { return built[file] === madeOn[file] }) ? 'site' : 'both'
  return { files: files, newer: newer }
}

// buildNotice puts a notice in the head, with the links there, once the live GoCoder is newer than the build
// that this tab uses: a small label, which opens to say so, with the way to the live one and to the
// backup of the files. That the tab has changes that are not live is not said there: it was of no use to the
// person (Doug 2026-12-24). The way back from such a build is in the list of rounds. It was a bar over the bottom of the window, which covered what was there, such
// as the end of the output and of a page (Doug 2026-12-14). differences resolves to what
// compareSite gives, or null when that cannot be told.
function buildNotice(differences) {
  const bar = document.createElement('details')
  bar.id = 'buildBanner'
  // On the line of the text beside it, as the Rounds button is, which it looks like.
  bar.style.cssText = 'display: none; position: relative; margin-left: 8px; vertical-align: baseline; font: 12px system-ui, sans-serif'
  bar.innerHTML = '<summary role="status" style="cursor: pointer; list-style: none; padding: 1px 8px; border-radius: 10px; border: 1px solid #e0c060; background: #fff4ce; white-space: nowrap">New version is live</summary>' +
    '<div class="bbMore" style="position: absolute; right: 0; top: calc(100% + 6px); z-index: 70; width: min(340px, 86vw); box-sizing: border-box; padding: 8px 10px; display: none;' +
    ' flex-direction: column; gap: 8px; align-items: flex-start; border: 1px solid #e0c060; background: #fff4ce; border-radius: 6px; box-shadow: 0 4px 16px rgba(0,0,0,.18); line-height: 1.4; text-align: left; white-space: normal">' +
    // The way back is the button and the backup a plain link that asks first: the bigger button drew the eye to the
    // choice that loses work (Doug 2026-12-16).
    '<span>This tab still runs an older GoCoder. Switching keeps all your files.</span><a class="bbMain" href="/app/" style="display: inline-block; padding: 5px 12px; border-radius: 6px; background: #1a73e8; color: #fff; text-decoration: none; font-weight: 600">Switch to the new version</a>' +
    '<button type="button" class="bbPlain" style="background: none; border: none; padding: 0; font: inherit; font-size: 11px; color: #555; text-decoration: underline; cursor: pointer; text-align: left"></button></div>'
  const more = bar.querySelector('.bbMore')
  const text = more.querySelector('span')
  // What is more shows only while it is open: its own display would show it closed too.
  bar.addEventListener('toggle', function () { more.style.display = bar.open ? 'flex' : 'none' })
  const at = localStorage.getItem('gocoder-backup')
  const when = at ? new Date(at).toLocaleString() : 'the last backup'
  const button = more.querySelector('button')
  button.textContent = 'Undo my file changes since ' + when + ' …'
  button.onclick = function () {
    if (button.dataset.sure) {
      button.disabled = true
      fileStore.restore().catch(function (err) {
        text.textContent = 'The backup could not be put back: ' + err.message + '. Your files are as they were, and are saved as before.'
        button.disabled = false
      })
    } else {
      button.dataset.sure = 'yes'
      button.textContent = 'Click again to do it: all that you made or changed in your files since ' + when + ' is lost'
    }
  }
  // A click elsewhere closes it, as a menu.
  document.addEventListener('click', function (event) { if (!bar.contains(event.target)) bar.open = false })
  ;(document.querySelector('#headLinks') || document.body).appendChild(bar)
  const check = async function () {
    const found = await differences()
    if (found !== null) bar.style.display = found.newer === 'site' ? 'inline-block' : 'none'
  }
  check()
  const timer = setInterval(function () { if (bar.isConnected) check(); else clearInterval(timer) }, 60000)
  return bar
}

// A build that is used with the person's files says so in the title of the tab. Once GoCoder is deployed
// with the same source, the build has nothing of its own: on loading, the page goes to /app/ by itself.
if (IN_PREVIEW && globalThis.gocoderUsesRealFiles) {
  document.title = 'GoCoder: trial version'
  // differences: see buildNotice.
  const differences = async function () {
    try {
      const kept = await (await caches.open('gocoder-preview')).match('/preview/source.json')
      if (!kept) return null
      const madeOn = await (await caches.open('gocoder-preview')).match('/preview/site.json')
      return compareSite(madeOn ? await madeOn.json() : null, await siteSource(), await kept.json())
    } catch (err) {
      return null
    }
  }
  differences().then(function (found) {
    if (found && found.files.length === 0) location.replace('/app/' + location.hash)
  })
  document.addEventListener('DOMContentLoaded', function () { buildNotice(differences) })
}

// The last synced source is local. Never combine a working copy with a moving branch.
async function localGoTests(files) {
  const kept = await (await caches.open('gocoder-self')).match('/self/source.json')
  const revision = localStorage.getItem('gocoder.selfCommit')
  if (!revision || !kept || kept.headers.get('X-Revision') !== revision) {
    throw new ApiError('missing', 'Go test manifest does not match the checkout revision', 'Sync GoCoder before running its Go tests.')
  }
  const base = await kept.json()
  const rootTest = name => /^[^/]+_test\.go$/.test(name)
  const expected = Object.keys(base).filter(rootTest)
  const missing = expected.filter(name => typeof files[name] !== 'string')
  if (!expected.length || missing.length) throw new ApiError('missing', 'Incomplete local Go tests' + (missing.length ? ': ' + missing.join(', ') : ''), 'Sync GoCoder before running its Go tests.')
  return Object.fromEntries(Object.entries(files).filter(([name]) => rootTest(name)))
}

async function goTestSources(showProgress) {
  const files = selfFiles()
  try { return { files, tests: await localGoTests(files) } } catch (err) {
    if (err.kind !== 'missing') throw err
  }
  showProgress('Syncing Go tests')
  const result = await syncSelf()
  const open = trimSlashes(document.querySelector('#fileName').title)
  if (result.updated.some(name => SELF + '/' + name === open)) pathOpen(open)
  projectBar.refresh()
  if (result.conflicts.length) throw new ApiError('conflict', 'Go tests stopped. Resolve changes in ' + result.conflicts.join(', '))
  const synced = selfFiles()
  return { files: synced, tests: await localGoTests(synced) }
}

// goTestSelf runs GoCoder's own Go tests here in the browser, as go test -v does: it compiles GoCoder
// with its _test.go files and a main of its own for them, and runs that in a worker, apart from the
// page. A browser cannot start a web server, so tests that use httptest are left out and listed in
// skipped; requests to this computer or a local network fail, as in the page. The tests come from the local project.
function goTestSelf(options) { return visibleTests('Go', options, runLocalGoChecks) }
async function runLocalGoChecks(options, showProgress, build) {
  options = options || {}
  notInPreview()
  if (!build && !isSelf(SELF)) throw new ApiError('missing', 'there is no project with the source of GoCoder', 'gocoder.self.open() makes it.')
  const began = performance.now()
  const timing = {}
  testsNow = { what: 'Go' }
  const { files, tests } = build ? {
    files: build.files,
    tests: Object.fromEntries(Object.entries(build.files).filter(([name]) => /^[^/]+_test\.go$/.test(name)))
  } : await goTestSources(showProgress)
  const testsFrom = 'project'
  timing.local = Math.round(performance.now() - began)
  // The files of GoCoder for the browser: not those for other systems, such as gocoder_native.go.
  const goFiles = {}
  const left = {}
  for (const [name, text] of Object.entries(goFilesOf(files))) {
    if (isBrowserGo(text)) goFiles[name] = text
    else left[name] = text
  }
  // Go code without its comments and strings, in which a test's own test programs are.
  const code = function (text) { return text.replace(/\x60[^\x60]*\x60/g, '""').replace(/"(?:[^"\\\n]|\\.)*"/g, '""').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '') }
  const funcs = {} // name -> body, of the functions of the test files
  const names = [] // the tests, in order
  for (const text of Object.values(tests)) {
    const parts = code(text).split(/\n(?=func )/)
    for (const part of parts) {
      const m = /^func (\w+)\(/.exec(part)
      if (!m) continue
      funcs[m[1]] = part
      if (/^func Test\w*\(\w+ \*testing\.T\) \{/.test(part) && m[1] !== 'TestMain') names.push(m[1])
    }
  }
  // A test needs a web server when it, or a function of the test files that it calls, uses httptest.
  const needsServer = new Set(Object.keys(funcs).filter(function (name) { return /\bhttptest\./.test(funcs[name]) }))
  for (let grew = true; grew;) {
    grew = false
    for (const [name, body] of Object.entries(funcs)) {
      if (needsServer.has(name)) continue
      if (Array.from(needsServer).some(function (other) { return new RegExp('\\b' + other + '\\(').test(body.slice(body.indexOf('{'))) })) {
        needsServer.add(name)
        grew = true
      }
    }
  }
  const run = names.filter(function (name) { return !needsServer.has(name) })
  const skipped = names.filter(function (name) { return needsServer.has(name) })
    .map(function (name) { return { test: name, why: 'it starts a web server (httptest), which a browser cannot' } })
  // Functions that the tests call but that only the files for other systems have, such as
  // removeFiles: empty here, when they give nothing back.
  const testCode = Object.values(tests).map(code).join('\n')
  const defined = new Set(Array.from(Object.values(goFiles).join('\n').matchAll(/^func (\w+)\(/gm), function (m) { return m[1] }).concat(Object.keys(funcs)))
  const stubs = []
  for (const m of Object.values(left).join('\n').matchAll(/^func (\w+)\(([^)]*)\) \{/gm)) {
    if (!defined.has(m[1]) && new RegExp('\\b' + m[1] + '\\(').test(testCode)) stubs.push('func ' + m[1] + '(' + m[2] + ') {}\n')
  }
  const main = 'package main\n\nimport (\n\t"os"\n\t"testing"\n)\n\n' + stubs.join('') +
    '\n// GoCoder runs these tests in the browser: see goTestSelf in web/app/js/self.js.\nfunc init() {\n' +
    '\tos.Args = []string{"gocoder.test", "-test.v"' + (options.run ? ', "-test.run=' + String(options.run).replace(/["\\]/g, '') + '"' : '') + '}\n' +
    '\tm := testing.MainStart(testDeps{"gocoder"}, []testing.InternalTest{\n' +
    run.map(function (name) { return '\t\t{Name: "' + name + '", F: ' + name + '},\n' }).join('') + '\t}, nil, nil, nil)\n' +
    (funcs.TestMain ? '\tTestMain(m)\n\tos.Exit(0)\n' : '\tos.Exit(m.Run())\n') + '}\n'
  let lap = performance.now()
  showProgress('Compiling')
  let made = await compileSelf(Object.assign({}, goFiles, tests, { 'zz_gocoder_selftest.go': main }), function () {})
  // A function of the files for other systems that the tests only call, such as removeFiles, is
  // undefined here: an empty one in its place, and once more.
  const undefinedCalls = made.wasm ? [] : Array.from(new Set(Array.from(made.errors.matchAll(/undefined: (\w+)/g), function (m) { return m[1] })))
  if (undefinedCalls.length > 0 && undefinedCalls.every(function (name) { return new RegExp('^\\s*' + name + '\\([^\\n]*\\)\\s*$', 'm').test(testCode) })) {
    const more = undefinedCalls.map(function (name) { return 'func ' + name + '(...any) {}\n' }).join('')
    made = await compileSelf(Object.assign({}, goFiles, tests, { 'zz_gocoder_selftest.go': main.replace('\n// GoCoder runs these tests', '\n' + more + '\n// GoCoder runs these tests') }), function () {})
  }
  timing.compile = Math.round(performance.now() - lap)
  if (!made.wasm) {
    return { ok: false, error: { kind: 'compile', message: made.errors.trim(), errors: goErrors(made.errors, Object.assign({}, goFiles, tests)) }, testsFrom: testsFrom, timing: timing }
  }
  lap = performance.now()
  showProgress('Running tests')
  const output = await runTestWorker(made.wasm, Object.assign({}, goFiles, tests), options.timeout || 180000)
  timing.run = Math.round(performance.now() - lap)
  timing.total = Math.round(performance.now() - began)
  const results = Array.from(output.text.matchAll(/^--- (PASS|FAIL|SKIP): (\S+) \((\d+\.\d+)s\)$/gm), function (m) {
    return { name: m[2], result: m[1].toLowerCase(), ms: Math.round(Number(m[3]) * 1000) }
  })
  results.forEach(function (test) {
    if (test.result !== 'fail') return
    const start = output.text.indexOf('=== RUN   ' + test.name + '\n')
    const end = output.text.indexOf('--- FAIL: ' + test.name + ' (', start)
    if (start !== -1 && end > start) test.output = output.text.slice(start + ('=== RUN   ' + test.name + '\n').length, end).slice(-2000)
  })
  const failed = results.filter(function (test) { return test.result === 'fail' }).map(function (test) { return test.name })
  const ok = output.exit === 0 && failed.length === 0
  const result = { ok: ok, error: null, tests: results, skipped: skipped, testsFrom: testsFrom, exitCode: output.exit,
    stdout: output.text.length > 8000 ? output.text.slice(0, 2000) + '\n...\n' + output.text.slice(-6000) : output.text, timing: timing }
  if (!ok) result.error = output.error ? { kind: 'internal', message: output.error } : { kind: 'test', message: failed.length ? 'failed: ' + failed.join(', ') : 'exit status ' + output.exit }
  return result
}

// runTestWorker runs wasm, a Go program for js/wasm, in a worker with GoCoder's file system, and
// resolves to { text, exit, error } once it ends, or after ms. more, { files, cwd }, puts files in its
// file system first, by their paths, and runs it in the folder cwd. Its requests go out as the page's do,
// but not to this computer or a local network. The page's functions that GoCoder's Go code calls are
// there, doing nothing: a test has no page.
function runTestWorker(wasm, goFiles, ms, more) {
  const calls = new Set()
  const gets = new Set()
  for (const text of Object.values(goFiles)) {
    for (const m of text.matchAll(/js\.Global\(\)\.(Call|Get)\("(\w+)"/g)) (m[1] === 'Call' ? calls : gets).add(m[2])
  }
  const origin = location.origin
  const source = [
    'const send = function (text) { postMessage({ out: text }) }',
    'console.log = function () { send(Array.from(arguments).join(" ") + "\\n") }',
    'console.error = console.warn = console.log',
    ';' + JSON.stringify(Array.from(calls)) + '.forEach(function (name) { if (!(name in self)) self[name] = function () {} })',
    // A page that is not there: each of its properties is another such thing, which can be called.
    'const element = function () { return new Proxy(function () {}, { get: function (target, name) { return name === "hidden" ? true : name === Symbol.toPrimitive ? function () { return "" } : element() }, apply: function () { return element() } }) }',
    'if (!("document" in self)) self.document = element()',
    ';' + JSON.stringify(Array.from(gets)) + '.forEach(function (name) { if (!(name in self)) self[name] = "" })',
    'const addressOf = ' + localNetwork.addressOf.toString(),
    'const original = self.fetch',
    'self.fetch = function (input) {',
    '  const address = typeof input === "string" ? input : input.url',
    '  if (/^https?:/i.test(address) && addressOf(address) !== "") return Promise.reject(new TypeError("GoCoder did not let the test reach " + addressOf(address) + ", on this computer or a local network"))',
    '  return original.apply(self, arguments)',
    '}',
    'importScripts(' + JSON.stringify(origin + '/app/wasm/wasm_exec.js') + ', ' + JSON.stringify(origin + '/app/wasm/easyfs.js') + ')',
    'onmessage = async function (event) {',
    '  try {',
    '    const go = new Go()',
    '    go.exit = function (code) { postMessage({ exit: code }) }',
    // A program alone, or { wasm, files, cwd }: the files to put in the worker's file system first, and the folder to run in.
    '    const data = event.data instanceof Uint8Array ? { wasm: event.data } : event.data',
    '    for (const [path, content] of Object.entries(data.files || {})) easyfs.writeFile(path, content)',
    '    if (data.cwd) process.chdir(data.cwd)',
    '    const made = await WebAssembly.instantiate(data.wasm, go.importObject)',
    '    await go.run(made.instance)',
    '  } catch (err) { postMessage({ error: String(err && err.stack || err) }) }',
    '}',
  ].join('\n')
  return new Promise(function (resolve) {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
    const worker = new Worker(url)
    let text = ''
    const end = function (exit, error) {
      clearTimeout(timer)
      worker.terminate()
      URL.revokeObjectURL(url)
      resolve({ text: text, exit: exit, error: error || null })
    }
    const timer = setTimeout(function () { end(null, 'the tests did not end in ' + ms / 1000 + ' seconds') }, ms)
    worker.onmessage = function (event) {
      if (event.data.out) text += event.data.out
      if (event.data.exit !== undefined) end(event.data.exit)
      if (event.data.error) end(null, event.data.error)
    }
    worker.onerror = function (event) { end(null, 'the worker stopped: ' + event.message) }
    worker.postMessage(more ? Object.assign({ wasm: wasm }, more) : wasm, [wasm.buffer])
  })
}
