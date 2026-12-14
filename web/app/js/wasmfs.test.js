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
