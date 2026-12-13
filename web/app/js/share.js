// Links to a program and what it printed: .../app/#run=<data>  The Share button makes them, and
// gocoder.link() does for scripts.
//
// The data is JSON, compressed, in base64 with - and _. A browser does not send the part of an
// address after # to the server, so whoever has the link has the program, and nobody else.
// Opening a link shows the program and what it printed. It never runs it: a program can use the
// page, and so the files that the user has saved.

const LINK_OUTPUT = 4000 // characters of what it printed that a link holds
const LINK_MAX = 2000000 // bytes of JSON

// isFilePath reports whether path names a file in a folder, such as main.go or calc/calc.go.
function isFilePath(path) {
  return /^[^/\\\s]+(\/[^/\\\s]+)*$/.test(path) && !/(^|\/)\.{1,2}(\/|$)/.test(path)
}

// openFirstFile opens main.go of folder in the editor, or the first Go file there. files are the
// names of the files in dir, and folder is dir or a folder in it.
function openFirstFile(dir, folder, files) {
  const first = files.find(function (name) { return name.endsWith('.go') && getPath(dir + '/' + name) === folder })
  showFiles()
  pathOpen(easyfs.exists('/' + folder + '/main.go') ? folder + '/main.go' : first ? dir + '/' + first : dir)
}

// base64 returns the bytes as text.
function base64(bytes) {
  let binary = ''
  bytes.forEach(function (byte) { binary += String.fromCharCode(byte) })
  return btoa(binary)
}

// programLink makes the link. program is { files, folder, args, stdin, stdout, stderr }.
async function programLink(program) {
  const cut = function (text) {
    return text.length > LINK_OUTPUT ? '…\n' + text.slice(-LINK_OUTPUT) : text
  }
  const json = JSON.stringify(Object.assign({}, program, { stdout: cut(program.stdout), stderr: cut(program.stderr) }))
  const bytes = new TextEncoder().encode(json)
  if (bytes.length > LINK_MAX) throw new Error('gocoder.link: the program is too large for a link')
  const packed = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
  const data = base64(packed).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  // Nobody else can open an address of this computer.
  const page = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'https://gocoder.io/app/' : location.origin + location.pathname.replace(/^\/preview\//, '/')
  return page + '#run=' + data
}

// readLink returns the program of the data in a link. It throws when the data is damaged.
async function readLink(data) {
  const binary = atob(data.replace(/-/g, '+').replace(/_/g, '/'))
  const bytes = Uint8Array.from(binary, function (c) { return c.charCodeAt(0) })
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const decoder = new TextDecoder()
  let json = ''
  for (let size = 0; ;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > LINK_MAX) throw new Error('it is too large')
    json += decoder.decode(value, { stream: true })
  }
  const program = JSON.parse(json)
  const names = Object.keys(program.files)
  const texts = [program.folder, program.args, program.stdin, program.stdout, program.stderr].concat(Object.values(program.files))
  if (names.length === 0 || !names.every(isFilePath) || program.folder !== '' && !isFilePath(program.folder) ||
      !texts.every(function (text) { return typeof text === 'string' })) {
    throw new Error('it does not hold a program')
  }
  return program
}

// openLink shows the program of a link, in a folder of its own.
async function openLink(data) {
  const output = document.querySelector('#output')
  let program
  try {
    program = await readLink(data)
  } catch (err) {
    console.error('GoCoder: could not read the link:', err)
    output.textContent = 'This link does not work. Part of it may be missing: some apps cut long links.'
    return
  }
  fileStore.saveEditor() // it may have changes to the same program
  const names = Object.keys(program.files)
  let hash = 0 // of the files, so that the same program gets the same folder
  for (const c of JSON.stringify(program.files)) hash = Math.imul(hash, 31) + c.codePointAt(0) | 0
  const dir = 'home/src/shared/' + (hash >>> 0).toString(16).padStart(8, '0')
  const folder = program.folder === '' ? dir : dir + '/' + program.folder
  let changed = false
  if (easyfs.exists('/' + dir)) { // opened before: it may have the user's changes
    changed = names.some(function (name) {
      return !easyfs.exists('/' + dir + '/' + name) || easyfs.readTextFile('/' + dir + '/' + name) !== program.files[name]
    })
  } else {
    names.forEach(function (name) { goAddFile(dir + '/' + name, program.files[name]) })
  }
  addressFolder = dir
  openFirstFile(dir, folder, names)
  programArgs.set(currentPath, program.args) // as js/options.js does
  programInput.set(currentPath, program.stdin)
  optionsFolder(currentPath)
  document.querySelector('#status').innerHTML = ''
  output.textContent = terminalText(program.stdout)
  const errors = document.createElement('b')
  errors.style.cssText = 'color:black;flex-basis:100%'
  errors.textContent = program.stderr
  const note = document.createElement('div')
  note.className = 'hint'
  const printed = program.stdout + program.stderr !== ''
  note.textContent = (printed ? 'This is a shared program, and the output that came with the link.' : 'This is a shared program.') +
    (changed ? ' You have opened it before, and the files here have your changes.' : '') + ' It has not run here: click Run for that.'
  output.append(errors, note)
  output.scrollTop = output.scrollHeight
}

// programFiles returns what the program in folder needs to run somewhere else, as { folder, files }
// for programLink: its Go files, those of the packages of its own module that it imports, go.mod,
// and the text files next to it that its source names.
function programFiles(folder) {
  let root = folder // the folder of its module
  while (root.startsWith('home/src/') && !easyfs.exists('/' + root + '/go.mod')) root = getPath(root)
  const hasMod = root.startsWith('home/src/')
  if (!hasMod) root = folder
  const read = function (path) { return easyfs.readTextFile('/' + path) }
  const declared = hasMod && /^\s*module\s+"?([^\s"]+)/m.exec(read(root + '/go.mod'))
  const module = declared ? declared[1] : root.replace(/^home\/src\//, '')
  const files = {}
  const folders = [folder]
  for (const dir of folders) { // it grows
    if (!easyfs.exists('/' + dir)) continue
    const names = easyfs.readdir('/' + dir).filter(function (name) { return !easyfs.stat('/' + dir + '/' + name).isDirectory })
    const inRoot = function (name) { return (dir + '/' + name).slice(root.length + 1) }
    let source = ''
    for (const name of names) {
      if (!name.endsWith('.go')) continue
      const text = files[inRoot(name)] = read(dir + '/' + name)
      source += text
      for (const m of text.matchAll(/"([^"\s]+)"/g)) { // the imports are among these
        if (m[1] !== module && !m[1].startsWith(module + '/')) continue
        const imported = root + m[1].slice(module.length)
        if (!folders.includes(imported)) folders.push(imported)
      }
    }
    for (const name of names) {
      if (!name.endsWith('.go') && isFilePath(name) && source.includes(name) && isText(dir + '/' + name)) files[inRoot(name)] = read(dir + '/' + name)
    }
  }
  const own = folder.slice(root.length + 1)
  if (!Object.keys(files).some(function (name) { return name.endsWith('.go') && getPath(name) === own })) return null
  if (hasMod) files['go.mod'] = read(root + '/go.mod')
  else if (folders.length > 1) files['go.mod'] = 'module ' + module + '\n' // the folder gets another name
  return { folder: own, files: files }
}

// lastRun is what the Run button last ran: { files, stdout, stderr }, with files as JSON.
let lastRun = null

// rememberRun is called when a program that the page shows has ended.
function rememberRun(folder, stdout, stderr) {
  const program = programFiles(trimSlashes(folder))
  lastRun = program && { files: JSON.stringify(program), stdout: stdout, stderr: stderr }
}

const LONG_LINK = 8000 // characters: some apps cut or refuse longer ones

// shareProgram is what the Share button does: it copies a link to the open program.
async function shareProgram() {
  const output = document.querySelector('#output')
  output.querySelectorAll('.shared').forEach(function (old) { old.remove() })
  const box = document.createElement('div')
  box.className = 'hint shared'
  const say = function (text) {
    box.prepend(text)
    output.append(box)
    output.scrollTop = output.scrollHeight
  }
  fileStore.saveEditor()
  const program = programFiles(trimSlashes(currentPath))
  if (program === null) {
    say('There is no Go program in this folder to share.')
    return
  }
  // What it printed, unless the program has changed since.
  const ran = running === 0 && lastRun !== null && lastRun.files === JSON.stringify(program)
  const args = document.querySelector('#argString').value
  const stdin = document.querySelector('#stdinText').value
  const making = programLink(Object.assign(program, { args: args, stdin: stdin, stdout: ran ? lastRun.stdout : '', stderr: ran ? lastRun.stderr : '' }))
  // Safari only lets a page copy while it handles a click, so this cannot wait for the link first.
  let copied = false
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': making.then(function (link) { return new Blob([link], { type: 'text/plain' }) }) })])
    copied = true
  } catch (err) {
    console.log('GoCoder: could not copy the link:', err)
  }
  let link
  try {
    link = await making
  } catch (err) {
    say('This program is too large for a link.')
    return
  }
  const field = document.createElement('input')
  field.type = 'text'
  field.readOnly = true
  field.value = link
  field.setAttribute('aria-label', 'Link to this program')
  field.onfocus = function () { field.select() }
  box.append(field)
  const holds = ['the program', args.trim() && 'its arguments', stdin && 'its input', ran && 'what it printed'].filter(Boolean)
  const list = holds.length === 1 ? holds[0] : holds.slice(0, -1).join(', ') + ' and ' + holds[holds.length - 1]
  say((copied ? 'Link copied.' : 'Copy this link.') + ' Whoever has it can see ' + list + '.' +
    (ran ? '' : ' Run the program first to share what it prints too.') +
    (link.length > LONG_LINK ? ' It is a long link, with ' + link.length + ' characters: some apps cut those.' : ''))
  if (!copied) field.focus()
}

// linkData returns the data when the address of the page is such a link, and otherwise ''.
function linkData() {
  return location.hash.startsWith('#run=') ? location.hash.slice('#run='.length) : ''
}

// The address of the page can also name a module to open: .../app/#github.com/dougwatson/ytd
const MODULE_ADDRESS = /^([\w.-]+\.[a-z]+\/[\w.~!-]+\/[\w.~!-]+)([\/@][\w.~!@\/+-]*)?$/i

// A link that is opened where GoCoder is open already does not load the page again.
window.addEventListener('hashchange', function () {
  engineFirstReady.then(function () {
    if (linkData() !== '') {
      openLink(linkData())
      return
    }
    const module = MODULE_ADDRESS.exec(location.hash.slice(1))
    if (!module) return // such as a heading of a README
    addressFolder = 'home/src/' + module[1]
    if (easyfs.exists('/' + addressFolder)) openModule(addressFolder) // it may have the user's changes
    else importModule(location.hash.slice(1), openModule)
  })
})

// openModule shows a module that is there: its README at the left, and its main.go.
function openModule(folder) {
  fileStore.saveEditor()
  document.querySelector('#fileName').title = '' // or that file stays open
  showNavigation()
  const readme = folder + '/README.md'
  pathOpen(easyfs.exists('/' + readme) ? readme : folder)
  if (document.querySelector('#fileName').title === '' && easyfs.exists('/' + folder + '/main.go')) openInEditor(folder + '/main.go')
  document.querySelector('#status').innerHTML = ''
  document.querySelector('#output').textContent = ''
}

// addressFolder is the folder of what the address of the page names. When the user opens something
// else, that part of the address goes: it would be wrong in a copy of the address, when the page
// is loaded again, and the same link would do nothing.
let addressFolder = (function () {
  const module = MODULE_ADDRESS.exec(location.hash.slice(1))
  return module ? 'home/src/' + module[1] : ''
})()
new MutationObserver(function () {
  const open = trimSlashes(document.querySelector('#fileName').title)
  if (addressFolder === '' || open === '' || open.startsWith(addressFolder + '/')) return
  addressFolder = ''
  history.replaceState(history.state, '', location.pathname + location.search)
}).observe(document.querySelector('#fileName'), { attributeFilter: ['title'] })
