// Tests of the rules files of a project, in web/app/js/projects.js: gocoder.self.jsTest() runs them in a
// preview of GoCoder.

test('rulesFilesOf picks the files that hold rules for an agent, the person\'s own first', function (t) {
  t.deepEqual(rulesFilesOf(['README.md', 'src/CLAUDE.md', 'docs/AGENTS.md']), [], 'only at the top of the project')
  t.deepEqual(rulesFilesOf(['AGENTS.md', 'main.go', 'CLAUDE.md', '.cursor/rules/b.mdc', '.cursor/rules/a.md', '.cursor/rules/deep/c.md', '.gocoder/rules.md', '.github/copilot-instructions.md', '.claude/skills/x/SKILL.md']),
    ['.gocoder/rules.md', 'CLAUDE.md', 'AGENTS.md', '.github/copilot-instructions.md', '.cursor/rules/a.md', '.cursor/rules/b.mdc'])
})

test('gocoder.projects.rules gives the text of a project\'s rules, and list and status name them', async function (t) {
  const name = 'jstest-rules'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  t.after(function () { return gocoder.projects.remove(name) })
  await gocoder.projects.create(name, { 'main.go': 'package main\nfunc main() {}\n', 'CLAUDE.md': '# Rules\nNever commit to main.\n', 'AGENTS.md': 'Run the tests.\n' })
  const got = await gocoder.projects.rules(name)
  t.equal(got.ok, true, JSON.stringify(got.error))
  t.deepEqual(got.files, [{ file: 'CLAUDE.md', bytes: 30, text: '# Rules\nNever commit to main.\n' }, { file: 'AGENTS.md', bytes: 15, text: 'Run the tests.\n' }])
  t.match(got.hint, /before you change/i)
  const listed = (await gocoder.projects.list()).find(function (p) { return p.name === name })
  t.deepEqual(listed.rules, ['CLAUDE.md', 'AGENTS.md'])
  const status = await gocoder.status()
  t.deepEqual(status.projects.find(function (p) { return p.name === name }).rules, ['CLAUDE.md', 'AGENTS.md'])
  t.match(status.hint, /gocoder\.projects\.rules\(/)
})

test('the project bar offers the rules of a project, and opens the person\'s own, which stay in this browser', async function (t) {
  const name = 'jstest-rules'
  const dir = PROJECTS + '/' + name
  if (easyfs.exists('/' + dir)) await gocoder.projects.remove(name)
  const before = trimSlashes(document.querySelector('#fileName').title)
  t.after(function () { if (before && easyfs.exists('/' + before)) pathOpen(before); return gocoder.projects.remove(name) })
  await gocoder.projects.create(name, { 'main.go': 'package main\nfunc main() {}\n' })
  const none = projectBar.rulesButton({ name: name, dir: dir })
  t.equal(none.textContent, 'Add rules')
  t.match(none.title, /no rules/)
  none.click()
  await t.until(function () { return trimSlashes(document.querySelector('#fileName').title) === dir + '/.gocoder/rules.md' }, 2000, 'the person\'s own rules open in the editor')
  t.match(easyfs.readTextFile('/' + dir + '/.gocoder/rules.md'), /^# Rules for the agent\n/)
  t.deepEqual((await gocoder.projects.rules(name)).files.map(function (f) { return f.file }), ['.gocoder/rules.md'])
  await gocoder.projects.write(name, { 'CLAUDE.md': 'x' })
  const some = projectBar.rulesButton({ name: name, dir: dir })
  t.equal(some.textContent, 'Rules')
  t.match(some.title, /\.gocoder\/rules\.md, CLAUDE\.md/)
})

test('a project without rules says so, and a long rules file is cut', async function (t) {
  const name = 'jstest-rules'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  t.after(function () { return gocoder.projects.remove(name) })
  await gocoder.projects.create(name, { 'main.go': 'package main\nfunc main() {}\n' })
  const none = await gocoder.projects.rules(name)
  t.deepEqual(none.files, [])
  t.match(none.hint, /no rules/)
  t.equal((await gocoder.projects.list()).find(function (p) { return p.name === name }).rules.length, 0)
  await gocoder.projects.write(name, { 'CLAUDE.md': 'x'.repeat(150000) })
  const long = (await gocoder.projects.rules(name)).files[0]
  t.equal(long.bytes, 150000)
  t.equal(long.text.length, 100000)
  t.equal(long.truncated, true)
  t.equal((await gocoder.projects.rules('jstest-no-such')).error.kind, 'missing')
})
