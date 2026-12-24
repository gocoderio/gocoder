// Tests of web/app/js/gocode.js: gocoder.self.jsTest() runs them in a preview of GoCoder. What it finds
// is tested in whouses_test.go.

test('gocoder.code.uses tells a method from a function with the same name, and leaves out comments', async function (t) {
  const name = 'jstest-gocode'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  await gocoder.projects.create(name, { 'main.go': 'package main\n\n// get\ntype box struct{}\n\nfunc (box) get() {}\n\nfunc get() {}\n\nfunc main() {\n\tbox{}.get()\n\tget()\n\tget()\n}\n', 'web/a.js': 'get()\n' })
  t.after(function () { return gocoder.projects.remove(name) })
  const both = await gocoder.code.uses(name, 'get')
  t.ok(both.ok, JSON.stringify(both.error))
  t.deepEqual(both.found.map(function (f) { return [f.kind, f.name, f.line, f.count] }), [['method', 'box.get', 6, 1], ['func', 'get', 8, 2]])
  t.deepEqual(both.found[0].uses, [{ call: true, file: 'main.go', in: 'main', line: 11, text: 'box{}.get()' }])
  const one = await gocoder.code.uses(name, 'box.get', { max: 0 })
  t.deepEqual([one.found.length, one.found[0].uses.length, one.found[0].count, one.truncated], [1, 0, 1, true])
  t.match((await gocoder.code.uses(name, 'none')).hint, /gocoder\.projects\.where/)
  t.equal((await gocoder.code.uses(name, 'fromPage')).ok, true)
  t.equal((await gocoder.code.uses(name, 'a b')).ok, false)
  t.equal((await gocoder.code.uses('jstest-not-there', 'get')).error.kind, 'missing')
})

test('gocoder.code.uses gives the answer of one language when the other fails', async function (t) {
  const name = 'jstest-bothcode'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  await gocoder.projects.create(name, {
    'go.mod': 'module example.com/both\n\ngo 1.24\n',
    'main.go': 'package main\n\nfunc save() {}\n\nfunc main() { save() }\n',
    'web/a.ts': 'export function save() {}\n',
  })
  t.after(function () { return gocoder.projects.remove(name) })
  let asked = 0
  t.stub(tsCode, 'uses', async function () { asked++; throw new ApiError('internal', 'npm cannot be reached') })
  const go = await gocoder.code.uses(name, 'save')
  t.ok(go.ok, JSON.stringify(go.error))
  t.deepEqual(go.found.map(function (f) { return f.file + ' ' + f.count }), ['main.go 1'])
  t.deepEqual(go.missing, [{ language: 'TypeScript', why: 'npm cannot be reached' }])
  t.match(go.hint, /^This is not complete: the TypeScript files were not searched/)
  const file = await gocoder.code.uses(name, 'save', { file: 'main.go' })
  t.deepEqual([file.ok, file.missing, asked], [true, undefined, 1], 'a question about a Go file does not ask TypeScript')
  t.match((await gocoder.code.uses(name, 'save', { file: 'web/a.ts' })).error.message, /npm cannot be reached/)
  // The other way round.
  t.stub(tsCode, 'uses', async function () { return { found: [{ name: 'save', kind: 'func', file: 'web/a.ts', line: 1, text: '', uses: [], imports: 0 }], unsure: [], more: 0, memory: 1 } })
  t.stub(window, 'goWhoUses', async function () { return JSON.stringify({ error: 'there are no Go files' }) })
  const ts = await gocoder.code.uses(name, 'save')
  t.deepEqual([ts.ok, ts.found.length, ts.missing], [true, 1, [{ language: 'Go', why: 'there are no Go files' }]])
})
