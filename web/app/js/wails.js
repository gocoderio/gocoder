// Windows of Wails apps (https://wails.io). The app's Go program runs as any other. Its window is the
// page of its frontend folder, which webpage.js builds and shows. The part of Wails that GoCoder adds
// (wailsAppSource in overlays.go) calls goWails, and gets what the page sends with Wails' own runtime.

// wailsFolder is the folder with the page of the Wails app in dir, or '' when that is not one.
function wailsFolder(dir) {
  dir = trimSlashes(dir)
  const file = '/' + dir + '/wails.json'
  if (!easyfs.exists(file) || easyfs.stat(file).isDirectory) return ''
  let settings = {}
  try { settings = JSON.parse(easyfs.readTextFile(file)) } catch (err) {} // as when it has none
  const name = typeof settings['frontend:dir'] === 'string' ? settings['frontend:dir'] : 'frontend'
  const folder = joinPath(dir, './' + name)
  return folder !== null && (folder === dir || folder.startsWith(dir + '/')) ? folder : ''
}

// wailsAppOf is the folder of the Wails app whose page is in the folder page, or '': to run that page
// is to run the app.
function wailsAppOf(page) {
  for (let dir = getPath(trimSlashes(page)); dir.startsWith('home/src/'); dir = getPath(dir)) {
    if (wailsFolder(dir) === trimSlashes(page)) return dir
  }
  return ''
}

// wailsPattern makes a function that tells whether a file name fits the patterns of a dialog, as *.png;*.jpg.
function wailsPattern(patterns) {
  const list = String(patterns || '').split(';').map(function (p) { return p.trim() }).filter(Boolean)
  if (list.length === 0 || list.some(function (p) { return p === '*' || p === '*.*' })) return function () { return true }
  const all = list.map(function (p) { return new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i') })
  return function (name) { return all.some(function (p) { return p.test(name) }) }
}

window.goWails = (function () { // on window, where the Go program finds it
  let app = ''    // the folder of the app that has the window
  let folder = '' // and that of its page

  const style = document.createElement('style')
  style.textContent = [
    '.wailsDialog { width: min(440px, 90vw); max-height: 80vh; padding: 16px; border: 1px solid #999; border-radius: 8px; font: 14px/1.4 system-ui, sans-serif; color: #222; background: #fff; box-shadow: 0 8px 40px #0005 }',
    '.wailsDialog::backdrop { background: #0006 }',
    '.wailsDialog h2 { margin: 0 0 8px; font-size: 16px }',
    '.wailsDialog p { margin: 0 0 10px; white-space: pre-wrap; overflow-wrap: anywhere }',
    '.wailsDialog .wailsList { max-height: 40vh; overflow: auto; margin: 8px 0; border: 1px solid #ccc; border-radius: 4px }',
    '.wailsDialog .wailsList button { display: block; width: 100%; padding: 6px 10px; border: 0; border-bottom: 1px solid #eee; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer }',
    '.wailsDialog .wailsList button:hover, .wailsDialog .wailsList button:focus-visible { background: #e8f0fe }',
    '.wailsDialog input, .wailsDialog textarea { box-sizing: border-box; width: 100%; padding: 6px 8px; border: 1px solid #999; border-radius: 4px; font: inherit }',
    '.wailsDialog .wailsButtons { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; margin-top: 12px }',
    '.wailsDialog .wailsButtons button { padding: 5px 14px; border: 1px solid #999; border-radius: 4px; background: #fff; color: #222; font: inherit; cursor: pointer }',
    '.wailsDialog .wailsButtons .wailsMain { border-color: #2e7d46; background: #2e7d46; color: #fff }',
  ].join('\n')
  document.head.appendChild(style)

  function make(tag, text, parent) {
    const element = document.createElement(tag)
    if (text) element.textContent = text
    if (parent) parent.appendChild(element)
    return element
  }

  // dialog shows a box, which fill(box, done) fills. It resolves to what done is called with, or to ''
  // when the user closes it, or the app ends.
  let closeDialog = null
  function dialog(title, fill) {
    if (closeDialog) closeDialog()
    return new Promise(function (resolve) {
      const box = make('dialog', '', document.body)
      box.className = 'wailsDialog'
      const heading = make('h2', title, box)
      heading.id = 'wailsDialogTitle'
      box.setAttribute('aria-labelledby', heading.id)
      const done = function (value) {
        if (!box.isConnected) return
        closeDialog = null
        box.remove()
        resolve(value)
      }
      closeDialog = function () { done('') }
      box.addEventListener('cancel', function () { done('') })
      fill(box, done)
      box.showModal()
    })
  }
  function buttons(box) {
    const row = make('div', '', box)
    row.className = 'wailsButtons'
    return function (text, onClick, main) {
      const button = make('button', text, row)
      button.type = 'button'
      if (main) button.className = 'wailsMain'
      button.onclick = onClick
      return button
    }
  }

  const isFolder = function (path) { return easyfs.exists(path) && easyfs.stat(path).isDirectory }

  // start is the folder where a dialog begins: the one that the app asks for, when it is one of the
  // app's own, or else its folder documents.
  function start(wanted) {
    const root = '/' + app
    if (typeof wanted === 'string' && (wanted === root || wanted.startsWith(root + '/')) && isFolder(wanted)) return wanted
    if (!isFolder(root + '/documents')) easyfs.mkdir(root + '/documents')
    return root + '/documents'
  }

  // browse shows the folders of the app, for the dialogs of files and folders.
  function browse(kind, o) {
    const root = '/' + app
    let here = start(o.folder)
    const fits = wailsPattern(o.patterns)
    const titles = { folder: 'Choose a folder', file: 'Choose a file', save: 'Save the file' }
    return dialog(o.title || titles[kind], function (box, done) {
      const where = make('p', '', box)
      let name = null
      if (kind === 'save') {
        name = make('input', '', box)
        name.value = o.name || ''
        name.setAttribute('aria-label', 'File name')
      }
      const list = make('div', '', box)
      list.className = 'wailsList'
      const add = buttons(box)
      const save = function () {
        const file = name.value.trim().replace(/[\\/]/g, '-')
        if (file !== '' && file !== '.' && file !== '..' && !isFolder(here + '/' + file)) done(here + '/' + file)
      }
      const show = function () {
        where.textContent = 'In GoCoder: ' + (here.slice(root.length) || '/')
        list.textContent = ''
        const entry = function (text, onClick) { const b = make('button', text, list); b.type = 'button'; b.onclick = onClick }
        if (here !== root) entry('⬆ Up', function () { here = here.slice(0, here.lastIndexOf('/')); show() })
        const names = easyfs.readdir(here).map(function (e) { return e.name || e }).filter(function (n) { return !n.startsWith('.') }).sort()
        names.filter(function (n) { return isFolder(here + '/' + n) }).forEach(function (n) { entry('📁 ' + n, function () { here += '/' + n; show() }) })
        if (kind === 'file') names.filter(function (n) { return !isFolder(here + '/' + n) && fits(n) }).forEach(function (n) { entry(n, function () { done(here + '/' + n) }) })
        if (kind === 'save') names.filter(function (n) { return !isFolder(here + '/' + n) && fits(n) }).forEach(function (n) { entry(n, function () { name.value = n }) })
        if (list.childElementCount === 0) make('p', 'Nothing here yet.', list)
      }
      add('Cancel', function () { done('') })
      if (kind !== 'file' && o.canCreate) {
        add('New folder', function () {
          const made = (prompt('The name of the folder') || '').trim().replace(/[\\/]/g, '-')
          if (made === '' || made === '.' || made === '..') return
          if (!easyfs.exists(here + '/' + made)) easyfs.mkdir(here + '/' + made)
          if (isFolder(here + '/' + made)) { here += '/' + made; show() }
        })
      }
      if (kind === 'folder') add('Choose this folder', function () { done(here) }, true)
      if (kind === 'save') add('Save', save, true)
      if (kind === 'file') {
        add('From this computer…', function () {
          const input = make('input')
          input.type = 'file'
          const ends = String(o.patterns || '').split(';').map(function (p) { return p.trim().replace(/^\*/, '') }).filter(function (p) { return /^\.\w+$/.test(p) })
          if (ends.length > 0) input.accept = ends.join(',')
          input.onchange = async function () {
            const file = input.files[0]
            if (!file) return
            easyfs.mkdir('/tmp/chosen')
            const path = '/tmp/chosen/' + file.name.replace(/[\\/]/g, '-')
            easyfs.writeFile(path, new Uint8Array(await file.arrayBuffer()))
            done(path)
          }
          input.click()
        }, true)
      }
      show()
    })
  }

  function message(o) {
    return dialog(o.title || 'Message', function (box, done) {
      make('p', o.message, box)
      const add = buttons(box)
      // As on Windows and Linux, a question has Yes and No whatever it asks for, but these are the app's own.
      const names = o.buttons && o.buttons.length > 0 ? o.buttons : o.type === 'question' ? ['No', 'Yes'] : ['OK']
      names.forEach(function (text) { add(text, function () { done(text) }, text === (o.default || names[names.length - 1])) })
    })
  }

  // link asks before it opens an address: the click lets the browser open the tab.
  function link(o) {
    const address = String(o.message)
    if (!/^(https?|mailto):/i.test(address)) return Promise.resolve('')
    return dialog(o.title, function (box, done) {
      make('p', address, box)
      const add = buttons(box)
      add('Cancel', function () { done('') })
      add('Open', function () { window.open(address, '_blank', 'noopener'); done('') }, true)
    })
  }

  function pasted() {
    return dialog('Paste the text here', function (box, done) {
      const text = make('textarea', '', box)
      text.setAttribute('aria-label', 'Text')
      const add = buttons(box)
      add('Cancel', function () { done('') })
      add('Use it', function () { done(text.value) }, true)
    })
  }

  return {
    // open builds the page of the app and shows it. receive(text) gets each message of the page.
    open: async function (settings, receive) {
      const o = JSON.parse(settings)
      app = trimSlashes(o.dir)
      folder = wailsFolder(app)
      if (folder === '') throw new Error('there is no wails.json next to the program')
      if (!easyfs.exists('/' + folder + '/index.html')) throw new Error('there is no index.html in ' + folder)
      goNoTimeLimit() // the program ends when its window is closed
      try {
        await webPage.window.open(folder, { title: o.title || app.split('/').pop(), script: o.script, receive: receive })
      } catch (err) {
        const errors = err.details && err.details.errors
        throw new Error('the page of the app: ' + (errors ? errors.slice(0, 5).map(problemText).join('\n') : err.message + (err.hint ? '. ' + err.hint : '')))
      }
      return ''
    },
    exec: function (script) { webPage.window.exec(folder, script) },
    reload: function () { webPage.window.reload(folder) },
    title: function (text) { webPage.window.title(folder, text) },
    size: function () { return webPage.window.size(folder) },
    close: function () {
      if (closeDialog) closeDialog()
      webPage.window.close(folder)
    },
    // ended is called when the program in the folder dir has ended, also by Stop or a crash: its window goes too.
    ended: function (dir) {
      if (app === '' || trimSlashes(dir) !== app) return
      goWails.close()
      app = folder = ''
    },
    ask: function (kind, settings) {
      const o = JSON.parse(settings)
      return kind === 'message' ? message(o) : kind === 'link' ? link(o) : browse(kind, o)
    },
    paste: function () { return navigator.clipboard.readText().catch(pasted) },
    download: function (name, base64) {
      const link = make('a')
      link.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(base64), function (c) { return c.charCodeAt(0) })]))
      link.download = name
      link.click()
      setTimeout(function () { URL.revokeObjectURL(link.href) }, 60000)
    },
  }
})()
