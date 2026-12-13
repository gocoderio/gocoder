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
  const site = await siteSource()
  if (!kept) return site
  const base = await kept.json()
  // A file that is as GoCoder has it now is no change, also when the project was made from an older
  // GoCoder: it was committed another way, such as with gocoder.repo.commit.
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
  // What it was built from: the bar of a build with the person's files tells from it whether it is deployed.
  await preview.put('/preview/source.json', new Response(JSON.stringify(files), { headers: { 'Content-Type': 'application/json' } }))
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
        notInPreview()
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

// notInPreview stops a call of gocoder.self in the preview: it keeps a copy of the files of its own,
// which is not the project that is changed and committed.
function notInPreview() {
  if (IN_PREVIEW && !globalThis.gocoderUsesRealFiles) {
    throw new ApiError('preview', 'this is the preview of GoCoder, whose files are a copy of their own',
      'Call gocoder.self in GoCoder itself, at /app/. gocoder.self.try checks the preview from there.')
  }
}

// openPreview resolves to a frame of this page with the preview in it, once its gocoder is there.
function openPreview(ms) {
  return new Promise(function (resolve, reject) {
    const frame = document.createElement('iframe')
    frame.src = '/preview/app/?' + Date.now()
    frame.title = 'the preview that gocoder.self.try checks'
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    frame.style.cssText = 'position: fixed; left: -10000px; top: 0; width: 1024px; height: 768px; border: 0'
    document.body.appendChild(frame)
    const began = Date.now()
    const poll = setInterval(function () {
      let api = null
      try { api = frame.contentWindow.gocoder } catch (err) {}
      if (api && String(api.version).startsWith('preview-')) {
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

// trySelf is one round of changing GoCoder, in one call: options.edits change its source as
// gocoder.projects.edit does, a build makes the preview, options.check runs in that preview, in a
// frame of this page, and the result has the diff to review and how long each step took. check is a
// function, or the text of the body of an async function, that gets the preview's gocoder; what it
// returns is in check.value, and what it throws makes the round fail.
async function trySelf(options) {
  options = options || {}
  notInPreview()
  if (options.check !== undefined && typeof options.check !== 'function' && typeof options.check !== 'string') {
    throw new TypeError('gocoder.self.try: check is a function, such as async function (gocoder) { ... }, or the text of its body')
  }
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
  if (options.edits !== undefined) {
    const edited = await gocoder.projects.edit('gocoder', options.edits)
    step('edit')
    if (!edited.ok) return end(edited.error)
    result.edited = edited.edited
  }
  const built = await gocoder.self.build({ wait: options.wait || 300000 })
  step('build')
  result.build = { ok: built.ok, compiled: built.compiled, version: built.version, steps: built.steps, error: built.error }
  if (built.running) return end({ kind: 'timeout', message: 'the build is still going: gocoder.self.wait() waits for it' })
  if (!built.ok) return end(built.error)
  if (options.check !== undefined) {
    const frame = await openPreview(60000)
    step('preview')
    try {
      const source = typeof options.check === 'function' ? options.check.toString() : 'async function (gocoder) {\n' + options.check + '\n}'
      const value = await frame.contentWindow.eval('(' + source + ')')(frame.contentWindow.gocoder)
      result.check = { ok: true, value: value === undefined ? null : JSON.parse(JSON.stringify(value)) }
    } catch (err) {
      result.check = { ok: false, error: { kind: 'check', message: String(err && err.message || err) } }
    } finally {
      frame.remove()
    }
    step('check')
  }
  const diff = await diffSelf({ show: options.show === true, max: options.max })
  result.diff = { files: diff.files, truncated: diff.truncated }
  if (options.diff === true) result.diff.diff = diff.diff
  if (diff.shown) result.diff.shown = true
  step('diff')
  return end(result.check && !result.check.ok ? result.check.error : null)
}

// useSelf makes the preview the GoCoder that this browser uses, with the person's own files, so that
// a change can be used, and worked on further, before it is deployed. A backup of the saved files is
// made first, which gocoder.self.restore() puts back. /app/ stays the deployed GoCoder.
async function useSelf(options) {
  options = options || {}
  notInPreview()
  if (!(await (await caches.open('gocoder-preview')).match('/preview/app/index.html'))) {
    throw new ApiError('missing', 'there is no build to use', 'gocoder.self.build() makes one.')
  }
  const files = await fileStore.backup()
  const at = new Date().toISOString()
  localStorage.setItem('gocoder-backup', at)
  const url = '/preview/app/?files=real'
  if (options.go) setTimeout(function () { location.assign(url) }, 100)
  return { ok: true, error: null, url: url, backup: { files: files, at: at },
    hint: (options.go ? 'This tab opens ' + url + ' now.' : 'Open ' + url + ' in this tab, or pass { go: true }.') +
      ' Use one tab at a time with these files. /app/ is the deployed GoCoder, and gocoder.self.restore() puts back the files as they were at ' + at + '.' }
}

// restoreSelf puts back the files of the backup that gocoder.self.use made, and loads the page again.
async function restoreSelf() {
  notInPreview()
  const at = localStorage.getItem('gocoder-backup')
  if (!at) throw new ApiError('missing', 'there is no backup of the files', 'gocoder.self.use() makes one.')
  setTimeout(function () { fileStore.restore() }, 0)
  return { ok: true, error: null, at: at, hint: 'The files are put back as they were at ' + at + ', and the page loads again.' }
}

// A build that is used with the person's files says so, with the ways back. Once GoCoder is deployed
// with the same source, the build has nothing of its own: on loading, the page goes to /app/ by
// itself, and while it is open, the bar says so and offers to go.
if (IN_PREVIEW && globalThis.gocoderUsesRealFiles) {
  document.title = 'GoCoder: a build that is not deployed'
  // differences resolves to the files in which the build differs from the deployed GoCoder, or null
  // when that cannot be told.
  const differences = async function () {
    try {
      const kept = await (await caches.open('gocoder-preview')).match('/preview/source.json')
      if (!kept) return null
      return changedFrom(await siteSource(), await kept.json())
    } catch (err) {
      return null
    }
  }
  differences().then(function (files) {
    if (files && files.length === 0) location.replace('/app/' + location.hash)
  })
  document.addEventListener('DOMContentLoaded', function () {
    const bar = document.createElement('div')
    bar.id = 'buildBanner'
    bar.setAttribute('role', 'status')
    bar.style.cssText = 'position: fixed; left: 0; right: 0; bottom: 0; z-index: 70; display: flex; gap: 12px; align-items: center;' +
      ' padding: 4px 10px; background: #fff4ce; border-top: 1px solid #e0c060; font: 12px system-ui, sans-serif'
    bar.innerHTML = '<span style="flex: 1"></span><a href="/app/">Back to the deployed GoCoder</a> <button type="button">Put back the backup of the files</button>'
    const text = bar.querySelector('span')
    const link = bar.querySelector('a')
    const at = localStorage.getItem('gocoder-backup')
    const backup = at ? ' Their backup is from ' + new Date(at).toLocaleString() + '.' : ''
    text.textContent = 'This GoCoder is a build that is not deployed, working with your files.' + backup
    const button = bar.querySelector('button')
    button.onclick = function () {
      if (button.dataset.sure) {
        button.disabled = true
        fileStore.restore()
      } else {
        button.dataset.sure = 'yes'
        button.textContent = 'Click again: changes since the backup are lost'
      }
    }
    document.body.appendChild(bar)
    const check = async function () {
      const files = await differences()
      if (files === null) return
      if (files.length === 0) {
        bar.style.background = '#e6f4ea'
        bar.style.borderTopColor = '#81c995'
        text.textContent = 'This build is deployed now: the GoCoder at /app/ is the same, with the same files.'
        link.textContent = 'Go to it'
        button.hidden = true
      } else {
        text.textContent = 'This GoCoder is a build that is not deployed, working with your files. It differs from the deployed one in ' +
          files.length + (files.length === 1 ? ' file.' : ' files.') + backup
      }
    }
    check()
    setInterval(check, 60000)
  })
}
