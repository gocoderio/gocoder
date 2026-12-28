// Tests of the layout of GoCoder's window (web/app/index.html, web/app/js/rounds.js):
// gocoder.self.jsTest() runs them in a preview of GoCoder.

// The preview of the tests has its head hidden, as in full screen mode: withHead shows it for a test.
function withHead(t) {
  const head = document.querySelector('#head')
  const was = head.style.display
  head.style.display = 'block'
  rightResizeOutputHeight()
  t.after(function () { head.style.display = was; rightResizeOutputHeight() })
}

test('the list of files ends at the bottom of the window, so that its last file can be reached', function (t) {
  const box = document.querySelector('#leftBox')
  rightResizeOutputHeight()
  t.ok(box.getBoundingClientRect().bottom <= window.innerHeight + 0.5, 'without the head: ' + box.getBoundingClientRect().bottom + ' of ' + window.innerHeight)
  withHead(t)
  t.ok(box.getBoundingClientRect().top > 40, 'the head is above it')
  t.ok(box.getBoundingClientRect().bottom <= window.innerHeight + 0.5, 'with the head: ' + box.getBoundingClientRect().bottom + ' of ' + window.innerHeight)
  t.ok(box.getBoundingClientRect().height > 100, 'and it has room')
})

test('the strip of a round is above the links of the head, not over them, and has room for its words', async function (t) {
  withHead(t)
  t.stub(rounds.after, 'chime', function () {})
  await gocoder.rounds.start('A round of a test with a goal long enough that the strip would reach over the links of the head if nothing held it back')
  t.after(function () { return gocoder.rounds.end() })
  await t.wait(30)
  const strip = document.querySelector('#roundStrip').getBoundingClientRect()
  const before = currentPath
  t.after(() => projectBar.selectPath(before))
  projectBar.selectPath(PROJECTS + '/gocoder')
  const links = document.querySelector('#filebar #roundButtons').getBoundingClientRect()
  const row = document.querySelector('#filebar').getBoundingClientRect()
  t.ok(links.top >= row.top && links.bottom <= row.bottom && row.right - links.right <= 16, 'actions at right of path')
  t.ok(document.querySelector('#roundButtons #roundsButton'))
  t.ok(links.left > 300, 'the links are at the right: ' + links.left)
  t.ok(strip.bottom <= links.top, 'it ends above them: ' + strip.bottom + ' and ' + links.top)
  t.ok(strip.right <= window.innerWidth, 'in the window: ' + strip.right)
  t.ok(strip.width > Math.min(400, window.innerWidth - 240), 'with room for its words: ' + strip.width)
})
