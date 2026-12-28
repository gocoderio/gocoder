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

test('a README stays hidden when a file opens as on load, and opens on request without disrupting Run', async function (t) {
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

  const link = document.getElementById('openRunReadme')
  const panel = document.getElementById('first')
  updateRunReadme(true)
  t.ok(!panel.inert && !shows(), 'open files stay open')
  closeNavigation()
  updateRunReadme(true)
  t.ok(panel.inert && !link.hidden, 'Run stays closed and offers README')
  const output = document.getElementById('output')
  output.textContent = 'program result'
  link.click()
  t.equal(output.textContent, 'program result')
  t.ok(shows() && !panel.inert, 'shown on request')
  t.match(document.querySelector('#readmeContent').textContent, /Read me first/)
  t.equal(document.querySelector('#fileName').title, folder + '/main.go', 'the same file in the editor')
  const heading = document.querySelector('#readmeContent h1')
  link.click()
  t.ok(document.querySelector('#readmeContent h1') === heading, 'not made again when it shows already')

  openWithoutReadme(folder + '/main.go')
  t.ok(!shows(), 'hidden again')
  pathOpen(folder)
  t.ok(shows(), 'shown after a click on the folder')
  t.ok(document.querySelector('#fileTools #saveState'))
  t.equal(document.querySelector('#fileTools button, #fileTools [role="button"]'), null)
  t.ok(document.querySelector('#filesHead #download-button'))
  document.querySelector('#readmeHead #editReadme').click()
  t.equal(document.querySelector('#fileName').title, folder + '/README.md')

  openWithoutReadme(folder + '/plain/main.go')
  updateRunReadme(true)
  t.ok(!shows() && !link.hidden, 'nested file offers project README')
  closeNavigation()
  const next = document.createElement('a')
  next.id = folder
  t.stub(window, 'lessonBeside', () => next)
  nextOpen()
  t.ok(panel.inert, 'Next lesson keeps navigation closed')
  t.equal(trimSlashes(currentPath), folder)
  await gocoder.projects.remove(name, ['README.md'])
  updateRunReadme()
  t.ok(link.hidden, 'no README link when absent')
})

test('only the confirmed project and its descendants have a project-relative path', function (t) {
  const session = {locked:true, name:'demo'}, root = PROJECTS + '/demo'
  t.equal(selectedRoot('/' + root + '/', session), root)
  t.equal(selectedRoot(root + '/sub', session), root)
  t.equal(selectedRoot(root + '-other', session), '')
  t.equal(selectedRoot(root, {locked:false}), '')
})

test('the panel of the files closes all the way to the left, and opens again', function (t) {
  const first = document.getElementById('first')
  t.after(showFiles)
  const button = document.querySelector('#filesToggle')
  t.ok(!document.querySelector('#separator'))
  first.style.width = '300px'
  closeNavigation()
  t.ok(first.offsetWidth <= 5, 'closed, not ' + first.offsetWidth + ' wide')
  restoreLayout()
  t.ok(first.offsetWidth <= 5, 'still closed after restoreLayout')
  button.click()
  t.equal(first.style.width, '240px')
  t.equal(button.getAttribute('aria-expanded'), 'true')
  t.ok(!first.inert)
  toggleFiles(currentPath)
  t.equal(first.offsetWidth, 0)
  t.equal(button.getAttribute('aria-expanded'), 'false')
  t.ok(first.inert)
  button.click()
  t.equal(first.style.width, '240px')
  button.click()
  t.equal(first.offsetWidth, 0)
})

test('the trash can of a row asks first, says how many files go, and deletes only on yes', async function (t) {
  const name = 'jstest-trash-' + Date.now().toString(36)
  const folder = PROJECTS + '/' + name
  const row = function (path) { return [...document.querySelectorAll('#fileDirs button')].find(function (row) { return row.dataset.path === path }) }
  const hover = function (path) { row(path).dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })) }
  const trash = document.querySelector('#trashButton')
  const question = function () { return document.querySelector('#deleteQuestion') }
  t.after(function () { if (question()) question().close(); if (easyfs.exists('/' + folder)) return gocoder.projects.remove(name) })
  await gocoder.projects.write(name, { 'main.go': 'package main\nfunc main() {}\n', 'docs/a.txt': 'a\n', 'docs/more/b.txt': 'b\n', 'docs/more/c.txt': 'c\n' })

  openWithoutReadme(folder + '/main.go')
  t.equal(trash.style.display, 'none', 'no trash can before the mouse is on a row')
  hover(folder + '/docs')
  t.equal(trash.style.display, 'block')
  t.equal(trash.dataset.path, folder + '/docs')
  trash.click()
  t.match(question().textContent, /Delete the folder docs\?/)
  t.match(question().textContent, /3 files will be deleted/)
  t.equal(document.activeElement.id, 'deleteNo', 'the keyboard is on Cancel')
  document.querySelector('#deleteNo').click()
  await t.until(function () { return !question() }, 1000, 'the question to close')
  t.ok(easyfs.exists('/' + folder + '/docs/more/c.txt'), 'Cancel deletes nothing')

  hover(folder + '/docs')
  trash.click()
  document.querySelector('#deleteYes').click()
  t.ok(!easyfs.exists('/' + folder + '/docs'), 'the folder is gone')
  t.ok(!row(folder + '/docs'), 'also from the list')
  t.equal(document.querySelector('#fileName').title, folder + '/main.go', 'the open file stays')
  await t.until(function () { return !question() }, 1000, 'the question to close')

  row(folder + '/main.go').dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }))
  t.match(question().textContent, /1 file will be deleted\./)
  document.querySelector('#deleteYes').click()
  t.ok(!easyfs.exists('/' + folder + '/main.go'))
  t.equal(document.querySelector('#fileName').title, '', 'the editor is empty')
  t.equal(editor.getValue(), '')

  for (const path of ['home', 'home/src', PROJECTS]) t.ok(!canDelete(path), 'no trash can for ' + path)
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
