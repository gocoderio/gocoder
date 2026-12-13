// Shows files that are not text, such as a video that a program has made: the browser plays
// it. The editor must not open them, because it would save them as text, which damages them.

const MEDIA_TYPES = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', ogv: 'video/ogg',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', svg: 'image/svg+xml',
}

function mediaType(path) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return MEDIA_TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()] || ''
}

// isText reports whether the editor can show a file and save it again unchanged. A file that
// does not exist yet can.
function isText(path) {
  path = '/' + path.replace(/^\/+/, '')
  if (!easyfs.exists(path) || easyfs.stat(path).isDirectory) return true
  const data = easyfs.readFile(path)
  if (data.subarray(0, 8000).includes(0)) return false
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(data)
    return true
  } catch (err) {
    return false
  }
}

function fileURL(path, type) {
  return URL.createObjectURL(new Blob([easyfs.readFile(path)], { type: type || 'application/octet-stream' }))
}

let fileViewURL = '' // of the file that is shown, or ''

// showOverEditor shows content over the editor, which keeps what is open in it. Above it are
// the name, with path as its tooltip, the tool, and a button that closes it.
function showOverEditor(name, path, tool, content) {
  const view = document.createElement('div')
  view.id = 'fileView'
  view.setAttribute('role', 'dialog')
  view.setAttribute('aria-label', name)
  const bar = document.createElement('div')
  const title = document.createElement('b')
  title.textContent = name
  title.title = path
  const close = document.createElement('button')
  close.type = 'button'
  close.textContent = 'Close'
  close.onclick = closeFileView
  bar.append(title, tool, close)
  view.append(bar, content)
  view.onkeydown = function (event) {
    event.stopPropagation() // not for the file list or the editor
    if (event.key === 'Escape') closeFileView()
  }
  document.querySelector('.CodeMirror').appendChild(view)
  markOpenFile()
  close.focus()
}

// openFileView shows a file over the editor.
function openFileView(path) {
  path = '/' + path.replace(/^\/+/, '')
  closeFileView()
  const name = path.slice(path.lastIndexOf('/') + 1)
  const type = mediaType(path)
  fileViewURL = fileURL(path, type)
  const download = document.createElement('a')
  download.textContent = 'Download'
  download.href = fileViewURL
  download.download = name

  const cannot = function () {
    const text = document.createElement('p')
    text.textContent = type === '' ? 'This file is not text, so the editor cannot show it. Download it to use it.'
      : 'The browser cannot show this file. Download it to use it.'
    return text
  }
  let content
  if (type === '') {
    content = cannot()
  } else {
    const kind = type.split('/')[0]
    content = document.createElement(kind === 'image' ? 'img' : kind)
    if (kind === 'image') {
      content.alt = name
    } else {
      content.controls = true
      content.autoplay = true // the user has clicked to see it
    }
    content.onerror = function () { content.replaceWith(cannot()) }
    content.src = fileViewURL
  }
  showOverEditor(name, path, download, content)
}

function closeFileView() {
  const view = document.querySelector('#fileView')
  if (!view) return
  const player = view.querySelector('video, audio')
  if (player) player.pause()
  view.remove()
  URL.revokeObjectURL(fileViewURL)
  fileViewURL = ''
  markOpenFile()
}

// The list at the left also follows the file in the editor, whose path is this title.
new MutationObserver(markOpenFile).observe(document.querySelector('#fileName'), { attributeFilter: ['title'] })

// filesIn returns the paths of all files in a folder, '' being the top one.
function filesIn(folder) {
  const found = []
  const look = function (folder) {
    for (const name of easyfs.readdir(folder || '/')) {
      const path = folder + '/' + name
      if (easyfs.stat(path).isDirectory) look(path)
      else found.push(path)
    }
  }
  look(folder)
  return found.sort()
}

// filesSince returns the paths of the files that were written at or after time.
function filesSince(time) {
  return filesIn('').filter(function (path) { return easyfs.stat(path).modified.getTime() >= time })
}

const MAX_MADE = 6 // how many files are shown below the output
let thumbnails = [] // the URLs of the small pictures there

// showMadeFiles adds a button below the output for each video, sound or picture that the
// program has written since time.
function showMadeFiles(time) {
  thumbnails.forEach(URL.revokeObjectURL)
  thumbnails = []
  const made = filesSince(time).filter(function (path) { return mediaType(path) !== '' && easyfs.stat(path).size > 0 })
  if (made.length === 0) return
  const output = document.querySelector('#output')
  const row = document.createElement('div')
  row.className = 'madeFiles'
  made.slice(0, MAX_MADE).forEach(function (path) {
    const name = path.slice(path.lastIndexOf('/') + 1)
    const button = document.createElement('button')
    button.type = 'button'
    button.title = path
    if (mediaType(path).startsWith('image/')) {
      const picture = document.createElement('img')
      picture.src = fileURL(path, mediaType(path))
      picture.alt = ''
      thumbnails.push(picture.src)
      button.append(picture, 'Show ' + name)
    } else {
      button.textContent = '▶ Play ' + name
    }
    button.onclick = function () {
      if (easyfs.exists(path)) openFileView(path)
      else button.disabled = true // another program has removed it
    }
    row.appendChild(button)
  })
  if (made.length > MAX_MADE) row.append('and ' + (made.length - MAX_MADE) + ' more files')
  output.appendChild(row)
  output.scrollTop = output.scrollHeight
}
