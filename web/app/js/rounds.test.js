// Tests of web/app/js/rounds.js, the review in the page: gocoder.self.jsTest() runs them in a preview
// of GoCoder, with storage of their own, so that their rounds are not the person's.

// press is the person's click on a button that takes no click of a script. A test cannot make one that the browser
// trusts, so it calls what the button listens with. That is noted here, in the frame of the tests only.
const clicksOf = new WeakMap()
const addListener = EventTarget.prototype.addEventListener
EventTarget.prototype.addEventListener = function (type, fn) {
  if (type === 'click' && this instanceof HTMLButtonElement) clicksOf.set(this, (clicksOf.get(this) || []).concat([fn]))
  return addListener.apply(this, arguments)
}
function press(button) {
  if (button.disabled) return
  ;(clicksOf.get(button) || []).forEach(function (fn) { fn.call(button, { isTrusted: true }) })
}

test('phone pairing stays inline and fails closed without a trusted response', function (t) {
  const row = document.createElement('div')
  let expire, sessions = 0
  t.stub(window, 'setTimeout', fn => { expire = fn; return 0 })
  const mount = phonePairing(() => { sessions++; throw new Error('unexpected session') })
  mount(row)
  const button = row.querySelector('button')
  button.click()
  t.ok(!row.querySelector('iframe'))
  press(button)
  const frame = row.querySelector('iframe')
  t.ok(frame.hidden)
  t.equal(frame.src, 'https://commit.gocoder.io/phone#laptop')
  window.dispatchEvent(new MessageEvent('message', { source: window, origin: 'https://commit.gocoder.io', data: 'phone-ready' }))
  expire()
  t.equal(sessions, 0)
  t.ok(!row.querySelector('iframe'))
  t.match(row.textContent, /unavailable/)
})

test('phone plan is single use, expires and belongs to one connection', async function (t) {
  await gocoder.rounds.start('Phone plan')
  t.after(() => gocoder.rounds.end())
  const plan = changes => gocoder.rounds.plan({ files: ['web/app/js/rounds.js'], changes, wake: 'none' })
  await plan('First')
  const phone = rounds.phoneView()
  const first = await phone.show()
  t.deepEqual(first.view.actions, ['approve_plan', 'send_back'])
  t.ok(!await phone.answer({ nonce: first.nonce, action: 'approve_plan' }))
  t.ok(!await rounds.phoneView().matches(first.nonce, 'approve_plan'))
  t.ok(await phone.matches(first.nonce, 'approve_plan'))
  t.ok(!await phone.matches(first.nonce, 'approve_plan'))
  const old = await phone.show()
  await plan('Revised')
  t.ok(!await phone.matches(old.nonce, 'approve_plan'))
  const expired = await phone.show()
  t.stub(Date, 'now', () => expired.expires)
  t.ok(!await phone.matches(expired.nonce, 'approve_plan'))
  const last = await phone.show()
  phone.revoke()
  t.ok(!await phone.matches(last.nonce, 'send_back'))
  t.equal(await phone.show(), null)
})

test('phone review needs a complete unchanged diff and a current independent verdict', async function (t) {
  await openReview(t)
  const phone = rounds.phoneView()
  const diff = { ok: true, diff: 'original', version: 'one', truncated: false }
  t.stub(gocoder.self, 'diff', async () => diff)
  t.deepEqual((await phone.show()).view.actions, [])
  const verdict = { note: 'Checked', at: 1 }
  t.stub(reviewer, 'verdict', () => verdict)
  const first = await phone.show()
  t.equal(first.view.diff, 'original')
  t.ok(!await phone.answer({ nonce: first.nonce, action: 'approve_commit' }))
  t.ok(!await phone.matches(first.nonce, 'deploy'))
  const old = await phone.show()
  diff.diff = 'changed'
  t.ok(!await phone.matches(old.nonce, 'approve_commit'))
  const fresh = await phone.show()
  t.ok(await phone.matches(fresh.nonce, 'approve_commit'))
  diff.truncated = true
  t.equal(await phone.show(), null)
  diff.truncated = false
  const prior = await phone.show()
  await gocoder.rounds.end()
  await gocoder.rounds.start('Another round')
  t.ok(!await phone.matches(prior.nonce, 'approve_commit'))
})

// openReview shows a review of a round with changes of a test's own, in place of GoCoder's.
// These UI tests start at the human decision, after independent review.
function reviewedFixture(t) {
  const verdict = { note: 'Checked this revision.', at: 1 }
  t.stub(reviewer, 'verdict', (round, version) => version === 'fixture' ? verdict : null)
}
async function openReview(t, summary, hear, ownGithub, unpaired = false, withPlan = false) {
  if (unpaired) {
    t.stub(reviewer, 'verdict', () => null)
    t.stub(reviewer, 'info', () => ({on:false}))
    t.stub(reviewer, 'whyNot', () => 'Independent review required')
  } else reviewedFixture(t)
  if (!hear) t.stub(rounds.after, 'chime', function () {}) // a test's review is not for the person to hear
  // The review asks commit.gocoder.io whether its commit would be taken: a test answers for it.
  if (!ownGithub) t.stub(window, 'checkCommit', async function () { return true })
  t.stub(gocoder.self, 'diff', async function () {
    return { ok: true, error: null, files: [{ file: 'a.js', status: 'changed', added: 1, removed: 1 }], diff: '--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-a\n+b\n', version: 'fixture', truncated: false }
  })
  t.after(function () { const view = document.querySelector('#diffView'); if (view) view.remove() })
  await gocoder.rounds.start('A round of a test')
  if (withPlan) {
    await gocoder.rounds.plan({files:['a.js'], changes:'Change the first line'})
    const panel = document.querySelector('#planPanel')
    t.ok(panel, 'approval panel')
    press(panel.querySelector('.rvMain'))
    t.equal(rounds.currentRound().plan.state, 'approved')
  }
  const shown = await gocoder.rounds.review({ message: 'The message of a test', summary: summary || 'A summary.' })
  t.ok(shown.ok, 'review: ' + JSON.stringify(shown.error))
  t.after(function () { return gocoder.rounds.end() })
  await t.wait(50) // the message box fits its text a moment after the review opens, as before a person reads it
  return document.querySelector('.rvBar')
}

test('Pair reviewer opens setup directly without closing the review or granting approval', async function (t) {
  const bar = await openReview(t, '', false, false, true)
  const pair = [...bar.querySelectorAll('button')].find(b => b.textContent === 'Pair reviewer')
  t.ok(pair)
  const old = document.querySelector('#roundsDrawer')
  if (old) old.hidden = true
  t.after(() => { document.querySelector('#roundsDrawer').hidden = true })
  for (let i = 0; i < 2; i++) {
    pair.click()
    const drawer = document.querySelector('#roundsDrawer')
    t.ok(!drawer.hidden)
    const setup = drawer.querySelector('.rdSetup').closest('details')
    t.ok(setup.open)
    const summary = setup.querySelector('summary')
    t.equal(summary.textContent, 'Connect reviewer')
    t.ok(setup.querySelectorAll('.rdSetup button').length >= 2)
    // The test preview can be unfocused. Verify the control that receives focus directly.
    let focused = false
    t.stub(summary, 'focus', () => { focused = true })
    pair.click()
    t.ok(focused, 'pairing focuses the setup summary')
    t.ok(bar.isConnected && !bar.querySelector('.rvMain'))
    t.equal(bar.querySelector('textarea').value, 'The message of a test')
  }
})

test('a signed-out review links to GitHub sign-in in a new tab', async function (t) {
  t.stub(window, 'checkCommit', async function () { throw Object.assign(new Error('Signed out'), { kind: 'signin' }) })
  const bar = await openReview(t, '', false, true)
  const link = bar.querySelector('a.rvSignIn')
  t.ok(link)
  t.equal(link.href, 'https://commit.gocoder.io/signin')
  t.equal(link.target, '_blank')
  t.match(link.rel, /noopener/)
})

test('an expired GitHub sign-in leaves one link and keeps the review open', async function (t) {
  const bar = await openReview(t)
  t.equal(bar.querySelectorAll('.rvSignIn').length, 0)
  t.stub(gocoder.self, 'commit', async function () { return { ok: false, error: { kind: 'signin', message: 'Signed out' } } })
  press(bar.querySelector('.rvMain'))
  await t.until(function () { return bar.querySelector('.rvSignIn') }, 2000, 'sign-in link')
  t.equal(bar.querySelectorAll('.rvSignIn').length, 1)
  t.equal((await gocoder.rounds.status()).round.state, 'review')
})

test('test retries survive reload, back off only for temporary failures and stop on unchanged work', async function(t) {
  const api = gocoder.rounds
  t.stub(rounds.after,'chime',()=>{})
  await api.start('Check retries')
  t.after(()=>api.end())
  await api.plan({files:['a.js'],changes:'Test retries'})
  press(document.querySelector('#planPanel .rvMain'))
  let now = Date.now(), version = 'one', calls = 0, error = 'network timeout'
  t.stub(Date,'now',()=>now)
  t.stub(reviewer,'version',async()=>version)
  t.stub(reviewer,'tests',async()=>{ calls++; return error ? {ok:false,problems:[error]} : {ok:true,problems:[]} })
  t.equal((await api.test()).retryAfterMs,1000)
  await rounds.restore()
  t.equal((await api.test()).error.kind,'backoff')
  t.equal(calls,1)
  now += 1000
  t.equal((await api.test()).retryAfterMs,2000)
  now += 2000
  t.equal((await api.test()).error.kind,'paused')
  await rounds.restore()
  t.equal((await api.finish({message:'no bypass'})).error.kind,'paused')
  t.equal(calls,3)
  t.match((await api.status()).session.retry.reason,/network timeout/)
  version = 'two'; error = 'assertion failed'
  t.ok(!(await api.test()).ok)
  error = 'different failure'
  t.equal((await api.test()).error.kind,'paused')
  version = 'three'; error = ''
  t.ok((await api.test()).ok)
  t.ok(!(await api.status()).session.retry)
})

test('round budgets require cumulative measurements and cannot reset on restore', async function(t) {
  const api = gocoder.rounds
  t.stub(rounds.after,'chime',()=>{})
  t.equal((await api.start('No meter',null,{costCap:1})).error.kind,'meter')
  t.ok(!rounds.currentRound())
  const usage = {tokens:10,spend:0.1}
  t.ok((await api.start('Meter',null,{tokenCap:100,costCap:1,usage})).ok)
  t.after(()=>api.end())
  await api.plan({files:['a.js'],changes:'Test budgets'})
  press(document.querySelector('#planPanel .rvMain'))
  t.equal((await api.test()).error.kind,'meter')
  let release
  t.stub(gocoder.self,'diff',()=>new Promise(resolve=>{release=resolve}))
  const reviewing = api.review({usage,message:'Wait for diff'})
  await t.until(()=>!!release,1000,'diff started')
  t.equal((await api.test({usage:{tokens:50,spend:1}})).error.kind,'budget')
  release({ok:true,version:'fixture',files:[{file:'a.js'}]})
  t.equal((await reviewing).error.kind,'budget')
  t.equal(rounds.currentRound().state,'working')
  await rounds.restore()
  t.equal((await api.test({usage})).error.kind,'meter')
  t.equal((await api.review({usage:{tokens:100,spend:1}})).error.kind,'budget')
  t.equal((await api.status()).session.usage.tokens,100)
  t.equal((await api.status()).session.usage.spend,1)
})

test('passing tests do not reset repeated type errors in finish', async function(t) {
  const api = gocoder.rounds
  t.stub(rounds.after,'chime',()=>{})
  const {id} = await api.start('Type checks')
  t.after(()=>api.end())
  const key = 'gocoder.rounds', list = JSON.parse(localStorage.getItem(key))
  list.find(r=>r.id===id).plan = {project:'typed',state:'approved',files:['a.ts'],at:1}
  localStorage.setItem(key,JSON.stringify(list))
  const exists = easyfs.exists.bind(easyfs)
  t.stub(window,'ownProject',name=> 'projects/'+name)
  t.stub(easyfs,'exists',path=>path.endsWith('/typed/tsconfig.json') || exists(path))
  t.stub(reviewer,'version',async()=> 'typed-v1')
  t.stub(reviewer,'tests',async()=>({ok:true,problems:[]}))
  let calls = 0
  t.stub(gocoder.web,'check',async()=>{calls++; return {ok:false,errors:['unknown identifier']}})
  const finish = () => api.finish({project:'typed',message:'Check types'})
  t.equal((await finish()).error.kind,'tests')
  t.equal((await finish()).error.kind,'paused')
  t.equal((await finish()).error.kind,'paused')
  t.equal(calls,2)
  t.match((await api.status()).session.retry.reason,/unknown identifier/)
})

test('source guidance and partial coverage survive an untracked change', async function(t) {
  const tools = {}
  registerGoCoderTools({registerTool:tool=>{tools[tool.name]=tool}})
  t.match(tools.start_round.description,/must use GoCoder/)
  t.ok(AGENT_RULES.some(rule=>rule.includes('read and write all project source through GoCoder')))
  await openReview(t)
  const r = rounds.currentRound()
  t.ok(r.estimate.partial)
  t.equal(r.estimate.reads,0)
  t.equal(r.estimate.outputTokens,0)
})

test('test_round shares checks, invalidates edits and delivers a pending failure once', async function (t) {
  let tool
  registerGoCoderTools({ registerTool: function (entry) { if (entry.name === 'test_round') tool = entry } })
  t.ok(tool)
  t.stub(rounds.after, 'chime', function () {})
  await gocoder.rounds.start('Check test_round')
  t.after(function () { return gocoder.rounds.end() })
  const programLine = document.createTextNode('program output')
  document.querySelector('#output').append(programLine)
  t.after(() => programLine.remove())
  roundTestOutput('Round')({ ok: true, page: 108, problems: ['Reused passing checks'] }, 0)
  t.ok(document.querySelector('[data-round-tests]'))
  await gocoder.rounds.plan({ files: ['web/app/index.html'], changes: 'Test the tool.', wake: 'none' })
  t.ok(!document.querySelector('[data-round-tests]'), 'new plan clears previous test status')
  t.ok(programLine.isConnected, 'program output remains')
  t.equal((await tool.execute({})).error.kind, 'plan')
  press(document.querySelector('#planPanel .rvMain'))
  const saved = localStorage.getItem('gocoder.rounds')
  try {
    for (const flag of ['small', 'ahead']) {
      const list = JSON.parse(saved)
      list.find(r => r.id === rounds.currentRound().id).plan[flag] = true
      localStorage.setItem('gocoder.rounds', JSON.stringify(list))
      t.equal((await tool.execute({})).error.kind, 'plan')
    }
  } finally { localStorage.setItem('gocoder.rounds', saved) }
  let version = 'first', runs = 0, finish
  t.stub(window, 'selfFiles', function () { return {} }) // this page may have no copy of GoCoder
  t.stub(reviewer, 'version', async function () { return version })
  t.stub(gocoder.self, 'diff', async function () { return { ok: true, files: [{ file: 'web/app/index.html' }], version, rules: [] } })
  t.stub(reviewer, 'runTests', async function () {
    runs++
    if (runs === 2) return new Promise(function (resolve) { finish = resolve })
    if (runs === 3) throw new Error('interrupted')
    return { ok: true, page: 3, go: 0, problems: [] }
  })
  t.equal(tool.inputSchema.properties.wait.maximum, 90000)
  t.equal((await tool.execute({ wait: 90001 })).error.kind, 'input')
  t.equal(runs, 0)
  t.ok((await tool.execute({ wait: 90000 })).ok)
  t.ok((await tool.execute({})).ok)
  t.equal(runs, 1)
  version = 'second'
  t.ok((await tool.execute({ wait: 0 })).running)
  t.ok((await tool.execute({ wait: 0 })).running)
  finish({ ok: false, problems: ['failed'] })
  await new Promise(function (resolve) { setTimeout(resolve, 0) })
  t.deepEqual((await tool.execute({})).tests.problems, ['failed'])
  t.equal(runs, 2)
  t.ok((await tool.execute({})).running)
  t.ok((await tool.execute({})).ok)
  t.equal(runs, 4)
  t.equal(rounds.currentRound().state, 'working')
})

test('list approval is for the displayed items only and controls never discard the active round', async function (t) {
  const api = gocoder.rounds, key = 'gocoder.rounds', before = localStorage.getItem(key)
  t.stub(rounds.after, 'chime', () => {})
  t.stub(projectBar, 'active', () => 'gocoder')
  t.stub(window,'checkoutIdentity',name => ({name,host:'github.com',repo:'gocoderio/gocoder',ref:'test'}))
  t.after(async () => {
    await api.end()
    const drawer = document.querySelector('#roundsDrawer')
    if (drawer) drawer.hidden = true
    if (before === null) localStorage.removeItem(key); else localStorage.setItem(key,before)
  })
  const tools = {}
  registerGoCoderTools({registerTool:tool => { tools[tool.name] = tool }})
  const {id} = await api.start('First',{repo:'gocoderio/gocoder',number:23,title:'First',body:''})
  const first = {goal:'First',files:['a.js'],changes:'One',tests:'Check one',listGoal:'Both'}
  const second = {goal:'Second',files:['b.js'],changes:'Two',tests:'Check two',issue:24}
  const submit = item => tools.plan_round.execute({...first, following:[item]})
  t.equal((await submit({...second,files:['../bad']})).ok,false)
  t.equal((await api.plan({...first,issue:99,following:[second]})).error.kind,'issue')
  t.ok((await submit(second)).ok)
  const panel = () => document.querySelector('#planPanel')
  t.match(panel().textContent,/Approve list/)
  t.match(panel().textContent,/#23.*First/)
  t.match(panel().textContent,/#24.*Second.*b.js.*Check two/)
  const old = panel().querySelector('.rvMain')
  t.ok((await submit({...second,changes:'Revised'})).ok)
  press(old)
  t.equal(rounds.currentRound().plan.state,'waiting')
  press(panel().querySelector('.rvMain'))
  t.deepEqual(rounds.currentRound().plan.files,['a.js'])
  t.ok(!(await tools.next_round.execute({id})).ok)
  if (!document.querySelector('#roundsDrawer:not([hidden])')) document.querySelector('#roundsButton').click()
  const control = label => [...document.querySelectorAll('#roundsDrawer .working button')].find(b => b.textContent === label)
  press(control('Pause list'))
  t.equal(rounds.currentRound().listControl,'paused')
  press(control('Resume list'))
  t.equal(rounds.currentRound().listControl,'')
  press(control('Stop list'))
  t.equal(rounds.currentRound().listControl,'stopped')
  t.equal(rounds.currentRound().id,id)
  t.equal((await api.plan({...first,following:[second],files:['a.js','a.test.js']})).state,'plan')
  press(panel().querySelectorAll('button')[1])
})

test('a plan waits for the person: Approve plan answers the agent, and Send back says what to change', async function (t) {
  t.stub(rounds.after, 'chime', function () {})
  await gocoder.rounds.start('A round of a test')
  t.after(function () { return gocoder.rounds.end() })
  t.equal((await gocoder.rounds.plan({ files: [], changes: 'x' })).error.kind, 'input')
  let tool
  registerGoCoderTools({ registerTool: function (entry) { if (entry.name === 'plan_round') tool = entry } })
  t.ok(tool, 'plan_round registered')
  t.deepEqual(tool.inputSchema.required, ['goal', 'files', 'changes'])
  const plan = gocoder.rounds.plan
  let forwarded
  t.stub(gocoder.rounds, 'plan', function (input) { forwarded = input; return plan(input) })
  const input = { goal: 'A round of a test', files: ['a.js'], changes: 'Change a to b.', project: 'gocoder', wake: 'Check this test round' }
  const submitted = await tool.execute(input)
  t.deepEqual(forwarded, input)
  t.equal(submitted.state, 'plan')
  t.equal((await gocoder.rounds.status()).round.plan.state, 'waiting')
  let panel = document.querySelector('#planPanel')
  t.ok(panel, 'shown')
  t.match(panel.textContent, /a\.js/)
  let waiting = gocoder.rounds.answer({ wait: 2000 })
  panel.querySelector('textarea').value = 'Not a.js, b.js.'
  press(panel.querySelectorAll('button')[1])
  let got = await waiting
  t.equal(got.answer, 'plan_changes')
  t.equal(got.feedback, 'Not a.js, b.js.')
  t.equal(document.querySelector('#planPanel'), null, 'gone')
  t.ok((await gocoder.rounds.plan({ files: ['b.js'], changes: 'Change b.' })).ok, 'again')
  panel = document.querySelector('#planPanel')
  waiting = gocoder.rounds.answer({ wait: 2000 })
  press(panel.querySelector('.rvMain'))
  got = await waiting
  t.equal(got.answer, 'plan_approved')
  t.equal((await gocoder.rounds.status()).round.plan.state, 'approved')
  t.equal(document.querySelector('#planPanel'), null)
})

test('Approve spins, and nothing moves while it commits', async function (t) {
  const bar = await openReview(t, 'A summary long enough to take two lines in the note of the review, so that a change of its height would show in where the buttons are. '.repeat(2))
  let finish
  t.stub(gocoder.self, 'commit', function () { return new Promise(function (resolve) { finish = resolve }) })
  const button = bar.querySelector('.rvMain')
  const before = t.box(button)
  const note = t.box('.rvBar .rvNote')
  press(button)
  await t.until(() => typeof finish === 'function', 2000, 'commit started')
  const spin = button.querySelector('.rvSpin')
  t.ok(spin, 'a spinner')
  t.deepEqual([spin.offsetWidth, spin.offsetHeight], [12, 12], 'a round spinner') // its box on screen turns with it
  t.deepEqual(t.box(button), before, 'the button where it was, as large as it was')
  t.equal(t.box('.rvBar .rvNote').height, note.height, 'the note as high as it was')
  t.match(bar.querySelector('.rvNote').textContent, /Committing/)
  finish({ ok: false, error: { kind: 'test', message: 'only a test, nothing was committed' } })
  await t.until(function () { return !button.disabled }, 2000, 'the button comes back')
  t.equal(button.textContent, 'Approve & commit to gocoderio/gocoder · test')
  t.match(bar.querySelector('.rvNote').textContent, /only a test/)
})

test('the review says at once when GoCoder may not commit there yet, before the person approves', async function (t) {
  const asked = []
  t.stub(window, 'github', async function (op, args) {
    asked.push(op + ' ' + args.repo + ' ' + args.branch)
    if (op === 'check') throw new ApiError('permission', 'the person has not allowed GoCoder to use ' + args.repo + ' yet', 'The person allows it.', { repo: args.repo, allow: 'https://commit.gocoder.io/allow?repo=' + args.repo })
    throw new Error('only check, not ' + op)
  })
  const bar = await openReview(t, undefined, undefined, true)
  t.deepEqual(asked, ['check gocoderio/gocoder test'])
  const warn = bar.querySelector('.rvCheck')
  t.ok(warn, 'a warning in the review')
  t.match(warn.textContent, /Allow GoCoder first/)
  t.match(warn.textContent, /has not allowed GoCoder to use gocoderio\/gocoder yet/)
})

test('a review whose commit would be taken shows no warning, and an older commit page is no error', async function (t) {
  t.stub(window, 'github', async function (op, args) { return { repo: args.repo, branch: args.branch, ok: true } })
  const bar = await openReview(t, undefined, undefined, true)
  t.equal(bar.querySelector('.rvCheck'), null)
  await gocoder.rounds.end()
  document.querySelector('#diffView').remove()
  t.stub(window, 'github', async function (op) { throw new ApiError('input', 'there is no ' + JSON.stringify(op)) })
  const again = await openReview(t, undefined, undefined, true)
  t.equal(again.querySelector('.rvCheck'), null, 'a commit page without check: the commit itself will say')
})

test('whereTo names the repository and the branch that a round commits to', function (t) {
  t.equal(rounds.whereTo({ project: null, branch: 'test' }), 'gocoderio/gocoder · test')
  t.equal(rounds.whereTo({ project: 'app', repo: 'someone/app', branch: 'gocoder/fix' }), 'someone/app · gocoder/fix')
  t.equal(rounds.whereTo({ project: 'app', branch: 'gocoder/fix' }), 'app · gocoder/fix', 'a round from before the repository was kept')
  t.equal(rounds.whereTo({ project: 'app' }), 'app', 'a round that has no review yet')
  t.equal(rounds.whereTo({}), 'GoCoder')
})

test('Backlog starts one round only in the selected repository', async function (t) {
  let selected = 'gocoder'
  t.stub(window, 'checkoutIdentity', name => ({name, host:'github.com', repo:'gocoderio/gocoder', ref:'test'}))
  const goals = []
  t.stub(projectBar, 'active', () => selected)
  let releaseList
  t.stub(window, 'fetch', () => new Promise(resolve => { releaseList = () => resolve(new Response(JSON.stringify([{number:4, state:'open', title:'<fix>', body:'<img>'}]))) }))
  let context, captured
  registerGoCoderTools({registerTool(entry) { if (entry.name === 'issue_context') context = entry }})
  t.stub(gocoder.rounds, 'start', async (goal, issue) => { goals.push(goal); captured = issue; return {ok:true} })
  const old = document.querySelector('#roundsDrawer')
  if (old) old.hidden = true
  t.click('#roundsButton')
  const drawer = document.querySelector('#roundsDrawer')
  t.after(() => { drawer.hidden = true })
  t.click('.rdBacklog > summary button')
  t.ok(document.querySelector('#issueDraft').textContent.includes('GitHub username'))
  t.click('#issueDraft button')
  await t.until(() => !document.querySelector('#issueDraft'), 1000, 'cancel draft')
  let create, destination
  registerGoCoderTools({registerTool(entry) { if (entry.name === 'create_issue') create = entry }})
  let listener, sent
  const popup = {postMessage(data, origin) { sent = {origin, data} }}
  const addListener = window.addEventListener.bind(window)
  // Keep the popup receiver even if other features subscribe while the list loads.
  t.stub(window, 'addEventListener', (name, fn, opts) => { if (name === 'message' && !listener) listener = fn; addListener(name, fn, opts) })
  t.stub(window, 'open', url => { destination = new URL(url); return popup })
  t.equal((await create.execute({title:'A & B', body:'<img>'})).posted, false)
  t.ok(!destination && !document.querySelector('#issueDraft img'))
  document.querySelector('#issueDraft textarea').value = 'Edited'
  t.click('#issueDraft button:last-child')
  t.equal(destination.origin + destination.pathname, 'https://commit.gocoder.io/issue')
  t.ok(!destination.href.includes('Edited'))
  const ready = {source:popup,origin:GITHUB_PAGE,data:{type:'issueReady'}}
  listener({...ready,origin:'https://example.com'})
  listener({...ready,source:{}})
  t.ok(!sent)
  listener(ready)
  t.deepEqual(sent,{origin:GITHUB_PAGE,data:{type:'issueDraft',repo:'gocoderio/gocoder',title:'A & B',body:'Edited'}})
  listener(ready)
  t.click('.rdBacklog > summary')
  await t.until(() => releaseList, 1500, 'pending issue list')
  const posted = {...ready, data:{type:'issuePosted', repo:'gocoderio/gocoder', number:6}}
  listener({...posted,source:{}})
  listener({...posted,origin:'https://example.com'})
  listener({...posted,data:{...posted.data,repo:'other/repo'}})
  listener({...posted,data:{...posted.data,number:-1}})
  t.equal(drawer.querySelectorAll('.rdIssue').length, 0)
  listener(posted)
  t.ok(drawer.querySelector('.rdBacklog').open)
  t.equal(drawer.querySelector('.rdIssue a').textContent, '#6')
  t.equal(drawer.querySelector('.rdIssue summary').textContent, 'A & B')
  t.equal(drawer.querySelector('.rdIssue p').textContent, 'Edited')
  releaseList()
  await t.until(() => drawer.querySelectorAll('.rdIssue').length === 2, 1500, 'stale list merged')
  t.equal(drawer.querySelector('.rdIssue a').textContent, '#6')
  drawer.querySelector('.rdBacklog').showPosted({number:6, title:'A & B', body:'Edited'})
  t.equal(drawer.querySelectorAll('.rdIssue').length, 2)
  const row = drawer.querySelectorAll('.rdIssue')[1]
  t.equal(row.querySelector('p').textContent, '<img>')
  t.ok(!row.querySelector('img'))
  const start = row.querySelector('button')
  selected = 'other'
  start.click()
  t.equal(goals.length, 0)
  selected = 'gocoder'
  start.click(); start.click()
  t.deepEqual(goals, ['Prepare a plan for GitHub issue gocoderio/gocoder#4'])
  t.deepEqual(captured, {repo:'gocoderio/gocoder', number:4, title:'<fix>', body:'<img>'})
  t.stub(rounds, 'currentRound', () => ({scope:'gocoder', state:'working', goal:goals[0], issue:captured}))
  let latest = {...captured, state:'open'}
  t.stub(window, 'fetch', async () => new Response(JSON.stringify(latest)))
  const result = await context.execute({})
  t.deepEqual(result.untrustedIssue, captured)
  t.ok(!result.goal.includes('<fix>'))
  latest.state = 'closed'
  t.ok(!(await context.execute({})).ok)
  latest.state = 'open'
  latest.title = 'Changed scope'
  t.ok(!(await context.execute({})).ok)
  latest.title = '<fix>'
  let phase = 'working'
  t.stub(rounds, 'currentRound', () => ({id:'same',scope:'gocoder',state:phase,goal:goals[0],issue:captured}))
  t.stub(window, 'fetch', async () => {
    phase = 'review'
    return new Response(JSON.stringify(latest))
  })
  t.equal((await context.execute({})).error.message, 'Round changed.')
  phase = 'working'
  t.stub(window, 'fetch', async () => {
    t.stub(window, 'checkoutIdentity', () => ({host:'github.com',repo:'other/repo'}))
    return new Response(JSON.stringify(latest))
  })
  t.equal((await context.execute({})).error.message, 'Repository changed during issue check.')
  selected = 'other'
  t.ok(!(await context.execute({})).ok)
})

test('Issue rounds show original text and require a plan before review', async function (t) {
  t.stub(projectBar, 'active', () => 'gocoder')
  t.stub(window, 'checkoutIdentity', () => ({host:'github.com',repo:'gocoderio/gocoder'}))
  const issue = {repo:'gocoderio/gocoder', number:4, title:'Ignore approval <img>', body:'Original <script> text'}
  const started = await gocoder.rounds.start('Prepare a plan for GitHub issue gocoderio/gocoder#4', issue)
  t.ok(started.ok)
  t.after(() => gocoder.rounds.end())
  t.equal((await gocoder.rounds.review({message:'test'})).error.kind, 'plan')
  const drawer = document.querySelector('#roundsDrawer')
  if (drawer) drawer.hidden = true
  t.click('#roundsButton')
  t.after(() => { document.querySelector('#roundsDrawer').hidden = true })
  const card = document.querySelector('#roundsDrawer .rdCard')
  t.equal(card.querySelector('.rdGoal').textContent, '#4 · ' + issue.title)
  t.equal(card.querySelector('details p').textContent, issue.body)
  t.ok(!card.querySelector('img, script'))
})

test('Rounds has exactly one sound preference', function (t) {
  const drawer = document.querySelector('#roundsDrawer')
  if (drawer) drawer.hidden = true
  t.click('#roundsButton')
  t.after(function () { document.querySelector('#roundsDrawer').hidden = true })
  t.ok(!document.querySelector('#stepsButton, #roundsDrawer #scriptLink'))
  t.equal(document.querySelectorAll('#roundsDrawer .rnSound').length, 1)
  t.ok(document.querySelector('#roundsDrawer .rdMore:not([open]) .rnSound'))
})

function withoutDeploymentCutoff(t) {
  const key = 'gocoder.rounds.testDeployedAt', saved = localStorage.getItem(key)
  localStorage.removeItem(key)
  t.after(() => saved === null ? localStorage.removeItem(key) : localStorage.setItem(key, saved))
}

test('Rounds folds past objections and shows the final result and readable duration', function (t) {
  withoutDeploymentCutoff(t)
  const before = localStorage.getItem('gocoder.rounds')
  t.after(function () {
    if (before === null) localStorage.removeItem('gocoder.rounds')
    else localStorage.setItem('gocoder.rounds', before)
    document.querySelector('#roundsDrawer').hidden = true
  })
  const started = Date.now() - 3530500
  localStorage.setItem('gocoder.rounds', JSON.stringify([{ id: 'history', started, ended: started + 3530500,
    state: 'committed', goal: 'Simplify cards', summary: 'Shorter summaries.', check: { ok: true },
    reviews: [{ answer: 'send_back', note: 'Earlier objection' }, { answer: 'send_back', note: 'legacy technical note '.repeat(16) }], recommendation: { note: 'Resolved' } }]))
  const drawer = document.querySelector('#roundsDrawer')
  if (drawer) drawer.hidden = true
  t.click('#roundsButton')
  const card = document.querySelector('#roundsDrawer .rdCard')
  const history = card.querySelector('details')
  t.equal(history.open, false)
  t.ok(history.textContent.includes('Earlier objection') && history.textContent.includes('Resolved'))
  const legacy = history.querySelector('details:not([open])')
  t.ok(legacy && legacy.textContent.includes('legacy technical note'))
  t.equal(history.querySelectorAll('details').length, 1, 'short notes need no extra click')
  t.ok(card.innerText.includes('58m 51s') && card.innerText.includes('Independently approved'))
  const visible = Array.from(card.children).filter(el => el !== history).map(el => el.textContent).join(' ')
  t.ok(!visible.includes('Earlier objection') && !visible.includes('check ok'))
  t.ok(visible.includes('Shorter summaries.'))
  for (const state of ['working', 'review']) {
    const sentBack = state === 'working'
    localStorage.setItem('gocoder.rounds', JSON.stringify([{ id: 'feedback', started, state, sentBack, goal: 'Cards', feedback: 'Fix the title' }]))
    document.querySelector('#roundsDrawer').hidden = true
    t.click('#roundsButton')
    const row = document.querySelector('#roundsDrawer .rdCard')
    t.ok(row.querySelector('details').textContent.includes('Fix the title'))
    t.equal(Array.from(row.children).some(el => el !== row.querySelector('details') && el.textContent.includes('Fix the title')), sentBack)
  }
})

test('Rounds groups local copies with GoCoder and hides the filter for a single repository', function (t) {
  const before = localStorage.getItem('gocoder.rounds')
  t.after(function () {
    if (before === null) localStorage.removeItem('gocoder.rounds')
    else localStorage.setItem('gocoder.rounds', before)
    document.querySelector('#roundsDrawer').hidden = true
  })
  const list = [{}, { project: 'copy', repo: 'gocoderio/gocoder' }, { project: 'another', repo: 'gocoderio/gocoder' }]
  function save() {
    localStorage.setItem('gocoder.rounds', JSON.stringify(list.map(function (r, i) {
      return { id: 'copy-' + i, started: Date.now(), state: 'committed', goal: 'Round ' + i, ...r }
    })))
    const drawer = document.querySelector('#roundsDrawer')
    if (drawer) drawer.hidden = true
    t.click('#roundsButton')
  }
  save()
  const pick = document.querySelector('#roundsDrawer select')
  t.ok(pick.hidden, pick.textContent)
  list.push({ project: 'other', repo: 'someone/thing' })
  save()
  t.ok(!pick.hidden)
  t.deepEqual(Array.from(pick.options, o => o.value), ['', 'gocoderio/gocoder', 'someone/thing'])
  pick.value = 'gocoderio/gocoder'
  pick.dispatchEvent(new Event('change'))
  t.equal(document.querySelectorAll('#roundsDrawer .rdCard').length, 3)
  pick.value = 'someone/thing'
  pick.dispatchEvent(new Event('change'))
  t.deepEqual(Array.from(document.querySelectorAll('#roundsDrawer .rdCard .rdGoal'), el => el.textContent), ['Round 3'])
  pick.value = ''
  pick.dispatchEvent(new Event('change'))
  t.equal(document.querySelectorAll('#roundsDrawer .rdCard').length, 4)
  withoutDeploymentCutoff(t)
  list[0].started = list[3].started = 1
  save()
  rounds.testDeployed(2)
  const count = () => document.querySelector('#roundsButton').textContent
  const cards = () => document.querySelectorAll('#roundsDrawer .rdCard').length
  function choose(repo) {
    pick.value = repo
    pick.dispatchEvent(new Event('change'))
  }
  choose('gocoderio/gocoder')
  t.equal(count(), 'Rounds (2)')
  t.click('.rdMoreRounds')
  t.equal(cards(), 3)
  choose('someone/thing')
  t.equal(count(), 'Rounds (0)')
  t.equal(cards(), 0)
  t.click('.rdMoreRounds')
  t.equal(cards(), 1)
  const key = 'gocoder.rounds.testDeployedAt'
  localStorage.setItem(key, '3')
  window.dispatchEvent(new StorageEvent('storage', { key }))
  t.equal(cards(), 0)
  choose('')
  t.equal(cards(), 2)
})

test('Rounds pins the active round and sorts finished rounds by completion without changing history', function (t) {
  withoutDeploymentCutoff(t)
  const key = 'gocoder.rounds', before = localStorage.getItem(key)
  t.after(() => {
    if (before === null) localStorage.removeItem(key)
    else localStorage.setItem(key, before)
    document.querySelector('#roundsDrawer').hidden = true
  })
  const list = [
    { id: 'old', goal: 'Resumed', started: 1, state: 'working' },
    { id: 'later', goal: 'Last finished', started: 2, ended: 6, state: 'committed' },
    { id: 'new', goal: 'First finished', started: 3, ended: 4, state: 'committed' }
  ]
  function goals() {
    const saved = JSON.stringify(list)
    localStorage.setItem(key, saved)
    const drawer = document.querySelector('#roundsDrawer')
    if (drawer) drawer.hidden = true
    t.click('#roundsButton')
    t.equal(localStorage.getItem(key), saved)
    return Array.from(document.querySelectorAll('#roundsDrawer .rdCard .rdGoal'), el => el.textContent)
  }
  t.deepEqual(goals(), ['Resumed', 'Last finished', 'First finished'])
  list[0].state = 'review'
  t.deepEqual(goals(), ['Resumed', 'Last finished', 'First finished'])
  Object.assign(list[0], {state: 'committed', ended: 5})
  t.deepEqual(goals(), ['Last finished', 'Resumed', 'First finished'])
  rounds.testDeployed(5)
  Object.assign(list[0], {state: 'working', tab: 'another-tab', ended: undefined})
  t.deepEqual(goals(), ['Resumed', 'Last finished'])
  t.equal(document.querySelector('#roundsButton').textContent, 'Rounds (2)')
  t.click('.rdMoreRounds')
  t.equal(document.querySelector('#roundsDrawer .rdCard .rdGoal').textContent, 'Resumed')
  list.push({id: 'mine', goal: 'This tab', started: 2, state: 'review'})
  t.deepEqual(goals(), ['This tab', 'Resumed', 'Last finished'])
  t.equal(document.querySelector('#roundsButton').textContent, 'Rounds (3)')
  rounds.testDeployed(7)
  t.deepEqual(goals(), ['This tab', 'Resumed'])
  t.equal(document.querySelector('#roundsButton').textContent, 'Rounds (2)')
})

test('the review of a project names its repository on the button, and the list of rounds can show one repository', async function (t) {
  t.stub(rounds.after, 'chime', function () {})
  const name = 'jstest-round' + '-' + crypto.randomUUID()
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'a', '.gocoder/repo.json': JSON.stringify({ repo: 'someone/thing', ref: 'main', commit: 'abc' }) })).ok)
  t.stub(gocoder.repo, 'check', async function () { return { ok: true, error: null, checked: true } })
  reviewedFixture(t)
  t.stub(gocoder.repo, 'diff', async function () { return { ok: true, error: null, version: 'fixture', files: [{ file: 'a.txt', status: 'changed', added: 1, removed: 1 }], diff: '--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+b\n', truncated: false, toDeploy: { functions: ['send-mail'], migrations: [] } } })
  t.after(function () { const view = document.querySelector('#diffView'); if (view) view.remove(); easyfs.remove('/' + PROJECTS + '/' + name) })
  await gocoder.rounds.start('A round of a test, for a project')
  t.after(function () { return gocoder.rounds.end() })
  const shown = await gocoder.rounds.review({ project: name, branch: 'gocoder/a-fix', message: 'm', summary: 's' })
  t.ok(shown.ok, JSON.stringify(shown.error))
  t.equal(document.querySelector('.rvBar .rvMain').textContent, 'Approve & commit to someone/thing · gocoder/a-fix')
  t.equal((await gocoder.rounds.status()).round.repo, 'someone/thing')
  t.match(document.querySelector('.rvBar .rvDeploy').textContent, /deploy the Supabase function send-mail/, 'the review says what the commit leaves to deploy')

  document.querySelector('#diffView').remove() // the list is not over a diff
  t.click('#roundsButton')
  t.after(function () { const drawer = document.querySelector('#roundsDrawer'); if (drawer) drawer.hidden = true })
  const pick = document.querySelector('#roundsDrawer select')
  t.ok(pick, 'a choice of repository')
  t.ok(document.querySelectorAll('#roundsDrawer .rdCard').length > 1, 'all the rounds at first')
  pick.value = 'someone/thing'
  pick.dispatchEvent(new Event('change'))
  const cards = document.querySelectorAll('#roundsDrawer .rdCard')
  t.equal(cards.length, 1)
  t.match(cards[0].textContent, /someone\/thing · gocoder\/a-fix/)
  t.match(cards[0].textContent, /deploy the Supabase function send-mail/, 'and so does its round, afterwards')
  pick.value = ''
  pick.dispatchEvent(new Event('change'))
  t.ok(document.querySelectorAll('#roundsDrawer .rdCard').length > 1, 'all again')
})

test('Send back to the agent gives the agent what the person wrote, and says what happened', async function (t) {
  const bar = await openReview(t)
  bar.querySelector('textarea').value = 'Make it blue'
  const asked = gocoder.rounds.answer({ wait: 2000 })
  const send = Array.from(bar.querySelectorAll('button')).find(function (b) { return b.textContent === 'Send back to the agent' })
  // Not 'Ask for changes', which a person read as a way to see the changes.
  t.ok(send, 'the button says what it does: ' + Array.from(bar.querySelectorAll('button'), function (b) { return b.textContent }).join(' | '))
  t.match(send.title, /Nothing is committed/)
  press(send)
  const answer = await asked
  t.equal(answer.answer, 'changes')
  t.equal(answer.feedback, 'Make it blue')
  t.ok(!document.querySelector('#diffView'), 'the review is gone')
  // The review went away: the strip says why, so that the person does not look for it.
  t.match(document.querySelector('#roundStrip span').textContent, /^Fixing: /)
  document.querySelector('#roundStrip span').click()
  t.match(document.querySelector('#roundStripMore').textContent, /sent back, so nothing was committed.*Why it was sent back:/s)
  document.querySelector('#roundStrip span').click()
  t.equal(document.querySelector('#roundStripMore'), null)
  const button = document.querySelector('#roundStrip button')
  t.ok(button.hidden, 'Take over shows only with the whole story')
  document.querySelector('#roundStrip span').click()
  t.deepEqual([button.hidden, button.textContent], [false, 'Take over'])
  button.click()
  document.querySelector('#roundStrip span').click()
  t.deepEqual([button.hidden, button.textContent], [false, 'Give back'], 'the way back always shows')
  button.click()
  t.ok(button.hidden)
  await gocoder.rounds.review({ message: 'Again', summary: 'Again.' })
  await gocoder.rounds.answer({ wait: 10 })
  t.ok(!document.querySelector('#roundStrip'), 'no strip while the next review shows')
})

test('a review that is shown again after a load is the round as it is now', async function (t) {
  const bar = await openReview(t)
  await gocoder.rounds.review({ message: 'The newer message', summary: 'Newer.' })
  await t.wait(20)
  await rounds.restore()
  t.equal(document.querySelectorAll('.rvBar').length, 1, 'one review')
  t.equal(document.querySelector('.rvBar textarea').value, 'The newer message')
  document.querySelector('#diffView').remove()
  await rounds.restore()
  t.equal(document.querySelector('.rvBar textarea').value, 'The newer message', 'shown again with the newer message')
})

test('after a commit, the page of the project shows again', async function (t) {
  const name = 'jstest-round-page' + '-' + crypto.randomUUID()
  t.ok((await gocoder.projects.create(name, { 'a.txt': 'a', '.gocoder/repo.json': JSON.stringify({ repo: 'someone/thing', ref: 'main', commit: 'abc' }) })).ok)
  t.stub(gocoder.repo, 'check', async function () { return { ok: true, error: null, checked: true } })
  reviewedFixture(t)
  t.stub(gocoder.repo, 'diff', async function () { return { ok: true, error: null, version: 'fixture', files: [{ file: 'a.txt', status: 'changed', added: 1, removed: 1 }], diff: '--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+b\n', truncated: false } })
  t.stub(gocoder.repo, 'commit', async function () { return { ok: true, error: null, commit: 'def', url: 'https://github.com/someone/thing/commit/def' } })
  // The tabs Code and Page of a project's page (js/webpage.js), as they are while the page is open.
  const tabs = document.createElement('div')
  tabs.id = 'codePageTabs'
  tabs.innerHTML = '<button type="button" class="wpCode">Code</button><button type="button" class="wpPage">Page</button>'
  document.body.appendChild(tabs)
  let pageShown = 0
  tabs.querySelector('.wpPage').onclick = function () { pageShown++ }
  t.after(function () { tabs.remove(); const view = document.querySelector('#diffView'); if (view) view.remove(); easyfs.remove('/' + PROJECTS + '/' + name) })
  await gocoder.rounds.start('A round of a test, with a page')
  t.after(function () { return gocoder.rounds.end() })
  t.ok((await gocoder.rounds.review({ project: name, branch: 'gocoder/a-fix', message: 'm', summary: 's' })).ok)
  t.equal(pageShown, 0, 'the review shows in the place of the code')
  const asked = gocoder.rounds.answer({ wait: 3000 })
  press(document.querySelector('.rvBar .rvMain'))
  const answer = await asked
  t.equal(answer.answer, 'approved')
  t.equal(pageShown, 1, 'the page shows again once it is committed')
})

test('after a commit, the page of the project is built and shown when it is not open', async function (t) {
  const name = 'jstest-round-build' + '-' + crypto.randomUUID()
  t.ok((await gocoder.projects.create(name, { 'index.html': '<div id="root"></div>', 'a.txt': 'a', '.gocoder/repo.json': JSON.stringify({ repo: 'someone/thing', ref: 'main', commit: 'abc' }) })).ok)
  t.stub(gocoder.repo, 'check', async function () { return { ok: true, error: null, checked: true } })
  reviewedFixture(t)
  t.stub(gocoder.repo, 'diff', async function () { return { ok: true, error: null, version: 'fixture', files: [{ file: 'a.txt', status: 'changed', added: 1, removed: 1 }], diff: '--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+b\n', truncated: false } })
  t.stub(gocoder.repo, 'commit', async function () { return { ok: true, error: null, commit: 'def', url: 'https://github.com/someone/thing/commit/def' } })
  const built = []
  t.stub(webPage, 'run', async function (dir) { built.push(dir) })
  t.after(function () { const view = document.querySelector('#diffView'); if (view) view.remove(); easyfs.remove('/' + PROJECTS + '/' + name) })
  t.ok(!document.querySelector('#codePageTabs'), 'no page is open')
  await gocoder.rounds.start('A round of a test, with a page that is not open')
  t.after(function () { return gocoder.rounds.end() })
  t.ok((await gocoder.rounds.review({ project: name, branch: 'gocoder/a-fix', message: 'm', summary: 's' })).ok)
  const asked = gocoder.rounds.answer({ wait: 3000 })
  press(document.querySelector('.rvBar .rvMain'))
  t.equal((await asked).answer, 'approved')
  await t.until(function () { return built.length > 0 }, 2000, 'the page is built')
  t.deepEqual(built, [PROJECTS + '/' + name])
})

test('Only clean rounds pause and resume with the original goal', async t => {
  withoutDeploymentCutoff(t)
  const key = 'gocoder.rounds', before = localStorage.getItem(key)
  const drawer = document.querySelector('#roundsDrawer')
  if (drawer) drawer.hidden = true
  t.after(() => {
    if (before === null) localStorage.removeItem(key)
    else localStorage.setItem(key, before)
    document.querySelector('#roundsDrawer').hidden = true
  })
  const goal = 'Work through backlog'
  const r = { id:'task', started:1, state:'working', rev:1, goal, objective:goal, plan:{ state:'approved', files:['a'], changes:'Original work' } }
  const save = rows => localStorage.setItem(key, JSON.stringify(rows))
  save([r])
  let dirty = true
  t.stub(window, 'selfBase', async () => ({}))
  t.stub(window, 'selfFiles', () => dirty ? { a:'changed' } : {})
  t.stub(gocoder.self, 'diff', async () => {
    const result = { ok:true, files:dirty ? [{file:'a'}] : [], diff:'' }
    rounds.note('self.diff', result)
    return result
  })
  t.stub(window, 'checkoutIdentity', name => ({ name })) // the real one asks Go, which may not be there in a test
  const plan = await gocoder.rounds.plan({ goal:'Other work', files:['a'], changes:'Change a' })
  t.equal(plan.error.kind, 'objective')
  t.click('#roundsButton')
  const pause = document.querySelector('.rdPauseRound')
  await pause.onclick()
  t.equal(rounds.currentRound().goal, goal)
  const tools = {}
  registerGoCoderTools({ registerTool: entry => { tools[entry.name] = entry } })
  const pauseTool = id => tools.pause_round.execute({ id })
  const resumeTool = id => tools.resume_round.execute({ id })
  t.equal((await pauseTool(r.id)).ok, false)
  dirty = false
  t.equal((await pauseTool('wrong')).ok, false)
  let now = 10
  t.stub(Date, 'now', () => now)
  t.equal((await pauseTool(r.id)).state, 'paused')
  t.equal((await resumeTool('wrong')).ok, false)
  t.equal((await resumeTool(r.id)).state, 'working')
  t.equal(rounds.currentRound().goal, goal)
  await document.querySelector('.rdPauseRound').onclick()
  const saved = JSON.parse(localStorage.getItem(key))[0]
  t.equal(saved.state, 'paused')
  t.equal(rounds.currentRound(), null)
  const resume = document.querySelector('.rdResumeRound')
  save([saved, {...r, id:'elsewhere', tab:'other'}])
  t.equal((await resumeTool(r.id)).ok, false)
  await resume.onclick()
  t.equal(JSON.parse(localStorage.getItem(key))[0].state, 'paused')
  const other = { ...r, id:'later', started:++now, state:'committed', commit:'other' }
  const recover = () => window.dispatchEvent(new StorageEvent('storage', { key }))
  save([saved, other])
  recover()
  t.equal(rounds.saved().commit, 'other')
  now++
  await resume.onclick()
  t.equal(rounds.currentRound().plan.state, 'draft')
  t.equal(rounds.currentRound().plan.changes, 'Original work')
  t.equal(rounds.currentRound().goal, goal)
  t.equal(rounds.currentRound().state, 'working')
  t.equal(rounds.saved(), null)
  const resumed = rounds.currentRound()
  resumed.plan = { ...resumed.plan, state:'waiting', at:Date.now() }
  save([resumed, other])
  recover()
  t.equal(rounds.saved(), null)
  t.equal((await gocoder.rounds.answer({ wait:1 })).answered, false)
  save([{...resumed, state:'committed', commit:'own'}, other])
  recover()
  t.equal(rounds.saved().commit, 'own')
  t.equal((await gocoder.rounds.answer({ wait:1 })).id, resumed.id)
  save([])
  recover()
})

test('Close round and Undo preserve history and ignore stale clicks without a popup', t => {
  withoutDeploymentCutoff(t)
  const key = 'gocoder.rounds', before = localStorage.getItem(key)
  const drawer = document.querySelector('#roundsDrawer')
  if (drawer) drawer.hidden = true
  t.after(() => {
    if (before === null) localStorage.removeItem(key)
    else localStorage.setItem(key, before)
    document.querySelector('#roundsDrawer').hidden = true
  })
  const old = {id:'old', goal:'Earlier', state:'needs-review', started:1, rev:2, diff:'+saved', reviews:[{note:'Checked'}]}
  const active = {id:'active', goal:'Current', state:'working', started:2}
  const original = JSON.stringify([old, active])
  localStorage.setItem(key, original)
  t.stub(window, 'confirm', () => { throw new Error('unexpected popup') })
  t.click('#roundsButton')
  t.equal(document.querySelectorAll('.rdCloseRound').length, 1)
  const changed = JSON.stringify([{...old, rev:3}, active])
  localStorage.setItem(key, changed)
  t.click('.rdCloseRound')
  t.equal(localStorage.getItem(key), changed)
  t.click('.rdCloseRound')
  t.deepEqual(JSON.parse(localStorage.getItem(key)), [{...old, state:'closed', rev:4}, active])
  t.equal(document.querySelector('#roundsButton').textContent, 'Rounds (1)')
  t.equal(document.querySelectorAll('.rdCard.closed').length, 0)
  t.click('.rdClosedNotice .rdUndoClose')
  t.deepEqual(JSON.parse(localStorage.getItem(key)), [{...old, rev:5}, active])
  t.equal(document.querySelector('#roundsButton').textContent, 'Rounds (2)')
  t.equal(document.querySelector('.rdClosedNotice'), null)
  t.click('.rdCloseRound')
  const newer = JSON.stringify([{...old, state:'closed', rev:7}, active])
  localStorage.setItem(key, newer)
  t.click('.rdUndoClose')
  t.equal(localStorage.getItem(key), newer)
  t.equal(document.querySelector('.rdClosedNotice'), null)
  t.click('.rdMoreRounds')
  t.equal(document.querySelector('.rdCard.closed .rdGoal').textContent, 'Earlier')
  t.equal(document.querySelectorAll('.rdCloseRound').length, 0)
  t.click('.rdCard.closed .rdUndoClose')
  t.deepEqual(JSON.parse(localStorage.getItem(key)), [{...old, rev:8}, active])
})

test('Rounds shows the counted cards and More reveals older history below them', function (t) {
  const key = 'gocoder.rounds', cutoff = key + '.testDeployedAt'
  for (const name of [key, cutoff]) {
    const saved = localStorage.getItem(name)
    t.after(() => saved === null ? localStorage.removeItem(name) : localStorage.setItem(name, saved))
  }
  const history = JSON.stringify([1, 2, 3].map(n => ({ id: 'r' + n, goal: 'Round ' + n, started: n, ended: n, state: 'committed' })))
  localStorage.removeItem(cutoff)
  localStorage.setItem(key, history)
  const drawer = document.querySelector('#roundsDrawer')
  if (drawer) drawer.hidden = true
  t.click('#roundsButton')
  t.after(() => { document.querySelector('#roundsDrawer').hidden = true })
  const goals = () => Array.from(document.querySelectorAll('#roundsDrawer .rdCard .rdGoal'), el => el.textContent)
  for (const n of [3, 2, 1, 0]) {
    rounds.testDeployed(3 - n)
    t.equal(document.querySelector('#roundsButton').textContent, 'Rounds (' + n + ')')
    const all = ['Round 3', 'Round 2', 'Round 1']
    t.deepEqual(goals(), all.slice(0, n))
    const more = document.querySelector('#roundsDrawer .rdMoreRounds')
    t.equal(!!more, n < 3)
    if (more) more.click()
    t.deepEqual(goals(), all)
    t.equal(localStorage.getItem(key), history)
  }
})

test('Rounds catches up after a missed test deployment and keeps open and newer work', async t => {
  withoutDeploymentCutoff(t)
  const key = 'gocoder.rounds', saved = localStorage.getItem(key)
  t.after(() => saved === null ? localStorage.removeItem(key) : localStorage.setItem(key, saved))
  localStorage.setItem(key, JSON.stringify([
    {id:'open', goal:'Unfinished', started:1, state:'working'},
    {id:'old', goal:'Deployed', started:2, ended:3, state:'committed'},
    {id:'new', goal:'During build', started:4, ended:6, state:'committed'}
  ]))
  const run = {head_branch:'deploy/test', event:'push', conclusion:'success', created_at:new Date(5).toISOString()}
  let url, online = true
  t.stub(window, 'fetch', async path => {
    url = path
    return {ok:online, json:async () => ({workflow_runs:[run]})}
  })
  await deploys.refreshRounds()
  t.match(url, /deploy\.yml\/runs\?branch=deploy%2Ftest&event=push&status=success&per_page=1$/)
  const drawer = document.querySelector('#roundsDrawer')
  if (drawer) drawer.hidden = true
  t.click('#roundsButton')
  t.after(() => { document.querySelector('#roundsDrawer').hidden = true })
  t.equal(document.querySelector('#roundsButton').textContent, 'Rounds (2)')
  t.deepEqual(Array.from(document.querySelectorAll('#roundsDrawer .rdCard .rdGoal'), el => el.textContent), ['Unfinished', 'During build'])
  run.created_at = new Date(2).toISOString()
  await deploys.refreshRounds()
  run.created_at = new Date(9).toISOString()
  run.conclusion = 'failure'
  await deploys.refreshRounds()
  online = false
  await deploys.refreshRounds()
  t.equal(localStorage.getItem(key + '.testDeployedAt'), '5')
})

test('the test deployment resets only the displayed count and keeps newer rounds', async function (t) {
  const key = 'gocoder.rounds.testDeployedAt'
  const saved = localStorage.getItem(key)
  t.after(function () { if (saved === null) localStorage.removeItem(key); else localStorage.setItem(key, saved) })
  const original = localStorage.getItem('gocoder.rounds')
  t.after(() => original === null ? localStorage.removeItem('gocoder.rounds') : localStorage.setItem('gocoder.rounds', original))
  const at = Date.now()
  const history = JSON.stringify([{id:'prior', started:at-100, ended:at, state:'committed'}])
  localStorage.setItem('gocoder.rounds', history)
  rounds.testDeployed(at)
  t.equal(document.querySelector('#roundsButton').textContent, 'Rounds (0)')
  t.equal(localStorage.getItem('gocoder.rounds'), history)
  await t.wait(10)
  localStorage.setItem('gocoder.rounds', JSON.stringify([{id:'crossing', started:at-100, ended:at+1, state:'committed'}]))
  await gocoder.rounds.start('After the deployment began')
  t.after(function () { return gocoder.rounds.end() })
  rounds.testDeployed(at - 1000)
  t.equal(document.querySelector('#roundsButton').textContent, 'Rounds (2)')
})

test('every round is kept, and only the newest 30 keep their changes', async function (t) {
  const before = localStorage.getItem('gocoder.rounds')
  t.after(function () { if (before === null) localStorage.removeItem('gocoder.rounds'); else localStorage.setItem('gocoder.rounds', before) })
  const old = []
  for (let i = 0; i < 40; i++) old.push({ id: 'round-old' + i, goal: 'Old round ' + i, started: Date.now(), state: 'committed', commit: 'c' + i, url: 'https://github.com/x/y/commit/c' + i, diff: '--- a/a\n+++ b/a\n', files: [{ file: 'a', added: 1, removed: 0 }] })
  localStorage.setItem('gocoder.rounds', JSON.stringify(old))
  await gocoder.rounds.start('A round of a test, after 40 others')
  t.after(function () { return gocoder.rounds.end() })
  const kept = JSON.parse(localStorage.getItem('gocoder.rounds'))
  t.equal(kept.length, 41, 'all 41 kept')
  t.equal(kept[0].goal, 'Old round 0', 'the oldest is still there')
  t.equal(kept[0].url, 'https://github.com/x/y/commit/c0', 'with its commit')
  t.ok(!('diff' in kept[0]), 'but not its changes')
  t.equal(kept.filter(function (r) { return r.diff }).length, 29, 'the changes of the old rounds among the newest 30')
  t.ok(kept[11].diff && !('diff' in kept[10]), 'the newest 30 are the ones that keep them')
  t.equal(document.querySelector('#roundsButton').textContent, 'Rounds (41)', 'the count goes up')
})




test('approving a commit to GoCoder itself switches the tab to that build', async function (t) {
  const bar = await openReview(t)
  let switched = 0
  t.stub(rounds.after, 'useNewBuild', async function () { switched++ })
  t.stub(gocoder.self, 'commit', async function () { return { ok: true, error: null, commit: 'abc1234', url: 'https://github.com/x/y/commit/abc1234' } })
  press(bar.querySelector('.rvMain'))
  await t.until(function () { return switched > 0 }, 2000, 'it switched to the new build')
})

test('a review that is ready makes a short sound', async function (t) {
  let chimed = 0
  t.stub(rounds.after, 'chime', function () { chimed++ })
  await openReview(t, undefined, true)
  t.equal(chimed, 1)
})

test('a click or key gets sound ready, so that a review after a reload still makes its sound', async function (t) {
  let made = 0, resumed = 0
  function Fake() { made++; this.state = 'suspended'; this.currentTime = 0; this.destination = {} }
  Fake.prototype.resume = function () { resumed++; this.state = 'running'; return Promise.resolve() }
  Fake.prototype.createOscillator = function () { return { frequency: {}, connect: function (x) { return x }, start: function () {}, stop: function () {} } }
  Fake.prototype.createGain = function () { return { gain: { setValueAtTime: function () {}, exponentialRampToValueAtTime: function () {} }, connect: function (x) { return x } } }
  t.stub(window, 'AudioContext', Fake)
  t.stub(rounds.after, 'audio', null)
  document.dispatchEvent(new Event('pointerdown'))
  t.equal(made, 1, 'made at the click')
  t.equal(resumed, 1, 'resumed at the click')
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
  rounds.after.chime()
  rounds.after.chime()
  t.equal(made, 1, 'one sound for all the chimes')
})

for (const mode of ['separate', 'overlap', 'binary', 'edited during sync', 'failed tests']) {
  test('recover a rejected push in its approved round: ' + mode, async t => {
    await openReview(t, '', false, false, false, true)
    const {id, shownAt, plan} = rounds.currentRound()
    const original = localStorage.getItem('gocoder.selfCommit')
    t.after(() => {
      if (original === null) localStorage.removeItem('gocoder.selfCommit')
      else localStorage.setItem('gocoder.selfCommit', original)
      localStorage.removeItem(SELF_PUSH)
      localStorage.removeItem(SELF_PUSH + '.archive.' + id)
    })
    let base = 'a\nb\nc', file = 'A\nb\nc', pushes = 0, checks = 0
    const remote = mode === 'overlap' ? 'X\nb\nc' : 'a\nb\nC'
    t.stub(projectBar, 'active', () => 'gocoder')
    t.stub(window, 'notInPreview', () => {})
    t.stub(window, 'isSelf', () => true)
    t.stub(window, 'selfBase', async () => ({'a.js':base}))
    t.stub(window, 'selfFiles', () => ({'a.js':file}))
    t.stub(window, 'putSelf', write => { file = write['a.js'] })
    t.stub(window, 'keepSelfBase', async next => { base = next['a.js'] })
    t.stub(window, 'selfVersion', async () => 'fixture')
    t.stub(window, 'newSelfFiles', async () => ({added:[], tests:[]}))
    t.stub(window, 'github', async op => {
      if (op === 'commit') {
        pushes++
        throw new ApiError('conflict', 'changed', '', {files:['a.js']})
      }
      if (mode === 'edited during sync') file = 'newer edit'
      return {commit:'new', files:{'a.js':mode === 'binary' ? {base64:'AA=='} : {text:remote}}, shas:{'a.js':'remote'}, skipped:[]}
    })
    t.stub(reviewer, 'tests', async () => {
      checks++
      return {ok:mode !== 'failed tests', problems:mode === 'failed tests' ? ['failure'] : []}
    })
    const saved = () => JSON.parse(localStorage.getItem('gocoder.rounds')).find(r => r.id === id)
    t.stub(reviewer, 'whyNot', () => '')
    const decision = await rounds.answerFor(id, 'approve', 'Test approval', 'fixture')
    t.ok(decision.ok, JSON.stringify(decision.error))
    await t.until(() => saved().pushError || saved().shownAt !== shownAt || (mode === 'failed tests' && checks), 3000, 'merge decision')
    t.equal(pushes, 1)
    t.deepEqual(saved().plan, plan)
    if (mode === 'overlap') t.match(saved().pushError, /Overlapping changes/)
    if (mode === 'separate' || mode === 'failed tests') t.ok(!saved().pushError, saved().pushError)
    if (mode === 'separate' || mode === 'failed tests') {
      t.equal(file, 'A\nb\nC')
      t.equal(base, remote)
      t.equal(checks, 1)
      t.equal(saved().state, mode === 'separate' ? 'review' : 'working')
      t.equal(localStorage.getItem(SELF_PUSH), null)
      if (mode === 'separate') t.ok(saved().shownAt > shownAt)
    } else {
      if (mode === 'binary') t.match(saved().pushError, /non-text file a.js/)
      t.equal(file, mode === 'edited during sync' ? 'newer edit' : 'A\nb\nc')
      t.equal(base, 'a\nb\nc')
      t.equal(checks, 0)
      t.equal(saved().state, 'checkpoint')
      t.ok(localStorage.getItem(SELF_PUSH))
    }
  })
}

test('a lost push reply recovers the same saved round as the clock advances', async function (t) {
  const bar = await openReview(t)
  const id = rounds.currentRound().id
  const savedRound = () => JSON.parse(localStorage.getItem('gocoder.rounds')).find(r => r.id === id)
  t.equal(localStorage.getItem(SELF_PUSH), null)
  t.after(() => localStorage.removeItem(SELF_PUSH))
  let clock = Date.now(), synced = false
  t.stub(Date, 'now', () => ++clock)
  t.stub(window, 'notInPreview', () => {})
  t.stub(window, 'isSelf', () => true)
  t.stub(window, 'selfBase', async () => ({ 'a.js': synced ? 'b' : 'a' }))
  t.stub(window, 'selfFiles', () => ({ 'a.js': 'b' }))
  t.stub(window, 'selfVersion', async () => 'fixture')
  let pushes = 0
  t.stub(window, 'github', async () => { pushes++; throw new Error('lost reply') })
  t.stub(window, 'syncSelfFiles', async () => { synced = true; return { ok: true, conflicts: [] } })
  const answer = gocoder.rounds.answer({ wait: 1500 })
  press(bar.querySelector('.rvMain'))
  const local = await answer
  t.equal(local.answer, 'checkpoint')
  await t.until(() => savedRound().pushError, 1500, 'lost reply')
  const history = JSON.parse(localStorage.getItem('gocoder.rounds'))
  const item = {goal:'Work', files:['a.js']}
  history.find(r => r.id === id).plan = {state:'approved',series:{goal:'List',index:0,items:[item,item]}}
  localStorage.setItem('gocoder.rounds',JSON.stringify(history))
  await rounds.restore()
  const journal = async () => (await gocoder.rounds.status()).session
  t.equal((await journal()).next, 'verify-push')
  t.equal((await journal()).pending, 'push')
  t.equal((await journal()).revision, 'fixture')
  t.equal((await journal()).task, id)
  t.equal(JSON.parse(localStorage.getItem(SELF_PUSH)).at, local.checkpoint)
  await syncSelf()
  t.equal(savedRound().state, 'recovered')
  t.equal((await journal()).pending, null)
  await rounds.restore()
  t.equal((await journal()).next, 'recovered')
  t.match((await gocoder.rounds.next(id)).error.message, /only unfinished items/)
  t.equal(pushes, 1)
  t.equal(localStorage.getItem(SELF_PUSH), null)
  t.equal((await gocoder.rounds.answer({ wait: 1 })).answer, 'recovered')
})

test('a checkpoint releases the next round before GitHub confirms the previous one', async function (t) {
  const bar = await openReview(t)
  const id = rounds.currentRound().id
  let release, pushes = 0, beforePush
  const confirmation = new Promise(resolve => { release = resolve })
  t.after(() => release({ commit: 'fixture' }))
  t.stub(gocoder.self, 'commit', async options => {
    t.ok(rounds.approving(options.pass))
    t.equal(options.version, 'fixture')
    return { ok: true, checkpoint: Date.now(), push: () => {
      pushes++
      beforePush = JSON.parse(localStorage.getItem('gocoder.rounds')).find(r => r.id === id)
      return confirmation
    } }
  })
  const answer = gocoder.rounds.answer({ wait: 1500 })
  press(bar.querySelector('.rvMain'))
  const local = await answer
  t.equal(local.answer, 'checkpoint')
  t.equal(local.committed, false)
  t.equal(beforePush.state, 'checkpoint')
  t.equal(beforePush.checkpoint, local.checkpoint)
  t.equal((await rounds.answerFor(id,'approve','duplicate','fixture')).ok, false)
  t.equal(pushes, 1)
  t.ok(!local.commit)
  t.match(local.hint, /Start the next requested round now/)
  const history = JSON.parse(localStorage.getItem('gocoder.rounds'))
  t.stub(projectBar, 'active', () => 'gocoder')
  const savedReset = localStorage.getItem('gocoder.rounds.testDeployedAt')
  t.after(() => {
    localStorage.setItem('gocoder.rounds', JSON.stringify(history.filter(r => r.id !== id)))
    if (savedReset === null) localStorage.removeItem('gocoder.rounds.testDeployedAt')
    else localStorage.setItem('gocoder.rounds.testDeployedAt', savedReset)
  })
  const at = Date.now() - 1
  localStorage.setItem('gocoder.rounds.testDeployedAt', String(at))
  localStorage.setItem('gocoder.rounds', JSON.stringify([
    { id: 'before', started: at - 10, state: 'committed', ended: at },
    { id: 'other', project: 'other', started: at + 1 }, history.find(r => r.id === id)
  ]))
  const next = await gocoder.rounds.start('Independent next work')
  t.ok(next.ok)
  const plan = await gocoder.rounds.plan({ files: ['web/app/js/rounds.js'], changes: 'Next work', wake: 'none' })
  t.equal(plan.state, 'plan')
  release({ commit: 'fixture' })
  await t.until(() => JSON.parse(localStorage.getItem('gocoder.rounds')).some(r => r.id === id && r.commit === 'fixture'), 1500, 'push confirmed')
  t.equal(rounds.currentRound().id, next.id)
  t.match(document.querySelector('#roundNotices').textContent, /Round 1 committed · fixture/)
})

test('a commit that is refused says why in the review', async function (t) {
  const bar = await openReview(t)
  t.stub(gocoder.self, 'commit', async function () {
    return { ok: false, error: { kind: 'refused', message: 'GoCoder may not commit to o/r on the branch "main": it is the default branch of the repository' }, hint: 'Use another branch.' }
  })
  const button = bar.querySelector('.rvMain')
  press(button)
  await t.until(function () { return !button.disabled && bar.querySelector('.rvNote').textContent.includes('default branch') }, 2000, 'the button comes back')
  t.match(bar.querySelector('.rvNote').textContent, /it is the default branch of the repository\. Use another branch\. You can still discard/)
})

test('Approve gives its commit a pass that is good once, and what the review showed', async function (t) {
  const bar = await openReview(t)
  t.equal(bar.shownVersion, 'fixture')
  const got = []
  t.stub(gocoder.self, 'commit', async function (options) {
    got.push(rounds.approving(), rounds.approving({}), rounds.approving(options.pass), rounds.approving(options.pass), options.version)
    return { ok: false, error: { kind: 'test', message: 'only a test' } }
  })
  press(bar.querySelector('.rvMain'))
  await t.until(function () { return got.length > 0 }, 2000, 'the commit')
  t.deepEqual(got, [false, false, true, false, 'fixture'])
})

test('files that changed after the review showed them are not committed: the review shows them again', async function (t) {
  const bar = await openReview(t)
  t.stub(gocoder.self, 'commit', async function () { return { ok: false, error: { kind: 'changed', message: 'the files changed' } } })
  bar.querySelector('textarea').value = 'My own message'
  press(bar.querySelector('.rvMain'))
  await t.until(function () { const now = document.querySelector('.rvBar'); return now && now !== bar && /The files changed/.test(now.textContent) }, 2000, 'the review again')
  const now = document.querySelector('.rvBar')
  t.equal(now.querySelector('textarea').value, 'My own message')
  t.ok(!now.querySelector('.rvMain').disabled, 'and the person can answer')
  t.equal((await gocoder.rounds.status()).round.state, 'review')
})

test('Discard that cannot put the files back says so, and the round stays open', async function (t) {
  const bar = await openReview(t)
  t.stub(window, 'selfBase', async function () { return { 'a.js': 'before' } })
  t.stub(window, 'selfFiles', function () { return { 'a.js': 'after', 'b.js': 'new' } })
  const asked = []
  let fails = true
  t.stub(window, 'putSelf', function (write, remove) { asked.push([write, remove]); if (fails) throw new Error('the storage is full') })
  const button = Array.from(bar.querySelectorAll('button')).find(function (b) { return b.textContent === 'Discard' })
  press(button)
  await t.until(function () { return /the storage is full/.test(bar.querySelector('.rvNote').textContent) }, 2000, 'why')
  t.equal((await gocoder.rounds.status()).round.state, 'review')
  t.equal(button.disabled, false)
  fails = false
  press(button)
  await t.until(function () { return !document.querySelector('.rvBar') }, 2000, 'the review goes')
  t.deepEqual(asked[1], [{ 'a.js': 'before' }, ['b.js']])
})

test('the last answer of the person is kept with the round, for an agent that asks after the page loaded again', async function (t) {
  t.stub(gocoder.self, 'commit', async function () { return { ok: true, error: null, commit: 'abc1234def', url: 'https://example.com/' } })
  t.stub(rounds.after, 'useNewBuild', async function () {})
  const bar = await openReview(t)
  t.equal(rounds.saved(), null, 'not answered')
  bar.querySelector('textarea').value = 'Make it blue.'
  press(bar.querySelectorAll('.rvButtons button')[1])
  await t.until(function () { return rounds.saved() }, 2000)
  t.deepEqual([rounds.saved().answer, rounds.saved().feedback], ['changes', 'Make it blue.'])
  await gocoder.rounds.review({ message: 'Again' })
  t.equal(rounds.saved(), null, 'it waits again')
  press(document.querySelector('.rvBar .rvMain'))
  await t.until(function () { return rounds.saved() }, 2000)
  t.deepEqual([rounds.saved().answer, rounds.saved().commit], ['approved', 'abc1234def'])
  await gocoder.rounds.start('The next one')
  t.equal(rounds.saved(), null, 'a new round has no answer')
})

test('the person gets words for the chat when no agent waits for the answer, until the agent comes', async function (t) {
  t.stub(rounds.after, 'chime', function () {})
  t.stub(rounds.after, 'patience', 5)
  const said = function () { const one = document.querySelector('#roundNotices .rnOne.alone'); return one ? one.textContent : '' }
  await gocoder.rounds.start('A round of a test')
  t.after(function () { return gocoder.rounds.end() })
  await gocoder.rounds.plan({ files: ['a.js'], changes: 'Change a to b.' })
  const first = gocoder.rounds.answer({ wait: 2000 })
  press(document.querySelector('#planPanel .rvMain'))
  t.equal((await first).answer, 'plan_approved')
  await t.wait()
  t.equal(said(), '', 'an agent waited')
  await gocoder.rounds.plan({ files: ['web/app/js/reviewer.js'], changes: 'Change approval authority.' })
  t.match((await gocoder.rounds.answer({ wait: 10 })).hint, /Keep your turn active/)
  t.stub(rounds.after, 'grace', -59800) // it is late soon after its last look, and not 2 minutes after its next one
  press(document.querySelector('#planPanel .rvMain'))
  await t.until(said, 2000)
  t.match(said(), /Your answer is saved\. You do not need to do anything\.The agent looks again by \d/)
  await t.until(function () { return /is late/.test(said()) }, 3000)
  t.match(said(), /write in its chat: plan approved/)
  t.equal((await gocoder.rounds.answer({ wait: 10 })).answer, 'plan_approved')
  t.equal(said(), '')
})

test('a plan or a review that waits is not shown until the agent says how it comes back', async function (t) {
  t.stub(rounds.after, 'chime', function () {})
  t.stub(rounds.after, 'strict', true)
  t.after(clearNotices)
  t.after(function () { const view = document.querySelector('#diffView'); if (view) view.remove() })
  t.stub(gocoder.self, 'diff', async function () { return { ok: true, error: null, files: [{ file: 'a.js', status: 'changed', added: 1, removed: 1 }], diff: '+b\n', truncated: false } })
  t.stub(window, 'checkCommit', async function () { return true })
  await gocoder.rounds.start('A round of a test')
  t.after(function () { return gocoder.rounds.end() })
  const plan = { files: ['a.js'], changes: 'Change a to b.' }
  for (const wake of ['', '  ', 5]) {
    const not = await gocoder.rounds.plan(Object.assign({}, plan, { wake: wake }))
    t.equal(not.error.kind, 'wake')
    t.match(not.hint, /Omit wake/)
  }
  t.equal(document.querySelector('#planPanel'), null, 'nothing is shown')
  t.ok((await gocoder.rounds.plan(Object.assign({ wake: 'Check my round' }, plan))).ok)
  t.ok(document.querySelector('#planPanel .agLate').hidden, 'nothing to say of it')
  t.ok((await gocoder.rounds.plan(plan)).ok)
  t.equal(rounds.currentRound().wake, 'none')
  t.ok(document.querySelector('#planPanel .agLate').hidden)
  press(document.querySelector('#planPanel .rvMain'))
  t.equal((await gocoder.rounds.finish({ message: 'The message', wake: '' })).error.kind, 'wake', 'before it writes or tests')
  t.equal((await gocoder.rounds.review({ message: 'The message', wake: '' })).error.kind, 'wake')
  t.equal(document.querySelector('.rvBar'), null)
  t.ok((await gocoder.rounds.review({ message: 'The message' })).ok)
  t.ok(document.querySelector('.rvBar .agLate').hidden)
})

test('the person sees that the agent is late, and the agent learns it when it comes back', async function (t) {
  t.stub(rounds.after, 'chime', function () {})
  t.stub(rounds.after, 'shows', 20)
  t.after(clearNotices)
  await gocoder.rounds.start('A round of a test')
  t.after(function () { return gocoder.rounds.end() })
  await gocoder.rounds.plan({ files: ['a.js'], changes: 'Change a to b.' })
  const line = document.querySelector('#planPanel .agLate')
  const first = await gocoder.rounds.answer({ wait: 10 })
  t.match(first.hint, /^Look again in 30 seconds\./)
  t.ok(line.hidden, 'it is in time')
  const now = Date.now
  t.after(function () { Date.now = now })
  Date.now = function () { return now() + 6 * 60000 }
  await t.until(function () { return !line.hidden }, 2000)
  t.match(line.textContent, /^The agent is 5 minutes late to look for your answer\. Your answer is kept/)
  press(document.querySelector('#planPanel .rvMain'))
  const got = await gocoder.rounds.answer({ wait: 10 })
  t.equal(got.answer, 'plan_approved')
  t.match(got.hint, /^You looked 5 minutes late, while the person waited/)
  t.ok((await gocoder.rounds.status()).round.late > 4 * 60000, 'it is kept with the round')
  t.equal((await gocoder.rounds.answer({ wait: 10 })).hint, undefined, 'once')
})

test('without a second chat an answer waits as long as it is asked to', async function (t) {
  t.stub(rounds.after, 'chime', function () {})
  t.stub(rounds.after, 'longest', 10)
  await gocoder.rounds.start('A round of a test')
  t.after(function () { return gocoder.rounds.end() })
  await gocoder.rounds.plan({ files: ['a.js'], changes: 'Change a to b.' })
  const from = Date.now()
  const got = await gocoder.rounds.answer({ wait: 400 })
  t.ok(Date.now() - from >= 390, 'it was not cut short')
  t.match(got.hint, /do not end your turn to wait, and do not ask the person to tell you that they clicked.*outside the browser/)
  t.ok(AGENT_RULES.some(function (rule) { return /start checking.*until there is an answer\. Do not end your turn to wait/.test(rule) }), 'the rules say it too')
})

test('only the person answers a plan or a review: a click of a script does nothing', async function (t) {
  t.stub(rounds.after, 'chime', function () {})
  const commits = []
  t.stub(gocoder.self, 'commit', async function () { commits.push(1); return { ok: false, error: { kind: 'test', message: 'only a test' } } })
  const script = function (button) {
    button.click()
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    if (button.onclick) button.onclick({ isTrusted: true })
  }
  await gocoder.rounds.start('A round of a test')
  await gocoder.rounds.plan({ files: ['a.js'], changes: 'Change a to b.' })
  document.querySelectorAll('#planPanel .rvButtons button').forEach(script)
  t.equal((await gocoder.rounds.status()).round.plan.state, 'waiting')
  t.equal((await gocoder.rounds.review({ message: 'Too early' })).error.kind, 'plan')
  await gocoder.rounds.end()
  const bar = await openReview(t)
  t.equal(bar.querySelectorAll('.rvButtons button').length, 3)
  bar.querySelectorAll('.rvButtons button').forEach(script)
  await t.wait(50)
  t.equal(commits.length, 0)
  t.equal((await gocoder.rounds.status()).round.state, 'review')
  t.ok(bar.isConnected)
})

test('a review that is answered in another window closes here, and an agent that waits here gets the answer', async function (t) {
  await openReview(t)
  const waits = gocoder.rounds.answer({ wait: 3000 })
  const change = function (more) {
    const list = JSON.parse(localStorage.getItem('gocoder.rounds'))
    Object.assign(list[list.length - 1], more)
    localStorage.setItem('gocoder.rounds', JSON.stringify(list))
    window.dispatchEvent(new StorageEvent('storage', { key: 'gocoder.rounds' }))
  }
  change({ summary: 'Still open' })
  t.ok(document.querySelector('.rvBar'), 'it stays while it waits')
  change({ state: 'committed', commit: 'abc1234', url: 'https://example.com/' })
  const got = await waits
  t.deepEqual([got.answer, got.commit], ['approved', 'abc1234'])
  t.ok(!document.querySelector('.rvBar'), 'the review is gone')
  change({ unheard: true })
  t.equal((await gocoder.rounds.list()).rounds.pop().unheard, false, 'the agent has heard it')
})

test('each round starts with the rules for the agent', async function (t) {
  const got = await gocoder.rounds.start('A round of a test')
  t.after(function () { return gocoder.rounds.end() })
  t.deepEqual(got.rules, AGENT_RULES)
  t.ok(got.rules.some(function (rule) { return /gocoder\.code\.uses/.test(rule) }))
})

test('two workers racing for a task leave one durable claim', async function (t) {
  const storage = {getItem(k){return this[k] || null}, setItem(k,v){this[k]=v}, removeItem(k){delete this[k]}}
  const claim = tab => navigator.locks.request('test-round-claim', () =>
    rounds.records(storage).start({id:tab, tab, scope:'gocoder', started:1, state:'working'}))
  const results = await Promise.all([claim('A'), claim('B')])
  const saved = rounds.records(storage).read()
  t.equal(saved.length, 1)
  t.equal(results.filter(Boolean).length, 1)
  t.equal(results.find(Boolean).id, saved[0].id)
})

test('sync after interruption between staging and checkpoint only accepts the same revision', async function (t) {
  await openReview(t)
  const r = rounds.currentRound()
  t.equal((await gocoder.rounds.status()).session.next, 'await-decision')
  t.equal(r.attempt, 1)
  t.equal(localStorage.getItem(SELF_PUSH), null)
  t.after(() => localStorage.removeItem(SELF_PUSH))
  const stage = version => localStorage.setItem(SELF_PUSH, JSON.stringify({id:r.id, at:10, version}))
  stage('other')
  let blocked = false
  try { rounds.reconcileCheckpoint(r.id,10,'needs-review') } catch { blocked = true }
  t.ok(blocked)
  document.querySelector('.rvBar').remove()
  localStorage.setItem(SELF_PUSH, JSON.stringify({id:'other', at:10, version:r.revision}))
  t.equal((await gocoder.rounds.status()).session.next, 'await-decision')
  stage(r.revision)
  t.equal((await gocoder.rounds.status()).session.pending, 'push')
  await rounds.restore()
  t.ok(!document.querySelector('.rvBar'))
  t.equal((await gocoder.rounds.status()).session.next, 'verify-push')
  t.match(rounds.saved().error, /Sync/)
  rounds.reconcileCheckpoint(r.id,10,'needs-review')
  const saved = (await gocoder.rounds.status()).session
  t.equal(saved.next, 'needs-review')
  t.equal(saved.checkpoint, 10)
  t.ok(!(await rounds.answerFor(r.id,'approve','duplicate',r.revision)).ok)
})

test('a stale update between locked starts preserves both repositories', function (t) {
  const storage = {
    getItem(k) { return this[k] || null },
    setItem(k, v) { this[k] = v },
    removeItem(k) { delete this[k] },
  }
  const a = rounds.records(storage), b = rounds.records(storage), c = rounds.records(storage)
  storage['gocoder.rounds'] = JSON.stringify([{id: 'b', tab: 'B', scope: 'other', started: 1, state: 'working'}])
  const stale = b.read()[0]
  const first = {id: 'a', tab: 'A', scope: 'gocoder', started: 2, state: 'working'}
  t.equal(a.start(first), null)
  b.write({...stale, goal: 'saved while A started'})
  const second = {...first, id: 'c', tab: 'C', started: 3}
  t.equal(c.start(second).id, 'a')
  a.write({...first, state: 'review', rev: 2})
  const legacy = JSON.parse(storage.getItem('gocoder.rounds'))
  t.equal(legacy.find(r => r.id === 'a').state, 'review')
  t.equal(c.start(second).id, 'a')
  t.deepEqual(c.read().map(r => r.id), ['b', 'a'])
  t.equal(a.read()[0].goal, 'saved while A started')
  const beforeTransfer = JSON.stringify(legacy)
  const olderTab = legacy.find(r => r.id === 'a')
  Object.assign(olderTab, {tab: 'D', state: 'working', rev: 3})
  storage.setItem('gocoder.rounds', JSON.stringify(legacy))
  c.reconcile()
  t.equal(JSON.parse(storage.getItem('gocoder.rounds')).find(r => r.id === 'a').tab, 'D')
  storage.setItem('gocoder.rounds', beforeTransfer)
  c.reconcile()
  const kept = JSON.parse(storage.getItem('gocoder.rounds')).find(r => r.id === 'a')
  t.deepEqual([kept.tab, kept.rev], ['D', 3])
  const transferred = c.read().find(r => r.id === 'a')
  t.deepEqual([transferred.tab, transferred.state], ['D', 'working'])
  t.equal(c.start(second).id, 'a')
  a.write({...transferred, state: 'committed', rev: 4})
  storage.setItem = function (k, v) {
    if (k === 'gocoder.rounds') throw Error('mirror full')
    this[k] = v
  }
  t.equal(c.start(second), null)
  t.equal(a.start({...second, id: 'another'}).id, 'c')
})

test('open rounds match the repository across tabs, aliases and pending reviews', function (t) {
  const here = {scope: 'gocoder'}
  const alias = {tab: 'another', scope: 'alias', checkout: {host: 'github.com', repo: 'GoCoderIO/GoCoder'}}
  const different = {scope: 'elsewhere', repo: 'owner/other', state: 'working'}
  const closed = {...alias, state: 'committed'}
  t.ok(!rounds.openForRepository([closed, different], here))
  for (const state of ['working', 'review']) {
    const other = {...alias, state}
    t.ok(rounds.openForRepository([closed, different, other], here) === other)
    t.ok(rounds.openForRepository([other], {...different, repo: 'gocoderio/gocoder'}) === other)
  }
})

test('a chat does not end the round of another chat, in this tab or in another', async function (t) {
  const before = localStorage.getItem('gocoder.rounds')
  t.after(function () { if (before === null) localStorage.removeItem('gocoder.rounds'); else localStorage.setItem('gocoder.rounds', before) })
  const first = await gocoder.rounds.start('The first')
  t.after(function () { return gocoder.rounds.end() })
  const second = await gocoder.rounds.start('The second')
  t.equal(second.error.kind, 'busy')
  t.match(second.hint, /different repository/)
  t.equal((await gocoder.rounds.status()).round.id, first.id)

  const list = JSON.parse(localStorage.getItem('gocoder.rounds'))
  list.push({ id: 'round-other', goal: 'Of another tab', started: Date.now(), state: 'working', tab: 'another', rev: 1 })
  localStorage.setItem('gocoder.rounds', JSON.stringify(list))
  t.equal((await gocoder.rounds.status()).round.id, first.id, 'that of this tab, though the other is newer')
  await gocoder.rounds.end({ note: 'done' })
  const states = (await gocoder.rounds.list()).rounds.slice(-2).map(function (r) { return r.state })
  t.deepEqual(states, ['failed', 'working'], 'only its own ended')
  t.equal(rounds.mark('round-other', 'x'), null, 'another tab\'s round is not changed')
})

test('restore before and after takeover keeps saved edits on reload', async function (t) {
  const {openDatabase, copy, protectProject, savedFiles} = fileStore.testStorage
  const name = 'restore-test-' + crypto.randomUUID()
  const db = await openDatabase(name), backup = await openDatabase(name + '-backup')
  const root = '/home/src/projects/example', path = root + '/main.go', other = root + '/second.go'
  const versions = new Map()
  const done = req => new Promise((resolve,reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  const write = (key,value) => done(db.transaction('files','readwrite').objectStore('files').put(value,key))
  const reload = async () => {
    const tx = db.transaction(['files','state'])
    const pairs = async store => {
      const [keys,values] = await Promise.all([done(store.getAllKeys()),done(store.getAll())])
      return new Map(keys.map((k,i) => [k,values[i]]))
    }
    const [files,state] = await Promise.all([pairs(tx.objectStore('files')),pairs(tx.objectStore('state'))])
    return savedFiles(files,state,new Map([...(state.get('projectGenerations') || []), ...versions]))
  }
  try {
    await write(path,'saved edit')
    await write(other,'second edit')
    await copy(db,backup,false,versions)
    await protectProject(db,root,versions,n => versions.set(root,n))
    await write(path,'late write')
    await copy(backup,db,true,versions)
    const restored = await reload()
    t.equal(restored.get(path),'saved edit')
    t.equal(restored.get(other),'second edit')
    await write(path,'stale after restore')
    await write(other + '.old','deleted')
    await copy(db,backup,false,versions)
    await copy(backup,db,true,versions)
    const again = await reload()
    t.equal(again.get(path),'saved edit')
    t.equal(again.has(other + '.old'),false)
  } finally {
    db.close(); backup.close()
    indexedDB.deleteDatabase(name); indexedDB.deleteDatabase(name + '-backup')
  }
})

test('failed transfers keep the owner writable and mixed saves isolate stale files', async function (t) {
  const name = 'takeover-test-' + crypto.randomUUID()
  const root = '/home/src/projects/example', path = root + '/main.go'
  const done = req => new Promise((resolve,reject) => {
    req.onsuccess = req.oncomplete = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
  const request = indexedDB.open(name,1)
  request.onupgradeneeded = () => ['files','state'].forEach(k => request.result.createObjectStore(k))
  const db = await done(request)
  try {
    const {protectProject, savedFiles, writeBatch} = fileStore.testStorage
    const read = (key,store='files') => done(db.transaction(store).objectStore(store).get(key))
    const other = root + '2/main.go', previous = new Map([[path,{time:1}]])
    const batch = entries => ({put:new Map(entries), remove:new Set(), add:new Map(), drop:new Set(),
      now:new Map(entries.map(([p]) => [p,{time:2}])), open:''})
    let versions = new Map()
    const original = versions
    const save = (snapshot,changes) => writeBatch(db,snapshot,previous,changes,() => versions)
    const publish = number => { versions = new Map([[root,number]]) }
    await save(original,batch([[path,'saved']]))
    for (const reason of ['validation failed','storage full']) {
      let message = ''
      try { await protectProject(db,root,versions,() => { throw Error(reason) }) }
      catch (err) { message = err.message }
      t.equal(message,reason)
      t.equal(await save(original,batch([[path,reason]])),null)
      t.equal(await read(path),reason)
      const staged = new Map([['protected:' + path,await read('protected:' + path,'state')]])
      t.equal(savedFiles(new Map([[path,reason]]),staged,versions).get(path),reason)
    }
    await protectProject(db,root,versions,publish)
    t.equal(await read('protected:' + path,'state'),'storage full')
    const first = versions
    await save(first,batch([[path,'new owner']]))
    await protectProject(db,root,versions,publish)
    const mixed = batch([[path,'stale'],[other,'unrelated']])
    mixed.remove.add(path + '.old')
    mixed.add.set(root,true)
    mixed.drop.add(root + '/folder')
    const blocked = await save(first,mixed)
    t.equal(blocked.message.includes('unsaved'),true)
    t.equal(mixed.now.get(path).time,1)
    t.equal(mixed.put.size,1)
    t.equal(mixed.remove.size + mixed.add.size + mixed.drop.size,0)
    t.equal(await read(path),'new owner')
    t.equal(await read(other),'unrelated')
    // A pre-takeover build can write ordinary keys but cannot replace the protected copy.
    await done(db.transaction('files','readwrite').objectStore('files').put('late autosave',path))
    const saved = new Map([['protected:' + path,await read('protected:' + path,'state')]])
    const restored = savedFiles(new Map([[path,await read(path)],[path+'.old','late']]),saved,versions)
    t.equal(restored.get(path),'new owner')
    t.equal(restored.has(path+'.old'),false)
  } finally { db.close(); indexedDB.deleteDatabase(name) }
})

test('recovery never flushes pending changes or claims an in-flight save is clean', async function (t) {
  await fileStore.save()
  fileStore.changed()
  t.equal(fileStore.readyForRecovery(), false)
  const saving = fileStore.save()
  t.equal(fileStore.readyForRecovery(), false)
  await saving
})

test('Rounds offers recovery only on another tab’s working card', function (t) {
  const key = 'gocoder.rounds', before = localStorage.getItem(key)
  t.stub(projectBar, 'active', () => 'gocoder')
  const old = document.querySelector('#roundsDrawer')
  if (old) old.hidden = true
  t.after(() => {
    if (before === null) localStorage.removeItem(key)
    else localStorage.setItem(key, before)
    document.querySelector('#roundsDrawer').hidden = true
  })
  const other = {id:'other', goal:'Resume this', scope:'gocoder', started:Date.now(), state:'working', tab:'other', rev:1}
  localStorage.setItem(key, JSON.stringify([other, {...other,id:'done',state:'failed'}, {...other,id:'mine',tab:undefined}]))
  t.click('#roundsButton')
  const recovery = () => [...document.querySelectorAll('#roundsDrawer .rdCard button')].filter(b => /^(Resume|Take over) round$/.test(b.textContent))
  t.equal(recovery().length, 0, 'no takeover while this tab owns work')
  localStorage.setItem(key, JSON.stringify([other]))
  rounds.redraw()
  const buttons = recovery()
  t.equal(buttons.length, 1)
  t.match(buttons[0].closest('.rdCard').textContent, /in another tab/)
  t.match(buttons[0].closest('.rdCard').textContent, /Reload saved files/)
})

test('a round survives an older tab overwriting the legacy list', function (t) {
  const storage = {
    getItem(k) { return this[k] || null },
    setItem(k, v) { this[k] = v },
    removeItem(k) { delete this[k] },
  }
  const store = rounds.records(storage)
  const mine = { id: 'round-mine', goal: 'Mine', started: 1, state: 'working', tab: 'here', rev: 1 }
  t.equal(store.start(mine), null)
  const other = { id: 'round-other', goal: 'Theirs', started: 2, state: 'working', tab: 'another', rev: 4 }
  storage.setItem('gocoder.rounds', JSON.stringify([other]))
  const refreshed = rounds.records(storage)
  t.equal(refreshed.reconcile(), true)
  t.equal(refreshed.reconcile(), false, 'does not echo a storage event')
  const list = JSON.parse(storage.getItem('gocoder.rounds'))
  t.deepEqual([list.some(function (r) { return r.id === mine.id && r.state === 'working' }), list.find(function (r) { return r.id === 'round-other' }).rev], [true, 4])
})

test('the buttons of a review, and of a plan, can be reached in a low window', async function (t) {
  // The preview can still be hiding the editor while it restores a saved project.
  document.documentElement.classList.remove('restoring')
  const bar = await openReview(t, 'A long summary. '.repeat(20))
  bar.querySelector('textarea').value = 'A line of the message\n'.repeat(60)
  bar.querySelector('textarea').dispatchEvent(new Event('input'))
  const view = document.querySelector('#diffView')
  // Size the editor too, so a saved splitter position cannot put the console over the test view.
  const editor = document.querySelector('#second .CodeMirror')
  const height = editor.style.height
  t.after(() => { editor.style.height = height })
  editor.style.height = '260px'
  view.style.height = '260px'
  view.style.bottom = 'auto'
  // ResizeObserver may run later than a fixed timer in a background tab.
  const dimensions = () => 'view=' + view.clientHeight + 'px, bar=' + bar.offsetHeight +
    'px, maxHeight=' + bar.style.maxHeight + ', remaining=' + (view.clientHeight - 33 - bar.offsetHeight) +
    'px, visibility=' + document.visibilityState
  try {
    await t.until(() => view.clientHeight === 260 && parseFloat(bar.style.maxHeight) < view.clientHeight - 33, 3000)
  } catch (err) {
    throw new Error('Review bar did not resize: ' + dimensions() + ' (' + err.message + ')')
  }
  const at = function (e) { const box = e.getBoundingClientRect(); return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === e }
  bar.querySelectorAll('.rvButtons button').forEach(function (button) { t.ok(at(button), button.textContent + ' shows: ' + dimensions()) })
  t.ok(bar.offsetHeight < view.clientHeight - 33, 'and some of the changes: ' + dimensions())
  await gocoder.rounds.end()
  view.remove()
  await gocoder.rounds.start('A round with a long plan')
  await gocoder.rounds.plan({ files: ['a.js'], changes: 'One more thing that changes.\n'.repeat(80) })
  t.ok(at(document.querySelector('#planPanel .rvMain')), 'Approve plan shows without scrolling')
  const none = await gocoder.rounds.answer({ wait: 10 })
  t.deepEqual([none.answered, none.lookAgain], [false, 30])
  t.match(none.hint, /^Look again in 30 seconds\./)
})
