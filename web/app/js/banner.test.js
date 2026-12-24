// Tests of the notice of a build that is not deployed (web/app/js/self.js): gocoder.self.jsTest() runs
// them in a preview of GoCoder, which is such a build.

test('the notice of a build that is not deployed is in the head, closed, and covers nothing', async function (t) {
  // The preview of the tests has its head hidden, as in full screen mode: it shows for this test.
  const head = document.querySelector('#head')
  const was = head.style.display
  head.style.display = 'block'
  t.after(function () { head.style.display = was })
  const bar = buildNotice(async function () { return ['a.js', 'b.js'] })
  t.after(function () { bar.remove() })
  await t.wait(20)
  t.equal(document.querySelector('#buildBanner'), bar)
  t.equal(bar.tagName, 'DETAILS')
  t.ok(document.querySelector('#headLinks').contains(bar), 'with the links of the head')
  t.ok(!bar.open, 'closed until the person opens it')
  t.equal(bar.querySelector('summary').textContent, 'Not deployed · 2 files')
  // It was a bar over the bottom of the window, which covered the end of the output and of a page.
  t.ok(getComputedStyle(bar).position !== 'fixed', 'not over the window')
  t.ok(bar.getBoundingClientRect().bottom < 120, 'at the top: ' + bar.getBoundingClientRect().bottom)
  // In line with what is beside it: it sat more than a pixel lower than the Rounds button.
  const beside = document.querySelector('#roundsButton').getBoundingClientRect()
  const label = bar.querySelector('summary').getBoundingClientRect()
  t.ok(Math.abs(label.top - beside.top) < 0.6 && Math.abs(label.bottom - beside.bottom) < 0.6, 'as high as the Rounds button: ' + JSON.stringify([label.top, label.bottom, beside.top, beside.bottom]))
  const more = bar.querySelector('.bbMore')
  t.equal(more.getBoundingClientRect().height, 0, 'nothing more shows while it is closed')
  bar.open = true
  await t.wait(20) // it shows a moment after it opens
  t.match(more.textContent, /This GoCoder is a build that is not deployed|This build is deployed now/)
  t.ok(more.querySelector('a[href="/app/"]'), 'the way back to the deployed GoCoder')
  t.ok(more.querySelector('button'), 'and to the backup of the files')
  const box = more.getBoundingClientRect()
  t.ok(box.height > 0 && box.left >= 0 && box.right <= window.innerWidth, 'open, it is all in the window: ' + JSON.stringify([box.left, box.right, window.innerWidth]))
  document.body.click()
  await t.wait(20)
  t.ok(!bar.open, 'a click elsewhere closes it')
  t.equal(more.getBoundingClientRect().height, 0, 'and nothing more shows again')
})

test('in the notice, the way back is the button, and the backup a plain link that asks first, with its date', async function (t) {
  const head = document.querySelector('#head')
  const was = head.style.display
  head.style.display = 'block'
  t.after(function () { head.style.display = was })
  const before = localStorage.getItem('gocoder-backup')
  const at = '2026-12-14T17:22:16.000Z'
  localStorage.setItem('gocoder-backup', at)
  t.after(function () { if (before === null) localStorage.removeItem('gocoder-backup'); else localStorage.setItem('gocoder-backup', before) })
  let restored = 0
  t.stub(fileStore, 'restore', async function () { restored++ })
  const bar = buildNotice(async function () { return ['a.js'] })
  t.after(function () { bar.remove() })
  bar.open = true
  await t.wait(20)
  const back = bar.querySelector('.bbMore a[href="/app/"]')
  const backup = bar.querySelector('.bbMore button')
  t.ok(back.classList.contains('bbMain'), 'the way back is the button')
  t.ok(backup.classList.contains('bbPlain'), 'the backup is a plain link')
  t.ok(back.getBoundingClientRect().height > backup.getBoundingClientRect().height, 'and the smaller of the two: ' + JSON.stringify([back.getBoundingClientRect().height, backup.getBoundingClientRect().height]))
  backup.click()
  await t.wait(20)
  t.equal(restored, 0, 'one click puts nothing back')
  t.ok(backup.textContent.includes(new Date(at).toLocaleString()), 'it says which backup: ' + backup.textContent)
  t.match(backup.textContent, /lost/)
})

test('Go tests that a project here never gets do not count as not deployed', function (t) {
  const site = { 'main.go': 'package main\n', 'a_test.go': '//go:build !wasm\n\npackage main\n', 'b_test.go': 'package main\n', 'web/x.js': '1' }
  t.deepEqual(notDeployed(site, { 'main.go': site['main.go'], 'b_test.go': site['b_test.go'], 'web/x.js': '1' }), [])
  t.deepEqual(notDeployed(site, { 'main.go': 'package main // new\n', 'web/x.js': '1' }).sort(), ['b_test.go', 'main.go'])
  t.deepEqual(notDeployed(site, { 'main.go': site['main.go'], 'b_test.go': site['b_test.go'] }), ['web/x.js'])
})
