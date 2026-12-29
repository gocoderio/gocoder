// Tests of web/app/js/deploys.js: gocoder.self.jsTest() runs them in a preview of GoCoder. No test deploys, or
// asks GitHub anything.

test('a workflow says where a project can be deployed, and from which branch', function (t) {
  const of = function (text) { return deploys.targetsOf([text], 'dev').map(function (x) { return [x.name, x.to, x.from, x.site] }) }
  t.deepEqual(of('on:\n  push:\n    branches: [deploy/test, "deploy/production"]\n'), [['test', 'deploy/test', 'dev', ''], ['production', 'deploy/production', 'dev', '']])
  t.deepEqual(of('# deploy/test  https://test.example.com, from the branch next\n# deploy/live https://example.com, from main.\non:\n  push:\n    branches:\n      - deploy/*\n'),
    [['test', 'deploy/test', 'next', 'https://test.example.com'], ['live', 'deploy/live', 'main', 'https://example.com']])
  t.deepEqual(of("on:\n  push:\n    branches: ['deploy/**']\n"), [['production', 'deploy/production', 'dev', '']])
  t.deepEqual(of('on:\n  push:\n    branches: [main] # not deploy/test\njobs: { a: { uses: x/deploy/y } }\n'), [])
  t.deepEqual(of('on: workflow_dispatch\nrun: git switch deploy/test\n'), [])
})

test('the button Deploy shows for a project with such a workflow, says how it is, and opens the page where the person says yes', async function (t) {
  let report, disconnected = false, unsupported = false
  const opened = []
  t.stub(window, 'open', function (...args) { opened.push(args); return null })
  t.stub(window, 'IntersectionObserver', class {
    constructor(fn, options) { if (unsupported) throw new Error('unsupported'); t.ok(options.trackVisibility); this.fn = fn }
    observe(target) { report = visible => this.fn([{ target, intersectionRatio: 1, isVisible: visible }]) }
    disconnect() { disconnected = true }
  })
  const name = 'jstest-deploys-' + crypto.randomUUID()
  const title = document.querySelector('#fileName').title
  t.after(function () { document.querySelector('#fileName').title = title })
  t.ok((await gocoder.projects.create(name, { 'main.go': 'package main\n', '.gocoder/repo.json': '{ "repo": "gocoderio/gocoder", "ref": "main", "commit": "c1" }' })).ok)
  t.after(() => easyfs.remove('/' + PROJECTS + '/' + name))
  // The preview can finish selecting its startup project during create(). Match the picker to the test file.
  document.querySelector('#fileName').title = '/' + PROJECTS + '/' + name + '/main.go'
  projectBar.selectPath(PROJECTS + '/' + name)
  t.after(() => projectBar.selectPath(PROJECTS))
  await deploys.refresh()
  t.ok(!document.querySelector('#examplesButton, #examplesMenu, #headLinks #contributeButton, #headLinks #deployButton'))
  const drawer = document.querySelector('#roundsDrawer')
  if (!drawer || drawer.hidden) document.querySelector('#roundsButton').click()
  const deploy = document.querySelector('#roundsDrawer .rdHead #deployButton')
  t.ok(deploy && !document.querySelector('#filebar #deployButton'))
  const close = document.querySelector('#roundsDrawer .rdHead [aria-label="close"]')
  t.ok(deploy.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING)
  const contribute = document.querySelector('#contributeButton')
  deploy.click()
  t.equal(document.querySelector('#deployPanel #contributeButton'), contribute)
  t.ok(!document.querySelector('#deployPanel .dpGo'), 'no deployment without a workflow')
  deploy.click()
  t.equal(document.querySelector('#contributionHome #contributeButton'), contribute)
  document.querySelector('#roundsButton').click()
  easyfs.mkdir('/' + PROJECTS + '/' + name + '/.github')
  easyfs.mkdir('/' + PROJECTS + '/' + name + '/.github/workflows')
  easyfs.writeFile('/' + PROJECTS + '/' + name + '/.github/workflows/d.yml', new TextEncoder().encode('# deploy/test https://t.example.com\non: { push: { branches: [deploy/test] } }\n'))
  t.stub(window, 'github', async function (op, args) { return { commit: args.ref === 'main' ? 'aaaaaaa1' : 'bbbbbbb1' } })
  t.stub(window, 'fetch', async function (url) {
    return { ok: true, json: async function () { return /compare/.test(url) ? { ahead_by: 2 } : { workflow_runs: [{ head_sha: 'bbbbbbb1', html_url: 'https://github.com/o/r/actions/runs/1', created_at: '2026-12-23T12:00:00Z', status: 'completed', conclusion: 'success' }] } } }
  })
  const fixture = '/' + PROJECTS + '/' + name
  const file = document.querySelector('#fileName')
  const state = () => JSON.stringify({fileMatches: file.title === fixture + '/main.go',
    active: !projectBar.active() ? 'none' : projectBar.active() === name ? 'fixture' : 'other',
    metadata: easyfs.exists(fixture + '/.gocoder/repo.json'), workflow: easyfs.exists(fixture + '/.github/workflows/d.yml'),
    connected: deploy.isConnected, title: deploy.title})
  await deploys.refresh()
  // refresh starts a background count. Await a fresh result even if an older count is cached.
  await deploys.count(true)
  t.equal(deploy.textContent, 'Deploy · 2', 'Deploy after counting main against deploy/test ' + state())
  t.match(document.querySelector('#deployButton').title, /2 commits of gocoderio\/gocoder not yet on test/)
  document.querySelector('#deployButton').click()
  await t.wait(100)
  const panel = document.querySelector('#deployPanel')
  t.match(panel.textContent, /gocoderio\/gocoder.*test.*The branch main goes to https:\/\/t\.example\.com.*Live since .*bbbbbbb\. 2 commits of main wait\./s)
  report(true)
  panel.querySelector('.dpGo').click()
  t.equal(opened.length, 0, 'verified visibility keeps confirmation embedded')
  const frame = panel.querySelector('iframe')
  t.equal(frame.src, 'https://commit.gocoder.io/deploy?repo=gocoderio%2Fgocoder&from=main&to=deploy%2Ftest')
  t.equal(panel.querySelector('.dpOther').rel, 'noopener')
  const says = function (data, source) { window.dispatchEvent(new MessageEvent('message', { data: data, origin: 'https://commit.gocoder.io', source: source })) }
  says({ gocoderDeployHeight: 9999 }, frame.contentWindow)
  t.equal(frame.style.height, '420px', 'not taller than the panel can be')
  says({ gocoderDeployNot: true }, window)
  t.ok(panel.querySelector('iframe'), 'only its own frame counts')
  const go = panel.querySelector('.dpGo')
  t.deepEqual([go.textContent, go.classList.contains('dpOpen')], ['Deploy to test ▾', true], 'it shows that the question is open')
  go.click()
  t.deepEqual([go.textContent, go.classList.contains('dpOpen'), panel.querySelector('iframe')], ['Deploy to test …', false, null], 'a second click closes it')
  go.click()
  says({ gocoderDeployNot: true }, panel.querySelector('iframe').contentWindow)
  t.equal(panel.querySelector('iframe'), null, 'Not now')
  go.click()
  t.ok(panel.querySelector('iframe'))
  window.dispatchEvent(new Event('gocoder-checkpoint'))
  t.equal(panel.querySelector('.dpOther'), null, 'checkpoint closes the existing confirmation and link')
  t.equal(panel.querySelector('iframe'), null)
  report(undefined)
  go.click()
  t.equal(opened.length, 1, 'missing isVisible opens a tab')
  opened.length = 0
  go.click()
  report(false)
  go.click()
  t.deepEqual(opened, [[frame.src, '_blank', 'noopener,noreferrer']], 'open only the trusted confirmation')
  t.equal(panel.querySelector('iframe'), null, 'no duplicate embedded confirmation')
  t.equal(panel.querySelector('.dpOther').href, frame.src, 'manual link if blocked')
  go.click()
  report(true)
  go.click()
  t.ok(panel.querySelector('iframe'), 'embedded confirmation recovers')
  document.querySelector('#deployButton').click()
  t.ok(disconnected, 'stop observing a closed panel')
  await deploys.refresh()
  document.querySelector('#deployButton').click()
  const original = document.querySelector('#deployPanel .dpGo')
  await t.until(() => !original.disabled, 2000)
  report(true)
  original.click()
  const source = document.querySelector('#deployPanel iframe').contentWindow
  projectBar.selectPath(PROJECTS + '/different-project')
  document.querySelector('#deployButton').click()
  const other = document.querySelector('#deployPanel')
  t.ok(other)
  const messages = []
  const tell = rounds.tell
  t.stub(rounds, 'tell', (...args) => messages.push(args))
  const fetchBefore = window.fetch
  t.stub(window, 'fetch', async () => ({ ok: true, json: async () => ({ workflow_runs: [{ head_sha: 'aaaaaaa1', path: '.github/workflows/deploy.yml', event: 'push', head_branch: 'deploy/test', created_at: new Date().toISOString(), status: 'completed', conclusion: 'failure' }] }) }))
  says({ gocoderDeploy: { repo: 'gocoderio/gocoder', to: 'deploy/test', commit: 'aaaaaaa1' } }, source)
  await deploys.look()
  await t.until(() => messages.length > 0, 2000)
  t.equal(messages[0][4], name, 'delayed confirmation belongs to the original project')
  t.ok(other.isConnected, 'the other panel stays open')
  rounds.tell = tell
  window.fetch = fetchBefore
  projectBar.selectPath(PROJECTS + '/' + name)
  await deploys.refresh()
  unsupported = true
  document.querySelector('#deployButton').click()
  const next = document.querySelector('#deployPanel .dpGo')
  await t.until(function () { return !next.disabled }, 2000)
  next.click()
  t.equal(opened.length, 2, 'throwing observer opens a tab')
  t.after(function () { return deploys.watch(null) })
  window.dispatchEvent(new Event('focus'))
  await t.wait(50)
  t.ok(!document.querySelector('#deployButton').textContent.includes('Deploying'), 'no matching run yet')
  projectBar.selectPath(PROJECTS + '/different-project')
  t.stub(window, 'fetch', async function () { return { ok: true, json: async function () { return { workflow_runs: [{ head_sha: 'aaaaaaa1', path: '.github/workflows/deploy.yml', event: 'push', head_branch: 'deploy/test', html_url: 'https://github.com/gocoderio/gocoder/actions/runs/123', created_at: new Date().toISOString(), status: 'in_progress' }] } } } })
  window.dispatchEvent(new Event('focus'))
  await t.until(function () { return document.querySelector('#deployButton').textContent.includes('Deploying test') }, 2000)
  t.equal(document.querySelector('#deployPanel'), null)
  t.stub(rounds, 'testDeployed', function () {})
  t.stub(window, 'fetch', async () => ({ ok: true, json: async () => ({ workflow_runs: [{ head_sha: 'aaaaaaa1', path: '.github/workflows/deploy.yml', event: 'push', head_branch: 'deploy/test', html_url: 'https://github.com/gocoderio/gocoder/actions/runs/123', created_at: new Date().toISOString(), status: 'completed', conclusion: 'success' }] }) }))
  await deploys.look()
  await t.wait(20)
  const notice = document.querySelector('#roundNotices')
  t.equal(notice.dataset.project, name)
  t.ok(notice.hidden, 'another project does not show the result')
  projectBar.selectPath(PROJECTS + '/' + name)
  t.ok(!notice.hidden, 'the original project shows the result')
})

test('only a successful GoCoder test deployment resets the count', async function (t) {
  const reset = []
  t.stub(rounds, 'testDeployed', at => reset.push(at))
  t.stub(rounds, 'tell', function () {})
  t.after(() => deploys.watch(null))
  const at = Date.now()
  const run = { head_sha: 'abcdef01', created_at: new Date(at).toISOString(), status: 'completed', conclusion: 'failure',
    path: '.github/workflows/deploy.yml', event: 'push', head_branch: 'deploy/test' }
  let visible = [{ ...run, path: '.github/workflows/check.yml', conclusion: 'success' },
    { ...run, created_at: new Date(at - 60000).toISOString(), conclusion: 'success' }]
  t.stub(window, 'fetch', async () => ({ ok: true, json: async () => ({ workflow_runs: visible }) }))
  const check = async (repo, to) => {
    // The panel opened before another successful push of this same SHA.
    await deploys.watch({ repo, to, started: at - 120000, at, commit: run.head_sha })
    await deploys.look()
  }
  await check('gocoderio/gocoder', 'deploy/test')
  t.equal(reset.length, 0, 'a check and an earlier deployment are not this deployment')
  visible = [run]
  await deploys.look()
  t.equal(reset.length, 0, 'the deployment failed after a successful check')
  run.conclusion = 'success'
  await check('o/r', 'deploy/test')
  await check('gocoderio/gocoder', 'deploy/production')
  t.equal(reset.length, 0)
  await check('gocoderio/gocoder', 'deploy/test')
  t.deepEqual(reset, [at])
})

test('a failed deployment leaves all commits since the last successful push pending', async t => {
  const target = { name: 'test', to: 'deploy/test', from: 'test', file: '.github/workflows/deploy.yml' }
  t.stub(window, 'github', async (_, args) => ({ commit: args.ref === 'test' ? '7754dfd' : 'cc50318' }))
  t.stub(window, 'fetch', async url => ({ ok: true, json: async () => {
    if (url.includes('/compare/')) return { ahead_by: url.endsWith('/compare/f5a29de...7754dfd') ? 14 : 9 }
    if (url.includes('status=success')) return { workflow_runs: [{ head_sha: 'f5a29de' }] }
    return { workflow_runs: ['cc50318', '6fbcfa9'].map(head_sha => ({ head_sha, status: 'completed', conclusion: 'failure' })) }
  } }))
  const state = await deploys.stateOf('gocoderio/gocoder', target)
  t.equal(state.waiting, 14)
  t.match(deploys.sayState(target, state), /failed.*14 commits wait/)
  t.equal(deploys.whyNot(target, state), '')
})

test('the words for a deploy that runs, that failed, that is the newest, or that GitHub does not tell', function (t) {
  const target = { from: 'main' }
  const say = function (state) { return deploys.sayState(target, state) }
  const run = { commit: 'aaaaaaa1', at: Date.now(), running: false, ok: true }
  t.match(say({ live: null }), /Not deployed/)
  t.match(say({ live: 'aaaaaaa1', head: 'aaaaaaa1', run: Object.assign({}, run, { running: true }) }), /being deployed/)
  t.match(say({ live: 'aaaaaaa1', head: 'aaaaaaa1', run: Object.assign({}, run, { ok: false }) }), /failed.*live before/)
  t.match(say({ live: 'aaaaaaa1', head: 'aaaaaaa1', run: run }), /^Live since .*newest commit of main/)
  t.match(say({ live: 'aaaaaaa1', head: 'b', waiting: null, run: null }), /^Last sent: aaaaaaa\. It is not the newest/)
})

test('production looks like nothing else, and is off while there is nothing to deploy', async function (t) {
  const name = 'jstest-deploys2' + '-' + crypto.randomUUID()
  const title = document.querySelector('#fileName').title
  t.after(function () { document.querySelector('#fileName').title = title })
  const flow = '# deploy/test https://t.example.com, from the branch test\n# deploy/production https://example.com, from the branch main\non: { push: { branches: [deploy/test, deploy/production] } }\n'
  t.ok((await gocoder.projects.create(name, { 'main.go': 'package main\n', '.gocoder/repo.json': '{ "repo": "o/r", "ref": "test", "commit": "c1" }', '.github/workflows/d.yml': flow })).ok)
  t.after(() => easyfs.remove('/' + PROJECTS + '/' + name))
  document.querySelector('#fileName').title = '/' + PROJECTS + '/' + name + '/main.go'
  t.stub(window, 'github', async function (op, args) { return { commit: args.ref + '1', files: args.ref === 'test' ? { '.github/workflows/d.yml': { text: flow } } : {} } })
  let ahead = 7
  t.stub(window, 'fetch', async function (url) { return /compare\/main\.\.\.test$/.test(url) ? { ok: true, json: async function () { return { ahead_by: ahead } } } : { ok: false } })
  await deploys.refresh()
  document.querySelector('#deployButton').click()
  t.after(function () { if (document.querySelector('#deployPanel')) deploys.show() })
  await t.wait(100)
  deploys.show()
  deploys.show()
  const atOnce = Array.from(document.querySelectorAll('#deployPanel .dpOne')).slice(0, 2)
  t.deepEqual(atOnce.map(function (one) { return one.querySelector('.dpGo').disabled }), [true, true], 'off until GitHub has answered')
  t.match(atOnce[1].textContent, /branch main does not have the workflow.*Merge test into main \(7 commits wait\)/, 'what it knew shows at once')
  await t.wait(100)
  const merges = document.querySelectorAll('#deployPanel .dpMerge')
  t.after(function () { rounds.showNotices() })
  t.deepEqual([merges.length, merges[0].hidden, merges[0].textContent], [1, false, 'Merge test into main (7 commits wait) …'])
  merges[0].click()
  const frame = document.querySelector('#deployPanel iframe')
  t.deepEqual([frame.src, frame.title, merges[0].textContent], ['https://commit.gocoder.io/merge?repo=o%2Fr&from=test&to=main', 'Merge test into main', 'Merge test into main (7 commits wait) ▾'])
  merges[0].click()
  t.deepEqual([document.querySelector('#deployPanel iframe'), merges[0].textContent], [null, 'Merge test into main (7 commits wait) …'], 'a second click closes it')
  merges[0].click()
  const told = []
  t.stub(rounds, 'tell', function (kind, words) { told.push(words) })
  const says = function (source, origin) { window.dispatchEvent(new MessageEvent('message', { data: { gocoderMerge: { repo: 'o/r', from: 'test', to: 'main', commit: 'abcdef1' } }, origin: origin || 'https://commit.gocoder.io', source: source })) }
  says(window)
  says(document.querySelector('#deployPanel iframe').contentWindow, 'https://example.com')
  t.deepEqual(told, [], 'only its own question counts')
  says(document.querySelector('#deployPanel iframe').contentWindow)
  await t.wait(100)
  t.deepEqual(told, ['test is merged into main.'])
  t.deepEqual([document.querySelector('#deployPanel iframe'), document.querySelector('#deployPanel .dpMerge').hidden], [null, true], 'the panel is as things are now, also when GitHub still says 7')
  ahead = 0
  deploys.show()
  deploys.show()
  await t.wait(100)
  t.equal(document.querySelector('#deployPanel .dpMerge').hidden, true, 'main has all')
  const ones = Array.from(document.querySelectorAll('#deployPanel .dpOne')).slice(0, 2)
  const buttons = ones.map(function (one) { return one.querySelector('.dpGo') })
  t.deepEqual(buttons.map(function (b) { return [b.textContent, b.disabled] }), [['Deploy to test …', false], ['Deploy to production …', true]])
  t.match(ones[1].textContent, /This changes example\.com for everyone\..*branch main does not have the workflow/)
  t.ok(!/for everyone/.test(ones[0].textContent))
  const same = { live: 'a', head: 'a', ready: true, run: { commit: 'a', ok: true } }
  t.equal(deploys.whyNot({ from: 'main' }, same), 'Nothing new to deploy.')
  t.equal(deploys.whyNot({ from: 'main' }, Object.assign({}, same, { run: { commit: 'a', ok: false } })), '', 'a deploy that failed can be done again')
  t.equal(deploys.whyNot({ from: 'main' }, { live: null, head: null, ready: null, run: null }), '', 'GitHub does not say')
})

test('Deploy runs all page tests once after commits that had only some', async function (t) {
  let owes = true
  let ran = 0
  let end = null
  let changed = [{ file: 'a.js' }]
  t.stub(reviewer, 'owes', function (now) { if (now !== undefined) owes = now; return owes })
  t.stub(gocoder.self, 'diff', async function () { return { ok: true, files: changed } })
  t.stub(deploys, 'runAll', function () { ran++; return new Promise(function (resolve) { end = resolve }) })
  const line = document.createElement('div')
  await deploys.testAll(line)
  t.match(line.textContent, /once the open change is committed/)
  changed = []
  const first = deploys.testAll(line)
  await t.wait(20)
  const again = document.createElement('div')
  const second = deploys.testAll(again) // the panel was closed and opened
  await t.wait(20)
  t.match(again.textContent, /^All tests run now, and you need not wait/)
  end({ ok: false, error: { message: '1 of 9 JavaScript tests failed: x' } })
  await Promise.all([first, second])
  t.deepEqual([ran, owes, again.textContent], [1, true, '✗ 1 of 9 JavaScript tests failed: x'])
  const third = deploys.testAll(line)
  await t.wait(20)
  end({ ok: true, passed: 9 })
  await third
  t.deepEqual([ran, owes, line.textContent], [2, false, '✓ All 9 page tests pass.'])
  await deploys.testAll(again)
  t.equal(ran, 2, 'not again without a new commit')
})

test('a deploy that the person started is followed until it is live, failed, or cannot be seen', async function (t) {
  const told = []
  t.stub(rounds, 'tell', function (kind, words, more) { told.push([kind, words + ' ' + more]) })
  t.after(function () { return deploys.watch(null) })
  let runs = []
  let ok = true
  let status = 404
  t.stub(window, 'fetch', async function () { if (ok === null) throw new TypeError('Failed to fetch'); return { ok: ok, status: ok ? 200 : status, json: async function () { return { workflow_runs: runs } } } })
  const run = function (status, conclusion) { return { head_sha: 'abcdef1', html_url: 'https://github.com/o/r/actions/runs/2', created_at: new Date().toISOString(), status: status, conclusion: conclusion } }
  const start = function () { return deploys.watch({ repo: 'o/r', to: 'deploy/test', commit: 'abcdef1', at: Date.now(), site: '' }) }
  await start()
  t.match(document.querySelector('#deployButton').textContent, /Deploying test/)
  await deploys.look()
  runs = [run('in_progress', null)]
  await deploys.look()
  t.equal(told.length, 0)
  // Two workflows: it is live when both are done.
  runs = [Object.assign(run('completed', 'success'), { workflow_id: 1 }), Object.assign(run('in_progress', null), { workflow_id: 2 })]
  await deploys.look()
  t.equal(told.length, 0, 'one of the two still runs')
  runs = [run('completed', 'success')]
  await deploys.look()
  t.deepEqual([told[0][0], /o\/r is live on test/.test(told[0][1])], ['live', true])
  await start()
  runs = [run('completed', 'failure')]
  await deploys.look()
  t.deepEqual([told[1][0], /failed.*runs\/2/.test(told[1][1])], ['failed', true])
  await start()
  ok = false
  await deploys.look()
  t.deepEqual([told[2][0], /cannot see how it goes.*o\/r\/actions/.test(told[2][1])], ['needed', true])
  // A question without an answer, or too many of them for GitHub, is asked again.
  await start()
  ok = null
  await deploys.look()
  ok = false
  status = 403
  for (let i = 0; i < 8; i++) await deploys.look()
  t.equal(told.length, 3, 'it is still followed')
  ok = true
  runs = [run('completed', 'success')]
  await deploys.look()
  t.equal(told[3][0], 'live')
  await start()
  ok = null
  for (let i = 0; i < 10; i++) await deploys.look()
  t.equal(told[4][0], 'needed', 'not for ever')
})

test('the number on Deploy stays when GitHub does not answer, is of the open project, and is asked again after a commit or a deploy', async function (t) {
  const place = document.querySelector('#fileName')
  const title = place.title
  const names = ['jstest-count-a', 'jstest-count-b'].map(n => n + '-' + crypto.randomUUID())
  t.after(async function () { await deploys.watch(null); place.title = title })
  for (const name of names) {
    t.ok((await gocoder.projects.create(name, { 'main.go': 'package main\n', '.gocoder/repo.json': JSON.stringify({ repo: 'o/' + name, ref: 'main', commit: 'c1' }) })).ok)
    t.after(() => easyfs.remove('/' + PROJECTS + '/' + name))
    easyfs.mkdir('/' + PROJECTS + '/' + name + '/.github')
    easyfs.mkdir('/' + PROJECTS + '/' + name + '/.github/workflows')
    easyfs.writeFile('/' + PROJECTS + '/' + name + '/.github/workflows/d.yml', new TextEncoder().encode('on: { push: { branches: [deploy/test] } }\n'))
  }
  let ahead = 3 // or null, when there is no answer
  let asks = 0
  const urls = []
  let deployed = 'f5a29de'
  t.stub(window, 'fetch', async function (url) {
    asks++
    urls.push(url)
    if (ahead === null) return { ok: false, status: 403 }
    if (url.includes('/actions/')) return { ok: true, json: async () => ({ workflow_runs: deployed ? [{ head_sha: deployed }] : [] }) }
    return { ok: true, json: async () => ({ ahead_by: ahead }) }
  })
  const says = function (words) { return t.until(function () { const b = document.querySelector('#deployButton'); return b && b.textContent === words }, 2000, words) }
  const open = function (name) { place.title = '/' + PROJECTS + '/' + name + '/main.go'; return deploys.refresh() }
  await open(names[0])
  await says('Deploy \u00b7 3')
  t.ok(urls.some(url => url.endsWith('/actions/workflows/d.yml/runs?branch=deploy%2Ftest&event=push&status=success&per_page=1')))
  t.ok(urls.some(url => url.endsWith('/compare/f5a29de...main')), 'count from the successful commit, even if the deploy branch advanced')
  ahead = null
  await deploys.count(true)
  await says('Deploy \u00b7 3')
  await open(names[1])
  await says('Deploy')
  await deploys.count(true)
  t.ok(document.querySelector('#deployButton').title.includes('commits of o/' + names[1] + ' wait for test is not known'))
  await open(names[0])
  await says('Deploy \u00b7 3')
  ahead = 0
  await deploys.count(true)
  await says('Deploy')
  t.ok(!/not/.test(document.querySelector('#deployButton').title), 'none wait')
  const before = asks
  await open(names[0])
  await t.wait(50)
  t.equal(asks, before, 'an answer is good for some minutes')
  let commit = 'aaa1'
  t.stub(rounds, 'saved', function () { return { answer: 'approved', commit: commit } })
  await deploys.seeCommit()
  ahead = 1
  commit = 'aaa2'
  await deploys.seeCommit()
  await says('Deploy \u00b7 1')
  await deploys.watch({ repo: 'o/' + names[0], to: 'deploy/test', commit: 'aaa2', at: Date.now() })
  await says('Deploying test \u2026')
  deployed = 'aaa2'
  ahead = 0
  await deploys.watch(null)
  await says('Deploy')
  t.ok(urls.some(url => url.endsWith('/compare/aaa2...main')))
  // Only one of two workflows succeeded at the tip. Both last succeeded at aaa2.
  const workflow = 'on: { push: { branches: [deploy/test] } }'
  easyfs.writeFile('/' + PROJECTS + '/' + names[0] + '/.github/workflows/e.yml', new TextEncoder().encode(workflow))
  await deploys.refresh()
  t.stub(window, 'github', async () => ({ commit: 'bbb3' }))
  t.stub(window, 'fetch', async url => ({ ok: true, json: async () => {
    if (url.includes('/compare/')) return { ahead_by: url.includes('/compare/aaa2...') ? 4 : 0 }
    if (url.includes('/actions/runs')) return { workflow_runs: ['failure', 'success'].map((conclusion, workflow_id) => ({ head_sha: 'bbb3', status: 'completed', workflow_id, conclusion })) }
    const commits = !deployed ? [] : url.includes('/e.yml/') ? ['bbb3', 'aaa2'] : ['aaa2']
    return { workflow_runs: commits.map(head_sha => ({ head_sha })) }
  } }))
  await deploys.count(true)
  await says('Deploy · 4')
  const [target] = deploys.targetsOf(['d.yml', 'e.yml'].map(file => ({ file, text: workflow })), 'main')
  const state = await deploys.stateOf('o/' + names[0], target)
  t.equal(state.waiting, 4)
  t.match(deploys.sayState(target, state), /failed.*4 commits wait/)
  deployed = ''
  await deploys.count(true)
  t.match(document.querySelector('#deployButton').title, /not known/)
})

test('a deploy to test says when it updates the sign-in page of GoCoder too', async function (t) {
  t.stub(window, 'github', async function (op, args) { return { commit: args.ref + '1', files: {} } })
  t.stub(window, 'fetch', async function (url) { return { ok: true, json: async function () { return /compare/.test(url) ? { ahead_by: 1, files: [{ filename: 'commit/page.html' }, { filename: 'web/llms.txt' }] } : {} } } })
  const state = await deploys.stateOf('gocoderio/gocoder', { name: 'test', to: 'deploy/test', from: 'test' })
  t.deepEqual(state.files, ['commit/page.html', 'web/llms.txt'])
  t.stub(window, 'fetch', async function () { return { ok: false } })
  t.deepEqual((await deploys.stateOf('gocoderio/gocoder', { name: 'test', to: 'deploy/test', from: 'test' })).files, [])
})
