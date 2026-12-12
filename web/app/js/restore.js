// When a program does not compile, and the user has changed the file with the error, this
// offers to show the changes and to put back the original of that file. Only a built-in file
// or one of a downloaded module has an original.

const sameLines = function (text) { return text.replace(/\r\n?/g, '\n') } // as the editor has them

// originalText returns a promise of the text of a file before any change, or of null.
async function originalText(path) {
  const builtIn = fileStore.builtIn(path)
  return builtIn !== null ? builtIn : goOriginal(path)
}

function isOpen(path) {
  return trimSlashes(document.querySelector('#fileName').title) === trimSlashes(path)
}

// putText replaces the text of a file, also in the editor if it is open there.
function putText(path, text) {
  fileStore.saveEditor() // first, or it would write over this file later
  easyfs.writeFile(path, text)
  if (isOpen(path)) editor.setValue(text)
  fileStore.changed()
}

// offerOriginal is called when a program that Run started has ended, with its standard error.
async function offerOriginal(stderr) {
  if (!stderr.startsWith('Program compile error=[')) return
  const at = /\[(home\/src\/[^\n]*?\.go):\d+/.exec(stderr)
  const path = '/' + trimSlashes(at ? at[1] : document.querySelector('#fileName').title)
  if (!path.endsWith('.go') || !easyfs.exists(path)) return
  const offer = document.createElement('div') // here at once: the next run removes it, also while this waits
  offer.className = 'hint'
  document.querySelector('#output').appendChild(offer)
  const found = await originalText(path)
  if (found === null || !offer.isConnected) return
  const original = sameLines(found)
  fileStore.saveEditor()
  if (sameLines(easyfs.readTextFile(path)) !== original) showOffer(offer, path, original)
}

function showOffer(offer, path, original) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const button = function (text, click) {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = text
    b.onclick = click
    return b
  }
  const now = function () {
    fileStore.saveEditor()
    return easyfs.exists(path) ? sameLines(easyfs.readTextFile(path)) : ''
  }
  const restore = function () {
    const before = now()
    closeFileView()
    putText(path, original)
    const undo = button('Undo', function () {
      if (now() !== original) {
        offer.replaceChildren('You have changed ' + name + ' again, so this cannot be undone here.')
        return
      }
      putText(path, before)
      showOffer(offer, path, original)
    })
    offer.replaceChildren(name + ' is the original again. ', undo)
    undo.focus()
  }
  offer.title = path
  offer.replaceChildren('You have changed ' + name + '. ',
    button('See changes', function () {
      closeFileView()
      showOverEditor('Your changes to ' + name, path, button('Restore the original', restore), changesView(original, now()))
    }), ' ',
    button('Restore the original', restore))
  const output = document.querySelector('#output')
  output.scrollTop = output.scrollHeight
}

// changesView shows the lines that differ, with a few lines around them.
function changesView(before, after) {
  const AROUND = 3
  const lines = changedLines(before.split('\n'), after.split('\n'))
  const view = document.createElement('pre')
  view.tabIndex = 0 // to scroll with the keyboard
  const add = function (kind, text) {
    const line = document.createElement('div')
    line.className = kind
    line.textContent = text
    view.appendChild(line)
  }
  let last = -1 // the last line that was shown
  lines.forEach(function (line, i) {
    const near = lines.slice(Math.max(0, i - AROUND), i + AROUND + 1).some(function (l) { return l.kind !== 'same' })
    if (!near) return
    if (i > last + 1) add('skipped', '⋯')
    last = i
    add(line.kind, { same: '  ', added: '+ ', removed: '− ' }[line.kind] + line.text)
  })
  if (last === -1) add('skipped', 'There are no changes.')
  else if (last < lines.length - 1) add('skipped', '⋯')
  return view
}

// changedLines returns the lines of both texts in order, as { kind, text }: 'same' in both,
// 'removed' if it is only in a, or 'added' if it is only in b.
function changedLines(a, b) {
  const MAX = 4000000 // cells of the table below
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const line = function (kind) { return function (text) { return { kind: kind, text: text } } }
  const x = a.slice(start, a.length - end), y = b.slice(start, b.length - end)
  let middle = []
  if (x.length * y.length > MAX) {
    middle = x.map(line('removed')).concat(y.map(line('added'))) // too much to compare
  } else {
    // common[i * width + j] is how many lines x from i and y from j have in common, in order.
    const width = y.length + 1
    const common = new Uint32Array((x.length + 1) * width)
    for (let i = x.length - 1; i >= 0; i--) {
      for (let j = y.length - 1; j >= 0; j--) {
        common[i * width + j] = x[i] === y[j] ? common[(i + 1) * width + j + 1] + 1
          : Math.max(common[(i + 1) * width + j], common[i * width + j + 1])
      }
    }
    let i = 0, j = 0
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        middle.push({ kind: 'same', text: x[i++] })
        j++
      } else if (j === y.length || (i < x.length && common[(i + 1) * width + j] >= common[i * width + j + 1])) {
        middle.push({ kind: 'removed', text: x[i++] })
      } else {
        middle.push({ kind: 'added', text: y[j++] })
      }
    }
  }
  return a.slice(0, start).map(line('same')).concat(middle, a.slice(a.length - end).map(line('same')))
}
