// Tests of web/app/js/projectbar.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

test('Examples offers every demo and routes each selection through checkout', async function(t) {
  const pick = document.querySelector('#activeProject')
  pick.dispatchEvent(new Event('focus'))
  const options = Array.from(pick.querySelectorAll('optgroup[label="Examples"] option'))
  const repos = ['gocoderio/tour','google/uuid','shopspring/decimal','xlab/treeprint','mitchellh/go-wordwrap','gocoderio/mine','Go standard library','dougwatson/ytd','gocoderio/gocoder']
  t.deepEqual(options.map(o=>o.title), repos.map(r=>r.includes('/') ? 'github.com/'+r : r))
  const expected = {
    hello: /^Hello, World!$/,
    uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    decimal: /^decimal: 0\.3\nfloat64: 0\.30000000000000004$/,
    treeprint: /src[\s\S]+main\.go[\s\S]+go\.mod[\s\S]+README\.md/,
    wordwrap: /^The quick brown\nfox jumps over\nthe lazy dog$/
  }
  for (const option of options) {
    const id = option.value.slice(8), item = projectExamples[id]
    t.equal(option.text, item.text)
    let calls = 0
    await selectExample(id, async (name, remote, request, demo)=>{
      calls++
      if (expected[id]) {
        t.equal(name,id)
        if (id !== 'hello') t.ok(demo.code.includes('"'+option.title+'"'))
        const result = await gocoder.run(demo.code)
        t.ok(result.ok && expected[id].test(result.stdout.trim()), id + ': ' + (result.error?.message || result.stdout))
      } else if (id === 'self') {
        t.equal(name,'gocoder')
        t.ok(demo === projectExamples.self)
      } else t.deepEqual(remote,{host:'github.com',repo:option.title.slice(11)})
    })
    t.equal(calls,1)
  }
})

test('YouTube prompt validates input and drops stale submissions without network access', t => {
  const calls = []
  let state = 'original'
  const form = videoPrompt(() => state, video => calls.push(video))
  const input = form.querySelector('input')
  function submit(value) {
    input.value = value
    input.dispatchEvent(new Event('input'))
    form.dispatchEvent(new Event('submit', {cancelable:true}))
  }
  submit('https://example.org/wrong')
  t.equal(calls.length, 0)
  t.ok(!input.validity.valid)
  submit(' abcdefghijk ')
  submit('https://youtu.be/abcdefghijk')
  t.equal(calls.join(','), 'abcdefghijk,https://youtu.be/abcdefghijk')
  state = 'changed'
  submit('abcdefghijk')
  t.equal(calls.length, 2)
})

test('Example settings only affect Mine and YTD on GitHub', t => {
  const opts = (repo, args = '', timeout = DEFAULT_TIMEOUT, host = 'github.com') => exampleRunOptions({host, repo}, args, timeout)
  t.equal(opts('gocoderio/mine').timeout, 120000)
  t.equal(opts('gocoderio/mine', '', 30000).timeout, 30000)
  t.equal(opts('gocoderio/mine', '', DEFAULT_TIMEOUT, 'gitlab.com').timeout, DEFAULT_TIMEOUT)
  t.ok(opts('dougwatson/ytd').needsVideo)
  t.ok(!opts('dougwatson/ytd', 'abcdefghijk').needsVideo)
  t.ok(!opts('other/ytd').needsVideo)
})

test('Example trust cancellation, fresh demo files and non-destructive GoCoder reopen', async function(t) {
  const bound = [], opened = [], fresh = []
  t.stub(checkout, 'bind', name => bound.push(name))
  t.stub(window, 'showCheckout', (name, path) => opened.push([name,path]))
  t.stub(window, 'openSelf', async reset => fresh.push(reset))
  let answer = ''
  t.stub(HTMLDialogElement.prototype, 'showModal', function() { this.returnValue = answer; this.onclose() })
  const before = easyfs.exists('/' + projectFolder('uuid'))
  await selectExample('uuid')
  t.equal(bound.length,0)
  t.equal(opened.length,0)
  answer = 'open'
  await selectExample('uuid')
  const name = bound[0]
  t.match(name, /^uuid-[0-9a-f]{8}$/)
  t.after(() => gocoder.projects.remove(name))
  const path = projectFolder(name) + '/main.go'
  t.deepEqual(opened, [[name,path]])
  t.equal(easyfs.readTextFile('/'+path), projectExamples.uuid.code)
  t.equal(easyfs.exists('/' + projectFolder('uuid')),before)
  await selectExample('self')
  t.deepEqual(fresh,[false])
  t.deepEqual(bound,[name,'gocoder'])
})

test('a simulated selection stays in this test', function (t) {
  projectBar.selectPath(PROJECTS + '/fixture-only')
  t.equal(projectBar.active(), 'fixture-only')
})

test('the next test starts without a simulated project', function (t) {
  t.equal(projectBar.active(), '')
})

test('repository picker displays the resolved branch before importing', async function(t) {
  let calls = 0
  const pending = chooseCheckout('',repositoryAddress('github.com/team/demo'),async url=>{
    calls++
    t.equal(url,'https://api.github.com/repos/team/demo')
    return {ok:true,json:async()=>({default_branch:'next'})}
  })
  await t.until(()=>document.querySelector('dialog[open] strong')?.textContent === 'github.com/team/demo · next',3000,'branch is visible')
  document.querySelector('dialog[open] button').click()
  await pending
  t.equal(calls,1)
  t.ok(!checkout.locked)
})

test('confirmed project survives reload and rejects a different checkout or branch', function(t) {
  const store = new MapStore()
  let ref = 'test'
  const identify = name => ({name, host:'github.com', repo:'example/demo', ref})
  const records = new MapStore(), remote = repositoryAddress('github.com/example/demo')
  const old = '12345678-1111-4444-8888-123456789012', local = name => ({name})
  records.setItem('gocoder.project.v1.' + old, JSON.stringify(local('local')))
  const original = new URL('https://example.org/app/?resume=' + old)
  const opened = projectSession(new MapStore(), local, records, old)
  original.hash = 'github.com/other/project'
  const address = checkoutURL(local(opened.name), original)
  t.equal(address.hash, '')
  const mixed = projectSession(new MapStore(), local, records, old, remote)
  t.ok(mixed.locked && mixed.allows('local'))
  const again = projectSession(new MapStore(), local, records, address.searchParams.get('resume'))
  t.ok(again.locked && again.allows('local'))
  t.equal(checkoutURL(identify('demo'), original).href, 'https://example.org/app/#github.com/example/demo')
  const first = projectSession(store, identify, records)
  first.bind('demo')
  first.remember()
  const open = tab => projectSession(tab, identify, records, null, remote)
  const fresh = new MapStore(), resumed = open(fresh)
  t.ok(resumed.reopened && resumed.allows('demo') && !resumed.allows('other'))
  t.ok(open(fresh).locked && !open(fresh).reopened)
  t.ok(!projectSession(new MapStore(), identify, records).locked)
  t.ok(!projectSession(new MapStore(), identify, records, null, repositoryAddress('github.com/new/project')).locked)
  const clash = projectSession(store, identify, records, null, repositoryAddress('github.com/other/repo'))
  t.ok(clash.conflict && !clash.allows('demo'))
  const second = projectSession(new MapStore(), name => ({...identify(name),ref:'other'}), records)
  second.bind('demo')
  second.remember()
  t.ok(!open(new MapStore()).allows('demo') && open(store).allows('demo'))
  const restored = projectSession(store,identify)
  t.ok(restored.contains(PROJECTS + '/demo/main.go'))
  t.ok(!restored.contains(PROJECTS + '/demo-other'))
  t.ok(!restored.contains(PROJECTS + '/demo/../other'))
  restored.destination('example/demo','test')
  for (const action of [()=>restored.bind('other'),()=>restored.destination('example/demo','main'),()=>restored.destination('example/other','test')]) {
    let blocked = false
    try { action() } catch (_) { blocked = true }
    t.ok(blocked)
  }
  ref = 'main'
  t.ok(!restored.allows('demo'))
  t.ok(!projectSession(new MapStore(),identify).locked)
})
test('project search accepts only supported hosts and pins GitLab downloads', async function(t) {
  t.equal(repositoryAddress('https://gitlab.com/org/group/demo.git').repo,'org/group/demo')
  for (const url of ['github.com/../x','https://user@github.com/x/y','gitlab.com.evil/x/y','github.com/a/b?token=x']) t.ok(!repositoryAddress(url))
  const matches = await searchRepositories('demo',async url=>({ok:true,json:async()=>url.includes('gitlab.com') ? [{path_with_namespace:'org/demo'}] : {items:[{full_name:'team/demo'}]}}))
  t.equal(matches.length,2)
  const files = await gitlabFiles('org/demo','fixture', async (url,options)=>{
    t.ok(url.startsWith('https://gitlab.com/api/v4/projects/org%2Fdemo') && !url.includes('fixture'))
    t.equal(options.redirect,'error')
    t.equal(options.headers.Authorization,'Bearer fixture')
    if (url.includes('/tree?')) t.ok(url.includes('ref=abc'))
    return {ok:true,json:async()=>url.includes('/tree?') ? [] : url.includes('/branches/') ? {commit:{id:'abc'}} : {path_with_namespace:'org/demo',default_branch:'main'}}
  })
  t.ok(!JSON.stringify(files).includes('fixture'))
})

test('project selection scopes activity and hides controls outside projects', async function (t) {
  const controls = document.querySelector('#roundButtons')
  t.after(() => projectBar.selectPath(PROJECTS))
  projectBar.selectPath(PROJECTS)
  t.ok(controls.hidden)
  projectBar.selectPath(PROJECTS + '/alpha/dir')
  t.equal(projectBar.active(), 'alpha')
  t.ok(!controls.hidden)
  await gocoder.rounds.start('Keep this round with alpha')
  t.after(() => gocoder.rounds.end())
  gocoder.say('Activity from alpha')
  await t.wait(10)
  const row = document.querySelector('#agentActivity ol li')
  t.ok(!row.hidden)
  projectBar.selectPath(PROJECTS + '/beta')
  t.ok(row.hidden)
  t.match(document.querySelector('#roundStrip span').textContent, /^alpha · /)
  t.equal(rounds.currentRound().scope, 'alpha')
  projectBar.selectPath(PROJECTS + '/alpha')
  t.ok(!row.hidden)
})

test('parseTests reads go test -v, where the logs come first', function (t) {
  const got = parseTests('=== RUN   TestA\n    a_test.go:6: got 1, want 2\n--- FAIL: TestA (0.00s)\n=== RUN   TestB\n--- PASS: TestB (0.00s)\n=== RUN   TestC\n    c_test.go:9: not here\n--- SKIP: TestC (0.00s)\nFAIL\n')
  t.deepEqual(got.failed, [{ name: 'TestA', notes: ['a_test.go:6: got 1, want 2'] }])
  t.deepEqual(got.passed, [{ name: 'TestB', notes: [] }])
  t.deepEqual(got.skipped, [{ name: 'TestC', notes: ['c_test.go:9: not here'] }])
})

test('parseTests reads the logs after a test too, and subtests', function (t) {
  const got = parseTests('--- FAIL: TestD (0.00s)\n    --- FAIL: TestD/one (0.00s)\n        d_test.go:3: after\nFAIL\n')
  t.deepEqual(got.failed.map(function (x) { return x.name + ' ' + x.notes.join('|') }), ['TestD ', 'TestD/one d_test.go:3: after'])
})

test('parseTests is null without tests', function (t) {
  t.equal(parseTests('hello\n'), null)
})

test('linkSources leaves a file that is not there as it is', function (t) {
  t.equal(linkSources('nothere_xyz.go:12: bad', 'home/src/projects/none'), 'nothere_xyz.go:12: bad')
})

test('linkSources links module diagnostics only for existing files', function (t) {
  for (const ext of ['mts', 'cts', 'cjs', 'mjs']) {
    const file = 'jstest_module.' + ext
    const diagnostic = '(' + file + ':12:4)'
    easyfs.writeFile('/tmp/' + file, '')
    try {
      t.equal(linkSources(diagnostic, 'tmp'),
        '(<a href="#" class="srcLink" data-file="tmp/' + file + '" data-line="12">' + file + ':12:4</a>)')
    } finally {
      easyfs.remove('/tmp/' + file)
    }
    t.equal(linkSources(diagnostic, 'tmp'), diagnostic)
  }
})

test('linkSources opens only existing Go module and workspace diagnostics', function (t) {
  const dir = 'jstest-' + crypto.randomUUID()
  easyfs.mkdir('/tmp/' + dir)
  try {
    for (const name of ['go.mod', 'go.work', 'other.mod', 'other.work']) {
      const path = dir + '/' + name
      const diagnostic = path + ':7: error'
      t.equal(linkSources(diagnostic, 'tmp'), diagnostic)
      easyfs.writeFile('/tmp/' + path, '')
      try {
        const linked = '<a href="#" class="srcLink" data-file="tmp/' + path + '" data-line="7">' + path + ':7</a>: error'
        t.equal(linkSources(diagnostic, 'tmp'), name.startsWith('go.') ? linked : diagnostic)
      } finally {
        easyfs.remove('/tmp/' + path)
      }
    }
  } finally {
    easyfs.remove('/tmp/' + dir)
  }
})

test('linkSources links a file that is there', function (t) {
  easyfs.writeFile('/tmp/jstest_a_test.go', 'package a\n')
  try {
    const html = linkSources('    jstest_a_test.go:3:5: oops', 'tmp')
    t.match(html, /<a href="#" class="srcLink" data-file="tmp\/jstest_a_test.go" data-line="3">jstest_a_test.go:3:5<\/a>: oops/)
  } finally {
    easyfs.remove('/tmp/jstest_a_test.go')
  }
})

test('the bar refreshes when a call of gocoder ends, such as a commit', async function (t) {
  let refreshed = 0
  t.stub(projectBar, 'refresh', function () { refreshed++ })
  const name = 'jstest-bar-' + Date.now().toString(36)
  t.after(function () { return gocoder.projects.remove(name) })
  await gocoder.projects.write(name, { 'main.go': 'package main\n\nfunc main() {}\n' })
  t.ok(refreshed > 0, 'refreshed after projects.write')
})

test('newer is only about commits that change files the project has', async function (t) {
  const answers = {
    'https://api.github.com/repos/o/r/compare/a1...b1': { status: 'ahead', files: [{ filename: 'commit/page.html' }] },
    'https://api.github.com/repos/o/r/compare/a2...b2': { status: 'ahead', files: [{ filename: 'web/app/js/self.js' }] },
    'https://api.github.com/repos/o/r/compare/a3...b3': { status: 'behind', files: [] },
  }
  t.stub(window, 'fetch', async function (url) {
    const body = answers[url]
    return { ok: Boolean(body), json: async function () { return body } }
  })
  const mine = function (file) { return file.startsWith('web/') }
  t.equal(await projectBar.newer('o/r', 'a1', 'b1', mine), false, 'only a file outside the project')
  t.equal(await projectBar.newer('o/r', 'a2', 'b2', mine), true, 'a file of the project')
  t.equal(await projectBar.newer('o/r', 'a3', 'b3', mine), false, 'GitHub is behind')
})

test('a folder without tests is not shown as passed', async function (t) {
  const dir = PROJECTS + '/jstest-none'
  projectBar.ran(dir, 'test', '?   \tprojects/jstest-none\t[no test files]\n', '')
  t.equal(projectBar.lastTests(dir), undefined)
  projectBar.ran(dir, 'test', '', 'Program compile error=[x]')
  t.deepEqual(projectBar.lastTests(dir), { error: true })
})
