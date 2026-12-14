// Tests of web/app/js/rounds.js, the review in the page: gocoder.self.jsTest() runs them in a preview
// of GoCoder, with storage of their own, so that their rounds are not the person's.

// openReview shows a review of a round with changes of a test's own, in place of GoCoder's.
async function openReview(t, summary, hear) {
  if (!hear) t.stub(rounds.after, 'chime', function () {}) // a test's review is not for the person to hear
  t.stub(gocoder.self, 'diff', async function () {
    return { ok: true, error: null, files: [{ file: 'a.js', status: 'changed', added: 1, removed: 1 }], diff: '--- a/a.js\n+++ b/a.js\n@@ -1 +1 @@\n-a\n+b\n', truncated: false }
  })
  t.after(function () { const view = document.querySelector('#diffView'); if (view) view.remove() })
  await gocoder.rounds.start('A round of a test')
  const shown = await gocoder.rounds.review({ message: 'The message of a test', summary: summary || 'A summary.' })
  t.ok(shown.ok, 'review: ' + JSON.stringify(shown.error))
  t.after(function () { return gocoder.rounds.end() })
  await t.wait(50) // the message box fits its text a moment after the review opens, as before a person reads it
  return document.querySelector('.rvBar')
}

test('Approve spins, and nothing moves while it commits', async function (t) {
  const bar = await openReview(t, 'A summary long enough to take two lines in the note of the review, so that a change of its height would show in where the buttons are. '.repeat(2))
  let finish
  t.stub(gocoder.self, 'commit', function () { return new Promise(function (resolve) { finish = resolve }) })
  const button = bar.querySelector('.rvMain')
  const before = t.box(button)
  const note = t.box('.rvBar .rvNote')
  button.click()
  await t.wait(30)
  const spin = button.querySelector('.rvSpin')
  t.ok(spin, 'a spinner')
  t.deepEqual([spin.offsetWidth, spin.offsetHeight], [12, 12], 'a round spinner') // its box on screen turns with it
  t.deepEqual(t.box(button), before, 'the button where it was, as large as it was')
  t.equal(t.box('.rvBar .rvNote').height, note.height, 'the note as high as it was')
  t.match(bar.querySelector('.rvNote').textContent, /Committing/)
  finish({ ok: false, error: { kind: 'test', message: 'only a test, nothing was committed' } })
  await t.until(function () { return !button.disabled }, 2000, 'the button comes back')
  t.equal(button.textContent, 'Approve & commit to test')
  t.match(bar.querySelector('.rvNote').textContent, /only a test/)
})

test('Ask for changes gives the agent what the person wrote', async function (t) {
  const bar = await openReview(t)
  bar.querySelector('textarea').value = 'Make it blue'
  const asked = gocoder.rounds.answer({ wait: 2000 })
  Array.from(bar.querySelectorAll('button')).find(function (b) { return b.textContent === 'Ask for changes' }).click()
  const answer = await asked
  t.equal(answer.answer, 'changes')
  t.equal(answer.feedback, 'Make it blue')
  t.ok(!document.querySelector('#diffView'), 'the review is gone')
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

test('approving a commit to GoCoder itself switches the tab to that build', async function (t) {
  const bar = await openReview(t)
  let switched = 0
  t.stub(rounds.after, 'useNewBuild', async function () { switched++ })
  t.stub(gocoder.self, 'commit', async function () { return { ok: true, error: null, commit: 'abc1234', url: 'https://github.com/x/y/commit/abc1234' } })
  bar.querySelector('.rvMain').click()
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
