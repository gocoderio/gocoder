// Links to a program and what it printed, which gocoder.link() makes: .../app/#run=<data>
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

// programLink makes the link. program is { files, folder, args, stdin, stdout, stderr }.
async function programLink(program) {
  const cut = function (text) {
    return text.length > LINK_OUTPUT ? '…\n' + text.slice(-LINK_OUTPUT) : text
  }
  const json = JSON.stringify(Object.assign({}, program, { stdout: cut(program.stdout), stderr: cut(program.stderr) }))
  const bytes = new TextEncoder().encode(json)
  if (bytes.length > LINK_MAX) throw new Error('gocoder.link: the program is too large for a link')
  const packed = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
  let binary = ''
  packed.forEach(function (byte) { binary += String.fromCharCode(byte) })
  const data = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  // Nobody else can open an address of this computer.
  const page = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) ? 'https://gocoder.io/app/' : location.origin + location.pathname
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
  note.textContent = 'This is a shared program, and the output that came with the link.' +
    (changed ? ' You have opened it before, and the files here have your changes.' : '') + ' It has not run here: click Run for that.'
  output.append(errors, note)
  output.scrollTop = output.scrollHeight
}

// linkData returns the data when the address of the page is such a link, and otherwise ''.
function linkData() {
  return location.hash.startsWith('#run=') ? location.hash.slice('#run='.length) : ''
}

// A link that is opened where GoCoder is open already does not load the page again.
window.addEventListener('hashchange', function () {
  if (linkData() !== '') engineFirstReady.then(function () { openLink(linkData()) })
})
