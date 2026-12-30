// Tests of web/app/js/self.js and github.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

// jsTestSelf has already built and opened this preview. Never recursively start a suite.
test('Build GoCoder in GoCoder produces a working preview', async t => {
  t.ok(IN_PREVIEW)
  t.ok(document.querySelector('#runButton'))
  t.ok(document.querySelector('#output'))
  const run = await gocoder.run('package main\nimport "fmt"\nfunc main(){ fmt.Println(6 * 7) }')
  t.ok(run.ok, run.error?.message)
  t.equal(run.stdout.trim(), '42')
})


test('only the top-level editor advertises WebMCP tools', t => {
  const context = {}
  t.equal(previewFrame().getAttribute('allow'), "tools 'none'")
  const editor = { document: { modelContext: context } }
  editor.top = editor
  t.ok(editorToolContext(editor) === context)
  t.ok(!editorToolContext({ top: editor, document: editor.document }))
  t.ok(editorContext === (window === window.top ? document.modelContext : undefined))
  editor.document = {}
  t.ok(!editorToolContext(editor))
})

test('the commit Worker parses as a module without executing it', async function (t) {
  const module = "import page from './page.html'; export default {page}"
  t.equal((await scriptErrors({'commit/worker.js':module,'commit/relay.js':'export class Relay {}'})).length, 0)
  t.equal((await scriptErrors({'commit/worker.js':'export default {'})).length, 1)
  t.equal((await scriptErrors({'web/app/js/example.js':module})).length, 1)
})

test('new test sleeps are rejected and event checks are allowed', function (t) {
  const diff = '--- a/x.test.js\n+++ b/x.test.js\n@@ -1 +1 @@\n+'.replaceAll('\\n', '\n')
  t.equal(fixedTestWait(diff + 'await t.' + 'wait(1200)'), 'x.test.js')
  t.equal(fixedTestWait(diff + 'await t.until(done, 3000)'), '')
})

test('test_round keeps every cached timing out of ordinary results', async function (t) {
  let tool, runs = 0
  registerGoCoderTools({ registerTool(entry) { if (entry.name === 'test_round') tool = entry } })
  t.stub(rounds.after, 'chime', () => {})
  await gocoder.rounds.start('Timing report')
  t.after(() => gocoder.rounds.end())
  await gocoder.rounds.plan({ files: ['web/app/index.html'], changes: 'Test timings.' })
  press(document.querySelector('#planPanel .rvMain'))
  t.stub(window, 'selfFiles', () => ({})) // this page may have no copy of GoCoder
  t.stub(reviewer, 'version', async () => 'timing')
  t.stub(gocoder.self, 'diff', async () => ({ ok: true, files: [{ file: 'web/app/index.html' }], version: 'timing', rules: [] }))
  const rows = [2, 5, 4, 1, 3, 6].map(ms => ({ ms, name: String(ms), file: 'x.test.js' }))
  t.stub(gocoder.self, 'jsTest', async () => {
    runs++
    return { ok: true, passed: rows.length, durations: slowestTests(rows, rows.length) }
  })
  t.stub(window, 'showTestTimings', () => {})
  for (let i = 0; i < 2; i++) {
    const result = await tool.execute({ timings: true })
    t.deepEqual(result.durations.map(r => r.ms), [6,5,4,3,2,1])
  }
  t.ok(!JSON.stringify(await tool.execute({})).includes('durations'))
  t.equal(runs, 1)
})

test('sync rejects a truncated tree or missing test before publishing a local test revision', async function (t) {
  const previous = localStorage.getItem('gocoder.selfCommit')
  t.after(() => previous === null ? localStorage.removeItem('gocoder.selfCommit') : localStorage.setItem('gocoder.selfCommit', previous))
  t.stub(window, 'notInPreview', () => {})
  t.stub(window, 'isSelf', () => true)
  t.stub(window, 'selfBase', async () => ({}))
  let files = {}, stored = null, truncated = true, omit = true
  t.stub(window, 'selfFiles', () => files)
  t.stub(window, 'putSelf', write => { files = write })
  t.stub(window, 'siteSource', async () => ({}))
  t.stub(caches, 'open', async () => ({ put: async (key, value) => { stored = value }, match: async () => stored && stored.clone() }))
  const text = 'package main\nfunc TestLocal() {}\n'
  const sha = await blobSha(new TextEncoder().encode(text))
  const tree = ['a_test.go','b_test.go'].map(path => ({ path, type: 'blob', sha }))
  t.stub(window, 'fetch', async url => new Response(JSON.stringify(url.includes('build.json') ? { files: [], libraries: '^vendor/' } : { tree, truncated })))
  t.stub(window, 'github', async (action, args) => ({ commit: 'new', files: args.only.length ? { 'a_test.go': { text }, ...(omit ? {} : { 'b_test.go': { text } }) } : {}, shas: {}, skipped: [] }))
  for (const pattern of [/Incomplete GitHub tree/, /b_test.go/]) {
    let failure
    try { await syncSelfFiles() } catch (err) { failure = err }
    t.match(failure.message, pattern)
    t.equal(stored, null)
    truncated = false
  }
  omit = false
  await syncSelfFiles()
  t.deepEqual(Object.keys(await localGoTests(files)).sort(), ['a_test.go','b_test.go'])
  // A concurrent remote addition is absent from the local base of a disjoint commit.
  tree.push({ path: 'remote_test.go', type: 'blob', sha })
  await keepCommittedBase({ ...files, 'README.md': 'local' }, 'after-remote')
  let stale
  try { await localGoTests(files) } catch (err) { stale = err }
  t.match(stale.message, /revision/)
})

test('automatic Go sync keeps edits made during remote updates and deletions, including on retry', async t => {
  const key = 'gocoder.selfCommit', previous = localStorage.getItem(key)
  t.after(() => previous === null ? localStorage.removeItem(key) : localStorage.setItem(key, previous))
  t.stub(window, 'notInPreview', () => {})
  t.stub(window, 'isSelf', () => true)
  const base = {'main.go':'base', 'old.go':'base', 'a_test.go':'test'}
  let files = {...base}, stored, reads = 0
  t.stub(window, 'selfBase', async () => stored ? stored.clone().json() : {...base})
  t.stub(window, 'selfFiles', () => ({...files}))
  t.stub(window, 'siteSource', async () => ({}))
  t.stub(caches, 'open', async () => ({put:async (_, r) => { stored = r }, match:async () => stored?.clone()}))
  t.stub(window, 'newSelfFiles', async () => ({added:[], tests:[]}))
  t.stub(window, 'github', async () => {
    if (++reads === 1) {
      await Promise.resolve()
      files['main.go'] = 'typing'
      files['old.go'] = 'also typing'
    }
    return {commit:'new', files:{'main.go':{text:'remote'}}, shas:{'main.go':'a','a_test.go':'b'}, skipped:[]}
  })
  t.stub(window, 'putSelf', (write, remove) => {
    Object.assign(files, write)
    for (const path of remove) delete files[path]
  })
  for (let attempt = 1; attempt <= 2; attempt++) {
    let error
    try { await goTestSources(() => {}) } catch (err) { error = err }
    t.equal(error?.kind, 'conflict')
    t.equal(reads, attempt)
    t.deepEqual(files, {...base, 'main.go':'typing', 'old.go':'also typing'})
  }
})

test('Go tests use local edits and additions without requesting GitHub', async function (t) {
  let reads = 0
  t.stub(window, 'github', () => { reads++; throw new Error('unexpected GitHub read') })
  const previous = localStorage.getItem('gocoder.selfCommit')
  t.after(() => previous === null ? localStorage.removeItem('gocoder.selfCommit') : localStorage.setItem('gocoder.selfCommit', previous))
  localStorage.setItem('gocoder.selfCommit', 'current')
  let revision = 'current'
  t.stub(caches, 'open', async () => ({ match: async () => new Response(JSON.stringify({ 'a_test.go': 'base' }), { headers: { 'X-Revision': revision } }) }))
  t.deepEqual(await localGoTests({ 'a_test.go': 'edited', 'b_test.go': 'new', 'sub/c_test.go': 'other' }), { 'a_test.go': 'edited', 'b_test.go': 'new' })
  let error
  try { await localGoTests({}) } catch (err) { error = err }
  t.match(error.message, /a_test.go/)
  revision = 'older'
  error = null
  try { await localGoTests({ 'a_test.go': 'base' }) } catch (err) { error = err }
  t.match(error.message, /revision/)
  t.equal(reads, 0)
})

test('Go checks only sync when needed and recheck the updated files once', async t => {
  let files = {'main.go':'local edit'}, syncs = 0, conflicts = []
  t.stub(window, 'selfFiles', () => files)
  t.stub(window, 'localGoTests', async source => {
    if (!source['a_test.go']) throw new ApiError('missing', 'Missing tests')
    return {'a_test.go':source['a_test.go']}
  })
  t.stub(window, 'syncSelf', async () => {
    syncs++
    if (syncs === 1) files = {...files, 'a_test.go':'new test'}
    return {updated:[], conflicts}
  })
  const check = () => goTestSources(() => {})
  t.deepEqual(await check(), {files:{'main.go':'local edit','a_test.go':'new test'}, tests:{'a_test.go':'new test'}})
  await check()
  t.equal(syncs, 1)
  files = {}
  conflicts = ['main.go']
  let error
  try { await check() } catch (err) { error = err }
  t.equal(error.kind, 'conflict')
  conflicts = []
  try { await check() } catch (err) { error = err }
  t.equal(error.kind, 'missing')
  t.equal(syncs, 3)
})

test('parallel files register once even when a registration throws', async function (t) {
  const files = ['js/webpage.test.js','js/other.test.js']
  const model = ['js/reviewproto.test.js', 'js/tscode.test.js', 'js/tstest.test.js', 'js/wails.test.js']
  t.deepEqual(pageTestGroups([...files, ...model], true), [[files[0]], model, [files[1]]])
  t.deepEqual(pageTestGroups([...files, ...model], false), [[...files, ...model]])
  const failed = [], completed = []
  await Promise.all(pageTestGroups(files, true).map(async group => {
    for (const file of group) {
      try {
        if (file === files[0]) throw new Error('registration')
        await Promise.resolve()
        completed.push(file)
      } catch (err) { failed.push(file) }
    }
  }))
  t.deepEqual(failed, [files[0]])
  t.deepEqual(completed, [files[1]])
})

test('page timing includes asynchronous cleanup', async function (t) {
  let now = 100
  const undo = [async () => { await Promise.resolve(); now += 950 }]
  t.equal(await finishPageTest(undo, 0, { now: () => now }), 1050)
})

test('timings warn only above one second and preserve the measured value', function (t) {
  showTestTimings([1000,1001].map(ms => ({ ms, file: 'time.test.js', name: 'timing' })))
  const dialog = document.querySelector('dialog[aria-label="Browser test runtimes"]')
  t.after(() => dialog.remove())
  t.deepEqual(Array.from(dialog.querySelectorAll('tbody tr'), row => row.cells[0].textContent), ['1001 · Slow','1000'])
})

test('self.try requireOk preserves failed values and requires explicit success', function (t) {
  const failed = { ok: false, reason: 'sentinel' }
  for (const value of [failed, {}, null, undefined, true, { ok: 1 }, { ok: 'true' }, []]) {
    const result = selfCheckResult(value, true)
    t.equal(result.ok, false)
    t.equal(result.error.kind, 'check')
    t.deepEqual(result.value, value === undefined ? null : value)
  }
  t.deepEqual(selfCheckResult({ ok: true }, true), { ok: true, value: { ok: true } })
  t.deepEqual(selfCheckResult(failed), { ok: true, value: failed })
  t.deepEqual(selfCheckResult(undefined, false), { ok: true, value: null })
})

test('selfFileMatcher takes the files that scripts/selfbuild.go takes', async function (t) {
  const config = await (await fetch('/self/build.json')).json()
  const source = await (await fetch('/self/source.json')).json()
  const wanted = selfFileMatcher(config)
  t.deepEqual(Object.keys(source).filter(function (name) { return !wanted(name) }), [])
  t.ok(wanted('web/app/js/new.js'))
  t.ok(wanted('new.go'))
  t.ok(wanted('new_test.go'))
  t.ok(!wanted('proxy/main.go'))
  t.ok(!wanted('web/app/js/jquery.min.js'), 'a library')
  t.ok(!wanted('web/app/js/new/x.js'))
  t.ok(!wanted('README.md'))
})

test('changedLines tells from a diff which lines of the scripts changed', function (t) {
  const diff = '--- a/web/app/js/a.js\n+++ b/web/app/js/a.js\n@@ -2,3 +2,3 @@\n x\n-old\n+++ i\n y\n@@ -20,2 +20,1 @@\n-gone\n z\n--- a/llms.txt\n+++ b/llms.txt\n@@ -1 +1 @@\n-a\n+b\n--- /dev/null\n+++ b/web/app/js/new.js\n@@ -0,0 +1,2 @@\n+one\n+two\n'
  t.deepEqual(changedLines(diff), { 'web/app/js/a.js': [3, 3, 20], 'web/app/js/new.js': [1, 2] })
})

test('isBrowserGo leaves out files for other systems', function (t) {
  t.ok(isBrowserGo('package main\n'))
  t.ok(isBrowserGo('//go:build js && wasm\n\npackage main\n'))
  t.ok(!isBrowserGo('//go:build !js\n\npackage main\n'))
  t.ok(!isBrowserGo('//go:build ignore\n\npackage main\n'))
})
