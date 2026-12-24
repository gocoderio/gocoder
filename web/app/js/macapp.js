// Mac apps (Doug 2026-12-23): a Wails app becomes an app that a person downloads and opens on a Mac with an Apple
// chip. All of it is made here in the browser: the page by webpage.js, and the program by Go's own compiler and
// linker, in the worker wasm/macbuild.js. The app has the newest Wails, which needs no C compiler: mac/wails
// lets an app for Wails 2 run on it, without changes to the app.
//
// The app has no signature of Apple's, so a Mac asks before it opens it the first time.
const macApp = (function () {
  const OPEN_FIRST = 'The first time, macOS blocks the app, as Apple has not signed it. Click Done, open System Settings, Privacy & Security, scroll down, and click Open Anyway.'
  let job = null // the build that runs, or the last one: { dir, progress, done, total, began, result, promise }
  let panel = null

  // appOf is the folder of the Wails app that a file is in, or ''.
  function appOf(path) {
    for (let dir = getPath(trimSlashes(path)); dir.startsWith(PROJECTS + '/'); dir = getPath(dir)) {
      if (wailsFolder(dir) !== '' && easyfs.exists('/' + dir + '/go.mod')) return dir
    }
    return ''
  }
  const openApp = function () {
    const el = document.querySelector('#fileName')
    return el ? appOf(el.title) : ''
  }

  // filesOf gives the app's own files, as bytes, for the worker.
  function filesOf(dir) {
    const files = {}
    projectFiles(dir).forEach(function (name) {
      if (!/(^|\/)(node_modules|\.git|\.gocoder)\//.test(name)) files[name] = easyfs.readFile('/' + dir + '/' + name)
    })
    return files
  }

  function work(message, onProgress) {
    const worker = new Worker(new URL('wasm/macbuild.js', location.href))
    return new Promise(function (resolve, reject) {
      worker.onmessage = function (event) {
        const is = event.data
        if (is.progress) onProgress(is)
        else if (is.failed) reject(new ApiError('internal', is.failed, 'It can be too little memory: close other tabs, and try again.'))
        else resolve(is)
      }
      worker.onerror = function (event) { reject(new Error(event.message || 'the worker wasm/macbuild.js did not start')) }
      worker.postMessage(message)
    }).finally(function () { worker.terminate() })
  }

  async function make(is) {
    fileStore.saveEditor()
    const folder = wailsFolder(is.dir)
    is.progress = 'building the page of the app'
    show()
    const page = await webPage.forApp(folder)
    const made = await self.work({ files: filesOf(is.dir), page: page.files, frontend: folder.slice(is.dir.length + 1), name: is.dir.split('/').pop(), proxy: PROXY, time: Math.floor(Date.now() / 1000) }, function (told) {
      Object.assign(is, { progress: told.progress, done: told.done, total: told.total })
      show()
    })
    if (made.unsafe) throw new ApiError('checksum', made.errors)
    if (made.errors) {
      const where = made.package ? 'the package ' + made.package + ' does not compile for a Mac: ' : ''
      const withC = made.needsC && made.needsC.length > 0 && !made.package
      throw new ApiError('compile', where + made.errors, withC ? 'These files of the app have C code, which GoCoder cannot build, so they are left out: ' + made.needsC.join(', ') +
        '. Add a version in Go for each, in a file that starts with "//go:build darwin && !cgo". github.com/ebitengine/purego calls the Mac\'s own functions from Go.' : undefined)
    }
    return { ok: true, error: null, name: made.app.name, file: made.app.name + '.zip', identifier: made.app.identifier, version: made.app.version, bytes: made.zip.length, wails: made.wails,
      packages: made.packages, steps: made.steps, leftOut: made.needsC || [], warnings: page.warnings.concat(made.unchecked && made.unchecked.length ? [{ file: 'go.sum', line: null, column: null, message: 'these modules are not in go.sum, so nothing checked that they are the right ones: ' + made.unchecked.join(', ') }] : []), ms: Math.round(performance.now() - is.began),
      hint: 'The person downloads it with the button in the panel Mac app. It is for Macs with an Apple chip. ' + OPEN_FIRST, zip: made.zip }
  }

  function start(dir) {
    if (job && !job.result) throw new ApiError('busy', 'a Mac app is being made already')
    if (job && job.url) URL.revokeObjectURL(job.url)
    const is = job = { dir: dir, progress: 'starting', began: performance.now(), result: null }
    is.promise = make(is).catch(failure).then(function (result) {
      if (result.zip) {
        is.url = URL.createObjectURL(new Blob([result.zip], { type: 'application/zip' }))
        delete result.zip
      }
      is.result = result
      show()
      button()
      return result
    })
    button()
    return is
  }
  async function waitFor(is, ms) {
    if (ms === undefined) ms = 25000
    if (!(Number.isFinite(ms) && ms >= 0)) throw new TypeError('gocoder.mac: wait is a number of milliseconds')
    await Promise.race([is.promise, new Promise(function (resolve) { setTimeout(resolve, ms) })])
    return is.result || { ok: false, running: true, step: is.progress, done: is.done, total: is.total, ms: Math.round(performance.now() - is.began), hint: 'It is not ready yet: call gocoder.mac.wait() until running is not there.' }
  }

  function add(tag, text, parent, set) {
    const e = Object.assign(document.createElement(tag), set)
    if (text) e.textContent = text
    parent.appendChild(e)
    return e
  }
  const css = add('style', '', document.head)
  css.textContent = [
    '#macButton { margin-left: 8px; font: 12px system-ui, sans-serif; padding: 1px 8px; border-radius: 10px; border: 1px solid #bbb; background: #fff; cursor: pointer }',
    '#macButton.running { background: #e8f0fe; border-color: #aecbfa; color: #174ea6 } #macButton.ready { background: #e6f4ea; border-color: #a8dab5; color: #137333 }',
    '#macPanel { position: fixed; top: 48px; right: 8px; z-index: 78; width: min(400px, 92vw); max-height: 70vh; overflow-y: auto; box-sizing: border-box; padding: 10px 14px 12px; background: #fff; border: 1px solid #ccc; border-radius: 6px; box-shadow: 0 4px 16px rgba(0,0,0,.18); font: 13px/1.45 system-ui, sans-serif; color: #222 }',
    '#macPanel .maHead { display: flex; justify-content: space-between; font-weight: 600; font-size: 15px } #macPanel p { margin: 6px 0 } #macPanel .maSmall { color: #555; font-size: 12px }',
    '#macPanel progress { width: 100%; margin: 4px 0 } #macPanel pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 30vh; overflow-y: auto; margin: 6px 0; padding: 6px 8px; background: #fce8e6; color: #7a1410; font: 12px/1.4 ui-monospace, monospace }',
    '#macPanel button { font: inherit; padding: 2px 10px; border-radius: 4px; border: 1px solid #999; background: #fff; cursor: pointer }',
    '#macPanel .maMain { display: inline-block; margin: 6px 6px 0 0; padding: 4px 14px; border-radius: 4px; border: 1px solid #1a73e8; background: #1a73e8; color: #fff; text-decoration: none; font-weight: 600 }',
  ].join('\n')

  // show draws the panel as things are now, when it is open.
  function show() {
    if (!panel) return
    const dir = job ? job.dir : openApp()
    panel.textContent = ''
    const head = add('div', '', panel, { className: 'maHead' })
    add('span', 'Mac app of ' + (dir.split('/').pop() || 'this project'), head)
    add('button', '×', head, { type: 'button', onclick: toggle }).setAttribute('aria-label', 'close')
    const again = function (text) {
      add('button', text, panel, { type: 'button', className: 'maMain', onclick: function () { start(openApp() || dir); show() } })
    }
    if (!job) {
      add('p', 'GoCoder makes an app that you can download and open on a Mac with an Apple chip. It is built here in your browser: nobody else gets the code.', panel)
      add('p', 'The first time takes a minute or more, and downloads about 65 MB. After that only what changed is built.', panel, { className: 'maSmall' })
      return again('Build the Mac app')
    }
    const result = job.result
    if (!result) {
      add('p', job.progress.charAt(0).toUpperCase() + job.progress.slice(1) + (job.progress === 'compiling' ? ': ' + job.done + ' of ' + job.total + ' packages' : '') + ' …', panel, { id: 'macSays' }).setAttribute('role', 'status')
      const bar = add('progress', '', panel)
      if (job.total) Object.assign(bar, { max: job.total, value: job.done })
      return add('p', 'You can go on working meanwhile.', panel, { className: 'maSmall' })
    }
    if (!result.ok) {
      add('p', 'It could not be built:', panel)
      add('pre', result.error.message, panel)
      if (result.hint) add('p', result.hint, panel)
      return again('Try again')
    }
    add('p', result.name + ' ' + result.version + ' is ready, built in ' + Math.round(result.ms / 1000) + ' seconds.', panel)
    add('a', 'Download, ' + (result.bytes / 1e6).toFixed(1) + ' MB', panel, { className: 'maMain', href: job.url, download: result.file })
    again('Build again')
    add('p', 'Unzip it, and open it. ' + OPEN_FIRST, panel)
    if (result.leftOut.length > 0) add('p', 'Left out, as they have C code: ' + result.leftOut.join(', ') + '. The app uses its versions in Go.', panel, { className: 'maSmall' })
    add('p', 'It is another app to the Mac than the one that its maker signs, and does not take its place.', panel, { className: 'maSmall' })
  }
  function toggle() {
    if (panel) { panel.remove(); panel = null; return }
    if (job && job.result && openApp() && openApp() !== job.dir) { // that was another app
      if (job.url) URL.revokeObjectURL(job.url)
      job = null
    }
    panel = add('div', '', document.body, { id: 'macPanel' })
    panel.setAttribute('role', 'region')
    panel.setAttribute('aria-label', 'Mac app')
    show()
  }

  // button shows the button for a project that is a Wails app, and while one is made.
  function button() {
    let b = document.querySelector('#macButton')
    const running = !!job && !job.result
    if (!running && openApp() === '') {
      if (b) b.remove()
      return
    }
    const links = document.querySelector('#headLinks')
    if (!b && !links) return
    if (!b) b = add('button', '', links, { id: 'macButton', type: 'button', title: 'Make an app for the Mac of this project, and download it', onclick: toggle })
    const ready = !!job && !!job.result && job.result.ok && job.dir === openApp()
    b.classList.toggle('running', running)
    b.classList.toggle('ready', ready)
    b.textContent = running ? 'Making the Mac app …' : ready ? 'Mac app is ready' : 'Mac app'
  }
  document.addEventListener('DOMContentLoaded', function () {
    const name = document.querySelector('#fileName')
    if (name) new MutationObserver(button).observe(name, { attributes: true, attributeFilter: ['title'] })
    button()
  })

  const self = {
    work: work, button: button, toggle: toggle, appOf: appOf,
    api: function () {
      return {
        // build makes the app of a project, and shows the panel, where the person downloads it.
        build: apiCall(async function (options) {
          options = options || {}
          const dir = typeof options.project === 'string' ? appOf(PROJECTS + '/' + options.project + '/x') : openApp()
          if (dir === '') throw new ApiError('missing', 'gocoder.mac.build: ' + (options.project || 'the open project') + ' is not a Wails app', 'It needs a go.mod, and a wails.json with the page in its folder frontend, or the one that it names.')
          const is = start(dir)
          if (!panel) toggle()
          return waitFor(is, options.wait)
        }),
        wait: apiCall(async function (options) {
          if (!job) throw new ApiError('missing', 'no Mac app is being made', 'gocoder.mac.build({ project }) starts one.')
          return waitFor(job, options && options.wait)
        }),
      }
    },
  }
  return self
})()
