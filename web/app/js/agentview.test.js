// Tests of web/app/js/agentview.js, the list of what an agent does: gocoder.self.jsTest() runs them in a
// preview of GoCoder.

test('a call that is still running shows as running, not as failed', async function (t) {
  t.after(function () { return gocoder.stop() })
  const got = await gocoder.run('package main\nimport "time"\nfunc main() { time.Sleep(4 * time.Second) }', { wait: 50, timeout: 6000 })
  t.equal(got.running, true)
  const item = document.querySelector('#agentActivity li')
  t.match(item.textContent, /still running/)
  t.equal(item.className, 'aaRun')
  // Its end comes from elsewhere, as that of gocoder.self.jsTest({ wait }) does from gocoder.self.wait().
  agentCallEnded('run', { ok: true, timing: {} })
  t.equal(item.className, 'aaOk')
  t.ok(!/still running/.test(item.textContent), item.textContent)
  agentCallEnded('run', { ok: false, error: { kind: 'test', message: 'x' } })
  t.equal(item.className, 'aaOk', 'only once')
})

test('the person sees the steps in plain words, and opens and closes them with a button', async function (t) {
  t.after(function () { return gocoder.rounds.end() })
  await gocoder.projects.write('jstest-none', { 'a.go': '', 'b/c.go': '' }).catch(function () {})
  const item = document.querySelector('#agentActivity li')
  t.match(item.textContent, /Changes files · jstest-none: a\.go, c\.go/)
  t.equal(item.title, 'gocoder.projects.write')
  t.equal(gocoder.say(' ').ok, false)
  t.equal(gocoder.say('Looks up how Cloudflare does it').ok, true)
  const box = document.querySelector('#agentActivity')
  t.match(box.querySelector('li').textContent, /\d.*Looks up how Cloudflare does it/)
  t.equal(box.hidden, false)
  t.click('#agentActivity button')
  gocoder.say('Goes on')
  t.equal(box.hidden, true, 'closed stays closed')
  t.click('#stepsButton')
  t.equal(box.hidden, false)
  t.match(box.querySelector('li').textContent, /Goes on/)
  t.click('#stepsButton')
  t.equal(box.hidden, true)
  t.click('#stepsButton')
})

test('a diff to review shows also while the page of a project shows in the place of the code', async function (t) {
  const project = await webProject(t, pageWith('export {}\n'))
  await gocoder.web.show({ project: project })
  t.ok(document.body.classList.contains('wpPageShown'), 'the page shows')
  t.after(function () { const view = document.querySelector('#diffView'); if (view) view.remove() })
  t.ok(showDiff('a change', { files: [], diff: '+a line' }))
  // The preview may still be opening the file that the person has open, with its panels not shown until then.
  document.documentElement.classList.remove('restoring')
  t.ok(!document.body.classList.contains('wpPageShown'), 'the code shows, with the diff over it')
  t.equal(getComputedStyle(document.querySelector('#diffView')).visibility, 'visible')
  t.ok(t.box('#diffView').height > 50)
})

test('a program that goes on running has one line, however often it is waited for', async function (t) {
  t.after(function () { return gocoder.stop() })
  const got = await gocoder.run('package main\nimport "time"\nfunc main() { time.Sleep(3 * time.Second) }', { wait: 50, timeout: 5000 })
  t.equal(got.running, true)
  for (let i = 0; i < 3; i++) await gocoder.wait(got.id, 50)
  const lines = Array.from(document.querySelectorAll('#agentActivity .aaName')).filter(function (e) { return e.textContent.includes(got.id) })
  t.equal(lines.length, 1)
})
