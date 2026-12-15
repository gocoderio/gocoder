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
