// Tests of web/app/js/github.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

test('githubActivity shows how far a download is, with a bar, and goes when it is done', async function (t) {
  const activity = githubActivity('case-reader/casereader-pro', 0)
  t.after(function () { activity.done() })
  await t.wait(20)
  const box = document.querySelector('#githubActivity')
  t.ok(box, 'shown')
  t.match(box.textContent, /Getting files of case-reader\/casereader-pro from GitHub/)
  activity.progress({ done: 1234, total: 2550 })
  t.match(box.textContent, /1,234 of 2,550/)
  const bar = box.querySelector('.ghBar')
  t.equal(bar.style.width, '48.4%')
  activity.done()
  t.ok(!document.querySelector('#githubActivity'), 'gone')
})

test('a short download shows nothing', async function (t) {
  const activity = githubActivity('o/r', 1000)
  await t.wait(30)
  activity.done()
  await t.wait(1000)
  t.ok(!document.querySelector('#githubActivity'))
})

test('the commit page tells how far it is, without answering yet', async function (t) {
  const id = 999999
  let told = null
  let answered = false
  githubProgress.set(id, function (p) { told = p })
  githubWaiting.set(id, function () { answered = true })
  t.after(function () { githubProgress.delete(id); githubWaiting.delete(id) })
  window.dispatchEvent(new MessageEvent('message', { origin: GITHUB_PAGE, data: { gocoderGithub: id, progress: { done: 3, total: 9 } } }))
  t.deepEqual(told, { done: 3, total: 9 })
  t.equal(answered, false, 'still waiting for the answer')
})

test('gitignoreOf reads .gitignore files as git does: last rule wins, ! keeps, / anchors, a folder rule covers its files', function (t) {
  const ignored = gitignoreOf({ '.gitignore': '# settings\n.env\n.env.*.local\n!.env.example\nnode_modules/\n/dist\n*.log\nsub/**/tmp\n', 'web/.gitignore': 'cache\n!keep.log\n' })
  const yes = ['.env', 'web/.env', '.env.dev.local', 'node_modules/a/b.js', 'dist/x.js', 'a/b.log', 'web/cache/x', 'sub/a/b/tmp/f', 'sub/tmp/f']
  const no = ['.env.example', 'web/dist/x.js', 'web/keep.log', 'cache/x', 'src/main.tsx', 'envy', 'distx/y']
  yes.forEach(function (f) { t.ok(ignored(f), f + ' is ignored') })
  no.forEach(function (f) { t.ok(!ignored(f), f + ' is not ignored') })
})

test('the changes of a project from GitHub leave out new files that .gitignore ignores, as git does', async function (t) {
  const name = 'jstest-gitignore'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  const made = await gocoder.projects.create(name, { '.gitignore': '.env\n*.log\n', 'kept.log': 'a\n', 'main.ts': 'x\n' })
  t.ok(made.ok, 'create')
  t.after(function () { return gocoder.projects.remove(name) })
  const sha = async function (text) { return blobSha(new TextEncoder().encode(text)) }
  const base = { '.gitignore': await sha('.env\n*.log\n'), 'kept.log': await sha('a\n'), 'main.ts': await sha('x\n') }
  easyfs.writeFile('/' + PROJECTS + '/' + name + '/.gocoder/repo.json', JSON.stringify({ repo: 'o/r', ref: 'main', commit: 'c', base: base }))
  await gocoder.projects.write(name, { '.env': 'VITE_X=1\n', 'new.ts': 'y\n', 'kept.log': 'b\n', 'debug.log': 'z\n' })
  const c = await repoChanges(name)
  t.deepEqual(c.added, ['new.ts'])
  t.deepEqual(c.changed, ['kept.log'], 'a file of the repository is kept, as git keeps it')
  t.deepEqual(c.ignored, ['.env', 'debug.log'])
})
