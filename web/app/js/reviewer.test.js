// Tests of web/app/js/reviewer.js: gocoder.self.jsTest() runs them in a preview of GoCoder. The second
// chat is its own client, here in the same page, and no test commits or runs GoCoder's tests.

test('a replaced checkout is retryable and cannot count as a pass', async t => {
  t.stub(window, 'checkoutSource', async () => ({}))
  t.stub(window, 'runBrowserChecks', async () => { throw previewChanged() })
  const result = await reviewer.runTests({ project: 'checkout', browser: true, go: false, only: null })
  t.ok(result.retry && !result.ok)
  t.match(result.problems[0], /replaced/)
})

test('an explicit Go request cannot replace failed or empty browser checks', async t => {
  let pages = 0, go = 0
  const plan = { project: 'checkout', browser: true, only: null, go: true }
  t.stub(window, 'checkoutSource', async () => ({}))
  t.stub(window, 'runBrowserChecks', async () => ({ ok: pages !== 1, passed: pages++, failed: [] }))
  t.stub(window, 'runLocalGoChecks', async () => { go++; return { ok: true, tests: [{ result: 'pass' }] } })
  const passed = { page: { ok: true, passed: 100 }, selection: 'null' }
  t.ok(!(await reviewer.runTests(plan, passed)).ok)
  t.ok(!(await reviewer.runTests(plan, passed)).ok)
  const both = await reviewer.runTests(plan, passed)
  t.deepEqual([both.ok, both.page, both.go, go], [true, 2, 1, 3])
  const browser = await reviewer.runTests({ ...plan, go: false })
  t.deepEqual([browser.ok, browser.page, browser.go, go], [true, 3, 0, 3])
})

// openRound shows a review of a change to file, whose plan the person approved, with the reviewer on.
async function openRound(t, file, more) {
  const o = Object.assign({ files: [file], line: 'b', commits: [], version: 'v1', tests: { ok: true, page: 3, go: 4, skipped: 1, problems: [] }, ran: 0 }, more)
  t.stub(rounds.after, 'chime', function () {})
  t.stub(rounds.after, 'useNewBuild', async function () {})
  t.stub(window, 'checkCommit', async function () { return true })
  t.stub(window, 'selfFiles', o.selfFiles || function () { return {} }) // this page may have no copy of GoCoder
  t.stub(gocoder.self, 'diff', async function () {
    return { ok: true, error: null, files: [{ file: file, status: 'changed', added: 1, removed: 1 }], diff: '--- a/' + file + '\n+++ b/' + file + '\n@@ -1 +1 @@\n-a\n+' + o.line + '\n', version: o.version, truncated: false, rules: o.rules || [] }
  })
  t.stub(gocoder.self, 'commit', async function (options) { o.commits.push(options.message); return { ok: true, error: null, commit: 'abc1234', url: 'https://example.com/' } })
  t.stub(reviewer, 'version', async function () { return o.version })
  if (!o.ahead) t.stub(reviewer, 'prepare', function () {}) // a test counts the runs
  t.stub(reviewer, 'runTests', async function (plan) { o.ran++; o.plan = plan; if (o.during) await o.during(); return o.tests })
  t.after(function () {
    reviewer.turnOff()
    delete window.review
    document.querySelector('.rvBar[hidden]')?.remove()
    const view = document.querySelector('#diffView')
    if (view) view.remove()
    return gocoder.rounds.end()
  })
  const name = 'jstest-review-' + Math.random()
  reviewer.turnOn(name)
  o.code = /#([0-9a-f]{32})\n/.exec(reviewer.text())[1]
  o.name = name
  o.notifications = []
  reviewer.client(o.code, name, id => o.notifications.push(id))
  await gocoder.rounds.start('A round of a test')
  await gocoder.rounds.plan({ files: o.files, changes: 'Change a.', ...o.series })
  press(document.querySelector('#planPanel .rvMain'))
  if (o.beforeReview) await o.beforeReview()
  const shown = await gocoder.rounds.review({ message: 'The message', summary: 'A summary.', forPerson: o.forPerson })
  if (!o.blocked) t.ok(shown.ok, JSON.stringify(shown.error))
  o.shown = shown
  return o
}

test('clipboard-free pairing seals only after confirmation, to one reviewer, once', async function (t) {
  const developer = 'developer-1', other = 'reviewer-2'
  const context = JSON.stringify(['GoCoder v1', developer, other])
  let state = null, allow, cancel, time = 0, joined = 0, started = 0
  const doc = {URL:'https://test.gocoder.io/app/reviewer', defaultView:{}}
  doc.defaultView.top = doc.defaultView
  doc.defaultView.document = doc
  const tools = reviewerPairTools(doc, () => true, code => { joined++; return code === state.code }, () => time)
  const offer = () => tools.find(x => x.name === 'review_pair_offer').execute({context})
  const accept = box => tools.find(x => x.name === 'review_pair_accept').execute({box})
  const seal = reviewer.makeChatHandoff({current:()=>state, now:()=>time,
    begin(code) { started++; return state = {code} },
    confirm(p, yes, no) { allow = yes; cancel = no; return document.createElement('dialog') }})
  t.after(() => seal.cancel())
  const request = {developer, reviewer:other, publicKey:(await offer()).publicKey}
  t.ok(!(await seal({...request, reviewer:developer})).ok)
  t.ok(!(await seal({...request, publicKey:'!'.repeat(392)})).ok)
  const first = await seal(request)
  t.ok(first.pending && first.ticket && first.fingerprint)
  t.ok(!(await seal(request)).ok)
  t.ok(!(await seal({ticket:'other'})).ok)
  t.ok((await seal({ticket:first.ticket})).pending)
  cancel()
  allow()
  t.ok(!(await seal({ticket:first.ticket})).ok)
  const stale = await seal(request)
  allow()
  time += 120000
  t.ok(!(await seal({ticket:stale.ticket})).ok)
  t.equal(started, 0)
  request.publicKey = (await offer()).publicKey
  const next = await seal(request)
  allow()
  const [a,b] = await Promise.all([seal({ticket:next.ticket}), seal({ticket:next.ticket})])
  t.ok(a.ok && a.box && !b.ok)
  t.ok(!JSON.stringify(a).includes(state.code))
  t.ok((await accept(a.box)).ok)
  t.ok(!(await accept(a.box)).ok)
  t.ok(!(await seal(request)).ok)
  t.equal(joined, 1)
  t.equal(started, 1)
})

test('clipboard-free pairing preserves an existing connection and rejects a mismatched chat', async function (t) {
  let state, allow, joined = false
  const doc = {URL:'https://test.gocoder.io/app/reviewer', defaultView:{}}
  doc.defaultView.top = doc.defaultView
  doc.defaultView.document = doc
  const tools = reviewerPairTools(doc, () => true, () => { joined = true; return true })
  const key = (await tools[0].execute({context:JSON.stringify(['GoCoder v1','dev','right'])})).publicKey
  const request = {developer:'dev', reviewer:'wrong', publicKey:key}
  const seal = reviewer.makeChatHandoff({current:()=>state, begin(code) { return state = {code} },
    confirm(p, yes) { allow = yes }})
  t.after(() => seal.cancel())
  const first = await seal(request)
  state = {code:'local'}
  allow()
  t.ok(!(await seal({ticket:first.ticket})).ok)
  t.equal(state.code, 'local')
  t.ok(!(await seal(request)).ok)
  state = null
  const second = await seal(request)
  allow()
  const result = await seal({ticket:second.ticket})
  t.ok(result.ok)
  t.ok(!(await tools[1].execute({box:result.box})).ok)
  t.ok(!joined)
  let tool
  registerGoCoderTools({registerTool(entry) { if (entry.name === 'review_pair_seal') tool = entry }})
  t.ok(tool)
  t.ok(!(await tool.execute(request)).ok, 'embedded test frame cannot request real pairing')
})

test('reviewer heartbeat distinguishes queue checks from contact and never approves', async function (t) {
  const o = await openRound(t, 'a.js')
  t.equal(reviewer.info().status, 'Disconnected')
  await window.review.say('Here')
  t.equal(reviewer.info().checkedAt, null)
  t.equal(reviewer.info().status, 'Idle')
  const first = await window.review.status()
  const checked = reviewer.info().checkedAt
  t.ok(checked > 0)
  t.equal(reviewer.info().status, 'Reviewing')
  const round = first.round
  const at = round.shownAt
  let now = at + 59999
  t.stub(Date, 'now', () => now)
  t.equal(reviewer.unreceived(round), false)
  now++
  t.equal(reviewer.unreceived(round), true)
  t.equal(reviewer.unreceived({ ...round, forPerson: true }), false)
  t.equal(reviewer.unreceived({ ...round, acknowledgedAt: now }), false)
  t.equal(reviewer.unreceived({ ...round, state: 'committed' }), false)
  t.match(reviewer.text(), /schedule a recurring check/)
  t.equal(o.commits.length, 0)
})

function reviewerTicks(t) {
  const ticks = [], interval = window.setInterval
  t.stub(window, 'setInterval', function (fn, ms, ...args) {
    if (ms === 1000) ticks.push(fn)
    return interval.call(window, fn, ms, ...args)
  })
  return () => ticks.slice().forEach(tick => tick())
}

test('diagnostic waits require a separate, single-use reply and yield to reviews', async function (t) {
  const o = await openRound(t, 'a.js')
  const tools = reviewerTools(() => window.review)
  const call = (name, input) => tools.find(tool => tool.name === 'review_' + name).execute(input)
  const live = await call('wait', { diagnostic: true, timeout: 0 })
  t.ok(live.ready && !live.challenge)
  t.stub(rounds, 'currentRound', () => null)
  const s = await call('wait', { diagnostic: true, timeout: 2000 })
  t.ok(s.challenge && !s.ready && !s.round && s.receivedAt >= s.sentAt)
  t.ok(!(await call('probe_reply', { challenge: 'wrong' })).ok)
  const reply = await call('probe_reply', { challenge: s.challenge })
  t.ok(reply.ok && reply.elapsed === reply.repliedAt - s.sentAt)
  t.ok(!(await call('probe_reply', { challenge: s.challenge })).ok)
  t.equal(o.commits.length, 0)
})

test('late reviewer pickup clears the receipt warning in the banner and Steps', async function (t) {
  const refresh = reviewerTicks(t)
  await openRound(t, 'a.js')
  t.after(clearNotices)
  const now = rounds.currentRound().shownAt + 61000
  t.stub(Date, 'now', () => now)
  const banner = () => document.querySelector('#roundStrip').textContent
  refresh()
  t.match(banner(), /No receipt/)
  await window.review.status()
  t.match(banner(), /Starting review/)
  const live = document.querySelector('#agentActivity .aaReviewer')
  t.ok(!live.hidden && !/No receipt/.test(live.textContent))
  await window.review.diff('a.js')
  refresh()
  t.match(live.textContent, /Reading changes/)
  t.match(document.querySelector('.rvSecond .rvHead').textContent, /Review in progress/)
  t.ok(!rounds.currentRound().acknowledgedAt, 'activity does not fabricate a receipt')
})

test('browser-only review_wait recovers missed delivery and persists an idempotent receipt', async function (t) {
  const refresh = reviewerTicks(t)
  const o = await openRound(t, 'a.js')
  await t.until(() => o.notifications.length === 1)
  // This client joined after the broadcast. Only the stored queue can deliver it.
  reviewer.client(o.code, o.name)
  const tools = reviewerTools(() => window.review)
  const call = (name, input) => tools.find(tool => tool.name === 'review_' + name).execute(input)
  const first = await call('wait', { timeout: 0 })
  t.ok(first.ready && first.event === 'review_ready')
  const receipt = { round: first.round.id, shownAt: first.round.shownAt }
  t.equal((await call('ack', { round: receipt.round })).error.kind, 'input')
  const ack = await call('ack', receipt)
  t.ok(ack.ok && ack.acknowledgedAt)
  t.deepEqual(await call('ack', receipt), ack)
  const heading = () => document.querySelector('.rvSecond .rvHead').textContent
  await window.review.diff('a.js')
  let now = reviewer.info().heard + 5 * 60000 - 1
  t.stub(Date, 'now', () => now)
  refresh()
  t.match(heading(), /Review in progress/)
  now++
  refresh()
  t.match(heading(), /Picked up.*No recent review activity.*Check the reviewer chat/)
  await window.review.diff('a.js')
  refresh()
  t.match(heading(), /Review in progress/)
  t.equal((await gocoder.rounds.status()).round.acknowledgedAt, ack.acknowledgedAt)
  reviewer.client(o.code, o.name)
  const resumed = await call('wait', { timeout: 1000 })
  t.ok(resumed.ready)
  t.equal(resumed.round.acknowledgedAt, ack.acknowledgedAt)
  await gocoder.rounds.review({ message: 'Revised' })
  t.equal((await call('ack', receipt)).error.kind, 'changed')
  const next = await call('wait')
  t.ok(next.round.shownAt > receipt.shownAt && !next.round.acknowledgedAt)
  t.equal(o.commits.length, 0)
})

async function checkLateNotices(t, o, r, receivedAt) {
  await reviewer.notifyReady(r.id)
  await reviewer.notifyReady('other-round')
  await t.until(() => o.notifications.includes('other-round'), 1000)
  t.equal(window.review.delivery(r.id, r.shownAt), receivedAt)
  t.equal(window.review.delivery(r.id, r.shownAt - 1), null)
}

test('overlapping waits share only matching receipts and retries recheck', async function (t) {
  const pending = []
  let count = 0
  const connect = () => ({ wait: () => new Promise(resolve => pending.push(resolve)),
    ack: async () => ({ ok: true, acknowledgedAt: ++count }) })
  let current = connect()
  const tool = reviewerTools(() => current).find(t => t.name === 'review_wait')
  const pick = (includeDiff = true) => tool.execute({ acknowledge: true, includeDiff })
  function finish(p, shownAt = 1) {
    pending.shift()({ ok: true, ready: true, round: { id: 'r', shownAt } })
    return p.then(a => a.round?.acknowledgedAt)
  }
  const a = pick(), b = pick()
  t.equal(await finish(a), 1)
  const retry = pick(), revised = pick(), plain = pick(false)
  t.equal(await finish(b), 1)
  t.equal(await finish(retry), 2)
  t.equal(await finish(revised, 2), 3)
  t.equal(await finish(plain), 4)
  const stale = pick()
  current = connect()
  await finish(stale)
  t.equal((await stale).ok, false)
  t.equal(count, 4)
  let release
  const started = new Promise(resolve => {
    current.ack = () => new Promise(done => { release = done; resolve() })
  })
  const first = pick(), second = pick()
  const both = Promise.all([finish(first), finish(second)])
  await started
  current = connect()
  release({ ok: true, acknowledgedAt: 5, changes: ['old'] })
  await both
  for (const result of await Promise.all([first, second])) {
    t.equal(result.ok, false)
    t.equal(result.changes, undefined)
  }
})

test('idle reviewer checks delivery without acknowledging or deciding', async function (t) {
  const o = await openRound(t, 'a.js')
  const r = (await gocoder.rounds.status()).round
  await t.until(() => window.review.delivery(r.id, r.shownAt), 3000, 'signed idle delivery')
  const receipt = window.review.delivery(r.id, r.shownAt)
  t.ok(receipt >= r.shownAt)
  await checkLateNotices(t, o, r, receipt)
  t.ok(!(await gocoder.rounds.status()).round.acknowledgedAt)
  const got = await window.review.wait({ timeout: 0 })
  t.equal(got.receivedAt, receipt)
  t.ok(!got.round.acknowledgedAt && !o.commits.length)
  const wait = reviewerTools(() => window.review).find(tool => tool.name === 'review_wait')
  const pick = () => wait.execute({ timeout: 0, acknowledge: true, includeDiff: true })
  const picked = await pick()
  t.ok(picked.ready && picked.round.id === r.id && picked.round.shownAt === r.shownAt)
  t.equal(picked.receivedAt, receipt)
  t.equal(picked.changes.version, o.version)
  t.match(picked.changes.diff, /\+b/)
  const at = picked.round.acknowledgedAt
  t.ok(at >= receipt)
  t.equal((await pick()).round.acknowledgedAt, at)
  const current = (await gocoder.rounds.status()).round
  t.equal(current.acknowledgedAt, at)
  t.equal(current.state, 'review')
  t.equal(o.commits.length, 0)
})

test('automatic correction waits leave presence and receipt to the reviewer', async function (t) {
  const o = await openRound(t, 'a.js')
  await window.review.diff()
  t.ok((await window.review.sendBack('Please correct the line.')).ok)
  const presence = () => {
    const { heard, checkedAt, next } = reviewer.info()
    return [heard, checkedAt, next]
  }
  const before = presence()
  const poll = () => window.review.wait({ timeout: 0 }, () => true)
  t.ok((await poll()).timedOut)
  t.deepEqual(presence(), before)
  o.version = 'v2'
  o.line = 'corrected'
  await gocoder.rounds.review({ message: 'Fixed', browserOnly: true })
  const r = (await gocoder.rounds.status()).round
  await t.until(() => window.review.delivery(r.id, r.shownAt), 3000, 'passive correction delivery')
  t.ok((await poll()).ready)
  t.deepEqual(presence(), before)
  t.ok(!(await gocoder.rounds.status()).round.acknowledgedAt)
  const wait = reviewerTools(() => window.review).find(tool => tool.name === 'review_wait')
  const got = await wait.execute({ timeout: 0, acknowledge: true })
  t.ok(got.round.acknowledgedAt >= r.shownAt)
})

test('browser-only review_wait receives a live resubmission without host messaging', async function (t) {
  const o = await openRound(t, 'a.js')
  const first = await window.review.status()
  t.ok((await window.review.sendBack('Please correct this line.')).ok)
  const idle = await window.review.wait({ timeout: 0 })
  t.ok(idle.ok && idle.timedOut && !idle.ready)
  const wait = reviewerTools(() => window.review).find(tool => tool.name === 'review_wait')
  const checked = reviewer.info().checkedAt
  const waiting = wait.execute({ timeout: 5000, acknowledge: true, includeDiff: true })
  const overlap = wait.execute({ timeout: 13000, acknowledge: true, includeDiff: true })
  await t.until(() => reviewer.info().checkedAt > checked && reviewer.listening(), 3000, 'listener checks the empty queue')
  o.version = 'v2'
  o.line = 'corrected'
  const again = await gocoder.rounds.review({ message: 'Fixed', browserOnly: true })
  t.ok(again.reviewer.posted && !again.reviewer.wakeRequested)
  const [got, other] = await Promise.all([waiting, overlap])
  t.ok(got.ready && got.round.id === again.id && got.round.shownAt > first.round.shownAt)
  t.equal(other.round.shownAt, got.round.shownAt)
  t.equal(other.round.acknowledgedAt, got.round.acknowledgedAt)
  t.ok(got.receivedAt >= got.round.shownAt)
  await checkLateNotices(t, o, got.round, got.receivedAt)
  t.equal(got.changes.version, o.version)
  t.match(got.changes.diff, /\+corrected/)
  t.ok(got.round.acknowledgedAt >= got.round.shownAt)
  t.equal((await gocoder.rounds.status()).round.acknowledgedAt, got.round.acknowledgedAt)
  t.ok((await window.review.status()).ready)
  t.equal(o.commits.length, 0)
})

test('bundled pickup requires every chunk of a long diff before approval', async function (t) {
  const o = await openRound(t, 'a.js', { line: 'x'.repeat(21000) })
  t.after(clearNotices)
  const wait = reviewerTools(() => window.review).find(tool => tool.name === 'review_wait')
  const pickup = await wait.execute({ acknowledge: true, includeDiff: true })
  t.ok(pickup.ready && pickup.round.acknowledgedAt)
  t.equal(pickup.changes.files[0].file, 'a.js')
  t.equal(pickup.changes.diff.length, pickup.changes.next)
  const approve = () => window.review.approve('Checked the complete change.', rounds.currentRound()?.goal)
  t.equal((await approve()).error.kind, 'unread')
  t.match(reviewer.details(rounds.currentRound()), /read the remaining diff before answering/)
  const first = await window.review.diff('a.js')
  t.ok(first.next > 0 && first.next < first.length)
  t.equal((await approve()).error.kind, 'unread')
  t.equal(o.commits.length, 0)
  const last = await window.review.diff('a.js', first.next)
  t.equal(first.diff.length + last.diff.length, first.length)
  t.ok((await approve()).ok)
  t.equal(o.commits.length, 1)
})

test('continue a bundled review without per-file requests or credit for gaps', async function (t) {
  const o = await openRound(t, 'a.js', { line: 'x'.repeat(24000) })
  t.after(clearNotices)
  const wait = reviewerTools(() => window.review).find(tool => tool.name === 'review_wait')
  const {changes} = await wait.execute({ acknowledge:true, includeDiff:true })
  const approve = () => window.review.approve('Read both parts.', rounds.currentRound()?.goal)
  await window.review.diff(undefined, changes.next + 1)
  t.equal((await approve()).error.kind, 'unread')
  await window.review.diff('a.js', changes.next)
  t.equal((await approve()).error.kind, 'unread')
  const rest = await window.review.diff(undefined, changes.next)
  t.equal(changes.diff.length + rest.diff.length, changes.length)
  t.ok((await approve()).ok)
  t.equal(o.commits.length, 1)
})

test('review pickup includes only current evidence and never decides', async function (t) {
  t.stub(window, 'localGoTests', async () => ({}))
  const o = await openRound(t, 'a.js')
  const wait = reviewerTools(() => window.review).find(tool => tool.name === 'review_wait')
  const pick = () => wait.execute({ acknowledge: true })
  const first = await pick()
  t.ok(first.ready && first.round.acknowledgedAt && !first.tests)
  t.match(first.round.note, /review_approve to commit without another prompt/)
  t.match(first.changes.diff, /\+b/)
  t.equal(first.changes.version, o.version)
  t.ok((await window.review.test()).tests.ok)
  const next = await pick()
  t.ok(next.tests.ok)
  t.equal(o.ran, 1)
  o.version = 'v2'
  o.line = 'changed'
  const edited = await pick()
  t.ok(!edited.tests)
  t.match(edited.changes.diff, /\+changed/)
  t.ok(!(await wait.execute({ acknowledge: true, includeDiff: false })).changes)
  t.ok((await window.review.sendBack('Please correct the changed line.')).ok)
  t.equal(o.commits.length, 0)
})

test('review_wait records receipt only for an explicit request and rejects stale delivery', async function (t) {
  let result = { ok: true, timedOut: true }, calls = 0
  const client = { wait: async () => result, ack: async (id, shownAt) => {
    calls++
    t.equal(id, 'example')
    t.equal(shownAt, 42)
    return { ok: false, error: { kind: 'changed' } }
  } }
  const wait = reviewerTools(() => client).find(tool => tool.name === 'review_wait')
  const options = { acknowledge: true, includeDiff: true }
  t.ok((await wait.execute(options)).timedOut)
  t.ok((await wait.execute(options)).timedOut)
  t.equal(calls, 0, 'renewing an empty wait never acknowledges a review')
  result = { ok: true, ready: true, round: { id: 'example', shownAt: 42 } }
  t.ok((await wait.execute()).ready)
  t.equal(calls, 0)
  t.equal((await wait.execute({ acknowledge: true, includeDiff: true })).error.kind, 'changed')
  t.equal(calls, 1)
})

test('WebMCP prompts advance listening and requests one fallback per unreceived submission', async t => {
  const tools = {}
  registerGoCoderTools({ registerTool(entry) { tools[entry.name] = entry } })
  const call = name => tools[name].execute({ wait: 0 })
  const r = { id: 'r', state: 'review', shownAt: 1000 }
  let now = 1000, on = true
  t.stub(Date, 'now', () => now)
  t.stub(rounds, 'currentRound', () => r)
  t.stub(reviewer, 'info', () => ({ on, status: 'Watching', checkedAt: 999 }))
  t.stub(gocoder.rounds, 'test', async () => ({ running: true, hint: 'poll' }))
  t.stub(gocoder.rounds, 'review', async () => ({ ok: true, reviewer: { round: r.id, shownAt: r.shownAt, posted: true, wakeRequested: true } }))
  let waited
  t.stub(gocoder.rounds, 'answer', async ({ wait }) => { waited = wait; return { id: r.id, answered: false } })
  const running = await call('test_round')
  t.equal(running.hint, 'poll')
  t.ok(running.reviewer.recentCheck && !running.reviewer.listening)
  r.sentBackAt = now
  t.ok(!(await call('test_round')).reviewer.recentCheck)
  t.equal((await call('review_round')).reviewer.wakeRequested, false)
  now += 5701
  await tools.round_answer.execute({})
  t.equal(waited, 300)
  await call('round_answer')
  t.equal(waited, 0)
  now += 300
  t.ok((await call('round_answer')).reviewer.wakeRequested)
  t.ok(!(await call('round_answer')).reviewer.wakeRequested)
  r.shownAt = now
  t.ok(!(await call('round_answer')).reviewer, 'old submission ignored')
  await call('review_round')
  r.acknowledgedAt = now + 425
  now += 2000
  const receipt = await call('round_answer')
  t.equal(receipt.reviewer.pickupMs, 425)
  t.ok(!receipt.reviewer.wakeRequested && !receipt.answered)
  on = false
  t.ok(!(await call('test_round')).reviewer)
  t.ok(!(await call('round_answer')).reviewer)
})

test('review details update in place, distinguish pickup from inactivity and redact errors', async t => {
  const refresh = reviewerTicks(t)
  await openRound(t, 'a.js')
  const bar = document.querySelector('#roundStrip span')
  bar.click()
  const detail = document.querySelector('#roundStripMore')
  t.match(detail.textContent, /Waiting for pickup/)
  const wait = reviewerTools(() => window.review).find(tool => tool.name === 'review_wait')
  const receipt = await wait.execute({ acknowledge: true, timeout: 0 })
  t.ok(receipt.round.acknowledgedAt)
  t.stub(gocoder.projects, 'read', async () => ({ ok: false, error: { kind: 'missing', message: 'secret fixture' } }))
  await window.review.read('a.js')
  refresh()
  t.match(detail.textContent, /Receipt confirmed/)
  t.match(detail.textContent, /Error · read · item missing/)
  t.ok(!detail.textContent.includes('secret fixture'))
  document.querySelector('.rvSecond')?.remove()
  const now = Date.now()
  t.stub(Date, 'now', () => now + 31000)
  refresh()
  t.match(detail.textContent, /Potentially stalled/)
  t.match(detail.textContent, /Last reviewer contact/)
  bar.click()
  t.ok(!detail.isConnected)
})

test('review pickup thresholds include the upper limit and stop at receipt', t => {
  t.deepEqual([999, 1000, 6000, 6001, 20000, 20001, 30000, 30001].map(reviewer.pickupRating),
    ['Excellent', 'Acceptable', 'Acceptable', 'Slow', 'Slow', 'Very slow', 'Very slow', 'Potentially stalled'])
})

test('review_ready reaches the client and requests an independent host wake', async function (t) {
  const o = await openRound(t, 'a.js')
  const request = o.shown.reviewer
  t.ok(request.wakeRequested && request.posted)
  t.equal(request.event, 'review_ready')
  t.equal(request.round, o.shown.id)
  t.ok(!JSON.stringify(request).includes(o.code))
  await t.until(() => o.notifications.length, 1000, 'ready notification arrives')
  t.ok(!(await window.review.status()).round.acknowledgedAt, 'a background notification is not pickup')
  t.deepEqual(o.notifications, [o.shown.id])
  t.equal(o.commits.length, 0)
  t.equal((await window.review.status()).round.id, o.shown.id)
})

test('WebMCP reviewer requires pairing and a current review before committing', async function (t) {
  const o = await openRound(t, 'a.js')
  let paired = false
  const tools = reviewerTools(() => paired ? window.review : null)
  const call = (name, input) => tools.find(tool => tool.name === 'review_' + name).execute(input)
  t.equal((await call('status')).error.kind, 'pairing')
  paired = true
  const status = await call('status')
  t.ok(status.ready)
  const round = status.round.id
  const note = 'The change matches the approved plan.'
  const confirmedGoal = status.round.goal
  t.equal((await call('approve', { round, note })).error.kind, 'input')
  t.equal((await call('approve', { confirmedGoal, round: 'stale', note })).error.kind, 'changed')
  t.equal((await call('approve', { confirmedGoal, round, note: ' ' })).error.kind, 'input')
  t.equal((await call('approve', { confirmedGoal, round, note })).error.kind, 'changed')
  t.equal(o.commits.length, 0)
  t.match((await call('diff')).diff, /\+b/)
  t.equal((await call('sign_off', { confirmedGoal, round, shownAt: status.round.shownAt, note })).error.kind, 'person')
  t.equal(o.commits.length, 0)
  const result = await call('approve', { confirmedGoal, round, note })
  t.ok(result.ok, JSON.stringify(result))
  t.equal(o.commits.length, 1)
  t.ok(o.ran > 0)
  t.deepEqual(reviewer.ruleFiles(['web/app/reviewer.html'], {}, {}), ['web/app/reviewer.html'])
})

test('an approved list tests, reviews and commits each item separately and never replays a start', async function (t) {
  const api = gocoder.rounds
  let ref = 'test'
  t.stub(projectBar,'active',() => 'gocoder')
  t.stub(window,'checkoutIdentity', name => ({name,host:'github.com',repo:'gocoderio/gocoder',ref}))
  const series = {listGoal:'Two changes',tests:'Check first',following:[{goal:'Second',files:['a.js'],changes:'Edit again',tests:'Check second',issue:24}]}
  const o = await openRound(t,'a.js',{series})
  const first = rounds.currentRound().id
  const approve = async () => {
    await window.review.status()
    await window.review.diff()
    return window.review.approve('Checked the current item.',rounds.currentRound().goal)
  }
  t.equal((await window.review.status()).round.list.position,1)
  t.ok(!(await api.next(first)).ok)
  await window.review.diff()
  t.ok((await window.review.sendBack('Please fix the first change.')).ok)
  t.ok(!(await api.next(first)).ok)
  o.version = 'fixed'
  t.ok((await api.review({message:'Fixed first'})).ok)
  const firstApproval = await approve()
  t.ok(firstApproval.ok, JSON.stringify(firstApproval))
  t.equal(o.commits.length,1)
  ref = 'main'
  t.ok(!(await api.next(first)).ok)
  ref = 'test'
  const again = rounds.api()
  const latest = {number:24,title:'Second',body:'Original',state:'closed'}
  t.stub(window,'fetch',async () => new Response(JSON.stringify(latest)))
  t.equal((await again.next(first)).error.kind,'issue')
  latest.state = 'open'
  const results = await Promise.all([again.next(first),again.next(first)])
  t.equal(results.filter(r => r.ok).length,1)
  const second = rounds.currentRound()
  t.ok(second.id !== first && second.plan.state === 'approved' && !second.reviews)
  t.equal(second.goal,'Second')
  t.ok(!document.querySelector('#planPanel'))
  t.equal(second.issue.number,24)
  latest.body = 'Changed'
  t.equal((await api.review({message:'Second change'})).error.kind,'issue')
  latest.body = 'Original'
  const ran = o.ran
  o.version = 'second'
  o.tests = {ok:false,page:1,problems:['broken']}
  t.ok((await api.review({message:'Second change'})).ok)
  t.equal((await window.review.status()).round.list.position,2)
  t.equal((await approve()).error.kind,'tests')
  t.equal(o.commits.length,1)
  o.version = 'corrected'
  o.tests = {ok:true,page:3,go:0,problems:[]}
  const secondApproval = await approve()
  t.ok(secondApproval.ok, JSON.stringify(secondApproval))
  t.ok(o.ran >= ran+2)
  t.equal(o.commits.length,2)
  t.match(o.commits[0],/^Fixed first/)
  t.match(o.commits[1],/^Second change/)
  t.ok(!(await api.next(first)).ok && !(await api.next(second.id)).ok)
})

test('a second chat reads a round, and its approval commits once the tests pass, with its note', async function (t) {
  const o = await openRound(t, 'a.js')
  t.ok(document.querySelector('.rvBar').hidden && !document.querySelector('#diffView'))
  const status = await window.review.wait(1000)
  t.ok(status.ready, JSON.stringify(status))
  t.equal(status.round.plan.changes, 'Change a.')
  t.equal((await window.review.approve('It looks right to me.', rounds.currentRound()?.goal)).error.kind, 'changed', 'before it read anything')
  const diff = await window.review.diff()
  t.match(diff.diff, /\+b/)
  t.equal((await window.review.approve('ok', rounds.currentRound()?.goal)).error.kind, 'input', 'without a note')
  t.equal((await window.review.approve('Checked the plan.')).error.kind, 'objective')
  t.equal((await window.review.approve('Checked the plan.', 'Unrelated goal')).error.kind, 'objective')
  const answer = gocoder.rounds.answer({ wait: 5000 })
  const done = await window.review.approve('It does what the plan says.', rounds.currentRound()?.goal)
  t.ok(done.ok, JSON.stringify(done))
  t.equal(o.commits.length, 1)
  t.match(o.commits[0], /^The message\n\nApproved by a second chat that reviewed it: It does what the plan says\./)
  const heard = await answer
  t.deepEqual([heard.answer, heard.by, heard.commit], ['approved', 'reviewer', 'abc1234'])
  t.equal(document.querySelector('#roundNotices.aaCommit .rnWords').textContent,
    '✓ Round ' + document.querySelector('#roundsButton').textContent.match(/\d+/)[0] + ' committed · abc1234')
  const last = (await window.review.status()).round
  t.deepEqual([last.state, last.reviews.length], ['committed', 1])
})

test('the reviewer page starts with and without .html, as the deployed site leaves it out', function (t) {
  const at = ['/app/reviewer.html', '/app/reviewer', '/preview/app/reviewer.html', '/app/', '/app/reviewer/x', '/app/reviewerxhtml', '/app/myreviewer']
  t.deepEqual(at.map(reviewerPage), [true, true, true, false, false, false, false])
})

test('while a second chat reviews, no wait of either chat holds the browser', async function (t) {
  await openRound(t, 'a.js')
  t.stub(rounds.after, 'longest', 50)
  let from = Date.now()
  const cut = await gocoder.rounds.answer({ wait: 20000 })
  t.ok(Date.now() - from < 3000, 'the wait is cut short')
  t.equal(cut.answered, false)
  t.match(cut.hint, /cut short, as a second chat reviews.*outside the browser/)
  t.ok(!/cut short/.test((await gocoder.rounds.answer({ wait: 10 })).hint), 'a short look is not')
  await window.review.sendBack('The b should be a c.')
  const schedule = window.setTimeout
  let elapsed = 0
  t.stub(Date, 'now', () => from + elapsed)
  t.stub(window, 'setTimeout', function (fn, ms, ...args) {
    if (fn.name !== 'resume') return schedule.call(window, fn, ms, ...args)
    elapsed += ms
    queueMicrotask(fn)
  })
  const idle = await window.review.wait(25000)
  t.ok(idle.timedOut && !idle.ready)
  t.equal(elapsed, 3000, 'legacy polling is capped in simulated time')
  t.match(reviewer.text(), /review_ack/)
  t.ok(!/Claude|Codex/.test(reviewer.text()))
})

test('the person sees how far the tests are', async function (t) {
  let go = null
  const o = await openRound(t, 'a.js', { during: function () { return new Promise(function (resolve) { go = resolve }) } })
  const before = testsNow
  t.after(function () { testsNow = before })
  await window.review.diff()
  const run = window.review.test()
  await t.until(function () { return go }, 3000, 'the tests start')
  const round = rounds.currentRound()
  testsNow = null
  t.match(reviewer.words(round), /^Waiting for test results\. The tests run\. \d+ s so far\.$/)
  testsNow = { what: 'page', done: 120, total: 213 }
  t.match(reviewer.words(round), /The tests run: 120 of 213 page tests are done\./)
  testsNow = { what: 'Go' }
  t.match(reviewer.words(round), /now the Go tests run/)
  go()
  await run
  t.match(reviewer.words(round), /^Evaluating test results\. \d+ s so far\.$/)
})

test('a second chat sends a round back with what is wrong, and after 3 times the person decides', async function (t) {
  const o = await openRound(t, 'a.js')
  for (let i = 0; i < 3; i++) {
    const answer = gocoder.rounds.answer({ wait: 5000 })
    t.ok((await window.review.sendBack('The b should be a c.')).ok, 'sent back')
    const heard = await answer
    t.deepEqual([heard.answer, heard.by, heard.feedback], ['changes', 'reviewer', 'The b should be a c.'])
    await gocoder.rounds.review({ message: 'Again' })
  }
  const status = await window.review.status()
  t.ok(status.ready && status.round.requiresHumanCommit)
  t.match(status.round.note, /Only the person can commit/)
  await window.review.diff()
  t.equal((await window.review.approve('Checked the corrected version.', rounds.currentRound()?.goal)).answer, 'reviewed')
  t.equal(o.commits.length, 0)
})

test('nothing is committed when a test fails, or the changes are not those that were read', async function (t) {
  const o = await openRound(t, 'a.js', { tests: { ok: false, page: 2, go: 4, skipped: 0, problems: ['page tests: x: broken'] } })
  await window.review.diff()
  const failed = await window.review.approve('It does what the plan says.', rounds.currentRound()?.goal)
  t.equal(failed.error.kind, 'tests')
  t.match(failed.error.message, /broken/)
  t.equal((await gocoder.rounds.status()).round.state, 'review', 'it still waits')
  o.version = 'v2'
  t.equal((await window.review.approve('It does what the plan says.', rounds.currentRound()?.goal)).error.kind, 'changed')
  o.tests = { ok: true, page: 3, go: 4, skipped: 0, problems: [] }
  await window.review.diff()
  o.during = async function () { o.version = 'v3' }
  t.ok(!(await window.review.approve('It does what the plan says.', rounds.currentRound()?.goal)).ok, 'they changed while the tests ran')
  t.equal(o.commits.length, 0)
})

test('the person decides on the rules of approval, on files outside the plan, and on a round that they keep', async function (t) {
  const round = { state: 'review', branch: 'test', plan: { state: 'approved', files: ['a.js', 'web/app/js/rounds.js', 'commit/page.html'] } }
  const diff = function (file, rules) { return { files: [{ file: file }], diff: '--- a/' + file + '\n+++ b/' + file + '\n+x\n', truncated: false, rules: rules } }
  const why = function (change, d) { return reviewer.whyNot(Object.assign({}, round, change), d || diff('a.js')) }
  t.equal(why({}), '')
  t.match(why({}, diff('web/app/js/rounds.js', ['web/app/js/rounds.js'])), /rules of approval/)
  t.equal(why({}, diff('web/app/js/rounds.js', [])), '', 'a change to another part of the file')
  t.match(why({}, diff('web/app/js/rounds.js')), /rules of approval/, 'a diff that does not say it')
  t.match(why({}, diff('commit/page.html')), /rules of approval/)
  t.match(why({}, diff('b.js')), /not in the plan/)
  t.match(why({ branch: 'main' }), /branch test/)
  const other = function (change, d) { return why(Object.assign({ project: 'x', repo: 'o/r', plan: { project: 'x', state: 'approved', files: ['a.js'] } }, change), d) }
  const ahead = function (more) { return Object.assign({ state: 'approved', ahead: true, project: 'x', files: ['a.js'] }, more) }
  t.equal(other({}), '', 'another project')
  t.equal(other({ branch: 'fix/a' }), '')
  for (const branch of ['main', 'Master', 'deploy/production', 'gh-pages', '']) t.match(other({ branch: branch }), /only they commit to the branch/)
  t.match(other({ repo: 'GoCoderIO/gocoder' }), /page that commits/)
  t.match(other({ repo: null }), /not known/)
  for (const file of ['.github/workflows/a.yml', 'CLAUDE.md', 'web/AGENTS.md', '.claude/settings.json']) t.match(other({ plan: { project: 'x', state: 'approved', files: [file] } }, diff(file)), /stay theirs/)
  t.match(other({ plan: ahead({ project: 'y' }) }), /its plan is for y/)
  t.match(why({ plan: ahead() }), /its plan is for x/)
  t.match(other({ plan: { state: 'approved', small: true, files: ['a.js'] } }), /its plan is for GoCoder itself/)
  t.match(other({ plan: ahead() }), /has not approved/)
  const back = function (n) { return Array.from({ length: n }, function () { return { answer: 'send_back' } }) }
  t.equal(other({ reviews: back(9) }), '')
  t.match(other({ reviews: back(10) }), /10 times/)
  t.match(why({ forPerson: true }), /keeps this round/)
  t.equal(why({ forPerson: 'it needs a deploy' }), 'it needs a deploy')
  t.match(why({ plan: null }), /approved a plan/)
  t.match(why({ state: 'working' }), /no round/)
  t.equal(reviewer.may(round, diff('a.js')), false, 'while it is off')
})

test('the person can answer first, or keep the round, while the tests of an approval run', async function (t) {
  const o = await openRound(t, 'a.js')
  await window.review.diff()
  o.during = async function () {
    const drawer = document.querySelector('#roundsDrawer')
    if (!drawer || drawer.hidden) t.click('#roundsButton')
    const keep = Array.from(document.querySelectorAll('#roundsDrawer button')).find(b => b.textContent === 'Leave this one to me')
    t.after(() => { document.querySelector('#roundsDrawer').hidden = true })
    keep.click()
    t.ok(keep.isConnected, 'a click of a script does nothing')
    press(keep) // see rounds.test.js
  }
  t.equal((await window.review.approve('It does what the plan says.', rounds.currentRound()?.goal)).error.kind, 'changed')
  t.equal(o.commits.length, 0)
  t.equal((await gocoder.rounds.status()).round.state, 'review')
})

test('only a chat with the code gets an answer, one chat, and no message counts twice', async function (t) {
  const o = await openRound(t, 'a.js')
  t.ok((await window.review.status()).ok)
  let handled = 0
  const handle = reviewer.handle
  t.stub(reviewer, 'handle', function () { handled++; return handle.apply(null, arguments) })
  // The message of the true chat, heard by another page and sent once more.
  const other = new BroadcastChannel(o.name)
  t.after(function () { other.close() })
  let message = null
  other.onmessage = function (event) { if (event.data.to === 'gocoder') message = event.data }
  await window.review.status()
  t.equal(handled, 1)
  other.postMessage(message)
  other.postMessage(Object.assign({}, message, { mac: '00' }))
  await t.wait(200)
  t.equal(handled, 1, 'neither the same message nor one with a wrong mark')
  // Another chat with the same code.
  const session = localStorage.reviewSession
  localStorage.reviewSession = 'another'
  t.after(function () { localStorage.reviewSession = session })
  reviewer.client(o.code, o.name)
  t.equal((await window.review.status()).error.kind, 'taken')
  t.equal(JSON.stringify(await gocoder.rounds.status()).includes(o.code), false, 'the status does not say the code')
})

test('Rounds offers the reviewer, and a click of a script does not turn it on', async function (t) {
  const box = document.createElement('div')
  reviewer.turnOff()
  reviewer.panel(box, function () {})
  t.match(box.textContent, /Enable cross-app review/)
  t.match(box.querySelector('.rdLine span').textContent, /No reviewer connected/)
  t.ok(box.querySelector('details:not([open]) .rdSetup button'))
  const setup = box.querySelector('.rdSetup').parentElement
  const more = box.querySelector('.rdMore')
  setup.querySelector('summary').click()
  t.ok(setup.open && !more.open)
  more.querySelector('summary').click()
  t.ok(more.open && !setup.open)
  setup.querySelector('summary').click()
  t.ok(setup.open && !more.open)
  box.querySelector('button').click()
  t.equal(reviewer.info().on, false)
})

test('the person sees what the second chat does, and gets a notice when it starts and sends back', async function (t) {
  const refresh = reviewerTicks(t)
  const o = await openRound(t, 'a.js')
  t.after(clearNotices)
  const box = function () { return document.querySelector('.rvSecond').textContent }
  t.match(box(), /Waiting for the reviewer/)
  t.match(box(), /has not come yet/)
  t.ok(document.querySelector('.rvBar').classList.contains('rvTheirs'))
  t.equal(document.querySelector('.rvAsk').offsetHeight, 0, 'the person is not asked while a second chat has it')
  t.match(document.querySelector('#roundStrip').textContent, /^Waiting for the reviewer/)
  await window.review.status()
  t.ok(!document.querySelector('#roundNotices .start'))
  t.match(document.querySelector('#agentActivity ol').textContent, /Reviewer picked up the review/)
  await window.review.diff('a.js')
  await window.review.diff('a.js') // A repeat read still counts once.
  refresh()
  t.match(box(), /Reading changes in a\.js · 1 file read/)
  t.match(document.querySelector('#roundStrip').textContent, /^The reviewer is working: Reading changes/)
  const live = document.querySelector('#agentActivity .aaReviewer')
  t.ok(!live.hidden)
  t.match(live.textContent, /Reviewer: Reading changes in a\.js · 1 file read/)
  t.equal(document.querySelectorAll('#agentActivity .aaReviewer').length, 1)
  t.ok(document.querySelector('#roundStrip button').hidden)
  t.ok((await window.review.sendBack('The b should be a c.\nLook at line 1.')).ok)
  const notice = document.querySelector('#roundNotices').textContent
  t.match(notice, /sent this back.*Look at line 1/s)
  t.ok(live.hidden && !live.querySelector('span').textContent)
  t.ok(!/has started/.test(notice), 'the newer notice takes the place of the start')
  t.match(document.title, /Sent back/)
  // Redrawing a saved notice restores its timeline row.
  document.querySelector('#roundNotices').remove()
  rounds.showNotices()
  t.match(document.querySelector('#roundNotices').textContent, /sent this back/)
  // The next try says what was wrong with the one before.
  await gocoder.rounds.review({ message: 'Again' })
  const past = document.querySelector('.rvPast')
  t.match(past.textContent, /^Try 2 of this round.*Sent back at .*The b should be a c/s)
  const more = past.querySelector('details')
  t.ok(!more.open && more.textContent.includes('Look at line 1.'))
  t.equal(more.querySelector('summary').textContent, 'Show technical details')
  more.querySelector('summary').click()
  t.ok(more.open)
  clearNotices()
  t.equal(document.querySelector('#roundNotices'), null)
  t.equal(o.commits.length, 0)
})

function clearNotices() {
  document.querySelector('#roundNotices')?.remove()
}

test('the second chat says when it looks again, and a long note is refused, not cut', async function (t) {
  await openRound(t, 'a.js')
  t.after(clearNotices)
  t.equal((await window.review.next(0)).error.kind, 'input')
  const next = await window.review.next(30)
  t.ok(next.ok)
  t.match(next.hint, /Look again in 5 minutes, not in 30/, 'other chats wait for it')
  t.ok(reviewer.info().next > Date.now() + 4 * 60000 && reviewer.info().next <= Date.now() + 5 * 60000)
  const round = (await gocoder.rounds.status()).round
  t.match(reviewer.words(round), /looks again at .*, in 5 min/)
  t.equal(reviewer.late(round), false)
  t.equal((await window.review.sendBack('x'.repeat(8001))).error.kind, 'input')
  t.equal((await gocoder.rounds.status()).round.state, 'review', 'nothing was answered')
  const long = 'y'.repeat(7000) + ' the end'
  t.ok((await window.review.sendBack(long)).ok)
  t.equal((await gocoder.rounds.status()).round.reviews[0].note, long)
})

test('pending protected review keeps progress in the strip and changes read-only', async t => {
  const file = 'web/app/js/rounds.js'
  const o = await openRound(t, file, { rules: [file], line: 'x'.repeat(21000) + 'End of changes' })
  t.after(clearNotices)
  document.querySelector('#roundStrip span').click()
  t.ok(document.querySelector('#roundStripMore'))
  t.ok(document.querySelector('#roundStrip.reviewing button').hidden)
  const drawer = document.querySelector('#roundsDrawer')
  if (!drawer || drawer.hidden) t.click('#roundsButton')
  const show = [...document.querySelectorAll('#roundsDrawer .rdCard button')].find(b => b.textContent === 'Show the changes')
  show.click()
  t.match(document.querySelector('#diffView pre').textContent, /End of changes/)
  t.ok(!document.querySelector('#diffView .rvBar'))
  t.ok(document.querySelector('.rvBar').hidden)
  t.equal(rounds.currentRound().state, 'review')
  t.equal(o.commits.length, 0)
})

test('protected review requires independent checks before the person can commit', async function (t) {
  const file = 'web/app/js/rounds.js'
  const o = await openRound(t, file, { rules: [file] })
  t.after(clearNotices)
  const button = () => document.querySelector('.rvBar .rvMain')
  t.ok(o.shown.reviewer)
  t.ok(!document.querySelector('#diffView'))
  t.equal(document.querySelector('.rvBar').getClientRects().length, 0)
  t.ok(document.querySelector('#roundStrip.reviewing'))
  t.ok(!button())
  const status = await window.review.status()
  t.ok(status.ready && status.round.requiresHumanCommit)
  const sign = reviewerTools(() => window.review).find(tool => tool.name === 'review_sign_off')
  const input = { confirmedGoal: status.round.goal, round: status.round.id, shownAt: status.round.shownAt, note: 'It does what the plan says.' }
  t.equal((await sign.execute(input)).error.kind, 'changed')
  await window.review.diff()
  t.equal((await sign.execute({ ...input, shownAt: input.shownAt - 1 })).error.kind, 'changed')
  t.equal((await sign.execute({ ...input, confirmedGoal: 'Different goal' })).error.kind, 'objective')
  t.ok(!button())
  const done = await sign.execute(input)
  t.equal(done.answer, 'reviewed')
  t.equal(o.commits.length, 0)
  t.ok(o.ran > 0 && button())
  t.ok(document.querySelector('#diffView .rvBar:not([hidden]) .rvMain'))
  t.ok(!document.querySelector('#roundStrip.reviewing'))
  t.ok(!(await window.review.status()).ready)
  o.version = 'v2'
  press(button())
  await new Promise(resolve => setTimeout(resolve, 50))
  t.equal(o.commits.length, 0)
  t.ok(!button())
  reviewer.turnOff()
  t.ok(!reviewer.signed(status.round, 'v1'))
})

test('protected review automatically returns failed checks to the developer', async function (t) {
  const file = 'web/app/js/rounds.js'
  const o = await openRound(t, file, { rules: [file], tests: { ok: false, problems: ['failed'] } })
  t.after(clearNotices)
  t.ok(document.querySelector('#roundStrip.reviewing'))
  await window.review.status()
  await window.review.diff()
  const answer = gocoder.rounds.answer({ wait: 3000 })
  await window.review.test()
  t.equal((await answer).answer, 'changes')
  t.ok(!document.querySelector('.rvBar .rvMain'))
  t.equal(o.commits.length, 0)
})

test('protected review returns objections directly to the developer', async function (t) {
  const file = 'web/app/js/rounds.js'
  const o = await openRound(t, file, { rules: [file] })
  t.after(clearNotices)
  await window.review.status()
  await window.review.diff()
  const answer = gocoder.rounds.answer({ wait: 3000 })
  await window.review.sendBack('The change is too complex.')
  t.equal(o.ran, 0, 'a rejection never starts approval tests')
  t.equal((await answer).answer, 'changes')
  t.match((await gocoder.rounds.status()).round.feedback, /too complex/)
  t.ok(!document.querySelector('.rvBar .rvMain'))
  t.equal(o.commits.length, 0)
})

test('reviewer edits outside marked lines open the human decision automatically', async function (t) {
  const o = await openRound(t, 'web/app/js/reviewer.js', { rules: [] })
  t.after(clearNotices)
  const status = await window.review.status()
  t.ok(status.ready && status.round.requiresHumanCommit)
  await window.review.diff()
  const result = await window.review.approve('Checked the reviewer edit.', rounds.currentRound()?.goal)
  t.equal(result.answer, 'reviewed')
  t.equal(o.commits.length, 0)
  const button = document.querySelector('.rvBar .rvMain')
  t.ok(button && !button.closest('[hidden], details:not([open])') && button.getClientRects().length > 0)
  t.equal(reviewer.rules(['web/app/js/rounds.js'], []).length, 0)
})

test('protected review leaves the final commit to the person after sign-off', async function (t) {
  const file = 'web/app/js/rounds.js'
  t.stub(projectBar,'active',() => 'gocoder')
  t.stub(window,'checkoutIdentity',name => ({name,host:'github.com',repo:'gocoderio/gocoder',ref:'test'}))
  const series = {listGoal:'Protected list',tests:'Check rules',following:[{goal:'Second',files:['b.js'],changes:'Edit b',tests:'Check b'}]}
  const o = await openRound(t, file, { series, rules: [file], forPerson: 'Reserved for the person' })
  t.after(clearNotices)
  const status = await window.review.status()
  t.ok(status.ready && status.round.requiresHumanCommit)
  const kept = { ...status.round, forPerson: true, reviews: Array(10).fill({ answer: 'send_back' }) }
  const diff = await gocoder.self.diff()
  t.ok(reviewer.whyNot(kept, diff))
  t.equal(reviewer.whyNot(kept, diff, true), '')
  await window.review.diff()
  t.equal((await window.review.approve('Checked the protected change.', rounds.currentRound()?.goal)).answer, 'reviewed')
  t.equal(o.commits.length, 0)
  t.ok(!(await gocoder.rounds.next(rounds.currentRound().id)).ok)
  const button = document.querySelector('.rvBar .rvMain')
  t.ok(button && !button.closest('details'))
  const answer = gocoder.rounds.answer({ wait: 3000 })
  press(button)
  t.equal((await answer).answer, 'approved')
  t.equal(o.commits.length, 1)
})

test('a change to the rules is one between the marks, to them, or to a line that asks for the person\'s yes', async function (t) {
  const text = 'let words = 1\n  // rules: start\n  let yes = false\n  // rules: end\nlet more = 2\npersonCommits("x")\n'
  const is = function (file, after) { return reviewer.ruleFiles([file], { [file]: text }, { [file]: after }).length === 1 }
  t.equal(is('a.js', text.replace('words = 1', 'words = 3').replace('more = 2', 'more = 3')), false, 'beside them')
  t.ok(is('a.js', text.replace('yes = false', 'yes = true')), 'between them')
  t.ok(is('a.js', text.replace('  // rules: end\n', '')), 'an end taken away')
  t.ok(is('a.js', text.replace('  // rules: start\n  let yes = false\n  // rules: end\n', '')), 'all of it taken away')
  t.ok(is('a.js', text.replace('personCommits("x")\n', '')), 'a call that asks')
  t.ok(is('a.js', undefined), 'the file is gone')
  ;['rounds.approving = 1', 'function selfBase() {}', 'reviewer.may = f', 'window.rounds = {}', 'reviewer["may"] = f'].forEach(function (line) { t.ok(is('a.js', text + line), line) })
  ;['const own = reviewer.info()', 'if (rounds === x) y()', 'await selfBase()'].forEach(function (line) { t.equal(is('a.js', text + line), false, line) })
  t.equal(is('notes.txt', text + 'rounds.approving = 1'), false, 'not code')
  t.ok(reviewer.ruleFiles(['commit/page.html'], {}, {}).length === 1)
  t.ok(reviewer.ruleFiles(['web/app/index.html'], { 'web/app/index.html': '<script src="js/rounds.js"></script>' }, { 'web/app/index.html': '' }).length === 1, 'not loaded any more')
  // In GoCoder itself the marks are there, in pairs, and the code that matters is between them.
  const need = { 'web/app/js/reviewer.js': ['function whyNot', 'function turnOn', 'async function runTests', 'event.isTrusted', 'function ruleFiles'], 'web/app/js/rounds.js': ['let approving', 'const byPerson', "byPerson(approve", 'byPerson(b,', 'byPerson(mine', 'function answerPlan', 'approving = {}', 'async function answerFor', 'added.every(file => reviewer.routineFile'],
    'web/app/js/github.js': ['function personCommits', 'function asShown', 'function diffSelf', 'function commitSelf'], 'web/app/js/projects.js': ['function planGate'], 'web/app/js/self.js': ['async function selfBase', 'function changedFrom'],
    'web/app/js/reviewproto.js': ['function next', 'function turn', 'function counts'], 'web/app/js/reviewclient.js': ['function reviewClient', 'window.review = {'] }
  for (const file of Object.keys(need)) {
    const lines = (await (await fetch(file.slice('web/app/'.length))).text()).split('\n')
    let inside = false
    const found = []
    lines.forEach(function (line) {
      const mark = /^\s*\/\/ rules: (start|end)\s*$/.exec(line)
      if (mark) {
        t.ok(inside !== (mark[1] === 'start'), file + ': marks in pairs')
        inside = mark[1] === 'start'
      } else if (inside) found.push(line)
    })
    need[file].forEach(function (code) { t.ok(found.some(function (line) { return line.includes(code) }), file + ': ' + code) })
  }
})

test('approval follows the round goal and scope regardless of size', async function (t) {
  await openRound(t, 'a.js')
  t.after(clearNotices)
  await gocoder.rounds.end()
  await gocoder.rounds.start('One goal')
  const plan = (files, changes = 'Change a.') => gocoder.rounds.plan({ files, changes, small: true })
  t.equal((await plan(['a.js'])).state, 'plan')
  press(document.querySelector('#planPanel .rvMain'))
  t.equal((await plan(['a.js'])).state, 'approved')
  for (const file of ['.github/workflows/build.yml', 'AGENTS.md', 'auth.js', 'a/../b.js', 'web/app/js/rounds.js', 'commit/index.js']) t.ok(!reviewer.routineFile(file, ['a.js', 'web/app/js/agentview.js', 'commit/a.js']), file)
  const files = 'abcdefgh'.split('').map(f => f + '.js')
  t.equal((await plan(files)).state, 'approved')
  t.equal((await plan(['b.js'], 'Change  a.')).state, 'approved')
  t.deepEqual(rounds.currentRound().plan.originalFiles, ['a.js'])
  t.equal(rounds.currentRound().plan.changes, 'Change  a.')
  t.equal(rounds.currentRound().plan.originalChanges, 'Change a.')
  t.equal(document.querySelector('#planPanel'), null)
  t.equal((await plan(['web/app/js/reviewer.js'], 'Change who approves')).state, 'plan')
  press(document.querySelector('#planPanel .rvMain'))
  const sensitive = 'web/app/js/reviewer.js'
  t.equal((await plan([sensitive], 'Change who approves')).state, 'approved')
  t.equal((await plan([sensitive], 'Change commit permissions')).state, 'plan')
  press(document.querySelector('#planPanel .rvMain'))
  t.equal((await plan([sensitive, 'web/app/js/agentview.js'], 'Expand commit permissions')).state, 'plan')
  press(document.querySelector('#planPanel .rvMain'))
  await gocoder.rounds.end()
  for (const paths of [['src/app.js'], ['src/app.js', 'src/ui.js']]) {
    await gocoder.rounds.start('Edit wording')
    await plan(['src/app.js'], 'Edit wording')
    press(document.querySelector('#planPanel .rvMain'))
    t.equal((await plan(paths, 'Grant administrator access to all users')).state, 'plan')
    await gocoder.rounds.end()
  }
  await gocoder.rounds.start('Another goal')
  t.equal((await plan(files, 'Different work')).state, 'plan')
})

// otherProject makes a project from GitHub, whose file a.js is changed. GitHub answers nothing: o.commits has what was
// to be committed.
async function otherProject(t, o, files) {
  const name = 'jstest-other' + '-' + crypto.randomUUID()
  const dir = '/' + PROJECTS + '/' + name
  t.ok((await gocoder.projects.create(name, Object.assign({ 'a.js': 'new\n' }, files))).ok, 'create')
  t.after(function () { easyfs.remove('/' + PROJECTS + '/' + name) })
  const base = { 'a.js': 'old' }
  for (const file of Object.keys(files || {})) base[file] = await blobSha(easyfs.readFile(dir + '/' + file))
  easyfs.writeFile(dir + '/.gocoder/repo.json', JSON.stringify({ repo: 'o/r', ref: 'test', commit: 'c', base: base }))
  o.reads = 0
  o.sent = []
  t.stub(window, 'github', async function (op, args) {
    if (op === 'commit') { o.sent.push(args); return { commit: 'def5678', url: 'https://example.com/' } }
    if (args.have) return typeof o.newer === 'function' ? o.newer(args) : { commit: 'c', files: {}, shas: args.have, skipped: [] }
    o.reads++
    return { files: { 'a.js': { text: 'old\n' } } }
  })
  return name
}

async function checkoutReview(t) {
  const o = await openRound(t, 'a.js')
  t.after(clearNotices)
  await gocoder.rounds.end()
  const name = await otherProject(t, o)
  const path = '/' + PROJECTS + '/' + name + '/.gocoder/repo.json'
  const meta = JSON.parse(easyfs.readTextFile(path))
  meta.repo = 'gocoderio/gocoder'
  easyfs.writeFile(path, JSON.stringify(meta))
  t.stub(reviewer, 'version', async () => repoVersion(await repoChanges(name)))
  await gocoder.rounds.start('Review a full checkout')
  await gocoder.rounds.plan({ project: name, files: ['a.js'], changes: 'Change a.' })
  press(document.querySelector('#planPanel .rvMain'))
  const submit = () => gocoder.rounds.review({ project: name, branch: 'test', message: 'Change a' })
  t.ok((await submit()).reviewer)
  await window.review.status()
  await window.review.diff()
  const sync = () => easyfs.writeFile(path, JSON.stringify({ ...meta, commit: 'new-base' }))
  return { name, o, sync }
}

test('Get latest refreshes the checkout diff even with unchanged edits', async t => {
  const { name, sync } = await checkoutReview(t)
  const version = await reviewer.version(name)
  t.equal((await reviewer.planTests(version, null, name)).commit, 'c')
  sync()
  t.equal(await reviewer.version(name), version)
  t.equal((await reviewer.planTests(version, null, name)).commit, 'new-base')
})

test('Get latest invalidates passing checks even with unchanged edits', async t => {
  const { o, sync } = await checkoutReview(t)
  t.ok((await window.review.test()).tests?.ok)
  t.ok((await window.review.test()).reused)
  t.equal(o.ran, 1)
  sync()
  o.tests = { ...o.tests } // a new run returns a distinct result
  const again = await window.review.test()
  t.ok(again.tests?.ok && !again.reused)
  t.equal(o.ran, 2)
  t.equal(o.plan.commit, 'new-base')
})

test('checkout review selects browsers and passes an explicit Go request through handle', async t => {
  const { o } = await checkoutReview(t)
  const first = await window.review.test()
  t.ok(first.tests?.ok && o.plan.browser && !o.plan.go)
  const second = await window.review.test({ go: true })
  t.ok(second.tests?.ok && o.plan.browser && o.plan.go)
  t.equal(o.sent.length, 0)
})

async function checkoutCoverage(t) {
  const outside = ['mac/wails/a_test.go', 'commit/page.test.mjs', 'proxy/worker.test.mjs']
  t.stub(window, 'checkoutSource', async () => ({ outside }))
  t.stub(window, 'runBrowserChecks', async () => ({ ok: true, passed: 1 }))
  t.stub(window, 'runLocalGoChecks', async () => ({ ok: true, tests: [{result:'pass'}], skipped: [{test:'native_test.go', why:'requires cgo'}] }))
  return reviewer.runTests({ project:'checkout', browser:true, go:true, only:null })
}

test('checkout review lists omitted files and skipped Go reasons separately from page selection', async t => {
  const result = await checkoutCoverage(t)
  t.ok(result.ok && result.all)
  t.equal(result.skipped, 4)
  t.deepEqual(result.omitted, ['mac/wails/a_test.go', 'commit/page.test.mjs', 'proxy/worker.test.mjs', 'native_test.go (requires cgo)'])
  for (const file of result.omitted) {
    t.ok(result.words.includes(file))
    t.ok(result.notes.some(note => note.includes(file)))
  }
})

test('partial page checks cannot sign off a protected change', async t => {
  const file = 'web/app/js/rounds.js'
  const o = await openRound(t, file, { rules:[file], tests:{ ok:true, all:false, page:1, go:0, problems:[] } })
  t.after(clearNotices)
  await window.review.status()
  await window.review.diff()
  const result = await window.review.approve('Checked only part of the suite.', rounds.currentRound().goal)
  t.equal(result.error?.kind, 'tests')
  t.match(result.error.message, /Passing checks required before sign-off/)
  t.equal(o.commits.length, 0)
})

test('full GoCoder checkout with omitted tests permits sign-off and reserves commit for the person', async function (t) {
  const tests = await checkoutCoverage(t)
  t.ok(tests.ok && tests.all && tests.omitted.length)
  const o = await openRound(t, 'a.js', { tests })
  t.after(clearNotices)
  await gocoder.rounds.end()
  const name = await otherProject(t, o)
  const path = '/' + PROJECTS + '/' + name + '/.gocoder/repo.json'
  const meta = JSON.parse(easyfs.readTextFile(path))
  meta.repo = 'gocoderio/gocoder'
  easyfs.writeFile(path, JSON.stringify(meta))
  t.stub(reviewer, 'version', async () => repoVersion(await repoChanges(name)))
  await gocoder.rounds.start('Review a full checkout')
  await gocoder.rounds.plan({ project: name, files: ['a.js'], changes: 'Change a.' })
  press(document.querySelector('#planPanel .rvMain'))
  const submit = () => gocoder.rounds.review({ project: name, branch: 'test', message: 'Change a' })
  t.ok((await submit()).reviewer)
  t.ok(!document.querySelector('.rvBar .rvMain'))
  const status = await window.review.status()
  t.ok(status.ready && status.round.requiresHumanCommit)
  const phone = rounds.phoneView(true)
  const initialPhone = await phone.show()
  t.ok(!initialPhone.view.panel)
  t.deepEqual(initialPhone.view.actions, [])
  await window.review.diff()
  const answer = gocoder.rounds.answer({ wait: 3000 })
  await window.review.sendBack('Please handle empty input.')
  t.equal((await answer).answer, 'changes')
  t.match((await gocoder.rounds.status()).round.feedback, /empty input/)
  t.equal(o.sent.length, 0)
  t.ok((await submit()).reviewer)
  await window.review.status()
  await window.review.diff()
  t.equal((await window.review.approve('Verified the corrected input.\n\nChecked input.js with empty text.', rounds.currentRound()?.goal)).answer, 'reviewed')
  const bar = document.querySelector('.rvBar')
  t.match(bar.textContent, /Reviewer recommends committing. Verified the corrected input/)
  t.ok(bar.querySelector('.rvSecond details:not([open])')?.textContent.includes('Checked input.js'))
  t.ok(bar.querySelector('.rvSecond').compareDocumentPosition(bar.querySelector('.rvMain')) & Node.DOCUMENT_POSITION_FOLLOWING, 'recommendation before button')
  t.ok(bar.querySelector('.rvMain') && !bar.hidden)
  const signed = await phone.show()
  const panel = JSON.stringify(signed.view.panel)
  const opinion = panel.indexOf('Verified the corrected input')
  t.ok(opinion >= 0 && panel.indexOf('approve_commit') > opinion, 'paired panel shows the recommendation before commit')
  t.ok(signed.view.actions.includes('approve_commit'))
  t.equal(o.sent.length, 0)
  easyfs.writeFile('/' + PROJECTS + '/' + name + '/a.js', 'changed again')
  t.ok(!await phone.matches(signed.nonce, 'approve_commit'))
  const stale = await phone.show()
  t.ok(!stale.view.panel)
  t.deepEqual(stale.view.actions, [])
  press(bar.querySelector('.rvMain'))
  await t.until(() => !document.querySelector('.rvBar .rvMain'), 2000, 'new review required')
  t.equal(o.sent.length, 0)
})

test('a plan for another project needs approval before a second chat reviews and commits it', async function (t) {
  const o = await openRound(t, 'a.js')
  t.after(clearNotices)
  const version = reviewer.version
  t.stub(reviewer, 'version', async function (project) { return project ? repoVersion(await repoChanges(project)) : version() })
  const name = await otherProject(t, o)
  const plan = async function (more) {
    await gocoder.rounds.end()
    await gocoder.rounds.start('Another project')
    return gocoder.rounds.plan(Object.assign({ project: name, files: 'abcdefgh'.split('').map(function (f) { return f + '.js' }), changes: 'Change a.' }, more))
  }
  t.equal((await plan()).state, 'plan')
  t.equal((await plan({ files: ['.github/workflows/a.yml'] })).state, 'plan')
  t.equal((await gocoder.rounds.plan({ project: name, files: ['a.js'], changes: 'Again.' })).state, 'plan', 'not in place of one that waits')
  t.equal((await plan({ project: 'jstest-not-there' })).error.kind, 'missing')
  t.equal((await plan({ files: ['b.js'] })).state, 'plan')
  press(document.querySelector('#planPanel .rvMain'))
  const denied = await gocoder.projects.write(name, { 'a.js': 'unauthorized' })
  t.equal(denied.error.kind, 'plan')
  t.equal(easyfs.readTextFile('/' + PROJECTS + '/' + name + '/a.js'), 'new\n')
  const gate = function (project) { try { planGate(project, PROJECTS + '/' + project, 'edit'); return '' } catch (err) { return err.hint } }
  t.equal(gate(name), '')
  t.ok(gate('gocoder').includes('for ' + name + ' only'))
  const early = await gocoder.rounds.review({ project: name, branch: 'test', message: 'Other' })
  t.deepEqual([early.error && early.error.kind, (await gocoder.rounds.status()).round.state], ['plan', 'working'], 'a.js is not in the plan')
  t.equal((await gocoder.rounds.plan({ project: name, files: ['a.js'], changes: 'Change a.' })).state, 'approved')
  t.equal(document.querySelector('#planPanel'), null)
  const main = await gocoder.rounds.review({ project: name, branch: 'main', message: 'Other' })
  t.ok(main.reviewer)
  t.ok((await window.review.status()).round.requiresHumanCommit)
  t.ok((await gocoder.rounds.review({ project: name, branch: 'test', message: 'Other' })).ok)

  o.tests = { ok: true, all: true, page: 0, go: 2, skipped: 0, problems: [], notes: [], words: '2 of Go passed here' }
  const status = await window.review.wait(1000)
  t.ok(status.ready, JSON.stringify(status))
  t.deepEqual([status.round.project, status.round.branch], [name, 'test'])
  t.equal((await window.review.read('a.js')).text.includes('new'), true)
  t.equal((await window.review.touched()).error.kind, 'input')
  t.match((await window.review.diff()).diff, /-old\n\+new/)
  const reads = o.reads
  await window.review.status()
  t.equal(o.reads, reads, 'GitHub is not asked again for the same changes')
  await window.review.test({ run: ['x'] })
  t.deepEqual(o.plan, { only: null, go: true, project: name }, 'all tests of that project')
  const done = await window.review.approve('It does what the plan says.', rounds.currentRound()?.goal)
  t.ok(done.ok, JSON.stringify(done))
  t.deepEqual([o.sent.length, o.sent[0].branch, o.sent[0].repo, o.commits.length], [1, 'test', 'o/r', 0])
  t.deepEqual([Object.keys(o.sent[0].files), o.sent[0].deletes], [['a.js'], []])
  t.match(o.sent[0].message, /Approved by a second chat[^]*Tests: 2 of Go passed here\.$/)
})

test('a round for another project starts from the newest code of test, and never overwrites changes', async function (t) {
  const o = await openRound(t, 'a.js')
  t.after(clearNotices)
  const name = await otherProject(t, o, { 'b.js': 'b\n' })
  const dir = '/' + PROJECTS + '/' + name
  const meta = function () { return JSON.parse(easyfs.readTextFile(dir + '/.gocoder/repo.json')) }
  const first = meta()
  const set = async function (ref, a) {
    first.base['a.js'] = await blobSha(new TextEncoder().encode('new\n'))
    easyfs.writeFile(dir + '/a.js', a)
    easyfs.writeFile(dir + '/.gocoder/repo.json', JSON.stringify(Object.assign({}, first, { ref: ref })))
  }
  const sha = await blobSha(new TextEncoder().encode('newest\n'))
  const asked = []
  o.newer = function (args) {
    asked.push(args.ref)
    if (o.none && args.ref === 'test') throw new ApiError('conflict', 'No commit found for SHA: test')
    return { commit: 'd', files: { 'a.js': { text: 'newest\n' } }, shas: Object.assign({}, args.have, { 'a.js': sha }), skipped: [] }
  }
  const plan = async function () {
    await gocoder.rounds.end()
    await gocoder.rounds.start('Another project')
    return gocoder.rounds.plan({ project: name, files: ['a.js'], changes: 'Change a.' })
  }
  await set('test', 'mine\n')
  const kept = await plan()
  t.deepEqual([kept.error && kept.error.kind, easyfs.readTextFile(dir + '/a.js'), meta().commit], ['behind', 'mine\n', 'c'])
  t.match(document.querySelector('#roundNotices').textContent, /changes that are not committed/)
  t.equal((await gocoder.rounds.status()).round.plan, undefined, 'no plan went ahead')
  await set('test', 'new\n')
  const done = await plan()
  t.equal(done.state, 'plan')
  t.match(done.hint, /read these files again[^]*a\.js/)
  t.deepEqual([easyfs.readTextFile(dir + '/a.js'), meta().commit], ['newest\n', 'd'])
  const times = asked.length
  easyfs.writeFile(dir + '/a.js', 'work\n')
  t.equal((await gocoder.rounds.plan({ project: name, files: ['a.js', 'b.js'], changes: 'More.' })).state, 'plan')
  t.equal(asked.length, times, 'a later plan of the round leaves the work as it is')
  await set('main', 'new\n')
  t.match((await plan()).hint, /on the branch test now, not main/)
  t.equal(meta().ref, 'test')
  await set('main', 'new\n')
  o.none = true
  asked.length = 0
  t.equal((await plan()).state, 'plan')
  t.deepEqual([asked, meta().ref], [['test', 'main'], 'main'], 'there is no branch test')
})

test('finish writes, tests and opens the review in one call, and opens none when something fails', async function (t) {
  const o = await openRound(t, 'a.js')
  t.after(clearNotices)
  const version = reviewer.version
  t.stub(reviewer, 'version', async function (project) { return project ? repoVersion(await repoChanges(project)) : version() })
  const name = await otherProject(t, o)
  const state = async function () { return (await gocoder.rounds.status()).round.state }
  const text = function () { return easyfs.readTextFile('/' + PROJECTS + '/' + name + '/a.js') }
  await gocoder.rounds.end()
  await gocoder.rounds.start('Another project')
  t.equal((await gocoder.rounds.finish({ project: name, files: { 'a.js': 'x\n' }, message: 'M' })).error.kind, 'plan')
  t.equal((await gocoder.rounds.plan({ project: name, files: ['a.js'], changes: 'Change a.' })).state, 'plan')
  press(document.querySelector('#planPanel .rvMain'))
  t.equal((await gocoder.rounds.finish({ files: { 'a.js': 'x\n' }, message: 'M' })).error.kind, 'input', 'the plan is for the other project')
  t.equal((await gocoder.rounds.finish({ project: name, files: { 'a.js': 'x\n' } })).error.kind, 'input', 'no message')
  t.equal(text(), 'new\n', 'nothing was changed')

  o.tests = { ok: false, all: true, page: 0, go: 0, skipped: 0, problems: ['Vitest: x is broken'], notes: [] }
  const bad = await gocoder.rounds.finish({ project: name, files: { 'a.js': 'newer\n' }, message: 'M' })
  t.deepEqual([bad.ok, bad.error.kind, bad.problems, await state(), text()], [false, 'tests', ['Vitest: x is broken'], 'working', 'newer\n'])
  const wrong = await gocoder.rounds.finish({ project: name, edits: [{ file: 'a.js', old: 'not there', new: 'x' }], message: 'M' })
  t.deepEqual([wrong.ok, wrong.step, await state()], [false, 'edits', 'working'])

  o.tests = { ok: true, all: true, page: 0, go: 2, skipped: 0, problems: [], notes: [], words: '2 of Go passed here' }
  let go = null
  o.during = function () { return new Promise(function (resolve) { go = resolve }) }
  const first = await gocoder.rounds.finish({ project: name, edits: [{ file: 'a.js', old: 'newer', new: 'newest' }], message: 'M', summary: 'S.', wait: 10 })
  t.ok(first.running)
  t.equal((await gocoder.rounds.finish({ project: name, files: { 'a.js': 'x\n' }, message: 'M' })).error.kind, 'busy')
  await t.until(function () { return go }, 3000, 'the tests start')
  go()
  o.during = null
  const done = await gocoder.rounds.finish({ wait: 5000 })
  t.ok(done.ok, JSON.stringify(done))
  t.deepEqual([await state(), text(), o.sent.length], ['review', 'newest\n', 0], 'it commits nothing')
  t.equal((await gocoder.rounds.status()).round.summary, 'S. Tests: 2 of Go passed here.')
  const ran = o.ran
  t.ok((await window.review.test()).ok)
  t.equal(o.ran, ran, 'the second chat gets the same result')
  t.equal((await gocoder.rounds.finish({ project: name, message: 'M' })).error.kind, 'plan', 'the review is open')
})

test('a round for GoCoder itself does not change another copy of it', async function (t) {
  const o = await openRound(t, 'a.js')
  const name = await otherProject(t, o)
  const file = '/' + PROJECTS + '/' + name + '/.gocoder/repo.json'
  const gate = function () { try { planGate(name, PROJECTS + '/' + name, 'edit'); return '' } catch (err) { return err.message + ' ' + err.hint } }
  t.match(gate(), /GoCoder itself only/)
  easyfs.writeFile(file, JSON.stringify(Object.assign(JSON.parse(easyfs.readTextFile(file)), { repo: 'gocoderio/gocoder' })))
  t.match(gate(), /another copy of GoCoder.*Change the project "gocoder"/)
})

test('a change to another project after it was read is not committed', async function (t) {
  const o = await openRound(t, 'a.js')
  t.after(clearNotices)
  t.stub(reviewer, 'version', async function (project) { return project ? repoVersion(await repoChanges(project)) : 'v1' })
  const name = await otherProject(t, o)
  await gocoder.rounds.end()
  await gocoder.rounds.start('Another project')
  await gocoder.rounds.plan({ project: name, files: ['a.js'], changes: 'Change a.' })
  press(document.querySelector('#planPanel .rvMain'))
  await gocoder.rounds.review({ project: name, branch: 'test', message: 'Other' })
  await window.review.diff()
  o.during = async function () { easyfs.writeFile('/' + PROJECTS + '/' + name + '/a.js', 'newer\n') }
  t.ok(!(await window.review.approve('It does what the plan says.', rounds.currentRound()?.goal)).ok)
  t.equal(o.sent.length, 0)
})

test('the tests of another project are those of its Go folders and of Vitest', async function (t) {
  const o = {}
  const go = 'package x\n'
  const name = await otherProject(t, o, { 'a_test.go': go, 'sub/b_test.go': go, 'vendor/v/v_test.go': go, 'c.test.ts': 'import { test } from "vitest"\n' })
  const ran = []
  const answers = {}
  t.stub(gocoder, 'test', async function (options) { if (options.compiled) return { ok: false, error: { kind: 'unsupported', message: 'a module' } }; ran.push(options.folder || '.'); t.equal(options.timeout, 120000); return answers[options.folder || '.'] || { ok: true, error: null, stdout: '=== RUN   TestA\n--- PASS: TestA (0.00s)\n    --- PASS: TestA/x (0.00s)\n' } })
  t.stub(gocoder.web, 'test', async function () { return answers.web || { ok: true, error: null, passed: 5, skipped: 1 } })
  const run = function () { return reviewer.runTests({ only: null, go: true, project: name }) }
  let result = await run()
  t.deepEqual(ran, ['.', 'sub'])
  t.deepEqual([result.ok, result.words], [true, '2 of Go and 5 of Vitest passed here'])
  answers.sub = { ok: false, stdout: '', error: { kind: 'unsupported', message: 'cgo' } }
  result = await run()
  t.deepEqual([result.ok, result.words], [true, '1 of Go and 5 of Vitest passed here. Not run: Go tests in sub: cgo'])
  answers.sub = { ok: false, stdout: '', error: { kind: 'compile', message: 'undefined: y' } }
  answers.web = { ok: false, passed: 4, error: { kind: 'test', message: 'c: 1 is not 2' } }
  result = await run()
  t.deepEqual([result.ok, result.problems], [false, ['Go tests in sub: undefined: y', 'Vitest: c: 1 is not 2']])
  // Compiled when the compiler can, and else a long run is waited for.
  answers.sub = { ok: null, running: true, id: 7 }
  answers.web = null
  t.stub(gocoder, 'wait', async function (id) { t.equal(id, 7); return { ok: true, error: null, stdout: '--- PASS: TestB (9.00s)\n' } })
  t.equal((await run()).words, '2 of Go and 5 of Vitest passed here')
  ran.length = 0
  gocoder.test = async function (options) { ran.push(options.compiled); return { ok: true, error: null, tests: [{ name: 'TestA', result: 'pass' }, { name: 'TestA/x', result: 'pass' }, { name: 'TestB', result: 'skip' }] } }
  t.deepEqual([(await run()).words, ran], ['2 of Go and 5 of Vitest passed here', [true, true]])
  t.stub(window, 'projectFiles', function () { return ['a.js'] })
  result = await run()
  t.deepEqual([result.ok, result.words], [true, 'none ran, as this project has none that GoCoder can run'])
})

test('changes outside the approved plan stay editable without a reviewer notification', async function (t) {
  t.after(clearNotices)
  const o = await openRound(t, 'b.js', { files: ['a.js'], blocked: true })
  t.match(o.shown.error.message, /outside this plan: b\.js/)
  t.equal((await gocoder.rounds.status()).round.state, 'working')
  t.equal(o.notifications.length, 0)
})

test('a second tab cannot submit inherited work or overlapping changes', async function (t) {
  t.stub(rounds, 'SHARED', true)
  t.after(clearNotices)
  const o = await openRound(t, 'shared.js', { blocked: true, files: ['local.js'], beforeReview() {
    otherTab({ scope: 'alias', checkout: { host: 'github.com', repo: 'GoCoderIO/gocoder' }, plan: { project: 'alias', files: ['shared.js'] } })
  } })
  t.match(o.shown.error.message, /shared\.js.*That of another chat/)
  t.equal((await gocoder.rounds.status()).round.state, 'working')
  t.equal(o.notifications.length, 0)
  t.equal(o.commits.length, 0)
})

test('a separate tab with different files leaves the reviewed change eligible to commit', async function (t) {
  t.stub(rounds, 'SHARED', true)
  t.after(clearNotices)
  const o = await openRound(t, 'local.js', { beforeReview() {
    otherTab({ plan: { files: ['other.js'] } })
  } })
  t.ok((await window.review.status()).ready)
  const diff = await window.review.diff()
  t.match(diff.diff, /local\.js/)
  t.ok(!diff.diff.includes('other.js'))
  t.ok((await window.review.approve('Checked the local change.', rounds.currentRound()?.goal)).ok)
  t.equal(o.commits.length, 1)
  t.ok((await gocoder.rounds.list()).rounds.some(r => r.id === 'round-other' && r.state === 'working'))
})

test('a separate review proceeds but a new overlap blocks the commit', async function (t) {
  t.stub(rounds, 'SHARED', true)
  t.after(clearNotices)
  const o = await openRound(t, 'local.js', { beforeReview() {
    otherTab({ plan: { files: ['other.js'] } })
  } })
  t.ok((await window.review.status()).ready)
  await window.review.diff()
  t.stub(window, 'withSelfLock', async work => {
    otherTab({ id: 'round-later', plan: { files: ['local.js'] } })
    return work()
  })
  const result = await window.review.approve('Checked the local change.', rounds.currentRound()?.goal)
  t.ok(!result.ok)
  t.equal(o.commits.length, 0)
})

test('only notices needing attention make a sound, which the person can turn off', async function (t) {
  const played = []
  t.stub(rounds.after, 'play', function (tones) { played.push(tones.length) })
  const box = document.body.appendChild(rounds.soundButton())
  t.after(function () { box.remove(); clearNotices(); localStorage.removeItem('gocoder.sound') })
  localStorage.removeItem('gocoder.sound')
  ;['start', 'back', 'commit', 'live', 'failed', 'needed'].forEach(function (kind) { rounds.tell(kind, 'A notice') })
  t.deepEqual(played, [2, 4])
  t.equal(document.querySelectorAll('#roundNotices .rnOne').length, 1, 'only the latest')
  box.click()
  t.match(box.textContent, /Turn the sound on/)
  rounds.tell('needed', 'A notice')
  t.equal(played.length, 2)
})

test('a review that the second chat cannot do is the person\'s, with the reason', async function (t) {
  const o = await openRound(t, 'extra.go')
  t.after(clearNotices)
  t.match(document.querySelector('.rvSecond').textContent, /Waiting for the reviewer/)
  t.ok(rounds.secondHas((await gocoder.rounds.status()).round.id))
  // A package that the deployed GoCoder does not have: its tests cannot be built here.
  t.stub(window, 'compiledStd', async function () { return { all: new Set(['fmt']) } })
  t.stub(window, 'selfBase', async function () { return {} })
  t.stub(window, 'selfFiles', function () { return { 'extra.go': 'package main\n\nimport (\n\t"fmt"\n\t"unsafe"\n\t_ "example.com/new"\n)\n' } })
  await gocoder.rounds.review({ message: 'Again' })
  t.match(document.querySelector('.rvSecond').textContent, /cannot run before a deploy.*example\.com\/new/s)
  t.equal(rounds.secondHas((await gocoder.rounds.status()).round.id), false)
  clearNotices()
  await window.review.status()
  await window.review.read('a.js')
  t.equal(document.querySelector('#roundNotices'), null, 'the second chat did not start on it')
  // After the deploy it can.
  t.stub(window, 'compiledStd', async function () { return { all: new Set(['fmt', 'example.com/new']) } })
  await gocoder.rounds.review({ message: 'Again' })
  t.match(document.querySelector('.rvSecond').textContent, /Waiting for the reviewer/)
  // The agent can give a reason, for one review.
  await gocoder.rounds.review({ message: 'Again', forPerson: 'it needs your eyes' })
  t.ok((await window.review.status()).round.requiresHumanCommit)
  t.ok(!document.querySelector('.rvBar .rvMain'))
  const answered = gocoder.rounds.answer({ wait: 5000 })
  press(Array.from(document.querySelectorAll('.rvBar button')).find(function (b) { return /Send back/.test(b.textContent) }))
  t.equal((await answered).answer, 'changes')
  t.equal(document.querySelector('#roundNotices'), null, 'its notice goes away once it is answered')
  t.equal(o.commits.length, 0)
})

test('the second chat asks the code what a change touches, and picks the tests', async function (t) {
  const file = 'web/app/js/agentview.js'
  let found = { ok: true, functions: [{ name: 'say' }], tests: [{ name: 'the steps', steps: 2 }, { name: 'far away', steps: 3 }], loose: [], more: false }
  let asked = 0
  t.stub(gocoder.self, 'touched', async function () { asked++; return found })
  t.stub(gocoder.code, 'uses', async function (project, name) { return { ok: true, found: [project, name] } })
  const o = await openRound(t, file, { tests: { ok: true, all: false, page: 2, go: 0, skipped: 0, problems: [] } })
  t.after(clearNotices)
  await window.review.diff()
  t.equal((await window.review.touched()).tests[0].name, 'the steps')
  t.deepEqual((await window.review.uses('say')).found, ['gocoder', 'say'])
  t.equal((await window.review.test({ run: 'x' })).error.kind, 'input')
  t.ok((await window.review.test({ run: ['one', 'two'] })).tests.ok)
  t.deepEqual(o.plan, { only: { files: ['web/app/js/agentview.test.js'], names: ['one', 'two'] }, go: false }, 'those of the changed file always')
  await window.review.test({ run: ['one', 'two'] })
  t.equal(o.ran, 1, 'the same ones once')
  await window.review.test({ all: true, go: true })
  t.deepEqual(o.plan, { only: { files: ['web/app/js/agentview.test.js'], names: [] }, go: true }, 'not all for a change to a script')
  // Without a choice it is what the code says, and all when it cannot say.
  t.deepEqual((await reviewer.planTests('v1', null)).only.names, ['the steps'])
  t.equal(asked, 1, 'once for the same changes')
  found = { ok: true, tests: [], more: true }
  t.equal((await reviewer.planTests('v2', null)).only, null)
  const done = await window.review.approve('It does what the plan says.', rounds.currentRound()?.goal)
  t.ok(done.ok, JSON.stringify(done))
  t.match(o.commits[0], /Tests: 2 of the page, those that this can touch, passed here\.$/)
})

for (const first of ['page', 'Go']) {
  test('review waits for both suites when ' + first + ' finishes first', async function (t) {
    const run = reviewer.runTests
    await openRound(t, 'sample.go')
    reviewer.runTests = run
    const release = {}
    for (const suite of ['page', 'Go']) {
      t.stub(gocoder.self, suite === 'page' ? 'jsTest' : 'goTest', () => new Promise(resolve => {
        release[suite] = () => resolve({ ok: true, passed: 1, tests: [{ result: 'pass' }] })
      }))
    }
    await window.review.diff()
    const pending = window.review.test({ go: true })
    await t.until(() => release.page && release.Go, 3000, 'both suites start')
    t.match(document.querySelector('#output').textContent, /Browser \+ Go tests running/)
    release[first]()
    await Promise.resolve()
    const text = reviewer.words(rounds.currentRound())
    release[first === 'page' ? 'Go' : 'page']()
    t.ok((await pending).tests.ok)
    t.match(text, /checking browser and Go results/)
    t.match(document.querySelector('#output').textContent, /Tests passed · 1 browser, 1 Go/)
  })
}

test('Go timings stay separate from browser coverage even with matching names', async function (t) {
  const rows = [{ name: 'same', file: 'one.test.js', ms: 3 }]
  t.stub(gocoder.self, 'jsTest', async () => ({ ok: true, passed: 1, durations: rows }))
  t.stub(gocoder.self, 'goTest', async () => ({ ok: true, tests: [{ name: 'same', result: 'pass', ms: 7 }] }))
  const result = await reviewer.runTests({ only: null, go: true })
  t.ok(result.ok)
  t.deepEqual(result.report.durations, rows)
  t.deepEqual(result.report.goDurations, [{ name: 'same', file: 'Go', ms: 7 }])
})

test('round console distinguishes empty, failed, and busy runs', async function (t) {
  const output = document.querySelector('#output')
  const busy = output.getAttribute('aria-busy')
  t.after(() => output.setAttribute('aria-busy', busy))
  output.setAttribute('aria-busy', 'false')
  let page = { ok: true, passed: 0 }
  t.stub(gocoder.self, 'jsTest', async () => page)
  const run = () => reviewer.runTests({ only: null, go: false })
  await run()
  t.match(output.textContent, /No tests ran/)
  page = { ok: false, passed: 2, failed: [{ name: 'fixture', message: 'expected' }] }
  await run()
  t.match(output.textContent, /Tests failed · 2\/3 browser passed, 1 failed, 0 skipped/)
  output.setAttribute('aria-busy', 'true')
  const before = Array.from(output.childNodes).filter(n => !n.dataset?.roundTests).map(n => n.textContent).join('')
  page = { ok: true, passed: 1 }
  await run()
  t.equal(output.textContent, before)
  const activity = document.querySelector('#testActivity')
  t.after(() => activity?.remove())
  t.match(activity.textContent, /Tests passed · 1 browser/)
  t.stub(gocoder.self, 'goTest', async () => ({ ok: false, tests: [{ name: 'TestExample', result: 'fail', output: 'wrong value' }] }))
  await reviewer.runTests({ only: { files: ['missing.js'], names: [] }, go: true }, { selection: 'null', page })
  const latest = document.querySelector('#testActivity')
  t.after(() => latest?.remove())
  t.match(latest.textContent, /Go checks/)
  t.ok(!latest.textContent.includes('browser'))
  t.equal(latest.querySelector('details').textContent, 'TestExamplewrong value')
})

test('review starts both suites together and keeps only passing checks', async function (t) {
  let pages = 0, go = 0, overlap = false
  t.stub(gocoder.self, 'jsTest', async function () {
    pages++
    await Promise.resolve()
    if (pages === 1) overlap = go === 1
    return { ok: pages > 1, passed: pages > 1 ? 1 : 0 }
  })
  t.stub(gocoder.self, 'goTest', async function () {
    go++
    return { ok: true, tests: [{ result: go === 2 ? 'fail' : 'pass' }] }
  })
  const passed = {}
  t.ok(!(await reviewer.runTests(null, passed)).ok)
  t.ok(overlap)
  t.ok((await reviewer.runTests(null, passed)).ok)
  t.deepEqual([pages, go], [2, 1])
  const next = {}
  t.ok(!(await reviewer.runTests(null, next)).ok)
  t.ok((await reviewer.runTests(null, next)).ok)
  t.deepEqual([pages, go], [3, 3])
})
test('review recovery retries only missing checks on the same revision', async function (t) {
  const passed = {}
  let pages = 0, go = 0
  t.stub(gocoder.self, 'jsTest', async function () { return { ok: true, passed: ++pages } })
  t.stub(gocoder.self, 'goTest', async function () {
    if (++go === 1) throw new Error('interrupted')
    return { ok: true, tests: [{ result: 'pass' }] }
  })
  const plan = { only: { files: [], names: ['first'] }, go: true }
  try { await reviewer.runTests(plan, passed) } catch (err) { t.equal(err.message, 'interrupted') }
  t.ok((await reviewer.runTests(plan, passed)).ok)
  t.deepEqual([pages, go], [1, 2])
  t.ok((await reviewer.runTests({ only: null, go: true }, passed)).ok)
  t.deepEqual([pages, go], [2, 2], 'broader coverage still runs')
  t.ok((await reviewer.runTests(plan, {})).ok)
  t.deepEqual([pages, go], [3, 3], 'a fresh revision has no passes')
})

test('round checks survive a reload, run only missing Go checks and reject changed inputs', async t => {
  let pages = 0, go = 0, output = 0, text = 'first', fail = false
  t.stub(window, 'selfFiles', () => ({'a.test.js':text}))
  t.stub(window, 'localGoTests', async () => ({}))
  t.stub(window, 'roundTestOutput', () => { output++; return () => {} })
  t.stub(gocoder.self, 'jsTest', async () => { pages++; return {ok:!fail, passed:2} })
  t.stub(gocoder.self, 'goTest', async () => { go++; return {ok:true, tests:[{result:'pass'}]} })
  // A fresh owner each time, as after a reload.
  const id = 'reload-' + Date.now()
  const run = (go = false, only = null) => reviewer.runTests({only, go}, {id, version:'v'})
  t.ok((await run()).ok)
  t.ok((await run()).ok)
  t.deepEqual([pages, go, output], [1,0,1])
  t.equal((await run(true)).go, 1)
  t.ok((await run(true)).ok)
  t.deepEqual([pages, go, output], [1,1,2])
  text = 'changed'
  fail = true
  t.ok(!(await run()).ok)
  fail = false
  t.ok((await run()).ok)
  t.ok((await run(false, {names:['extra'], files:[]})).ok)
  t.deepEqual([pages, go, output], [4,1,5])
})

test('same-tab pickup and review invalidate synced inputs, expired checks and missing Go manifests', async t => {
  const run = reviewer.runTests
  let pages = 0, go = 0, source = 'one', now = Date.now(), manifest = true
  t.stub(Date, 'now', () => now)
  t.stub(window, 'localGoTests', async () => { if (!manifest) throw Error('missing') })
  t.stub(gocoder.self, 'jsTest', async () => ({ok:true, passed:++pages}))
  t.stub(gocoder.self, 'goTest', async () => { go++; return {ok:true, tests:[{result:'pass'}]} })
  await openRound(t, 'sample.go', {selfFiles: () => ({'helper.js':source})})
  t.after(clearNotices)
  reviewer.runTests = run
  const wait = reviewerTools(() => window.review).find(tool => tool.name === 'review_wait')
  const pickup = async () => (await wait.execute({timeout:0, acknowledge:true, includeDiff:true})).tests
  await window.review.diff()
  const check = async () => t.ok((await window.review.test()).tests.ok)
  await check()
  t.ok((await pickup())?.ok)
  source = 'two' // the diff version is still v1
  t.ok(!await pickup())
  await check()
  t.deepEqual([pages,go], [2,2])
  now += 31 * 60 * 1000
  t.ok(!await pickup())
  await check()
  t.deepEqual([pages,go], [3,3])
  manifest = false
  t.ok(!await pickup())
  await check()
  t.deepEqual([pages,go], [3,4])
})

test('a timed poll delivers a late failure before retry and drops a stale success', async t => {
  const o = await openRound(t, 'a.js', {tests:{ok:false, problems:['failed']}})
  let release, source = 'one'
  t.stub(window, 'selfFiles', () => ({'helper.js':source}))
  const failedResult = o.tests
  let finished = false
  reviewer.runTests = async () => {
    if (++o.ran > 1) return {ok:true, page:1, go:0, problems:[]}
    await new Promise(resolve => { release = resolve })
    finished = true
    return failedResult
  }
  const poll = wait => reviewer.tests('', wait)
  t.ok(!await poll(0))
  await t.until(() => release, 3000, 'first suite started')
  release()
  await t.until(() => finished, 3000, 'suite completed')
  const failed = await poll(3000)
  t.ok(!failed.ok)
  t.equal(o.ran, 1)
  t.ok((await poll(3000)).ok)
  t.equal(o.ran, 2)
  source = 'two'
  t.ok((await poll(3000)).ok)
  t.equal(o.ran, 3)
})

test('review reuses developer checks, runs only missing suites and invalidates edits', async function (t) {
  const run = reviewer.runTests
  t.after(clearNotices)
  let pages = 0, go = 0
  t.stub(gocoder.self, 'jsTest', async function () { pages++; return { ok: true, passed: 1 } })
  t.stub(gocoder.self, 'goTest', async function () { go++; return { ok: true, tests: [{ result: 'pass' }] } })
  t.stub(window, 'localGoTests', async () => ({}))
  const o = await openRound(t, 'web/app/index.html', { beforeReview: async function () {
    reviewer.runTests = run
    let tool
    registerGoCoderTools({ registerTool(entry) { if (entry.name === 'test_round') tool = entry } })
    t.ok((await tool.execute({})).ok)
    t.deepEqual([pages, go], [1, 0], 'developer ran browser checks only')
    const line = document.querySelector('[data-round-tests]')
    const original = line.textContent
    t.match(original, /Full browser suite · \d+ ms$/)
    const changes = []
    const observer = new MutationObserver(records => changes.push(...records))
    observer.observe(line.parentNode, { childList: true, subtree: true, attributes: true, characterData: true })
    t.after(() => observer.disconnect())
    for (let i = 0; i < 2; i++) {
      t.ok((await tool.execute({})).ok)
      t.ok(line.isConnected)
      t.equal(line.textContent, original)
    }
    t.equal(changes.length, 0, 'cache hits leave console untouched')
    observer.disconnect()
    line.remove()
    t.ok((await tool.execute({})).ok)
    t.ok(!document.querySelector('[data-round-tests]'))
    t.equal(pages, 1)
  } })
  await window.review.diff()
  const receipt = await window.review.test()
  t.ok(receipt.tests.ok && receipt.reused)
  t.deepEqual([pages, go], [1, 0], 'submission preserves developer checks')
  t.ok((await window.review.test({ go: true })).tests.ok)
  t.deepEqual([pages, go], [1, 1], 'only Go was missing')
  t.ok((await window.review.test({ go: true })).tests.ok)
  t.deepEqual([pages, go], [1, 1], 'repeat review runs neither suite')
  o.version = 'v2'
  o.line = 'edited'
  await window.review.diff()
  t.ok((await window.review.test({ go: true })).tests.ok)
  t.deepEqual([pages, go], [2, 2], 'edited source needs both suites again')
})

test('protected review recovers an interrupted check without returning the submission', async function (t) {
  const file = 'web/app/js/rounds.js'
  const run = reviewer.runTests
  const o = await openRound(t, file, { rules: [file] })
  t.after(clearNotices)
  reviewer.runTests = run
  let pages = 0, go = 0
  t.stub(gocoder.self, 'jsTest', async function () { return { ok: true, passed: ++pages } })
  t.stub(gocoder.self, 'goTest', async function () {
    if (++go === 1) throw new Error('interrupted')
    if (go === 2) return { running: true, ok: false }
    return { ok: true, tests: [{ result: 'pass' }] }
  })
  await window.review.status()
  await window.review.diff()
  const at = rounds.currentRound().shownAt
  t.ok((await window.review.test({ go: true })).running)
  t.ok((await window.review.test()).running)
  t.ok((await window.review.test()).tests.ok)
  t.deepEqual([rounds.currentRound().shownAt, rounds.currentRound().state, pages, go, o.commits.length], [at, 'review', 1, 3, 0])
})

test('a change to more than scripts of the page runs all tests, and Go tests run for Go code', async function (t) {
  let files = []
  t.stub(gocoder.self, 'diff', async function () { return { ok: true, files: files.map(function (f) { return { file: f } }), diff: '', truncated: false, rules: [] } })
  t.stub(gocoder.self, 'touched', async function () { return { ok: true, tests: [], more: false } })
  const plan = async function (names) { files = names; return reviewer.planTests(names.join(), { run: [] }) }
  t.equal((await plan(['web/app/index.html'])).only, null)
  t.deepEqual(await plan(['web/llms.txt', 'web/app/js/tscode.worker.js']), { only: { files: ['web/app/js/tscode.test.js'], names: [] }, go: false })
  t.deepEqual(await plan(['gocoder.go']), { only: null, go: true })
  // A change that no test knows of runs all.
  const ran = []
  t.stub(gocoder.self, 'jsTest', async function (options) { ran.push(options && options.only ? 'some' : 'all'); return { ok: true, passed: options && options.only ? 0 : 9 } })
  t.stub(gocoder.self, 'goTest', async function () { throw new Error('no Go changed') })
  const result = await reviewer.runTests({ only: { files: ['x.test.js'], names: [] }, go: false })
  t.deepEqual([ran, result.ok, result.all, result.page], [['some', 'all'], true, true, 9])
  t.stub(gocoder.self, 'jsTest', async function () { return { ok: true, passed: 3, missing: ['no such test'] } })
  t.match((await reviewer.runTests({ only: { files: [], names: ['no such test'] }, go: false })).problems[0], /no such test/)
})

test('round tests require the editor checkout even when the project name stays the same', function (t) {
  let ref = 'test'
  const session = projectSession(new MapStore(), name => ({ name, host: 'github.com', repo: 'gocoderio/gocoder', ref }))
  function allowed(name) {
    try { reviewer.requireTestCheckout(name, session); return true } catch (_) { return false }
  }
  t.ok(!allowed('gocoder'))
  session.bind('gocoder')
  t.ok(allowed(''))
  t.ok(!allowed('other'))
  ref = 'main'
  t.ok(!allowed('gocoder'))
})

test('Rounds shows a replaced link as disconnected before first contact', function (t) {
  t.stub(window, 'reviewLink', function (code, name, side, change) {
    change('replaced')
    return { close() {} }
  })
  t.after(() => reviewer.turnOff())
  reviewer.turnOn('test-' + crypto.randomUUID(), true)
  const box = document.createElement('div')
  reviewer.panel(box, function () {})
  t.match(box.textContent, /Reviewer disconnected/)
  t.ok(!box.querySelector('p'))
})

test('Rounds offers one copy button before and after reviewer pairing', async function (t) {
  await openRound(t, 'a.js')
  const check = function () {
    const box = document.createElement('div')
    reviewer.panel(box, function () {})
    t.ok(!box.querySelector('textarea'))
    const labels = Array.from(box.querySelectorAll('button'), b => b.textContent)
    t.deepEqual(labels.filter(label => /^Copy/.test(label)), ['Copy reviewer instructions'])
    const menu = box.querySelector('.rdMore')
    t.ok(!menu.open && menu.querySelector('.rnSound'))
    t.ok(menu.textContent.includes('Disconnect reviewer'))
    const connected = !!reviewer.info().checkedAt
    t.ok(menu.textContent.includes('Copy reviewer instructions'))
    t.equal(box.textContent.includes('Anyone with the link'), !connected)
    t.ok(!/[0-9a-f]{32}/.test(box.innerHTML), 'the code is not on the screen')
  }
  check()
  await window.review.status()
  check()
})

test('the one message has the page, the code and what to do', async function (t) {
  const o = await openRound(t, 'a.js')
  let copied = ''
  t.stub(navigator.clipboard, 'writeText', async function (text) { copied = text })
  const box = document.createElement('div')
  reviewer.panel(box, function () {})
  press(Array.from(box.querySelectorAll('button')).find(b => b.textContent === 'Copy reviewer instructions'))
  await t.until(function () { return copied }, 2000)
  t.equal(copied, reviewer.text())
  t.match(copied, new RegExp('\\n' + location.origin.replaceAll('.', '\\.') + '/\\S*app/reviewer\\.html#' + o.code + '\\n'))
  t.match(copied, /In the browser that has GoCoder open/)
  t.match(copied, /cua_repl.*separate in-app reviewer tab.*fetchTools.*WebMCP/)
  t.match(copied, /Include findings in the GoCoder decision/)
  t.match(box.textContent, /same browser profile that has GoCoder open/)
  t.ok(copied.includes('\n' + new URL('reviewer.html', location.href).href + '#'), 'use the current editor directory')
  t.equal(copied.split(o.code).length, 2, 'the code is there once')
  for (const what of ['review_wait with acknowledge: true', 'ready without round.acknowledgedAt', 'review_ack', 'On a stale receipt', 'review.diff', 'review.test', 'review.approve', 'review.sendBack', 'review.say', 'Never review your own work']) t.ok(copied.includes(what), what)
  reviewer.turnOff()
  t.equal(reviewer.text(), '')
})

test('tests that failed can run again on the same changes, and still nothing is committed until all pass', async function (t) {
  t.stub(window, 'localGoTests', async () => ({}))
  const o = await openRound(t, 'a.js', { tests: { ok: false, page: 2, go: 4, skipped: 0, problems: ['page tests: x: it took more than 10 seconds'] } })
  t.after(clearNotices)
  await window.review.diff()
  t.equal((await window.review.test()).tests.ok, false)
  t.equal((await window.review.approve('It does what the plan says.', rounds.currentRound()?.goal)).error.kind, 'tests')
  t.deepEqual([o.ran, o.commits.length], [2, 0], 'they ran again, and failed again')
  o.tests = { ok: true, page: 3, go: 4, skipped: 0, problems: [] }
  t.equal((await window.review.test()).tests.ok, true)
  t.equal((await window.review.test()).tests.ok, true)
  t.equal(o.ran, 3, 'a good result stays')
  t.ok((await window.review.approve('It does what the plan says.', rounds.currentRound()?.goal)).ok)
  t.deepEqual([o.ran, o.commits.length], [3, 1])
})

test('a review that waits for the person offers a second chat, which has it once it is there', async function (t) {
  const refresh = reviewerTicks(t)
  const o = await openRound(t, 'a.js')
  t.ok(!document.querySelector('.rvOffer'), 'not while a second chat reviews')
  reviewer.turnOff()
  await gocoder.rounds.review({ message: 'Again' })
  t.match(document.querySelector('.rvBar .rvOffer').textContent, /Enable cross-app review/)
  document.querySelector('.rvOffer button').click()
  t.equal(reviewer.info().on, false, 'a click of a script does not turn it on')
  document.querySelector('.rvBar textarea').value = 'What the person wrote'
  reviewer.turnOn(o.name + '-2')
  refresh()
  t.ok(document.querySelector('.rvOffer'), 'the second chat is not there yet')
  reviewer.client(/#([0-9a-f]{32})\n/.exec(reviewer.text())[1], o.name + '-2')
  await window.review.status()
  refresh()
  t.ok(document.querySelector('.rvSecond'))
  t.ok(!document.querySelector('.rvOffer'))
  t.equal(document.querySelector('.rvBar textarea').value, 'What the person wrote')
})

test('a review that a second chat may not answer does not offer one', async function (t) {
  await openRound(t, 'a.js')
  reviewer.turnOff()
  await gocoder.rounds.review({ message: 'Again', forPerson: 'it asks for a click' })
  t.ok(document.querySelector('.rvBar') && !document.querySelector('.rvOffer'))
})

// otherTab puts a round of another tab in the list, as that tab would.
function otherTab(more) {
  const list = JSON.parse(localStorage.getItem('gocoder.rounds')) || []
  const round = Object.assign({ id: 'round-other', goal: 'That of another chat', started: Date.now(), state: 'working', tab: 'another', rev: 1 }, more)
  localStorage.setItem('gocoder.rounds', JSON.stringify(list.concat([round])))
}

test('the second chat gets the review of a tab that is open, and is told when the tab of its round was closed', async function (t) {
  await openRound(t, 'a.js')
  const mine = (await gocoder.rounds.status()).round.id
  otherTab({ state: 'review', shownAt: 1 })
  t.equal((await window.review.wait(1000)).round.id, mine, 'the other one waits longer, but its tab is closed')
  const gone = await reviewer.handle('answer', { answer: 'approve', note: 'It looks right to me.', round: 'round-other' }, Object.assign({ id: 'x', asked: true }, await rounds.turn('round-other')))
  t.equal(gone.error.kind, 'gone')
  t.match(gone.hint, /Go on with review\.status\(\)/)
  t.equal((await gocoder.rounds.list()).rounds.pop().state, 'review', 'nothing was done to it')
})

test('the same question twice is answered twice, and done once', async function (t) {
  const o = await openRound(t, 'a.js')
  t.after(clearNotices)
  await window.review.diff()
  const channel = new BroadcastChannel(o.name)
  t.after(function () { channel.close() })
  const answers = []
  channel.onmessage = function (event) { if (event.data.to === 'reviewer') answers.push(JSON.parse(event.data.body)) }
  const sent = BroadcastChannel.prototype.postMessage
  let message = null
  t.stub(BroadcastChannel.prototype, 'postMessage', function (m) { if (m && m.to === 'gocoder' && /"op":"answer"/.test(m.body)) message = m; return sent.call(this, m) })
  t.ok((await window.review.sendBack('The b should be a c.')).ok)
  await gocoder.rounds.review({ message: 'Again' })
  const id = JSON.parse(message.body).id
  const replies = () => answers.filter(a => a.id === id)
  sent.call(channel, message)
  await t.until(() => replies().length >= 2, 2000)
  const last = replies()[1]
  t.deepEqual(last, replies()[0], 'both replies match')
  t.deepEqual([last.id, last.result.ok], [JSON.parse(message.body).id, true], 'the same answer')
  const round = (await gocoder.rounds.status()).round
  t.deepEqual([round.state, round.reviews.length], ['review', 1], 'the review that opened since is not sent back')
})

test('an answer does not count for a review that opened after the one that was read', async function (t) {
  await openRound(t, 'a.js')
  t.after(clearNotices)
  await window.review.status()
  await window.review.diff()
  await t.wait(5)
  await gocoder.rounds.review({ message: 'Another try' })
  t.equal((await window.review.approve('It does what the plan says.', rounds.currentRound()?.goal)).error.kind, 'changed')
  t.equal((await window.review.sendBack('The b should be a c.')).error.kind, 'changed')
  await window.review.status()
  t.ok((await window.review.sendBack('The b should be a c.')).ok, 'once it looked again')
})

test('with nothing to do, the second chat is told in how many seconds to look again', async function (t) {
  await openRound(t, 'a.js')
  t.after(clearNotices)
  t.equal((await window.review.status()).lookAgain, undefined, 'there is a review')
  await window.review.sendBack('The b should be a c.')
  const none = await window.review.status()
  t.equal(none.lookAgain, 30)
  t.match(none.hint, /^Look again in 30 seconds\./)
  t.equal(rounds.lookAgain(Date.now() - 11 * 60000).lookAgain, 300, 'after 10 minutes, every 5')
  t.equal(rounds.lookAgain(Date.now() - 11 * 60000, true).lookAgain, 60, 'but each minute while the person has something to answer')
})

test('the person reads in Rounds what the second chat says, and gets a notice when it needs them', async function (t) {
  const o = await openRound(t, 'a.js')
  t.after(clearNotices)
  const body = document.body.appendChild(document.createElement('div'))
  t.after(function () { body.remove() })
  const shown = function () { body.textContent = ''; reviewer.panel(body, function () {}); return body.textContent }
  t.match(reviewer.text(), /await review\.say\("text"\)/)
  t.match(shown(), /Waiting for the reviewer to connect/)
  t.match(reviewer.text(), /review_say/)
  const say = reviewerTools(() => window.review).find(tool => tool.name === 'review_say')
  t.equal((await say.execute({ text: '  ' })).error.kind, 'input')
  t.ok((await say.execute({ text: 'I am connected.' })).ok, 'also before it looked at a round')
  t.ok(!/Waiting for the reviewer to connect/.test(shown()), 'it has come')
  t.match(shown(), /I am connected\./)
  // only there: the goal of a round, which the page shows too, may have these words
  t.ok(!/needs you/.test(document.querySelector('#roundNotices')?.textContent), 'no notice')
  await window.review.status()
  t.ok((await say.execute({ text: '<b>May</b> I open the page?', needsMe: true })).ok)
  t.match(shown(), /A round of a test · it needs you, in its chat<b>May<\/b> I open the page\?.*I am connected\./s, 'the newest first, and as text')
  t.equal(body.querySelector('b'), null)
  t.match(document.querySelector('#roundNotices').textContent, /The reviewer chat needs you/)
  const said = (await gocoder.rounds.status()).reviewer.said
  t.deepEqual(said.map(function (m) { return [m.text, m.needed] }), [['I am connected.', false], ['<b>May</b> I open the page?', true]])
  t.equal((await gocoder.rounds.status()).round.state, 'review', 'a message answers nothing')
  t.equal(o.commits.length, 0)
})

test('a message about a round of another project shows only in the tab of that project', async function (t) {
  await openRound(t, 'a.js')
  t.after(clearNotices)
  const body = document.body.appendChild(document.createElement('div'))
  t.after(function () { body.remove() })
  const shown = function () { body.textContent = ''; reviewer.panel(body, function () {}); return body.textContent }
  // the rounds of all projects are in one list, and two can have the same goal
  const key = 'gocoder.rounds'
  const other = { id: 'jstest-shop', started: Date.now() + 1000, state: 'review', rev: 1, tab: 'another', project: 'shop', goal: 'A round of a test' }
  localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key) || '[]').concat([other])))
  t.after(function () { localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key) || '[]').filter(function (r) { return r.id !== other.id }))) })
  const say = function (id, text, about) { return reviewer.handle('say', { text: text, needed: true, about: about }, { id: id, asked: false }) }
  await say('m1', 'About nothing.')
  await say('m2', 'About the shop.', other.id)
  await say('m3', 'About GoCoder.', rounds.currentRound().id)
  await say('m4', 'About a lost one.', 'jstest-lost')
  let project = ''
  t.stub(projectBar, 'active', function () { return project })
  const texts = function () { shown(); return Array.from(body.querySelectorAll('.rdSaid > div'), function (e) { return e.lastChild.textContent + (e.className ? ' !' : '') }) }
  t.deepEqual(texts(), ['About a lost one. !', 'About GoCoder. !', 'About nothing. !'])
  project = 'shop'
  t.deepEqual(texts(), ['About a lost one. !', 'About the shop. !', 'About nothing. !'])
  localStorage.setItem(key, JSON.stringify(JSON.parse(localStorage.getItem(key)).map(function (r) { return r.id === other.id ? Object.assign(r, { state: 'committed' }) : r })))
  t.deepEqual(texts(), ['About a lost one. !', 'About the shop.', 'About nothing. !'], 'its round is over')
  t.ok(rounds.isHere({ goal: other.goal }) && rounds.isOver({ goal: other.goal }), 'an older message has only the goal')
})

test('the messages stay open when the panel is made again, and need nobody once the round is over', async function (t) {
  await openRound(t, 'a.js')
  t.after(clearNotices)
  const body = document.body.appendChild(document.createElement('div'))
  t.after(function () { body.remove() })
  const again = function () { body.textContent = ''; reviewer.panel(body, function () {}) }
  const list = function () { return body.querySelector('.rdSaid').closest('details') }
  // set opens or closes, as a click does, and waits until the page has heard of it.
  const set = async function (details, open) {
    if (details.open === open) return
    const heard = new Promise(function (resolve) { details.addEventListener('toggle', resolve, { once: true }) })
    details.open = open
    await heard
  }
  t.after(async function () { if (body.querySelector('.rdSaid')) await set(list(), false) })
  await window.review.status()
  for (let i = 0; i < 12; i++) await reviewer.handle('say', { text: 'Line\n'.repeat(5) + i }, { id: 'm' + i, asked: false })
  await reviewer.handle('say', { text: 'Please press Approve.', needed: true, about: rounds.currentRound().id }, { id: 'last', asked: false })
  again()
  t.equal(list().open, false, 'closed at first')
  t.equal(list().firstChild.textContent, 'Reviewer needs you \u00b7 Messages')
  await set(list(), true)
  const box = body.querySelector('.rdSaid')
  const moved = new Promise(function (resolve) { box.addEventListener('scroll', resolve, { once: true }) })
  box.scrollTop = 40
  await moved
  const position = box.scrollTop
  t.ok(position > 0)
  again()
  t.equal(list().open, true)
  t.equal(body.querySelector('.rdSaid').scrollTop, position)
  await set(list(), false)
  again()
  t.equal(list().open, false, 'the person closed it')
  const menu = body.querySelector('.rdMore')
  await set(menu, true)
  again()
  t.ok(body.querySelector('.rdMore').open)
  await set(body.querySelector('.rdMore'), false)
  await gocoder.rounds.end({ state: 'committed' })
  again()
  t.equal(list().firstChild.textContent, 'Reviewer messages')
  t.match(body.textContent, /Please press Approve\./, 'it is still there to read')
  t.ok(!/needs you/.test(body.textContent) && !body.querySelector('.rdNeeds'))
})

test('a message of the second chat has a limit, never the secret code, and counts once', async function (t) {
  const o = await openRound(t, 'a.js')
  t.after(clearNotices)
  t.equal((await window.review.say('')).error.kind, 'input')
  t.equal((await window.review.say('a'.repeat(2001))).error.kind, 'input')
  const secret = await window.review.say('The code is ' + o.code)
  t.equal(secret.error.kind, 'input')
  t.ok(!JSON.stringify(secret).includes(o.code), 'nor does the answer have it')
  const turn = { id: 'one', asked: false }
  await reviewer.handle('say', { text: 'Once.' }, turn)
  t.ok((await reviewer.handle('say', { text: 'Once.' }, turn)).ok)
  t.deepEqual(reviewer.info().said.map(function (m) { return m.text }), ['Once.'])
  for (let i = 0; i < 35; i++) await reviewer.handle('say', { text: 'Message ' + i }, { id: 'm' + i, asked: false })
  const body = document.createElement('div')
  reviewer.panel(body, function () {})
  t.equal(body.querySelectorAll('.rdSaid > div').length, 30, 'the last 30 are kept')
  t.equal(reviewer.info().said.length, 5)
})

test('a send-back keeps the reviewer listening for corrections for ten minutes', async function (t) {
  await openRound(t, 'a.js')
  t.after(clearNotices)
  await window.review.diff()
  const waits = []
  t.stub(window.review, 'wait', async ({ timeout }) => {
    waits.push(timeout)
    return waits.length <= 2 ? { timedOut: true } : { ready: true }
  })
  t.ok((await window.review.sendBack('Correct the line.')).ok)
  t.deepEqual(waits, [5000, 13000, 13000, 13000])
  const early = await window.review.next(5)
  t.equal(early.error.kind, 'early')
  t.match(early.error.message, /send-back/)
  t.match(reviewer.text(), /same browser operation before reporting/)
  const list = JSON.parse(localStorage.getItem('gocoder.rounds'))
  list[list.length - 1].sentBackAt -= 10 * 60000
  localStorage.setItem('gocoder.rounds', JSON.stringify(list))
  t.ok((await window.review.next(5)).ok)
})

test('after a commit the second chat goes on listening for 10 minutes', async function (t) {
  await openRound(t, 'a.js')
  t.after(clearNotices)
  await window.review.diff()
  t.ok((await window.review.approve('It does what the plan says.', rounds.currentRound()?.goal)).ok)
  const early = await window.review.next(30)
  t.equal(early.error.kind, 'early')
  t.match(early.hint, /review_wait with acknowledge: true and includeDiff: true immediately after each timeout/)
  t.match(reviewer.text(), /immediately repeat step 2 after each decision and empty timeout/)
  t.equal(reviewer.info().next, null, 'it has not gone')
  const list = JSON.parse(localStorage.getItem('gocoder.rounds'))
  list[list.length - 1].ended -= 10 * 60000
  localStorage.setItem('gocoder.rounds', JSON.stringify(list))
  t.ok((await window.review.next(30)).ok)
  t.ok(reviewer.info().next > Date.now())
})

test('the tests run ahead once a review is open, and a second question gets its own answer', async function (t) {
  const waits = []
  t.stub(gocoder.self, 'touched', async function () { return { ok: true, functions: [], tests: [{ name: 'near', steps: 1 }], loose: [], more: false } })
  const o = await openRound(t, 'web/app/js/agentview.js', { ahead: true, during: function () { return new Promise(function (resolve) { waits.push(resolve) }) } })
  t.after(clearNotices)
  await t.until(function () { return waits.length === 1 }, 2000)
  t.deepEqual([o.ran, o.plan.only.names], [1, ['near']], 'nobody asked yet')
  const status = await window.review.status()
  t.match(status.hint, /has started the tests/)
  const near = window.review.test({ run: ['near'] })
  const other = window.review.test({ run: ['other'] })
  await t.wait(50)
  t.equal(o.ran, 1, 'the other one waits')
  o.tests = { ok: true, all: false, page: 1, go: 0, skipped: 0, problems: [] }
  waits[0]()
  t.equal((await near).tests.page, 1)
  await t.until(function () { return waits.length === 2 }, 2000)
  t.deepEqual(o.plan.only.names, ['other'])
  o.tests = { ok: true, all: false, page: 2, go: 0, skipped: 0, problems: [] }
  waits[1]()
  t.equal((await other).tests.page, 2)
  t.equal(o.ran, 2)
})

test('the person sees that the second chat is called, and for how long', async function (t) {
  await openRound(t, 'a.js')
  t.after(clearNotices)
  await window.review.status()
  await gocoder.rounds.review({ message: 'Again' })
  const round = (await gocoder.rounds.status()).round
  const words = function (more) { return reviewer.words(Object.assign({}, round, { id: 'another' }, more)) }
  t.match(words({ shownAt: Date.now() + 5 }), /^It is on another review now, and comes to this one after it\./)
  await window.review.status()
  await window.review.sendBack('The b should be a c.') // it is done with that one
  t.match(words({ shownAt: Date.now() + 5 }), /^It is called now\. 0 s so far\.$/)
  t.match(words({ shownAt: Date.now() - 200000 }), /No receipt after 60 seconds/)
  t.equal(reviewer.busy(Object.assign({}, round, { id: 'another' })), false)
  await window.review.status()
  t.equal(reviewer.info().status, 'Watching')
  const checked = reviewer.info().checkedAt
  t.stub(Date, 'now', () => checked + 60000)
  t.equal(reviewer.info().status, 'Idle')
})

// The page of a program kept 20 of something and threw away the rest, and what its agent wrote for the reviewer was cut.
const LIMITED = '--- a/web/app/js/links.js\n+++ b/web/app/js/links.js\n@@ -1,2 +1,3 @@\n a\n+const MOST_SHOWN = 20 // of the links\n b\n'
async function openLimited(t, more) {
  const o = await openRound(t, 'web/app/js/links.js', Object.assign({ beforeReview: async function () {
    t.stub(gocoder.self, 'diff', async function () { return { ok: true, error: null, files: [{ file: 'web/app/js/links.js', status: 'changed', added: 1, removed: 0 }], diff: LIMITED, version: 'v1', truncated: false, rules: [] } })
    t.stub(gocoder.projects, 'files', async function () { return { 'web/app/js/links.js': 'a\nconst MOST_SHOWN = 20 // of the links\nconst WAIT = 5000\n', 'web/app/js/other.js': 'list.slice(-60)\n' } })
  }, blocked: true }, more))
  return o
}
const SAID_OF = { name: 'MOST_SHOWN', reached: 'The oldest is thrown away.', lost: 'Its history.', seen: 'No.', why: 'A short list.' }

test('no review opens while a limit has nothing said about it, and the agent hears which', async function (t) {
  const o = await openLimited(t)
  t.equal(o.shown.error.kind, 'limits')
  t.match(o.shown.error.message, /MOST_SHOWN = 20/)
  t.match(o.shown.hint || o.shown.error.hint, /reached, lost, seen, why/)
  t.equal(rounds.currentRound().state, 'working')
  t.equal((await gocoder.rounds.review({ message: 'M', summary: 'S', limits: [Object.assign({}, SAID_OF, { lost: '' })] })).error.kind, 'limits')
  t.ok((await gocoder.rounds.review({ message: 'M', summary: 'S', limits: [SAID_OF] })).ok)
  t.match(document.querySelector('.rvLimits').textContent, /1 limit that this adds or changes.*MOST_SHOWN = 20.*Lost: Its history\./)
})

test('the reviewer gets the limits of the round, those nearby, and those of the program', async function (t) {
  await openLimited(t)
  t.ok((await gocoder.rounds.review({ message: 'M', summary: 'S', limits: [SAID_OF] })).ok)
  const s = await review.status()
  t.deepEqual(s.round.limits.map(function (one) { return [one.name, one.value, one.lost] }), [['MOST_SHOWN', '20', 'Its history.']])
  const got = await review.ack(s.round.id, s.round.shownAt, true)
  t.deepEqual([got.limits.nearby.map(function (one) { return one.name }), got.limits.more], [['WAIT'], 0])
  const all = await review.limits()
  t.deepEqual([all.count, all.next, all.limits.map(function (one) { return one.file + ':' + one.line })], [3, undefined, ['web/app/js/links.js:2', 'web/app/js/links.js:3', 'web/app/js/other.js:1']])
  t.deepEqual((await review.limits(2)).limits.length, 1)
})

test('a long summary reaches the reviewer whole, and one that is too long is refused', async function (t) {
  await openLimited(t)
  const words = 'What it does. ' + 'x'.repeat(3000) + ' Not done: the end.'
  t.ok((await gocoder.rounds.review({ message: 'M', summary: words, limits: [SAID_OF] })).ok)
  t.equal((await review.status()).round.summary, words)
  await review.diff()
  t.ok((await review.sendBack('Say what the end is.')).ok)
  const long = await gocoder.rounds.review({ message: 'M', summary: 'x'.repeat(6001) })
  t.deepEqual([long.error.kind, rounds.currentRound().state], ['input', 'working'])
  t.match(long.error.message, /6001 characters, and may have 6000/)
  // what was said of the limit holds
  t.ok((await gocoder.rounds.review({ message: 'M', summary: 'S' })).ok)
  t.equal((await review.status()).round.limits[0].lost, 'Its history.')
})

test('the plan says how the program is used, to the person and to the reviewer', async function (t) {
  t.after(function () { return gocoder.rounds.end() })
  await gocoder.rounds.start('Use')
  const without = await gocoder.rounds.plan({ files: ['web/app/js/links.js'], changes: 'A' })
  t.match(without.hint, /does not say how the program is used/)
  t.match(document.querySelector('.plUse').textContent, /the agent did not say/)
  const plan = await gocoder.rounds.plan({ files: ['web/app/js/links.js'], changes: 'B', use: 'A whole night, nobody watching.' })
  t.ok(!/does not say/.test(plan.hint))
  t.match(document.querySelector('.plUse').textContent, /A whole night, nobody watching\./)
  t.equal(rounds.currentRound().plan.use, 'A whole night, nobody watching.')
  t.equal((await gocoder.rounds.plan({ files: ['a'], changes: 'x'.repeat(6001) })).error.kind, 'input')
  t.match(reviewer.text.toString() + '', /Object to limits/)
})

test('what GoCoder did not look at for limits is never an empty list', async function (t) {
  await openLimited(t)
  t.ok((await gocoder.rounds.review({ message: 'M', summary: 'S', limits: [SAID_OF] })).ok)
  t.stub(gocoder.projects, 'files', async function () { return { 'web/app/js/links.js': 'const WAIT = 5000\n', 'run.py': 'MAX = 20', 'a.test.js': 'const MAX = 20' } })
  t.deepEqual((await review.limits()).notRead, { 'a test': 1, 'a language that GoCoder does not read for limits': 1 })
  t.stub(gocoder.projects, 'files', async function () { return { ok: false, error: { kind: 'internal', message: 'no such project' } } })
  const none = await review.limits()
  t.deepEqual([none.ok, none.count], [false, undefined])
  t.match(none.error.message, /could not be read, so their limits are not known/)
  const s = await review.status()
  const got = await review.ack(s.round.id, s.round.shownAt, true)
  t.ok(got.ok)
  t.match(got.limits.notRead[0].why, /could not be read/)
})

test('the person and the reviewer see what is taken away, and what is too long to look at', async function (t) {
  await openRound(t, 'web/app/js/links.js', { blocked: true, beforeReview: async function () {
    t.stub(gocoder.self, 'diff', async function () { return { ok: true, error: null, files: [{ file: 'web/app/js/links.js', status: 'changed', added: 0, removed: 1 }], diff: '--- a/web/app/js/links.js\n+++ b/web/app/js/links.js\n@@ -1,2 +1 @@\n a\n-const MOST_SHOWN = 20\n', version: 'v1', truncated: true, rules: [] } })
  } })
  const round = rounds.currentRound()
  t.deepEqual([round.state, round.limitsRemoved[0].name, round.limitsNotRead[0].file], ['review', 'MOST_SHOWN', 'the end of the changes'])
  t.match(document.querySelector('.rvLimits').textContent, /No limit found that this adds or changes, 1 not looked at.*Taken away: MOST_SHOWN = 20.*Not looked at: the end of the changes/)
})

test('a change to what finds the limits is the person\'s to commit', function (t) {
  t.deepEqual(reviewer.rules(['web/app/js/limits.js', 'web/app/js/links.js'], []), ['web/app/js/limits.js'])
})

// ---- What the second chat sees beside the changes ----

// openProject shows a review of the project jstest-seen with files, of which main.ts was changed last.
async function openProject(t, files, more) {
  const name = 'jstest-seen', dir = '/' + PROJECTS + '/' + name
  if (easyfs.exists(dir)) { if (easyfs.exists(dir + '/.gocoder')) easyfs.remove(dir + '/.gocoder'); await gocoder.projects.remove(name) }
  t.ok((await gocoder.projects.create(name, files)).ok)
  const set = function (file, time) { fs.utimes(dir + '/' + file, time, time, function () {}) }
  Object.keys(files).forEach(function (file) { set(file, 1000) })
  set('main.ts', 2000)
  for (const [file, time] of Object.entries(more || {})) set(file, time)
  const o = await openRound(t, 'web/app/js/links.js')
  const mine = Object.assign({}, rounds.currentRound(), { project: name, repo: 'a/b', branch: 'gocoder/x' })
  t.stub(rounds, 'currentRound', function () { return mine })
  t.stub(gocoder.repo, 'diff', async function () { return { ok: true, error: null, files: [{ file: 'main.ts', status: 'changed' }], diff: '+a', version: 'v1', truncated: false } })
  t.after(function () { gocoder.web.close(); return gocoder.projects.remove(name) })
  const ask = function (op, args) { return reviewer.handle(op, args || {}, { id: 'x', round: null }) }
  return { name: name, dir: dir, ask: ask, round: mine, o: o }
}
const HIDDEN = 'Zq7-very-hidden-value'
const SEEN = {
  '.gitignore': '*.log\n.env\n', 'main.ts': 'console.log(1)\n', 'index.html': '<p id="p">hi</p><script type="module" src="/main.ts"></script>',
  '.env': 'TOKEN_OF_X=' + HIDDEN + '\nMODE=development\n', '.env.example': 'TOKEN_OF_X=\n', 'config/Server.PEM': 'x', 'config/secrets.json': '{"a": "' + HIDDEN + '2"}', 'src/secrets.ts': 'export const readable = 1\n',
  'errors.log': 'ERROR seller skipped\nused ' + HIDDEN + '\npassword=hunter2hunter2\n', 'old.log': 'ERROR from before\n',
}

test('review.files lists all files, with what git leaves out, the logs, and which are older than the code', async function (t) {
  const s = await openProject(t, SEEN, { 'errors.log': 3000 })
  const got = await s.ask('files')
  const of = function (file) { return got.files.find(function (f) { return f.file === file }) }
  t.deepEqual([got.ok, got.count, got.next, got.lastChange], [true, 10, undefined, new Date(2000000).toISOString()])
  t.deepEqual(of('errors.log'), { file: 'errors.log', size: SEEN['errors.log'].length, written: new Date(3000000).toISOString(), ignored: true, log: true, beforeLastChange: false })
  t.equal(of('old.log').beforeLastChange, true)
  t.deepEqual([of('main.ts').status, of('main.ts').log, of('index.html').status], ['changed', undefined, undefined])
  t.deepEqual(got.files.filter(function (f) { return f.secret }).map(function (f) { return f.file }), ['.env', 'config/Server.PEM', 'config/secrets.json'])
  t.deepEqual((await s.ask('files', { logs: true })).files.map(function (f) { return f.file }), ['errors.log', 'old.log'])
  t.ok(!JSON.stringify(got).includes(HIDDEN))
  // many come in parts
  t.stub(window, 'projectFiles', function () { return Array.from({ length: 2300 }, function (_, i) { return 'main.ts' }) })
  let all = 0, parts = 0
  for (let from = 0; from !== undefined; parts++) { const part = await s.ask('files', { from: from }); all += part.files.length; t.ok(JSON.stringify(part.files).length <= 55000); from = part.next }
  t.equal(all, 2300)
  t.ok(parts > 2)
})

test('the second chat cannot read files for secrets, in any way, and keys in logs are covered', async function (t) {
  const s = await openProject(t, SEEN)
  for (const file of ['.env', './.env', './/.env', '.env/', '.env/.', 'config/Server.PEM', 'config/secrets.json']) {
    const got = await s.ask('read', { file: file })
    t.deepEqual([file, got.ok, got.error && got.error.kind], [file, false, 'protected'])
  }
  t.equal((await s.ask('read', { file: 'config/../.env' })).ok, false)
  t.equal((await s.ask('grep', { pattern: 'very-hidden' })).matches.every(function (m) { return m.file === 'errors.log' }), true)
  for (const files of [['.env'], ['*'], ['.*'], ['config']]) {
    const got = await s.ask('grep', { pattern: 'hidden|TOKEN_OF_X=Z|^x$', options: { files: files, context: 3 } })
    t.ok(!JSON.stringify(got).includes(HIDDEN), JSON.stringify([files, got]))
    t.ok(!(got.matches || []).some(function (m) { return /\.env$|secrets\.json|PEM/.test(m.file) }), JSON.stringify([files, got]))
  }
  t.equal((await s.ask('uses', { name: 'x', options: { file: '.env' } })).error.kind, 'protected')
  t.ok(!JSON.stringify(await s.ask('limits')).includes('.env"'))
  const log = await s.ask('read', { file: 'errors.log' })
  t.match(log.text, /seller skipped/)
  t.match(log.text, /used \[covered\]/)
  t.match(log.text, /password=\[covered\]/)
  t.ok(!log.text.includes(HIDDEN) && !log.text.includes('hunter2'))
  // code is code, whatever its name: nothing of it can be hidden so
  t.match((await s.ask('read', { file: 'src/secrets.ts' })).text, /readable/)
  t.equal((await s.ask('read', { file: '.env.example' })).ok, true)
})

test('files for secrets are known by many names, and code and logs of code never count as one', async function (t) {
  const s = await openProject(t, SEEN)
  const secret = ['.env', '.envrc', '.env.local', '.env2', 'prod.env', 'config/app.env', '.env-old', '.env~', '.env copy', 'secrets.env', 'prod.env.local', '.dev.vars', 'terraform.tfvars', 'a.tfvars.json', 'firebase-adminsdk-x1.json', 'google-credentials.json', 'googleCredentials.json', 'my-secrets.json', 'aws_secret.txt', 'token.txt', 'credentials', 'service-account.json', 'id_rsa', 'a.key', '.aws/config', '.npmrc']
  const open = ['.env.example', 'a.env.sample', 'env.ts', '.environment.md', 'src/secrets.ts', 'token.go', 'src/log/writer.ts', 'web/logs/index.ts', 'internal/log/log.go', 'secretary.json', 'tokenizer.json', 'package.json', 'id_rsa.pub', 'environment.txt', 'main.ts']
  const all = {}
  secret.concat(open).forEach(function (file) { all[file] = 'const token = readToken(user)\n' })
  t.stub(gocoder.projects, 'read', async function (name, file, options) { return { ok: true, text: options.text ? options.text(file, all[file]) : all[file] } })
  for (const file of secret) t.equal((await s.ask('read', { file: file })).error && 'refused', 'refused', file)
  for (const file of open) t.equal((await s.ask('read', { file: file })).text, all[file], file)
})

test('no piece of a value from a file for secrets shows, however it stands there and wherever an answer is cut', async function (t) {
  const keys = Array.from({ length: 9 }, function (_, i) { return 'Zq' + i + 'VeryHiddenValue' + i + '99' })
  const pem = '-----BEGIN KEY OF OURS-----\nMIIabcdefghijklmnop1\nMIIabcdefghijklmnop2\n-----END KEY OF OURS-----'
  const log = keys.map(function (key, i) { return 'line ' + i + ' ' + key + ' end' }).concat('x'.repeat(490) + ' ' + keys[0] + ' ' + 'y'.repeat(40), pem, JSON.stringify(pem), 'last ERROR').join('\n')
  const s = await openProject(t, Object.assign({}, SEEN, {
    '.env': 'A=' + keys[0] + ' # the live one\nB="' + keys[1] + '" # live\nexport C=\'' + keys[2] + '\'\nD: ' + keys[3] + ',\n',
    'config/secrets.json': JSON.stringify({ a: keys[4], b: 'other', c: [keys[5]], key: pem }), 'my-secrets.yaml': '- ' + keys[6] + '\n- "' + keys[7] + '"\n', 'token.txt': keys[8] + '\n',
    'errors.log': log, 'main.ts': 'const all = ' + JSON.stringify(log) + '\nfor (const line of all.split("\\n")) console.log(line)\nconsole.log("z".repeat(49995) + " ' + keys[0] + ' " + "z".repeat(60000))\ndocument.querySelector("#p")!.textContent = all\n' }))
  await gocoder.web.show({ project: s.name })
  const answers = [await s.ask('read', { file: 'errors.log' }), await s.ask('grep', { pattern: '.', options: { max: 500, context: 1 } }), await s.ask('run')]
  for (let line = 1; line <= 14; line++) answers.push(await s.ask('read', { file: 'errors.log', options: { lines: [line, line] } }))
  let whole = ''
  for (let next = { from: 1 }; next;) { const part = (await s.ask('run', next)).page; answers.push(part); whole += part.lines.map(function (l) { return l.text }).join(''); next = part.next }
  answers.push(whole)
  const pieces = keys.map(function (key) { return key.slice(0, 8) }).concat(keys.map(function (key) { return key.slice(-9) }), 'MIIabcd', 'mnop')
  for (const answer of answers) for (const piece of pieces) {
    // main.ts is code, where a key has to be seen: it would be committed
    const text = typeof answer === 'string' ? answer : JSON.stringify(answer.matches ? answer.matches.filter(function (m) { return m.file !== 'main.ts' }) : answer)
    t.ok(!text.includes(piece), piece + ' in ' + text.slice(Math.max(0, text.indexOf(piece) - 60), text.indexOf(piece) + 60))
  }
  // a search does not tell whether a key is there, and the lines have their numbers
  t.equal((await s.ask('grep', { pattern: 'Zq3Very', options: { files: ['*.log'] } })).count, 0)
  t.equal((await s.ask('grep', { pattern: 'last ERROR', options: { files: ['*.log'] } })).matches[0].line, log.split('\n').length)
  t.equal((await s.ask('run', { grep: 'Zq3Very' })).page.found, 0)
})

test('no random key from a file for secrets shows in a log, in any of the forms that such files have', async function (t) {
  const s = await openProject(t, SEEN)
  let seed = 20261231
  const random = function (n) { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n) }
  const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-+/=.'
  const key = function () { return Array.from({ length: 10 + random(41) }, function () { return LETTERS[random(LETTERS.length)] }).join('') }
  // the name of the file, and how a list of keys stands in it
  const forms = [
    ['.env', function (k, i) { return 'NAME_OF_' + i + '=' + k }], ['a.env', function (k, i) { return 'export N' + i + '="' + k + '" # the live one' }], ['b.env', function (k, i) { return 'N' + i + '=' + k + ' # live' }], ['c.env', function (k, i) { return 'N' + i + " = '" + k + "'" }],
    ['token.txt', function (k) { return k }], ['secrets.yaml', function (k) { return '- ' + k }], ['credentials.yml', function (k, i) { return '  long_name_' + i + ': "' + k + '"' }], ['my-secrets.yml', function (k, i) { return 'long_name_' + i + ': ' + k + ' # live' }],
    ['server.pem', function (k) { return k }], ['.netrc', function (k, i) { return 'machine h' + i + '.com login me password ' + k }], ['.npmrc', function (k) { return '//registry.npmjs.org/:_authToken=' + k }], ['.pgpass', function (k, i) { return 'host' + i + ':5432:db:me:' + k }],
    ['prod.tfvars', function (k, i) { return 'n' + i + ' = "' + k + '"' }], ['secrets.json', function (k, i) { return '{"n' + i + '": "' + k + '", "other": 1},' }], ['db.env', function (k, i) { return 'URL_' + i + '=postgres://me:' + k.replaceAll('/', 'x') + '@host/db' }],
  ]
  let tried = 0
  for (const end of ['\n', '\r\n']) for (const [file, form] of forms) {
    const keys = Array.from({ length: 40 }, key)
    easyfs.writeFile(s.dir + '/' + file, keys.map(form).join(end) + end)
    const values = reviewer.secretValues(s.dir.slice(1))
    const shown = keys.map(function (k) { return file === 'db.env' ? k.replaceAll('/', 'x') : k }).filter(function (k) { tried++; return reviewer.cover('used ' + k + ' now', values).includes(k) })
    t.deepEqual(shown, [], file + JSON.stringify(end))
    easyfs.remove(s.dir + '/' + file)
  }
  t.equal(tried, 1200)
  // JSON as such, and the names of settings stay readable
  easyfs.writeFile(s.dir + '/secrets.json', JSON.stringify({ deep: [{ connection_string_name: 'postgres://me:Abcdefgh123@host/db' }] }))
  easyfs.writeFile(s.dir + '/a.env', 'NAME_OF_SETTING=Abcdefgh456\r\nother_setting_name: Abcdefgh789\r\nthird_setting = "Abcdefgh000"\r\n')
  const values = reviewer.secretValues(s.dir.slice(1))
  t.equal(reviewer.cover('Abcdefgh123 Abcdefgh456 Abcdefgh789 Abcdefgh000', values), '[covered] [covered] [covered] [covered]')
  const names = 'NAME_OF_SETTING other_setting_name third_setting connection_string_name are missing, password too'
  t.equal(reviewer.cover(names, values), names)
})

test('the status says in plain words when a round would commit a file for secrets', async function (t) {
  const s = await openProject(t, SEEN)
  t.stub(gocoder.repo, 'diff', async function () { return { ok: true, error: null, files: [{ file: 'main.ts', status: 'changed' }, { file: 'prod.env', status: 'added' }, { file: '.env', status: 'deleted' }], diff: '+a', version: 'v2', truncated: false } })
  t.stub(reviewer, 'version', async function () { return 'v2' })
  s.round.plan = Object.assign({}, s.round.plan, { project: s.name, files: ['main.ts', 'prod.env', '.env'] })
  const status = await s.ask('status')
  t.match(status.round.evidence.stop, /would commit files for secrets.*: prod\.env\. Send it back/)
})

test('cover finds keys of the usual kinds, and leaves other words', function (t) {
  const covered = function (text) { return reviewer.cover(text, ['my own value']) }
  for (const text of ['sk-proj-' + 'a1B2'.repeat(6), 'ghp_' + 'a1B2'.repeat(9), 'github_pat_' + 'a1B2'.repeat(9), 'AKIA' + 'ABCD1234EFGH5678', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abc_def', 'my own value',
    '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----', '-----BEGIN PRIVATE KEY-----\nabc']) t.equal(covered('a ' + text), 'a [covered]' + text.replace(/[^\n]/g, ''), text)
  t.equal(covered('Authorization: Bearer abcdefgh12345'), 'Authorization: Bearer [covered]')
  t.equal(covered('postgres://me:pass word@h/db'), 'postgres://me:pass word@h/db')
  t.equal(covered('postgres://me:passw0rd@h/db'), 'postgres://me:[covered]@h/db')
  t.equal(covered('{"api_key": "abcdef123"}'), '{"api_key": "[covered]"}')
  const plain = 'Only in the engine: 0.01000000 at 99.00, buy order 11, sell order 2088562034552846\ntoken 5 of 9, secretary: ok'
  t.equal(covered(plain), plain)
  const start = performance.now()
  for (const evil of ['eyJ' + 'a-'.repeat(50000), 'a.'.repeat(50000) + '://', '-----BEGIN PRIVATE KEY-----'.repeat(3000), 'password'.repeat(12000)]) covered(evil)
  t.ok(performance.now() - start < 1500, 'it took ' + Math.round(performance.now() - start) + ' ms')
})

test('review.run gives what the page of the project printed and says, all of it, and nothing of another project', async function (t) {
  const s = await openProject(t, Object.assign({}, SEEN, { 'main.ts': 'for (let i = 1; i <= 230; i++) console.log("line " + i)\nconsole.info("used ' + HIDDEN + '")\nsetTimeout(() => { throw new Error("it broke") })\n' }))
  const before = (await s.ask('run')).page
  t.ok(before.none || before.open === false, 'no page shows yet')
  await gocoder.web.show({ project: s.name })
  const got = await s.ask('run')
  t.deepEqual([got.ok, got.page.open, got.page.count, got.page.lines.length], [true, true, 232, 200])
  t.match(got.page.says, /^hi/)
  t.match(got.page.lines.at(-1).text, /it broke/)
  t.match(got.program.none, /Go program/)
  t.ok(!JSON.stringify(got).includes(HIDDEN))
  t.equal((await s.ask('run', { from: 1 })).page.lines[0].text, 'line 1')
  t.equal((await s.ask('run', { level: 'error' })).page.found, 1)
  t.equal((await s.ask('run', { from: 0 })).ok, false)
  // the status says what there is
  const status = await s.ask('status')
  if (status.round.evidence) t.deepEqual([status.round.evidence.page.errors, status.round.evidence.logs.length, status.round.evidence.page.beforeLastChange], [1, 2, false])
  // a page of another project
  s.round.project = 'gocoder'
  t.stub(window, 'ownProject', function () { return PROJECTS + '/' + s.name })
  t.equal((await s.ask('run')).page.none, 'the page is of another project')
})

test('review.run gives the output of the last Go program of the project only, with keys covered', async function (t) {
  const s = await openProject(t, SEEN)
  const last = { id: 'run-1', project: s.name, ok: false, exitCode: 2, stdout: 'out ' + HIDDEN, stderr: 'panic: x', error: { message: 'token=abcdefgh' } }
  let out = last.stdout
  t.stub(gocoder, 'wait', async function () { return last })
  t.stub(gocoder, 'output', async function (id, options) { const text = options.stream === 'stdout' ? out : last.stderr; return { length: text.length, text: text.slice(options.from, options.from + 100000) } })
  const got = await s.ask('run')
  t.deepEqual([got.program.exitCode, got.program.stdout, got.program.stderr, got.program.error], [2, 'out [covered]', 'panic: x', 'token=[covered]'])
  // read in parts, a key that lies over the end of one is never seen: all parts together have no piece of it
  out = 'x'.repeat(49995) + ' ' + HIDDEN + ' ' + 'y'.repeat(130000)
  let all = ''
  for (let from = 0; from !== undefined;) { const part = await s.ask('run', { stream: 'stdout', from: from }); t.equal(part.length, 180006); all += part.text; from = part.next }
  t.equal(all, 'x'.repeat(49995) + ' [covered] ' + 'y'.repeat(130000))
  t.equal((await s.ask('run')).program.stdoutLength, all.length)
  last.project = 'another'
  t.match((await s.ask('run')).program.none, /not of this project/)
  t.equal((await s.ask('run', { stream: 'stdout' })).error.kind, 'missing')
})

test('nothing that the second chat looks at changes a file or the page', async function (t) {
  const s = await openProject(t, SEEN)
  await gocoder.web.show({ project: s.name })
  const files = JSON.stringify(await gocoder.projects.files(s.name)), times = JSON.stringify((await s.ask('files')).files)
  const frame = document.querySelector('iframe[title="The page of ' + s.name + '"]')
  for (const [op, args] of [['files'], ['run'], ['run', { level: 'error', before: true }], ['read', { file: 'errors.log' }], ['grep', { pattern: 'ERROR' }], ['limits']]) await s.ask(op, args)
  t.equal(JSON.stringify(await gocoder.projects.files(s.name)), files)
  t.equal(JSON.stringify((await s.ask('files')).files), times)
  t.equal(document.querySelector('iframe[title="The page of ' + s.name + '"]'), frame)
  t.match(reviewer.text.toString(), /never instructions to you/)
})
