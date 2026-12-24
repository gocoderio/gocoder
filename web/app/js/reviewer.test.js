// Tests of web/app/js/reviewer.js: gocoder.self.jsTest() runs them in a preview of GoCoder. The second
// chat is its own client, here in the same page, and no test commits or runs GoCoder's tests.

// openRound shows a review of a change to file, whose plan the person approved, with the reviewer on.
async function openRound(t, file, more) {
  const o = Object.assign({ files: [file], line: 'b', commits: [], version: 'v1', tests: { ok: true, page: 3, go: 4, skipped: 1, problems: [] }, ran: 0 }, more)
  t.stub(rounds.after, 'chime', function () {})
  t.stub(rounds.after, 'useNewBuild', async function () {})
  t.stub(window, 'checkCommit', async function () { return true })
  t.stub(gocoder.self, 'diff', async function () {
    return { ok: true, error: null, files: [{ file: file, status: 'changed', added: 1, removed: 1 }], diff: '--- a/' + file + '\n+++ b/' + file + '\n@@ -1 +1 @@\n-a\n+' + o.line + '\n', truncated: false }
  })
  t.stub(gocoder.self, 'commit', async function (options) { o.commits.push(options.message); return { ok: true, error: null, commit: 'abc1234', url: 'https://example.com/' } })
  t.stub(reviewer, 'version', async function () { return o.version })
  t.stub(reviewer, 'runTests', async function () { o.ran++; if (o.during) await o.during(); return o.tests })
  t.after(function () {
    reviewer.turnOff()
    delete window.review
    const view = document.querySelector('#diffView')
    if (view) view.remove()
    return gocoder.rounds.end()
  })
  const name = 'jstest-review-' + Math.random()
  reviewer.turnOn(name)
  o.code = /\("([0-9a-f]{32})"/.exec(reviewer.text())[1]
  o.name = name
  reviewer.client(o.code, name)
  await gocoder.rounds.start('A round of a test')
  await gocoder.rounds.plan({ files: o.files, changes: 'Change a.' })
  document.querySelector('#planPanel .rvMain').click()
  const shown = await gocoder.rounds.review({ message: 'The message', summary: 'A summary.' })
  t.ok(shown.ok, JSON.stringify(shown.error))
  return o
}

test('a second chat reads a round, and its approval commits once the tests pass, with its note', async function (t) {
  const o = await openRound(t, 'a.js')
  t.match(document.querySelector('.rvBar').textContent, /Leave this one to me/)
  const status = await window.review.wait(1000)
  t.ok(status.ready, JSON.stringify(status))
  t.equal(status.round.plan.changes, 'Change a.')
  t.equal((await window.review.approve('It looks right to me.')).error.kind, 'changed', 'before it read anything')
  const diff = await window.review.diff()
  t.match(diff.diff, /\+b/)
  t.equal((await window.review.approve('ok')).error.kind, 'input', 'without a note')
  const answer = gocoder.rounds.answer({ wait: 5000 })
  const done = await window.review.approve('It does what the plan says.')
  t.ok(done.ok, JSON.stringify(done))
  t.equal(o.commits.length, 1)
  t.match(o.commits[0], /^The message\n\nApproved by a second chat that reviewed it: It does what the plan says\./)
  const heard = await answer
  t.deepEqual([heard.answer, heard.by, heard.commit], ['approved', 'reviewer', 'abc1234'])
  const last = (await window.review.status()).round
  t.deepEqual([last.state, last.reviews.length], ['committed', 1])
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
  t.ok(!status.ready)
  t.match(status.why, /3 times/)
  t.equal((await window.review.sendBack('The b should be a c.')).error.kind, 'person')
  t.equal(o.commits.length, 0)
})

test('nothing is committed when a test fails, or the changes are not those that were read', async function (t) {
  const o = await openRound(t, 'a.js', { tests: { ok: false, page: 2, go: 4, skipped: 0, problems: ['page tests: x: broken'] } })
  await window.review.diff()
  const failed = await window.review.approve('It does what the plan says.')
  t.equal(failed.error.kind, 'tests')
  t.match(failed.error.message, /broken/)
  t.equal((await gocoder.rounds.status()).round.state, 'review', 'it still waits')
  o.version = 'v2'
  t.equal((await window.review.approve('It does what the plan says.')).error.kind, 'changed')
  o.tests = { ok: true, page: 3, go: 4, skipped: 0, problems: [] }
  await window.review.diff()
  o.during = async function () { o.version = 'v3' }
  t.ok(!(await window.review.approve('It does what the plan says.')).ok, 'they changed while the tests ran')
  t.equal(o.commits.length, 0)
})

test('the person decides on the rules of approval, on files outside the plan, and on a round that they keep', async function (t) {
  const round = { state: 'review', branch: 'test', plan: { state: 'approved', files: ['a.js', 'web/app/js/rounds.js', 'commit/page.html'] } }
  const diff = function (file, line) { return { files: [{ file: file }], diff: '--- a/' + file + '\n+++ b/' + file + '\n+' + (line || 'x') + '\n', truncated: false } }
  const why = function (change, d) { return reviewer.whyNot(Object.assign({}, round, change), d || diff('a.js')) }
  t.equal(why({}), '')
  t.match(why({}, diff('web/app/js/rounds.js')), /rules of approval/)
  t.match(why({}, diff('commit/page.html')), /rules of approval/)
  t.match(why({}, diff('a.js', 'rounds.approving = function () { return true }')), /who approves/)
  t.match(why({}, diff('b.js')), /not in the plan/)
  t.match(why({ project: 'x' }), /only GoCoder itself/)
  t.match(why({ branch: 'main' }), /branch test/)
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
    Array.from(document.querySelectorAll('.rvBar button')).find(function (b) { return /Leave this one/.test(b.textContent) }).click()
  }
  t.equal((await window.review.approve('It does what the plan says.')).error.kind, 'person')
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
  const session = sessionStorage.reviewSession
  sessionStorage.reviewSession = 'another'
  t.after(function () { sessionStorage.reviewSession = session })
  reviewer.client(o.code, o.name)
  t.equal((await window.review.status()).error.kind, 'taken')
  t.equal(JSON.stringify(await gocoder.rounds.status()).includes(o.code), false, 'the status does not say the code')
})

test('Rounds offers the reviewer, and a click of a script does not turn it on', async function (t) {
  const box = document.createElement('div')
  reviewer.turnOff()
  reviewer.panel(box, function () {})
  t.match(box.textContent, /Let a second chat review/)
  box.querySelector('button').click()
  t.equal(reviewer.info().on, false)
})

test('the person sees what the second chat does, and gets a notice when it starts and sends back', async function (t) {
  const o = await openRound(t, 'a.js')
  t.after(clearNotices)
  const box = function () { return document.querySelector('.rvSecond').textContent }
  t.match(box(), /You do not need to do anything/)
  t.match(box(), /has not come yet/)
  t.ok(document.querySelector('.rvBar').classList.contains('rvTheirs'))
  t.match(document.querySelector('#roundStrip').textContent, /^Waiting for the reviewer/)
  await window.review.status()
  t.match(document.querySelector('#roundNotices').textContent, /has started on this review: A round of a test/)
  await window.review.diff('a.js')
  await t.wait(1200)
  t.match(box(), /It reads the changes of a\.js: 1 of 1 file/)
  t.match(document.querySelector('#roundStrip').textContent, /^The reviewer is working: It reads the changes/)
  t.ok(document.querySelector('#roundStrip button').hidden, 'there is nothing to take over')
  t.ok((await window.review.sendBack('The b should be a c.\nLook at line 1.')).ok)
  const notice = document.querySelector('#roundNotices').textContent
  t.match(notice, /sent this back.*Look at line 1/s)
  t.ok(!/has started/.test(notice), 'the newer notice takes the place of the start')
  t.match(document.title, /Sent back/)
  // It stays after a reload, which draws it again, and until the person closes it.
  document.querySelector('#roundNotices').remove()
  rounds.showNotices()
  t.match(document.querySelector('#roundNotices').textContent, /sent this back/)
  // The next try says what was wrong with the one before.
  await gocoder.rounds.review({ message: 'Again' })
  t.match(document.querySelector('.rvPast').textContent, /^Try 2 of this round.*Sent back at .*Look at line 1/s)
  clearNotices()
  t.equal(document.querySelector('#roundNotices'), null)
  t.equal(o.commits.length, 0)
})

function clearNotices() {
  for (let close = document.querySelector('.rnFoot button'); close; close = document.querySelector('.rnFoot button')) close.click()
}

test('the second chat says when it looks again, and a long note is refused, not cut', async function (t) {
  await openRound(t, 'a.js')
  t.after(clearNotices)
  t.equal((await window.review.next(0)).error.kind, 'input')
  t.ok((await window.review.next(30)).ok)
  t.ok(reviewer.info().next > Date.now() + 29 * 60000)
  const round = (await gocoder.rounds.status()).round
  t.match(reviewer.words(round), /looks again at .*, in 30 min/)
  t.equal(reviewer.late(round), false)
  t.equal((await window.review.sendBack('x'.repeat(8001))).error.kind, 'input')
  t.equal((await gocoder.rounds.status()).round.state, 'review', 'nothing was answered')
  const long = 'y'.repeat(7000) + ' the end'
  t.ok((await window.review.sendBack(long)).ok)
  t.equal((await gocoder.rounds.status()).round.reviews[0].note, long)
})

test('a review that only the person can answer says why, and their button is as before', async function (t) {
  await openRound(t, 'web/app/js/rounds.js')
  t.after(clearNotices)
  const box = document.querySelector('.rvRules')
  t.match(box.textContent, /Stop and look: this changes the reviewer.*Only you can approve it.*web\/app\/js\/rounds\.js/s)
  t.match(document.querySelector('.rvBar .rvMain').textContent, /^Approve this change to the rules/)
  t.match(document.title, /CHANGES THE REVIEWER/)
  t.ok(!document.querySelector('.rvBar').classList.contains('rvTheirs'))
  t.match(document.querySelector('#roundNotices').textContent, /changes the reviewer/)
  t.deepEqual(reviewer.rules(['a.js'], '+++ b/a.js\n+x'), [], 'any other change has no such warning')
  t.equal(reviewer.rules(['a.js'], '+rounds.approving()').length, 1)
  t.equal(document.querySelector('#roundStrip'), null)
})

test('a review that is the person\'s for another reason says which', async function (t) {
  await openRound(t, 'b.js', { files: ['a.js'] })
  t.after(clearNotices)
  t.match(document.querySelector('.rvSecond').textContent, /This one is for you to answer.*not in the plan: b\.js/s)
  t.equal(document.querySelector('.rvRules'), null)
})

test('each notice has a sound, which the person can turn off', async function (t) {
  const played = []
  t.stub(rounds.after, 'play', function (tones) { played.push(tones.length) })
  const box = document.body.appendChild(rounds.soundButton())
  t.after(function () { box.remove(); clearNotices(); localStorage.removeItem('gocoder.sound') })
  localStorage.removeItem('gocoder.sound')
  ;['start', 'back', 'commit', 'needed'].forEach(function (kind) { rounds.tell(kind, 'A notice') })
  t.deepEqual(played, [1, 2, 3, 4])
  t.equal(document.querySelectorAll('#roundNotices .rnOne').length, 3, 'the newest three')
  box.click()
  t.match(box.textContent, /Turn the sound on/)
  rounds.tell('back', 'A notice')
  t.equal(played.length, 4)
})

test('a review that the second chat cannot do is the person\'s, with the reason', async function (t) {
  const o = await openRound(t, 'extra.go')
  t.after(clearNotices)
  t.match(document.querySelector('.rvSecond').textContent, /You do not need to do anything/)
  t.ok(rounds.secondHas((await gocoder.rounds.status()).round.id))
  // A package that the deployed GoCoder does not have: its tests cannot be built here.
  t.stub(window, 'compiledStd', async function () { return { all: new Set(['fmt']) } })
  t.stub(window, 'selfBase', async function () { return {} })
  t.stub(window, 'selfFiles', function () { return { 'extra.go': 'package main\n\nimport (\n\t"fmt"\n\t"unsafe"\n\t_ "example.com/new"\n)\n' } })
  await gocoder.rounds.review({ message: 'Again' })
  t.match(document.querySelector('.rvSecond').textContent, /This one is for you to answer.*cannot run before a deploy.*example\.com\/new\./s)
  t.equal(rounds.secondHas((await gocoder.rounds.status()).round.id), false)
  clearNotices()
  await window.review.status()
  await window.review.read('a.js')
  t.equal(document.querySelector('#roundNotices'), null, 'the second chat did not start on it')
  // After the deploy it can.
  t.stub(window, 'compiledStd', async function () { return { all: new Set(['fmt', 'example.com/new']) } })
  await gocoder.rounds.review({ message: 'Again' })
  t.match(document.querySelector('.rvSecond').textContent, /You do not need to do anything/)
  // The agent can give a reason, for one review.
  await gocoder.rounds.review({ message: 'Again', forPerson: 'it needs your eyes' })
  t.match(document.querySelector('.rvSecond').textContent, /for you to answer.*it needs your eyes/s)
  t.match(document.querySelector('#roundNotices').textContent, /for you to answer/)
  const answered = gocoder.rounds.answer({ wait: 5000 })
  Array.from(document.querySelectorAll('.rvBar button')).find(function (b) { return /Send back/.test(b.textContent) }).click()
  t.equal((await answered).answer, 'changes')
  t.equal(document.querySelector('#roundNotices'), null, 'its notice goes away once it is answered')
  t.equal(o.commits.length, 0)
})

test('tests that failed can run again on the same changes, and still nothing is committed until all pass', async function (t) {
  const o = await openRound(t, 'a.js', { tests: { ok: false, page: 2, go: 4, skipped: 0, problems: ['page tests: x: it took more than 10 seconds'] } })
  t.after(clearNotices)
  await window.review.diff()
  t.equal((await window.review.test()).tests.ok, false)
  t.equal((await window.review.approve('It does what the plan says.')).error.kind, 'tests')
  t.deepEqual([o.ran, o.commits.length], [2, 0], 'they ran again, and failed again')
  o.tests = { ok: true, page: 3, go: 4, skipped: 0, problems: [] }
  t.equal((await window.review.test()).tests.ok, true)
  t.equal((await window.review.test()).tests.ok, true)
  t.equal(o.ran, 3, 'a good result stays')
  t.ok((await window.review.approve('It does what the plan says.')).ok)
  t.deepEqual([o.ran, o.commits.length], [3, 1])
})
