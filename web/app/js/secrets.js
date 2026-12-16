// Hiding the values of a secrets file. A file such as .env holds passwords and keys, and the editor
// showed them for as long as the file was open: to someone who looks at the screen, and to an agent,
// which sees a picture of the page after each step. Now the editor shows dots in place of each value
// while the person is not typing in the file, and the values again when they click in it. Only what
// the editor draws changes: the file, and what a script reads of it, are as they were.

// secretFile tells whether a file holds secrets, by its name: .env, .env.local and such, and .dev.vars.
function secretFile(path) {
  const name = String(path || '').split('/').pop()
  return name === '.env' || name.startsWith('.env.') || name === '.dev.vars'
}

// secretValues gives where the values are in the text of a secrets file: { line, from, to } for each
// line NAME=value, from 0. Comments, lines without a name and empty values have none.
function secretValues(text) {
  const found = []
  String(text).split('\n').forEach(function (line, at) {
    const parts = /^(\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_.]*\s*=\s*)(.*?)\s*$/.exec(line)
    if (parts && parts[2] !== '') found.push({ line: at, from: parts[1].length, to: parts[1].length + parts[2].length })
  })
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
    const mark = editor.markText({ line: value.line, ch: value.from }, { line: value.line, ch: value.to }, { replacedWith: dots })
    mark.secretValue = true
    return mark
  }).length
}

// watchSecrets hides the values of a secrets file in the editor while the person is not in it: when
// the file is opened or changed by a script, and when they leave the editor or the window. pathOf
// gives the path of the file that the editor shows.
function watchSecrets(editor, pathOf) {
  const hide = function () { if (secretFile(pathOf())) hideSecrets(editor) }
  const hideIfAway = function () { if (!editor.hasFocus()) hide() }
  editor.on('focus', function () { showSecrets(editor) })
  editor.on('blur', hide)
  // The path of a file is set a moment after its text.
  editor.on('change', function (cm, change) { if (change.origin === 'setValue') { setTimeout(hideIfAway, 0); setTimeout(hideIfAway, 60) } })
  editor.on('swapDoc', function () { setTimeout(hideIfAway, 0); setTimeout(hideIfAway, 60) })
  window.addEventListener('blur', hide)
  hideIfAway()
}

// The editor of the page is made after this script is read.
(function start(tries) {
  if (window.editor && typeof window.editor.on === 'function') watchSecrets(window.editor, function () { const name = document.getElementById('fileName'); return name ? name.title : '' })
  else if (tries < 150) setTimeout(function () { start(tries + 1) }, 200)
})(0)
