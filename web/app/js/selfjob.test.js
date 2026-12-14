// Tests of the long calls of web/app/js/self.js that go on after their wait: gocoder.self.jsTest() runs them
// in a preview of GoCoder.

test('a job says running until it has ended, and then gives its result', async function (t) {
  let finish
  const job = startSelfJob('jsTest', new Promise(function (resolve) { finish = resolve }))
  const first = await waitForSelfJob(job, 10)
  t.equal(first.ok, false)
  t.equal(first.running, true)
  t.equal(first.step, 'jsTest')
  t.match(first.hint, /gocoder\.self\.wait\(\)/)
  finish({ ok: true, passed: 3 })
  t.deepEqual(await waitForSelfJob(job, 1000), { ok: true, passed: 3 })
})

test('a job tells the list of what the agent does when it has ended', async function (t) {
  const told = []
  t.stub(window, 'agentCallEnded', function (name, result) { told.push([name, result]) })
  const job = startSelfJob('jsTest', Promise.resolve({ ok: true, passed: 1 }))
  await waitForSelfJob(job, 1000)
  t.deepEqual(told, [['self.jsTest', { ok: true, passed: 1 }]])
})

test('a job that throws ends with the error in its result', async function (t) {
  const job = startSelfJob('try', Promise.reject(new TypeError('wrong option')))
  const result = await waitForSelfJob(job, 1000)
  t.equal(result.ok, false)
  t.equal(result.running, undefined)
  t.deepEqual(result.error, { kind: 'input', message: 'wrong option' })
})

test('selfLater waits for all of a call without wait, and only that long with it', async function (t) {
  let finish
  const slow = selfLater('goTest', function (options) { return new Promise(function (resolve) { finish = function () { resolve({ ok: true, got: options }) } }) })
  const whole = slow({ run: 'x' })
  finish()
  t.deepEqual(await whole, { ok: true, got: { run: 'x' } })
  const began = Date.now()
  const first = await slow({ wait: 0 })
  t.equal(first.running, true)
  t.equal(first.step, 'goTest')
  t.ok(Date.now() - began < 500, 'it did not wait for the call')
  finish()
  t.deepEqual(await waitForSelfJob(selfJob, 1000), { ok: true, got: { wait: 0 } })
  t.throws(function () { slow({ wait: 'long' }) }, /wait is a number of milliseconds/)
})

test('gocoder.self.wait is for the job, unless a build was started after it ended', function (t) {
  const build = { began: 200 }
  t.equal(selfWaitsFor(null, null), null)
  t.equal(selfWaitsFor(null, build), build)
  const going = { began: 100, ended: null }
  t.equal(selfWaitsFor(going, build), going, 'the build is one of the job')
  const done = { began: 100, ended: 300 }
  t.equal(selfWaitsFor(done, build), done, 'the build was part of the job')
  const later = { began: 400 }
  t.equal(selfWaitsFor(done, later), later)
})

test('slowestTests gives the tests that took longest, slowest first', function (t) {
  const results = [{ name: 'a', file: 'x.test.js', ok: true, ms: 5 }, { name: 'b', file: 'x.test.js', ok: false, ms: 900, error: {} },
    { name: 'c', file: 'y.test.js', ok: true, ms: 40 }, { name: 'd', file: 'y.test.js', ok: true, ms: 0 }]
  t.deepEqual(slowestTests(results, 2), [{ name: 'b', file: 'x.test.js', ms: 900 }, { name: 'c', file: 'y.test.js', ms: 40 }])
  t.deepEqual(slowestTests(results, 10).map(function (r) { return r.name }), ['b', 'c', 'a', 'd'])
  t.deepEqual(slowestTests([], 5), [])
})

// The browser gives a frame that is out of the window its timers only once a second, and does not draw it.
test('the frame of the tests is in the window, where it is not seen and takes no clicks', function (t) {
  const at = frameElement.getBoundingClientRect()
  t.deepEqual({ left: at.left, top: at.top }, { left: 0, top: 0 })
  const style = frameElement.ownerDocument.defaultView.getComputedStyle(frameElement)
  t.equal(style.opacity, '0')
  t.equal(style.pointerEvents, 'none')
  t.equal(frameElement.getAttribute('aria-hidden'), 'true')
})
