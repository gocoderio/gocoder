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
  t.equal((await gocoder.code.uses(name, 'a b')).ok, false)
  t.equal((await gocoder.code.uses('jstest-not-there', 'get')).error.kind, 'missing')
})
