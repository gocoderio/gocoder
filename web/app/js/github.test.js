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
