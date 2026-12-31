// Tests of web/app/js/projects.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

test('fileMatcher takes files, folders and patterns', function (t) {
  const m = fileMatcher(['web/app/js/*.js', '*_test.go', 'scripts'])
  t.ok(m('web/app/js/self.js'))
  t.ok(!m('web/app/js/wasmin/cc.js'), '* stays in a folder')
  t.ok(m('testrun_test.go'))
  t.ok(m('sub/dir/x_test.go'), 'a pattern without / is for the name')
  t.ok(m('scripts/check-projects.js'), 'a folder')
  t.ok(!m('scriptsx/a.js'))
  t.ok(fileMatcher(['web/**/*.css'])('web/app/css/a.css'))
  t.ok(fileMatcher(['web/**/*.css'])('web/a.css'))
  t.ok(fileMatcher(['a?.go'])('ab.go'))
  t.ok(!fileMatcher(['a.go'])('a_go'), '. is a dot')
  t.throws(function () { fileMatcher(['']) }, /files is a list/)
})

test('outlineOf lists what Go defines', function (t) {
  const found = outlineOf('x.go', 'package main\n\nconst (\n\tA = 1\n\tB\n)\n\ntype T struct{}\n\nfunc (t *T) M() {}\n\nfunc main() {\n}\n\nvar v = 2\n')
  t.deepEqual(found.map(function (d) { return d.line + ' ' + d.kind + ' ' + d.name }),
    ['4 const A', '5 const B', '8 type T', '10 method M', '12 func main', '15 var v'])
})

test('outlineOf lists what TypeScript defines', function (t) {
  const found = outlineOf('x.tsx', ['export function A() {', 'export default function B() {', 'export const c = 1', 'interface D {', 'export type E = string', 'enum F { X }', 'class G {', '  private m(x: number): string {', '  }', '}', 'const h = () => 1'].join('\n'))
  t.deepEqual(found.map(function (d) { return d.kind + ' ' + d.name }), ['function A', 'function B', 'const c', 'interface D', 'type E', 'enum F', 'class G', 'member m', 'const h'])
})

test('project reads include both endpoints and stop at the last line', async function (t) {
  const name = 'jstest-range-' + Date.now().toString(36)
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'one\ntwo\nthree\nfour' })).ok)
  t.after(function () { return gocoder.projects.remove(name) })
  const middle = await gocoder.projects.read(name, 'a.txt', { lines: [2, 3] })
  t.equal(middle.text, '2\ttwo\n3\tthree')
  t.deepEqual([middle.first, middle.last, middle.lines], [2, 3, 4])
  const tail = await gocoder.projects.read(name, 'a.txt', { lines: [4, 10] })
  t.equal(tail.last, 4)
  t.equal(tail.text, '4\tfour')
})

test('grep limits results but preserves the total count and context', async function (t) {
  const name = 'jstest-grep-limit-' + Date.now().toString(36)
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'before\nhit one\nafter\nhit two' })).ok)
  t.after(function () { return gocoder.projects.remove(name) })
  const r = await gocoder.projects.grep(name, 'hit', { max: 1, context: 1 })
  t.equal(r.count, 2)
  t.equal(r.truncated, true)
  t.equal(r.matches.length, 1)
  t.equal(r.matches[0].line, 2)
  t.deepEqual(r.matches[0].before, ['before'])
  t.deepEqual(r.matches[0].after, ['after'])
})

test('Repeated reads warn only for unchanged files and keep range reads quiet', async function (t) {
  const project = 'jstest-reread-' + Date.now(), file = 'a.txt', tools = {}
  registerGoCoderTools({ registerTool: tool => { tools[tool.name] = tool } })
  const read = options => tools.read_go_lines.execute({ project, file, ...options })
  for (const name of [project, project + '-other']) {
    t.ok((await gocoder.projects.create(name, { [file]: 'one\ntwo', 'long.txt': 'x\n'.repeat(205) })).ok)
    t.after(() => gocoder.projects.remove(name))
  }
  const first = await read()
  t.ok(first.ok && !first.hint)
  const again = await read()
  t.equal(again.text, first.text)
  t.ok(again.hint.includes('read_go_lines'))
  t.ok(!(await read({ lines: [1, 1] })).hint)
  t.ok(!(await gocoder.projects.read(project + '-other', file)).hint)
  const batch = await gocoder.projects.read(project, [file, 'long.txt'])
  t.ok(batch.files[0].hint && !batch.files[1].hint.includes('unchanged'))
  const preview = await gocoder.projects.read(project, 'long.txt')
  t.ok(preview.hint.includes('unchanged') && preview.hint.includes('201'))
  const full = await gocoder.projects.read(project, 'long.txt', { lines: [1, 206] })
  t.ok(full.ok && !full.hint)
  t.ok((await gocoder.projects.edit(project, [{ file, old: 'one', new: 'six' }])).ok)
  t.ok(!(await read()).hint)
  const all = await tools.read_go_project.execute({ project })
  t.equal(all.files[file], 'six\ntwo')
  t.ok(all.hint.includes('2 unchanged'))
})

test('gocoder.projects.read reads several files in one call, and names one it cannot read', async function (t) {
  const name = 'jstest-readmany'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'one\ntwo\n', 'b.txt': 'three\n' })).ok, 'create')
  t.after(function () { return gocoder.projects.remove(name) })
  const got = await gocoder.projects.read(name, ['a.txt', 'b.txt', 'c.txt'], { lines: 1 })
  t.ok(got.ok)
  t.deepEqual(got.files.map(function (f) { return f.ok === false ? 'missing ' + f.file : f.file + ' ' + f.text }), ['a.txt 1\tone', 'b.txt 1\tthree', 'missing c.txt'])
  t.equal((await gocoder.projects.read(name, [])).ok, false)
})

test('gocoder.projects.rules gives GoCoder\'s own rules with the project\'s', async function (t) {
  const name = 'jstest-agentrules'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  t.ok((await gocoder.projects.create(name, { 'AGENTS.md': 'be kind\n' })).ok, 'create')
  t.after(function () { return gocoder.projects.remove(name) })
  const got = await gocoder.projects.rules(name)
  t.equal(got.files[0].text, 'be kind\n')
  t.match(got.gocoder.join(' '), /Only the person commits/)
  t.deepEqual((await gocoder.agentRules()).rules, got.gocoder)
})

test('gocoder.batch runs several calls in one, and stops at the first that fails', async function (t) {
  const name = 'jstest-batch'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'one\n' })).ok, 'create')
  t.after(function () { return gocoder.projects.remove(name) })
  const got = await gocoder.batch([
    { call: 'projects.read', args: [name, 'a.txt'] },
    { call: 'projects.edit', args: [name, [{ file: 'a.txt', old: 'one', new: 'two' }]] },
    { call: 'projects.read', args: [name, 'nope.txt'] },
    { call: 'projects.read', args: [name, 'a.txt'] },
  ])
  t.equal(got.ok, false)
  t.equal(got.done, 3)
  t.match(got.results[0].text, /one/)
  t.ok(got.results[1].ok, 'the edit')
  t.equal(got.results[2].error.kind, 'missing')
  t.match(got.hint, /stopped at step 3/)
  const all = await gocoder.batch([{ call: 'projects.read', args: [name, 'nope.txt'] }, { call: 'projects.read', args: [name, 'a.txt'] }], { keepGoing: true })
  t.equal(all.done, 2)
  t.match(all.results[1].text, /two/)
  t.equal((await gocoder.batch([{ call: 'repo.commit', args: [name] }])).results[0].error.kind, 'input', 'no commit in a batch')
})

test('outlineOf lists what JavaScript defines', function (t) {
  const found = outlineOf('x.js', [
    'const X = 1',
    'async function load(a) {',
    '  if (a) {',
    '  }',
    '}',
    'const api = {',
    '  read: api(function (name) {',
    '  status: async function () {',
    '  wait(ms) {',
    '  go: (a) => a,',
    '  setTimeout(function () {',
    '}',
  ].join('\n'))
  t.deepEqual(found.map(function (d) { return d.line + ' ' + d.kind + ' ' + d.name }),
    ['1 const X', '2 function load', '6 const api', '7 member read', '8 member status', '9 member wait', '10 member go'])
})

test('checkOptions refuses what it does not know', function (t) {
  checkOptions('f', { lines: 1, project: 'p' }, ['lines', 'project'])
  t.throws(function () { checkOptions('f', { from: 1 }, ['lines', 'around']) }, /no option from\. Its options are lines, around/)
})

test('a patch made from a diff puts the new text back', function (t) {
  const before = 'a\nb\nc\nd\ne\nf\ng\n'
  const after = 'a\nB\nc\nd\ne\nf\ng\nh\n'
  const parsed = parsePatch(unifiedDiff('f.txt', before, after, 3).text)
  t.equal(parsed.length, 1)
  t.equal(patchText(before, parsed[0]), after)
})

test('similarLines finds a line that is worded a little differently', function (t) {
  const text = 'line one\nThe option skip: [] turns this off. When no test file can load, the result is the compile error.\nline three\n'
  const found = similarLines(text, 'The option skip: ["json_test.go"] leaves files out, and skip: [] turns this off.')
  t.equal(found[0].line, 2)
  t.match(found[0].text, /turns this off/)
})

test('similarLines gives nothing when nothing is like it', function (t) {
  t.deepEqual(similarLines('package main\n\nfunc main() {}\n', 'completely unrelated words here'), [])
})

test('ambiguous edits leave the original file intact', async function (t) {
  const name = 'jstest-edit-0-' + Date.now().toString(36)
  t.ok((await gocoder.projects.create(name, { 'a.txt': "red red" })).ok)
  t.after(function () { return gocoder.projects.remove(name) })
  const result = await gocoder.projects.edit(name, [{"file":"a.txt","old":"red","new":"blue"}])
  t.equal(result.ok, false)
  t.equal((await gocoder.projects.read(name, 'a.txt')).text, "1\tred red")
})

test('all replacements preserve literal dollar sequences', async function (t) {
  const name = 'jstest-edit-1-' + Date.now().toString(36)
  t.ok((await gocoder.projects.create(name, { 'a.txt': "red red" })).ok)
  t.after(function () { return gocoder.projects.remove(name) })
  const result = await gocoder.projects.edit(name, [{"file":"a.txt","old":"red","new":"$&","all":true}])
  t.equal(result.ok, true)
  t.equal((await gocoder.projects.read(name, 'a.txt')).text, "1\t$& $&")
})

test('successive edits see the preceding replacement', async function (t) {
  const name = 'jstest-edit-2-' + Date.now().toString(36)
  t.ok((await gocoder.projects.create(name, { 'a.txt': "red" })).ok)
  t.after(function () { return gocoder.projects.remove(name) })
  const result = await gocoder.projects.edit(name, [{"file":"a.txt","old":"red","new":"blue"},{"file":"a.txt","old":"blue","new":"green"}])
  t.equal(result.ok, true)
  t.equal((await gocoder.projects.read(name, 'a.txt')).text, "1\tgreen")
})

test('line range edits preserve surrounding lines', async function (t) {
  const name = 'jstest-edit-3-' + Date.now().toString(36)
  t.ok((await gocoder.projects.create(name, { 'a.txt': "a\nb\nc\nd" })).ok)
  t.after(function () { return gocoder.projects.remove(name) })
  const result = await gocoder.projects.edit(name, [{"file":"a.txt","lines":[2,3],"new":"middle"}])
  t.equal(result.ok, true)
  t.equal((await gocoder.projects.read(name, 'a.txt')).text, "1\ta\n2\tmiddle\n3\td")
})

test('grep file filters exclude matching sibling files', async function (t) {
  const name = 'jstest-filter-' + Date.now().toString(36)
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'hit', 'b.txt': 'hit' })).ok)
  t.after(function () { return gocoder.projects.remove(name) })
  const result = await gocoder.projects.grep(name, 'hit', { files: ['b.txt'] })
  t.equal(result.count, 1)
  t.deepEqual(result.matches.map(function (m) { return m.file }), ['b.txt'])
})

test('a failed second edit leaves both files unchanged', async function (t) {
  const name = 'jstest-atomic-' + Date.now().toString(36)
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'one', 'b.txt': 'two' })).ok)
  t.after(function () { return gocoder.projects.remove(name) })
  const result = await gocoder.projects.edit(name, [
    { file: 'a.txt', old: 'one', new: 'changed' },
    { file: 'b.txt', old: 'missing', new: 'changed' },
  ])
  t.equal(result.ok, false)
  t.equal(result.error.kind, 'nomatch')
  const got = await gocoder.projects.read(name, ['a.txt', 'b.txt'])
  t.deepEqual(got.files.map(function (f) { return f.text }), ['1\tone', '1\ttwo'])
})

test('a failed edit says which lines are most like its old text', async function (t) {
  const name = 'jstest-edit-' + Date.now().toString(36)
  await gocoder.projects.write(name, { 'main.go': 'package main\n\nfunc main() {\n\tprintln("hello, world")\n}\n' })
  try {
    const r = await gocoder.projects.edit(name, [{ file: 'main.go', old: 'println("hello, there world")', new: 'println("hi")' }])
    t.equal(r.ok, false)
    t.equal(r.error.kind, 'nomatch')
    t.equal(r.error.similar[0].line, 4)
    t.match(r.hint, /line 4: println/)
  } finally {
    await gocoder.projects.remove(name)
  }
})

test('a text search for a name of the code says once that the parser can tell what uses it', async function (t) {
  const name = 'jstest-tip-' + Date.now().toString(36)
  await gocoder.projects.write(name, { 'main.go': 'package main\n\n// greeting is said by greet\nfunc greet() {}\n\nfunc leave() {}\n\nfunc main() {\n\tgreet()\n\tleave()\n}\n', 'notes.md': 'call later() then\n' })
  try {
    t.equal((await gocoder.projects.grep(name, 'func \\w+')).hint, undefined) // not one name
    t.equal((await gocoder.projects.grep(name, 'greeting')).hint, undefined) // a word of a comment
    t.equal((await gocoder.projects.grep(name, 'later')).hint, undefined) // not in code
    t.ok((await gocoder.projects.grep(name, '\\bgreet\\b')).hint.includes('gocoder.code.uses("' + name + '", "greet")'))
    t.equal((await gocoder.projects.grep(name, 'greet')).hint, undefined) // it was said
    t.ok((await gocoder.projects.where(name, 'leave')).hint.includes('gocoder.code.uses("' + name + '", "leave")'))
    t.equal((await gocoder.projects.where(name, 'leave')).hint, undefined)
  } finally {
    await gocoder.projects.remove(name)
  }
})
