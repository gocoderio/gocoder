// Tests of web/app/js/agentview.js, the list of what an agent does: gocoder.self.jsTest() runs them in a
// preview of GoCoder.

test('a call that is still running shows as running, not as failed', async function (t) {
  t.after(function () { return gocoder.stop() })
  const got = await gocoder.run('package main\nimport "time"\nfunc main() { time.Sleep(4 * time.Second) }', { wait: 50, timeout: 6000 })
  t.equal(got.running, true)
  const item = document.querySelector('#agentActivity li')
  t.match(item.textContent, /still running/)
  t.equal(item.className, 'aaRun')
})
