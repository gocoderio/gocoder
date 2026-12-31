// Tests of web/app/js/github.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

test('three-way merge combines separate edits and preserves final newlines', t => {
  t.equal(mergeSelfText('a\nb\nc\nd\n', 'A\nb\nc\nD\n', 'a\nb\ninsert\nc\nd\n'), 'A\nb\ninsert\nc\nD\n')
  t.equal(mergeSelfText('a\nb\nc', 'b\nc', 'a\nb\nC'), 'b\nC')
  t.equal(mergeSelfText('a\nb\nc', 'A\nb\nc', 'A\nb\nC'), 'A\nb\nC')
  t.equal(mergeSelfText('a\nb', 'A\nb', 'other\nb'), null)
  t.equal(mergeSelfText('a\nb', 'a\nx\nb', 'a\ny\nb'), null)
  t.equal(mergeSelfText('a\nb', '', 'a\nB'), null)
  t.equal(mergeSelfText(undefined, 'added', 'other'), null)
})

test('Private backlog uses the trusted service for the requested page', async function (t) {
  t.stub(window, 'github', async (op, args) => {
    t.equal(op,'issues')
    t.deepEqual(args,{repo:'team/private',page:2})
    return {issues:[{number:42}],more:false}
  })
  const data = await githubBacklog('team/private',2,async () => new Response('',{status:404}))
  t.equal(data.issues[0].number,42)
})

test('GitHub backlog filters pull requests and closed issues', async function (t) {
  const data = await githubBacklog('team/demo', 2, async (url, options) => {
    t.equal(url, 'https://api.github.com/repos/team/demo/issues?state=open&per_page=30&page=2')
    t.equal(options.credentials, 'omit')
    return { ok: true, headers: new Headers({Link: '<next>; rel="next"'}), json: async () => [
      {number: 1, state:'open'}, {number: 2, state:'open', pull_request:{}}, {number: 3, state:'closed'}] }
  })
  t.deepEqual(data.issues.map(i => i.number), [1])
  t.ok(data.more)
})

test('sync reconciles matching native tests without importing or replacing others', async t => {
  const text = '//go:build !wasm\n\npackage main\n'
  const sha = await blobSha(new TextEncoder().encode(text))
  const paths = ['same_test.go', 'edited_test.go', 'missing_test.go']
  const prior = localStorage.getItem('gocoder.selfCommit')
  t.after(() => prior === null ? localStorage.removeItem('gocoder.selfCommit') : localStorage.setItem('gocoder.selfCommit', prior))
  t.stub(window, 'notInPreview', () => {})
  t.stub(window, 'isSelf', () => true)
  t.stub(window, 'selfBase', async () => ({'same_test.go':'old','edited_test.go':'original'}))
  t.stub(window, 'selfFiles', () => ({'same_test.go':text,'edited_test.go':'local'}))
  t.stub(window, 'newSelfFiles', async () => ({added:[],tests:paths.map(path=>({path,sha}))}))
  t.stub(window, 'github', async () => ({commit:'fixture', skipped:[], shas:Object.fromEntries(paths.map(p=>[p,sha])), files:Object.fromEntries(paths.map(p=>[p,{text}]))}))
  t.stub(window, 'putSelf', (write, remove) => { t.deepEqual(write,{}); t.deepEqual(remove,[]) })
  t.stub(window, 'keepSelfBase', async base => t.deepEqual(base,{'same_test.go':text,'edited_test.go':'original'}))
  await syncSelfFiles()
})

test('sync after a lost reply reconciles deletion and preserves later edits', async function (t) {
  let diverged = false
  let base = { old: 'deleted', a: 'initial', reverted: 'initial' }
  const prior = localStorage.getItem('gocoder.selfCommit')
  t.after(() => prior === null ? localStorage.removeItem('gocoder.selfCommit') : localStorage.setItem('gocoder.selfCommit', prior))
  t.stub(window, 'notInPreview', () => {})
  t.stub(window, 'isSelf', () => true)
  t.stub(window, 'selfBase', async () => ({ ...base }))
  t.stub(window, 'keepSelfBase', async value => { base = value })
  let working = { a: 'newer local edit', reverted: 'initial' }
  t.stub(window, 'selfFiles', () => working)
  t.stub(window, 'newSelfFiles', async () => ({ added: [], tests: [] }))
  t.stub(window, 'github', async () => diverged ? { commit: 'later', shas: { reverted: 'other' }, skipped: [], files: { reverted: { text: 'remote edit' } } } : ({ commit: 'fixture', shas: { a: 'sha', reverted: 'sha2', added: 'sha3' }, skipped: [], files: { a: { text: 'approved' }, reverted: { text: 'changed' }, added: { text: 'new' } } }))
  t.stub(window, 'putSelf', (write, remove) => { t.deepEqual(Object.keys(write), []); t.deepEqual(remove, []) })
  const result = await syncSelfFiles(JSON.parse(JSON.stringify({ files: { a: 'approved', reverted: 'changed', added: 'new' }, deletes: ['old'] })))
  t.deepEqual(result.conflicts, [])
  t.deepEqual(base, { a: 'approved', reverted: 'changed', added: 'new' })
  diverged = true
  base = { reverted: 'initial', a: 'newer local edit' }
  const archive = SELF_PUSH + '.archive.fixture'
  t.equal(localStorage.getItem(SELF_PUSH), null)
  t.after(() => { localStorage.removeItem(SELF_PUSH); localStorage.removeItem(archive) })
  const packet = JSON.stringify({ id: 'fixture', at: 10, request: { files: { reverted: 'changed', a: 'approved' }, deletes: [] } })
  localStorage.setItem(SELF_PUSH, packet)
  let outcome
  t.stub(rounds, 'reconcileCheckpoint', (id, at, state) => { outcome = state })
  const later = await syncSelf()
  t.deepEqual(later.conflicts, ['a', 'reverted'])
  t.deepEqual(base, { reverted: 'initial', a: 'newer local edit' })
  t.equal(localStorage.getItem(SELF_PUSH), packet)
  working = { reverted: 'remote edit' }
  const resolved = await syncSelf()
  t.deepEqual(resolved.conflicts, [])
  t.equal(outcome, 'needs-review')
  t.equal(localStorage.getItem(archive), packet)
  t.equal(localStorage.getItem(SELF_PUSH), null)
})

test('checkpoint recovery matches only the remote changes that were staged', function (t) {
  const packet = JSON.parse(JSON.stringify({ files: { a: 'approved' }, deletes: ['old'] }))
  t.ok(checkpointMatches(packet, 'old', undefined))
  t.ok(checkpointMatches(packet, 'a', 'approved'))
  t.ok(!checkpointMatches(packet, 'a', 'different'))
  t.ok(!checkpointMatches(packet, 'a', undefined))
})

test('checkpoint pushes exactly the saved version once and waits for confirmation to clear it', async function (t) {
  let value = null, calls = 0, release, confirmed = false
  const store = { getItem: () => value, setItem: (_, v) => { value = v }, removeItem: () => { value = null } }
  const request = { files: { a: 'approved' }, deletes: ['old'], base: { a: 'before' } }
  const push = await stageSelfPush(store, 'key', { request }, async payload => {
    calls++
    t.equal(payload.files.a, 'approved')
    await new Promise(resolve => { release = resolve })
    return { commit: 'remote' }
  }, async () => { confirmed = true })
  request.files.a = 'later'
  const work = push()
  t.ok(value && !confirmed)
  t.ok(await push().then(() => false, () => true))
  t.ok(await stageSelfPush(store, 'key', {}).then(() => false, () => true))
  release()
  t.equal((await work).commit, 'remote')
  t.equal(calls, 1)
  t.ok(confirmed && value === null)
})

test('checkpoint preserves unknown outcomes and refuses corrupted or unsaved packets', async function (t) {
  let value = null, calls = 0
  const store = { getItem: () => value, setItem: (_, v) => { value = v }, removeItem: () => { value = null } }
  const stage = () => stageSelfPush(store, 'key', { request: {} }, async () => { calls++; throw Error('offline') })
  const push = await stage()
  t.ok(await push().then(() => false, () => true))
  t.ok(value)
  t.ok(await stage().then(() => false, () => true))
  value = null
  const changed = await stage()
  value = 'changed'
  t.ok(await changed().then(() => false, () => true))
  value = null
  store.setItem = () => {}
  t.ok(await stage().then(() => false, () => true))
  t.equal(calls, 1)
})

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

test('only a question for files shows that they come', function (t) {
  t.deepEqual([['read', { repo: 'o/r' }], ['read', { repo: 'o/r', only: ['a', 'b'] }], ['read', { repo: 'o/r', only: ['.none'] }], ['read', {}], ['check', { repo: 'o/r' }]].map(function (q) { return getsFiles(q[0], q[1]) }),
    [true, true, false, false, false])
})

test('a change of a workflow is refused with the reason, and nothing is asked', async function (t) {
  const name = 'jstest-workflow-' + crypto.randomUUID()
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'a\n', '.github/workflows/tests.yml': 'on: push\n' })).ok, 'create')
  t.after(function () { easyfs.remove('/' + PROJECTS + '/' + name) })
  easyfs.writeFile('/' + PROJECTS + '/' + name + '/.gocoder/repo.json', JSON.stringify({ repo: 'o/r', ref: 'gocoder/x', commit: 'c', base: {} }))
  const sent = []
  t.stub(window, 'github', async function (op) { sent.push(op); return {} })
  const no = await gocoder.repo.check(name)
  t.deepEqual([no.ok, no.error.kind, sent], [false, 'refused', []])
  t.match(no.error.message, /workflows.*\.github\/workflows\/tests\.yml/)
  t.match(no.hint, /back as before/)
  easyfs.remove('/' + PROJECTS + '/' + name + '/.github')
  t.ok((await gocoder.repo.check(name)).ok)
  t.deepEqual(sent, ['check'])
})

test('a short download shows nothing', async function (t) {
  const pending = new Map(), schedule = window.setTimeout, cancel = window.clearTimeout
  t.stub(window, 'setTimeout', (fn, ms, ...args) => {
    const id = schedule.call(window, fn, ms, ...args)
    pending.set(id, fn)
    return id
  })
  t.stub(window, 'clearTimeout', id => { pending.delete(id); cancel.call(window, id) })
  const activity = githubActivity('o/r', 1000)
  t.ok(pending.size > 0)
  activity.done()
  t.equal(pending.size, 0)
  t.ok(!document.querySelector('#githubActivity'))
})

test('the commit page tells how far it is, without answering yet', async function (t) {
  const id = 999999
  let told = null
  let answered = false
  githubProgress.set(id, function (p) { told = p })
  githubWaiting.set(id, function () { answered = true })
  t.after(function () { githubProgress.delete(id); githubWaiting.delete(id) })
  window.dispatchEvent(new MessageEvent('message', { origin: GITHUB_PAGE, source: githubFrame.contentWindow, data: { gocoderGithub: id, progress: { done: 3, total: 9 } } }))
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

test('gitignoreOf: ! brings back no file of a folder that is left out, as with git', function (t) {
  const ignored = gitignoreOf({ '.gitignore': 'secrets/\n!*.pem\ndist/*\n!dist/keep.js\n/deep/*\n!/deep/in/\n', 'secrets/.gitignore': '!a.pem\n' })
  ;['secrets/a.pem', 'secrets/b/c.pem', 'web/secrets/a.pem', 'dist/x.js', 'dist/sub/keep.js', 'deep/x'].forEach(function (f) { t.ok(ignored(f), f + ' is ignored') })
  ;['a.pem', 'dist/keep.js', 'deep/in/x', 'secrets'].forEach(function (f) { t.ok(!ignored(f), f + ' is not ignored') })
})

test('a rule of .gitignore that is no pattern is left out, and the others count', function (t) {
  const ignored = gitignoreOf({ '.gitignore': '[a-Z]*.log\n.env\n[0-9].txt\n' })
  t.ok(ignored('.env'))
  t.ok(ignored('7.txt'))
  t.ok(!ignored('debug.log'))
})

test('the changes of a project from GitHub leave out new files that .gitignore ignores, as git does', async function (t) {
  const name = 'jstest-gitignore' + '-' + crypto.randomUUID()
  const made = await gocoder.projects.create(name, { '.gitignore': '.env\n*.log\n', 'kept.log': 'a\n', 'main.ts': 'x\n' })
  t.ok(made.ok, 'create')
  t.after(function () { easyfs.remove('/' + PROJECTS + '/' + name) })
  const sha = async function (text) { return blobSha(new TextEncoder().encode(text)) }
  const base = { '.gitignore': await sha('.env\n*.log\n'), 'kept.log': await sha('a\n'), 'main.ts': await sha('x\n') }
  easyfs.writeFile('/' + PROJECTS + '/' + name + '/.gocoder/repo.json', JSON.stringify({ repo: 'o/r', ref: 'main', commit: 'c', base: base }))
  t.stub(rounds, 'currentRound', () => ({ id: 'r', state: 'working', plan: { project: name, state: 'approved', files: ['.env', 'new.ts', 'kept.log', 'debug.log'] } }))
  await gocoder.projects.write(name, { '.env': 'VITE_X=1\n', 'new.ts': 'y\n', 'kept.log': 'b\n', 'debug.log': 'z\n' })
  const c = await repoChanges(name)
  t.deepEqual(c.added, ['new.ts'])
  t.deepEqual(c.changed, ['kept.log'], 'a file of the repository is kept, as git keeps it')
  t.deepEqual(c.ignored, ['.env', 'debug.log'])
})

test('a commit to a project from GitHub needs a branch, except on a gocoder/ branch', async function (t) {
  const name = 'jstest-commitbranch' + '-' + crypto.randomUUID()
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'new\n' })).ok, 'create')
  t.after(function () { easyfs.remove('/' + PROJECTS + '/' + name) })
  const openedAt = function (ref) {
    easyfs.writeFile('/' + PROJECTS + '/' + name + '/.gocoder/repo.json', JSON.stringify({ repo: 'o/r', ref: ref, commit: 'c', base: { 'a.txt': 'old' } }))
  }
  const sent = []
  t.stub(rounds, 'approving', function () { return true }) // as Approve & commit does
  t.stub(window, 'github', async function (op, args) { sent.push(op + ' ' + args.branch); return { commit: 'n', branch: args.branch } })
  const version = async function () { return repoVersion(await repoChanges(name)) } // of what the review showed
  for (const ref of ['main', 'dev', 'v1.0', 'gocoder-x']) {
    openedAt(ref)
    const got = await gocoder.repo.commit(name, { message: 'm' })
    t.equal(got.ok, false, ref)
    t.equal(got.error.kind, 'input', ref)
    t.match(got.hint, new RegExp('opened at "' + ref + '"'))
  }
  t.deepEqual(sent, [], 'nothing went to GitHub')
  openedAt('gocoder/fix')
  t.ok((await gocoder.repo.commit(name, { message: 'm', version: await version() })).ok, 'on its own branch')
  openedAt('dev')
  t.ok((await gocoder.repo.commit(name, { message: 'm', branch: 'dev', version: await version() })).ok, 'a branch that the call gives')
  t.deepEqual(sent, ['commit gocoder/fix', 'commit dev'])
})

test('a project opened on main commits to a gocoder/ branch, and to no other', async function (t) {
  const name = 'jstest-commitlock' + '-' + crypto.randomUUID()
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'new\n' })).ok, 'create')
  t.after(function () { easyfs.remove('/' + PROJECTS + '/' + name) })
  easyfs.writeFile('/' + PROJECTS + '/' + name + '/.gocoder/repo.json', JSON.stringify({ repo: 'o/r', ref: 'main', commit: 'c', base: { 'a.txt': 'old' } }))
  const tab = projectSession(new MapStore(), checkoutIdentity)
  tab.bind(name)
  t.stub(checkout, 'commitTo', tab.commitTo)
  t.stub(checkout, 'moved', tab.moved)
  const link = document.querySelector('#repositoryLink')
  const words = link.textContent
  t.after(function () { link.textContent = words })
  const sent = []
  t.stub(rounds, 'approving', function () { return true })
  t.stub(window, 'github', async function (op, args) { sent.push(args.branch); return { commit: 'n', branch: args.branch } })
  const version = await repoVersion(await repoChanges(name))
  t.equal((await gocoder.repo.commit(name, { message: 'm', branch: 'dev', version: version })).ok, false)
  t.deepEqual(sent, [])
  t.ok((await gocoder.repo.commit(name, { message: 'm', branch: 'gocoder/fix', version: version })).ok)
  t.deepEqual(sent, ['gocoder/fix'])
  t.ok(tab.allows(name), 'the tab still has its project')
  t.equal(link.textContent, 'github.com/o/r · gocoder/fix')
  easyfs.writeFile('/' + PROJECTS + '/' + name + '/a.txt', 'newer\n')
  t.ok((await gocoder.repo.commit(name, { message: 'm', version: await repoVersion(await repoChanges(name)) })).ok, 'and the next commit goes there too')
  t.deepEqual(sent, ['gocoder/fix', 'gocoder/fix'])
})

test('only the person commits: an agent\'s own gocoder.repo.commit and gocoder.self.commit are refused', async function (t) {
  const name = 'jstest-commitround' + '-' + crypto.randomUUID()
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'new\n' })).ok, 'create')
  t.after(function () { easyfs.remove('/' + PROJECTS + '/' + name) })
  easyfs.writeFile('/' + PROJECTS + '/' + name + '/.gocoder/repo.json', JSON.stringify({ repo: 'o/r', ref: 'gocoder/fix', commit: 'c', base: { 'a.txt': 'old' } }))
  const sent = []
  t.stub(window, 'github', async function (op, args) { sent.push(op); return { commit: 'n', branch: args.branch } })
  const got = await gocoder.repo.commit(name, { message: 'm' })
  t.equal(got.ok, false)
  t.equal(got.error.kind, 'round')
  t.match(got.hint, /gocoder\.rounds\.start/)
  const self = await gocoder.self.commit({ message: 'm' })
  t.equal(self.ok, false)
  t.equal(self.error.kind, 'round')
  t.deepEqual(sent, [], 'nothing went to GitHub')
})

test('diff verifies cached originals, refetches corrupt entries and falls back without space', async function (t) {
  const name = 'jstest-originals-' + crypto.randomUUID()
  const dir = '/' + PROJECTS + '/' + name
  t.ok((await gocoder.projects.create(name, {'a.txt':'edited','b.txt':'edited'})).ok)
  t.after(() => { diffOriginals.clear(); easyfs.remove(dir) })
  const sha = await blobSha(new TextEncoder().encode('original'))
  const other = await blobSha(new TextEncoder().encode('other'))
  const base = {'a.txt':sha,'b.txt':other}
  const set = commit => easyfs.writeFile(dir + '/.gocoder/repo.json', JSON.stringify({repo:'o/r',ref:'test',commit,base}))
  set('first')
  const requests = []
  t.stub(window,'github',async (op, args) => {
    requests.push([args.ref,...args.only])
    return {files:{'a.txt':{text:'original'},'b.txt':{text:'other'}}}
  })
  const diff = () => gocoder.repo.diff(name)
  const first = await diff()
  t.match(first.diff,/original/)
  t.equal((await diff()).diff,first.diff)
  t.equal(requests.length,1)
  diffOriginals.blobs.get(sha).text = 'wrong'
  t.equal((await diff()).diff,first.diff)
  t.deepEqual(requests[1],['first','a.txt'])
  set('second')
  t.stub(diffOriginals,'limit',1)
  t.equal((await diff()).diff,first.diff)
  t.equal(requests[2][0],'second')
  t.equal(diffOriginals.blobs.size,0)
  t.equal((await diff()).diff,first.diff)
  t.equal(requests.length,4)
})

test('a commit takes only the changes that the review showed, and nothing goes to GitHub otherwise', async function (t) {
  const name = 'jstest-commitshown' + '-' + crypto.randomUUID()
  const dir = '/' + PROJECTS + '/' + name
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'shown\n' })).ok, 'create')
  t.after(function () { easyfs.remove('/' + PROJECTS + '/' + name) })
  easyfs.writeFile(dir + '/.gocoder/repo.json', JSON.stringify({ repo: 'o/r', ref: 'gocoder/fix', commit: 'c', base: { 'a.txt': 'old' } }))
  const sent = []
  t.stub(rounds, 'approving', function () { return true })
  t.stub(window, 'github', async function (op, args) { if (op === 'commit') sent.push(args); return { commit: 'n', branch: args.branch, files: {} } })
  const shown = (await gocoder.repo.diff(name)).version
  t.match(shown, /^[0-9a-f]{64}$/)
  t.equal((await gocoder.repo.diff(name, { files: ['none'] })).version, shown, 'of all the changes, not only the files asked for')
  easyfs.writeFile(dir + '/a.txt', 'not shown\n')
  t.equal((await gocoder.repo.commit(name, { message: 'm', version: shown })).error.kind, 'changed')
  t.equal((await gocoder.repo.commit(name, { message: 'm' })).error.kind, 'changed', 'without a version')
  easyfs.writeFile(dir + '/a.txt', 'shown\n')
  easyfs.writeFile(dir + '/new.txt', 'new\n')
  t.equal((await gocoder.repo.commit(name, { message: 'm', version: shown })).error.kind, 'changed', 'a new file')
  t.deepEqual(sent, [])
  easyfs.remove(dir + '/new.txt')
  t.ok((await gocoder.repo.commit(name, { message: 'm', version: shown })).ok, 'as it was shown')
  t.deepEqual(Object.keys(sent[0].files), ['a.txt'])
})

test('putSelf writes and removes files of GoCoder without a round, which an agent cannot', async function (t) {
  const dir = '/' + SELF
  if (easyfs.exists(dir)) return // the tests run in a copy that may have it: that one is not for a test to change
  t.after(function () { if (easyfs.exists(dir)) easyfs.remove(dir) })
  t.ok((await gocoder.projects.create('gocoder', { 'a.txt': 'a\n', 'in/b.txt': 'b\n' })).ok, 'create')
  t.stub(rounds, 'currentRound', function () { return null })
  t.equal((await gocoder.projects.write('gocoder', { 'a.txt': 'x\n' })).error.kind, 'plan')
  putSelf({ 'a.txt': 'newer\n' }, ['in/b.txt'])
  t.equal(easyfs.readTextFile(dir + '/a.txt'), 'newer\n')
  t.ok(!easyfs.exists(dir + '/in'), 'and the empty folder is gone')
})

test('a change to a project from GitHub waits for a round whose plan the person approved', async function (t) {
  const name = 'jstest-plangate' + '-' + crypto.randomUUID()
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'a\n' })).ok, 'create')
  t.after(function () { easyfs.remove('/' + PROJECTS + '/' + name) })
  let round = null
  t.stub(rounds, 'currentRound', function () { return round })
  t.ok((await gocoder.projects.write(name, { 'b.txt': 'b\n' })).ok, 'a project of this browser needs no round')
  easyfs.writeFile('/' + PROJECTS + '/' + name + '/.gocoder/repo.json', JSON.stringify({ repo: 'o/r', ref: 'main', commit: 'c', base: {} }))
  const edit = function () { return gocoder.projects.edit(name, [{ file: 'a.txt', old: 'a', new: 'A' }]) }
  let got = await edit()
  t.equal(got.error.kind, 'plan', 'no round')
  t.match(got.hint, /gocoder\.rounds\.start/)
  round = { id: 'r', state: 'working' }
  got = await edit()
  t.equal(got.error.kind, 'plan', 'no plan')
  t.match(got.hint, /gocoder\.rounds\.plan/)
  round.plan = { project: name, state: 'waiting', files: ['a.txt'], changes: 'A' }
  t.match((await edit()).hint, /gocoder\.rounds\.answer/)
  round.plan.state = 'changes'
  round.plan.feedback = 'Not a.txt.'
  t.match((await edit()).hint, /Not a\.txt\./)
  t.equal(easyfs.readTextFile('/' + PROJECTS + '/' + name + '/a.txt'), 'a\n', 'nothing changed')
  round.plan.state = 'approved'
  got = await edit()
  t.ok(got.ok, 'approved')
  t.equal(got.hint, undefined)
  t.equal((await gocoder.projects.write(name, { 'c.txt': 'c\n' })).error.kind, 'plan')
  t.ok(!easyfs.exists('/' + PROJECTS + '/' + name + '/c.txt'))
  const base = '/' + PROJECTS + '/' + name + '/'
  const run = await gocoder.run({ project: name, files: { 'a.txt': 'changed', 'b.txt': 'outside' } })
  t.equal(run.error.kind, 'plan')
  t.equal((await gocoder.projects.remove(name)).error.kind, 'plan')
  t.deepEqual(['a.txt', 'b.txt'].map(f => easyfs.readTextFile(base + f)), ['A\n', 'b\n'])
})

test('gocoder.repo.check asks commit.gocoder.io whether a commit would be taken, before any work', async function (t) {
  const name = 'jstest-check' + '-' + crypto.randomUUID()
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'a\n' })).ok, 'create')
  t.after(function () { easyfs.remove('/' + PROJECTS + '/' + name) })
  easyfs.writeFile('/' + PROJECTS + '/' + name + '/.gocoder/repo.json', JSON.stringify({ repo: 'o/r', ref: 'test', commit: 'c', base: {} }))
  const sent = []
  let answer = async function (op, args) { return { repo: args.repo, branch: args.branch, ok: true } }
  t.stub(window, 'github', async function (op, args) { sent.push(op + ' ' + args.repo + ' ' + args.branch); return answer(op, args) })
  const yes = await gocoder.repo.check(name, { branch: 'test' })
  t.deepEqual([yes.ok, yes.checked, yes.repo, yes.branch], [true, true, 'o/r', 'test'])
  t.deepEqual(sent, ['check o/r test'])
  answer = async function (op, args) { throw new ApiError('permission', 'not yet', 'The person allows it.', { repo: args.repo, allow: 'https://commit.gocoder.io/allow?repo=o/r' }) }
  const no = await gocoder.repo.check(name, { branch: 'test' })
  t.deepEqual([no.ok, no.error.kind, no.error.allow], [false, 'permission', 'https://commit.gocoder.io/allow?repo=o/r'])
  answer = async function (op) { throw new ApiError('input', 'there is no ' + JSON.stringify(op)) }
  const older = await gocoder.repo.check(name, { branch: 'test' })
  t.deepEqual([older.ok, older.checked], [true, false], 'an older commit page cannot check: no error')
  t.equal((await gocoder.repo.check(name)).error.kind, 'input', 'opened at test, which is not a gocoder/ branch: give the branch')
})

test('a project opened again from its repository keeps what never goes to GitHub; another repository does not get it', async function (t) {
  const name = 'jstest-replace' + '-' + crypto.randomUUID()
  const dir = PROJECTS + '/' + name
  t.stub(window, 'gocoderUsesRealFiles', true)
  t.ok(!easyfs.exists('/' + dir))
  const sha = async function (text) { return blobSha(new TextEncoder().encode(text)) }
  const source = { '.gitignore': '.env\n', 'main.ts': 'x\n' }
  const files = {}
  const shas = {}
  for (const file of Object.keys(source)) { files[file] = { text: source[file] }; shas[file] = await sha(source[file]) }
  t.stub(window, 'github', async function (op, args) { return { repo: args.repo, ref: 'main', commit: 'c', files: files, shas: shas, same: [], skipped: [] } })
  t.ok((await gocoder.repo.open('o/r', { project: name })).ok, 'opened')
  t.after(() => easyfs.remove('/' + dir))
  t.stub(rounds, 'currentRound', () => ({ id: 'r', state: 'working', plan: { project: name, state: 'approved', files: ['supabase/functions/.env', 'main.ts', 'new.ts'] } }))
  await gocoder.projects.write(name, { 'supabase/functions/.env': 'KEY=1\n', 'main.ts': 'changed\n', 'new.ts': 'y\n' })
  easyfs.writeFile('/' + dir + '/.gocoder/rules.md', 'mine\n')
  const again = await gocoder.repo.open('o/r', { project: name, replace: true })
  t.deepEqual(again.kept.slice().sort(), ['.gocoder/rules.md', 'supabase/functions/.env'])
  t.equal(easyfs.readTextFile('/' + dir + '/supabase/functions/.env'), 'KEY=1\n', 'the secrets are there')
  t.equal(easyfs.readTextFile('/' + dir + '/main.ts'), 'x\n', 'a change is undone')
  t.ok(!easyfs.exists('/' + dir + '/new.ts'), 'and a new file is gone')
  saveSupaSecretsSetting(dir, { url: 'https://abc.supabase.co', key: 'svc' })
  await gocoder.repo.open('o/other', { project: name, replace: true })
  t.ok(!easyfs.exists('/' + dir + '/supabase/functions/.env'), 'another repository does not get the secrets')
  t.equal(supaSecretsSetting(dir), null, 'nor the key')
})

test('sign-out hides the editor and repository picker until GitHub verifies the same user again', async t => {
  const gate = document.querySelector('#accountGate'), owner = await accountReady
  const restored = {signedIn:true,verified:true,login:owner,expires:Date.now()+600000}
  let status = {signedIn:false}
  t.stub(window,'github',async () => status)
  const resume = () => window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))
  const choose = () => chooseCheckout('', {host:'github.com',repo:'team/demo',ref:'main'})
  const pending = choose()
  t.ok(document.querySelector('dialog:modal strong'))
  window.dispatchEvent(new Event('githubSignedOut'))
  await pending
  t.ok(!checkout.locked && !document.querySelector('dialog:modal'))
  gate.querySelector('button').focus()
  t.equal(document.activeElement,gate.querySelector('button'))
  try {
    resume()
    await Promise.resolve()
    t.ok(gate.open && !gate.querySelector('button').hidden)
    t.equal(t.box('#projectPicker').width,0)
    t.equal(t.box('#runButton').width,0)
    t.equal(gocoder.version,null)
  } finally {
    status = restored
    resume()
    await t.until(()=>!gate.open,2000,'verified account restored')
  }
  t.equal(document.querySelector('#githubAccount span').textContent,owner)
  t.ok(gocoder.version)
  const retry = choose()
  document.querySelector('dialog:modal').close('cancel')
  await retry
  t.ok(!checkout.locked)
})

test('account menu signs out and only verified sign-in closes the popup', async t => {
  const owner = await accountReady, gate = document.querySelector('#accountGate')
  const menu = document.querySelector('#accountMenu'), signOut = document.querySelector('#githubSignOut')
  const valid = { signedIn:true, verified:true, login:owner, expires:Date.now()+600000 }
  let status = valid, closes = 0, signOuts = 0, release
  const check = () => window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))
  t.stub(window, 'open', () => ({ closed:false, close() { closes++ } }))
  t.stub(window, 'github', async op => {
    if (op === 'signOut') {
      signOuts++
      window.dispatchEvent(new Event('githubSignedOut'))
      return { signedIn:false }
    }
    return status
  })
  try {
    status = new Promise(resolve => { release = resolve })
    check()
    document.querySelector('#githubAccount').click()
    t.ok(menu.matches(':popover-open'))
    signOut.click()
    release(valid)
    await t.wait(0)
    t.equal(signOuts, 1)
    t.ok(gate.open && !menu.matches(':popover-open'), 'stale check cannot undo sign-out')
    gate.querySelector('button').click()
    for (const bad of [{ signedIn:false }, {...valid,login:owner+'-other'}, {...valid,verified:false}]) {
      status = bad
      check()
      await t.wait(0)
      t.ok(gate.open)
      t.equal(closes,0)
    }
  } finally {
    status = valid
    check()
    await t.until(() => !gate.open,2000)
  }
  t.equal(closes,1)
  check()
  await t.wait(0)
  t.equal(closes,1,'later checks leave the popup alone')
})

test('GitHub gate requires a verified current session for the same user', function(t) {
  const valid = {signedIn:true, verified:true, login:'me', expires:Date.now()+60000}
  t.ok(verifiedAccount(valid))
  t.ok(verifiedAccount(valid,'me'))
  for (const status of [null, {...valid,signedIn:false}, {...valid,verified:false}, {...valid,expires:0}, {...valid,login:'other'}]) {
    t.ok(!verifiedAccount(status,'me'))
  }
})

test('created repositories open with their actual default branch, empty or with README', async function(t) {
  t.stub(window, 'gocoderUsesRealFiles', true)
  for (const visibility of ['public','private']) for (const starter of ['empty','readme']) {
    const name = 'jstest-' + crypto.randomUUID(), repo = 'me/'+visibility+'-'+starter
    const files = starter === 'empty' ? {} : {'README.md':{text:'Welcome'}}
    t.stub(window,'github',async (op,args) => {
      t.equal(op,'read')
      t.equal(args.ref,'trunk')
      return {repo,ref:'trunk',commit:'',files,shas:files['README.md'] ? {'README.md':await blobSha(new TextEncoder().encode('Welcome'))} : {},same:[],skipped:[]}
    })
    const result = await gocoder.repo.open(repo,{project:name,ref:'trunk'})
    t.ok(result.ok,JSON.stringify(result.error))
    t.after(()=>easyfs.remove('/'+projectFolder(name)))
    const lock = projectSession(new MapStore(),checkoutIdentity)
    lock.bind(name)
    t.ok(lock.allows(name) && !lock.allows('other'))
    t.equal(checkoutIdentity(name).ref,'trunk')
    t.equal(result.files,Object.keys(files).length)
  }
})
