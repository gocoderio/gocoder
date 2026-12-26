// Tests of web/app/wasm/wasm_fs.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

test('defaultFile opens a file that is there: Go first, then the start of a web page', function (t) {
  const there = function (files) { return function (path) { return files.includes(path) } }
  t.equal(defaultFile('p', ['README.md', 'main.go', 'x.go'], there([])), 'p/main.go')
  t.equal(defaultFile('p', ['README.md', 'calc.go', 'calc_test.go'], there([])), 'p/calc.go')
  t.equal(defaultFile('p', ['README.md', 'start.js'], there([])), 'p/start.js')
  t.equal(defaultFile('p', ['README.md', 'index.html', 'package.json', 'src'], there(['p/src/main.tsx'])), 'p/src/main.tsx')
  t.equal(defaultFile('p', ['README.md', 'index.html', 'package.json'], there([])), 'p/index.html')
  t.equal(defaultFile('p', ['README.md', 'package.json', 'notes.txt'], there([])), 'p/package.json')
  t.equal(defaultFile('p', ['README.md', 'notes.txt'], there([])), 'p/notes.txt')
  t.equal(defaultFile('p', ['README.md'], there([])), 'p/main.go', 'a new folder: main.go, to write')
})

test('opening a folder of a web page shows its start in the editor, not a main.go that is not there', async function (t) {
  const name = 'jstest-open-' + Date.now().toString(36)
  t.after(function () { return gocoder.projects.remove(name) })
  await gocoder.projects.write(name, { 'README.md': '# A page\n', 'index.html': '<div id="root"></div>', 'package.json': '{}', 'src/main.tsx': 'console.log(1)\n' })
  pathOpen(PROJECTS + '/' + name)
  await t.until(function () { return document.querySelector('#fileName').title.endsWith('/src/main.tsx') }, 2000, 'src/main.tsx in the editor, not ' + document.querySelector('#fileName').title)
  t.equal(editor.getValue(), 'console.log(1)\n')
})

test('a README stays hidden when a file opens as on load, and shows on Run and when its folder opens', async function (t) {
  const name = 'jstest-readme-' + Date.now().toString(36)
  const folder = PROJECTS + '/' + name
  const shows = function () { return document.querySelector('#readme').style.display === 'block' }
  t.after(function () { return gocoder.projects.remove(name) })
  await gocoder.projects.write(name, { 'README.md': '# Read me first\n', 'main.go': 'package main\nfunc main() {}\n', 'plain/main.go': 'package main\nfunc main() {}\n' })
  t.ok(hasReadme(folder), 'a folder with a README.md')
  t.ok(!hasReadme(folder + '/plain'), 'a folder without one')

  openWithoutReadme('/' + folder + '/main.go')
  t.ok(!shows(), 'hidden after openWithoutReadme')
  t.equal(document.querySelector('#files').style.display, 'block', 'the list of files')
  t.equal(document.querySelector('#fileName').title, folder + '/main.go')
  t.equal(trimSlashes(currentPath), folder)

  showReadmeOfRun()
  t.ok(shows(), 'shown on Run')
  t.match(document.querySelector('#readmeContent').textContent, /Read me first/)
  t.equal(document.querySelector('#fileName').title, folder + '/main.go', 'the same file in the editor')
  const heading = document.querySelector('#readmeContent h1')
  showReadmeOfRun()
  t.ok(document.querySelector('#readmeContent h1') === heading, 'not made again when it shows already')

  openWithoutReadme(folder + '/main.go')
  t.ok(!shows(), 'hidden again')
  pathOpen(folder)
  t.ok(shows(), 'shown after a click on the folder')

  openWithoutReadme(folder + '/plain/main.go')
  showReadmeOfRun()
  t.ok(!shows(), 'a folder without a README shows none on Run')
})

test('the panel of the files closes all the way to the left, and opens again', function (t) {
  const first = document.getElementById('first')
  t.after(showFiles)
  panelDragged = true
  first.style.width = '300px'
  closeNavigation()
  t.ok(first.offsetWidth <= 5, 'closed, not ' + first.offsetWidth + ' wide')
  restoreLayout()
  t.ok(first.offsetWidth <= 5, 'still closed after restoreLayout')
  showFiles()
  t.equal(first.offsetWidth, 200, 'open')
})

test('the folder that is open is kept for the next load, also without an open file', async function (t) {
  const name = 'jstest-place-' + Date.now().toString(36)
  const folder = PROJECTS + '/' + name
  t.after(function () { return gocoder.projects.remove(name) })
  await gocoder.projects.write(name, { 'README.md': '# Read me\n', 'main.go': 'package main\nfunc main() {}\n', 'docs/a.txt': 'a\n' })

  pathOpen(folder + '/docs')
  t.deepEqual(fileStore.whatIsOpen(), { path: '', folder: folder + '/docs' }, 'a folder without an open file')
  const place = fileStore.placeOf(fileStore.whatIsOpen())
  pathOpen(folder)
  openWithoutReadme(place.path, place.folder)
  t.equal(trimSlashes(currentPath), folder + '/docs')
  t.equal(document.querySelector('#fileName').title, '')
  t.equal(document.querySelector('#fileName').textContent, '', 'no name of a file after the folder')
  t.equal(document.querySelector('#readme').style.display, 'none')

  openWithoutReadme(folder + '/docs/a.txt', folder)
  t.deepEqual(fileStore.whatIsOpen(), { path: folder + '/docs/a.txt', folder: folder }, 'a file of a folder in it')

  t.deepEqual(fileStore.placeOf({ path: folder + '/gone.go', folder: folder }), { path: '', folder: folder }, 'the file is gone')
  t.deepEqual(fileStore.placeOf({ path: folder + '/main.go' }), { path: folder + '/main.go', folder: folder }, 'saved by an earlier version')
  t.equal(fileStore.placeOf({ path: '', folder: folder + '/gone' }), null)
  t.equal(fileStore.placeOf({ path: '', folder: '' }), null)
})
