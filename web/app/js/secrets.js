// Hiding the values of a secrets file. A file such as .env holds passwords and keys, and the editor
// showed them for as long as the file was open: to someone who looks at the screen, and to an agent,
// which sees a picture of the page after each step. Now the editor shows dots in place of each value
// until the person clicks or types in the file, and again when they leave it. Only what
// the editor draws changes: the file, and what a script reads of it, are as they were.

// secretFile tells whether a file holds secrets, by its name: .env, .env.local and such, and .dev.vars.
function secretFile(path) {
  const name = String(path || '').split('/').pop()
  return name === '.env' || name.startsWith('.env.') || name === '.dev.vars'
}

// secretValues gives where the values are in the text of a secrets file: { line, from, to } for each
// line NAME=value, from 0. Comments, lines without a name and empty values have none. A value in quotes
// can go over several lines, such as a private key, as envLines in webpage.js reads it: then end is its last
// line, which to is in.
function secretValues(text) {
  const found = []
  const value = /^([ \t]*(?:export[ \t]+)?[A-Za-z_][\w.]*[ \t]*=[ \t]*)((?:'(?:\\'|[^'])*'|"(?:\\"|[^"])*"|`(?:\\`|[^`])*`)(?=[ \t]*(?:#.*)?$)|.*)/gm
  let line = 0
  let at = 0 // where line starts
  for (const m of String(text).replace(/\r\n?/g, '\n').matchAll(value)) {
    const before = m.input.slice(at, m.index).split('\n')
    line += before.length - 1
    at = m.index
    const rest = /^.*/.exec(m.input.slice(m.index + m[0].length))[0] // a comment after the quotes
    const lines = (m[2] + rest).trimEnd().split('\n')
    if (lines[0] === '' && lines.length === 1) continue
    const last = lines[lines.length - 1].length
    const one = { line: line, from: m[1].length, to: lines.length === 1 ? m[1].length + last : last }
    if (lines.length > 1) one.end = line + lines.length - 1
    found.push(one)
  }
  return found
}

// showSecrets shows the values of the file in the editor again.
function showSecrets(editor) {
  editor.getAllMarks().forEach(function (mark) { if (mark.secretValue) mark.clear() })
}

// hideSecrets shows dots in place of each value of the file in the editor, and says how many.
function hideSecrets(editor) {
  showSecrets(editor)
  return secretValues(editor.getValue()).map(function (value) {
    const dots = document.createElement('span')
    dots.className = 'secretHidden'
    dots.textContent = '\u2022\u2022\u2022\u2022\u2022\u2022\u2022\u2022'
    dots.title = 'Hidden while you are not typing in this file. Click to show.'
    dots.style.cssText = 'color: #777; letter-spacing: 1px; cursor: text;'
    const mark = editor.markText({ line: value.line, ch: value.from }, { line: value.end === undefined ? value.line : value.end, ch: value.to }, { replacedWith: dots })
    mark.secretValue = true
    return mark
  }).length
}

// watchSecrets hides the values of a secrets file in the editor until the person clicks or types in
// it: when the file is opened or changed by a script, and when they leave the editor or the window.
// Opening a file puts the cursor in the editor, so the cursor alone does not show the values. pathOf
// gives the path of the file that the editor shows.
function watchSecrets(editor, pathOf) {
  const hide = function () { if (secretFile(pathOf())) hideSecrets(editor) }
  // Only a click or a key in the file's text shows them: GoCoder puts panels in the editor's box, such
  // as the changes to review, and a click on Approve there showed every value.
  const show = function (event) {
    const at = event && event.target
    if (at && !editor.getScrollerElement().contains(at) && at !== editor.getInputField()) return
    showSecrets(editor)
  }
  const box = editor.getWrapperElement()
  box.addEventListener('mousedown', show, true)
  box.addEventListener('touchstart', show, true)
  box.addEventListener('keydown', show, true)
  editor.on('blur', hide)
  // The path of a file is set a moment after its text.
  const opened = function () { [0, 60, 250].forEach(function (ms) { setTimeout(hide, ms) }) }
  editor.on('change', function (cm, change) { if (change.origin === 'setValue') opened() })
  editor.on('swapDoc', opened)
  window.addEventListener('blur', hide)
  hide()
}

// The editor of the page is made after this script is read.
(function start(tries) {
  if (window.editor && typeof window.editor.on === 'function') watchSecrets(window.editor, function () { const name = document.getElementById('fileName'); return name ? name.title : '' })
  else if (tries < 150) setTimeout(function () { start(tries + 1) }, 200)
})(0)
