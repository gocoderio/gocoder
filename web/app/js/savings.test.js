// Tests of web/app/js/savings.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

test('looking code up counts against reading the files whole, once for each file, and what costs more counts too', async function (t) {
  const name = 'jstest-savings'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  const filler = '// ' + 'x'.repeat(96) + '\n'
  await gocoder.projects.create(name, { 'big.go': 'package main\n\nfunc find() {}\n' + filler.repeat(300), 'small.go': 'package main\n\nfunc main() { find() }\n' })
  savings.reset()
  t.after(function () { savings.reset(); return gocoder.projects.remove(name) })
  t.equal(document.querySelector('#savings'), null, 'nothing before an AI did something')
  const size = function (file) { return easyfs.readTextFile('/' + PROJECTS + '/' + name + '/' + file).length }
  const answer = await gocoder.projects.outline(name, { files: ['big.go'] })
  let now = (await gocoder.savings()).today
  t.deepEqual([now.find.calls, now.find.whole, now.find.sent], [1, Math.round(size('big.go') / 4), Math.round(JSON.stringify(answer).length / 4)])
  t.match(document.querySelector('#savings').textContent, /^9\d% less code read todayA tenth of the tokens for code, about [\d,]+ saved$/)
  // The same file does not count again, but the answer does.
  await gocoder.projects.read(name, 'big.go', { lines: [1, 3] })
  now = (await gocoder.savings()).today
  t.equal(now.read.whole, 0)
  t.ok(now.read.sent > 0)
  // Read whole, it saves nothing: the total goes down.
  const before = now.tokensSaved
  await gocoder.projects.read(name, 'big.go')
  t.ok((await gocoder.savings()).today.tokensSaved < before)
  // A change is on a line of its own, not in the total, and the file counts anew after it.
  const sum = (await gocoder.savings()).today.tokensSaved
  t.ok((await gocoder.projects.edit(name, [{ file: 'big.go', old: 'func find() {}', new: 'func find() { }' }])).ok)
  now = (await gocoder.savings()).today
  t.deepEqual([now.change.calls, now.tokensSaved], [1, sum])
  await gocoder.projects.grep(name, 'func find')
  t.ok((await gocoder.savings()).today.find.whole > 2 * Math.round(size('big.go') / 4) - 20)
  // What failed does not count.
  const calls = (await gocoder.savings()).today.read.calls
  await gocoder.projects.read(name, 'not-there.go')
  t.equal((await gocoder.savings()).today.read.calls, calls)
})

test('the words under the logo are never more than what is true', function (t) {
  t.equal(savings.inWords(0.49), '')
  t.equal(savings.inWords(0.5), 'Half the tokens for code')
  t.equal(savings.inWords(0.74), 'A third of the tokens for code')
  t.equal(savings.inWords(0.75), 'A quarter of the tokens for code')
  t.equal(savings.inWords(0.88), 'An eighth of the tokens for code')
  t.equal(savings.inWords(0.99), 'A tenth of the tokens for code')
  const n = function (sent, whole) { return { find: { sent: sent, whole: whole }, read: { sent: 0, whole: 0 } } }
  t.equal(savings.sumOf(n(10, 5000)), null, 'too little to say')
  t.equal(savings.sumOf(n(50000, 40000)), null, 'nothing is saved')
  t.deepEqual(savings.sumOf(n(10000, 40000)), { less: 0.75, tokens: 7500 })
})

test('a click says how it is counted, and can start again from zero', async function (t) {
  const name = 'jstest-savings2'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  await gocoder.projects.create(name, { 'big.go': 'package main\n\nfunc find() {}\n' + ('// ' + 'y'.repeat(96) + '\n').repeat(300) })
  savings.reset()
  t.after(function () { savings.reset(); return gocoder.projects.remove(name) })
  await gocoder.projects.outline(name, { files: ['big.go'] })
  document.querySelector('#savings').click()
  const panel = document.querySelector('#savingsPanel')
  t.match(panel.textContent, /longer sessions.*Today: 9\d% less code read.*Finding code1.*An estimate, for code only.*past the calls of gocoder.*is not counted.*nothing is sent/s)
  Array.from(panel.querySelectorAll('button')).find(function (b) { return /zero/.test(b.textContent) }).click()
  t.equal(document.querySelector('#savings'), null)
  t.equal(document.querySelector('#savingsPanel'), null)
})

test('a project or a file that is read whole saves nothing, and later searches in it neither', async function (t) {
  const name = 'jstest-savings3'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  const big = 'package main\n\nfunc find() {}\n' + ('// ' + 'z'.repeat(96) + '\n').repeat(300)
  await gocoder.projects.create(name, { 'big.go': big, 'other.go': big.replace('find', 'other') })
  easyfs.writeFile('/' + PROJECTS + '/' + name + '/picture.png', new Uint8Array([0, 1, 2, 255, 254, 0]))
  t.after(function () { savings.reset(); return gocoder.projects.remove(name) })
  const now = async function () { return (await gocoder.savings()).today }
  savings.reset()
  await gocoder.projects.files(name)
  let n = await now()
  t.deepEqual([n.less, n.tokensSaved, n.read.calls], [null, 0, 1])
  t.ok(Math.abs(n.read.whole - 2 * big.length / 4) < 5, 'the picture is not text')
  await gocoder.projects.outline(name, { files: ['big.go'] })
  await gocoder.projects.grep(name, 'func other')
  n = await now()
  t.deepEqual([n.less, n.find.whole], [null, 0])
  savings.reset()
  await gocoder.file('big.go', { project: name })
  await gocoder.projects.outline(name, { files: ['big.go'] })
  n = await now()
  t.deepEqual([n.less, n.read.calls, n.find.whole], [null, 1, 0])
  // What GoCoder reads for itself, as a round does that puts files back, is no AI that reads.
  savings.reset()
  const bar = document.body.appendChild(document.createElement('div'))
  t.after(function () { bar.remove() })
  bar.className = 'rvBar'
  bar.innerHTML = '<button type="button" aria-busy="true">Putting back</button>'
  await gocoder.projects.files(name)
  t.equal((await now()).read.calls, 0)
  bar.querySelector('button').removeAttribute('aria-busy')
  await gocoder.projects.files(name)
  t.equal((await now()).read.calls, 1)
})

test('two tabs count together, and numbers that are not right are not used', async function (t) {
  const name = 'jstest-savings4'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  await gocoder.projects.create(name, { 'a.go': 'package main\n\nfunc a() {}\n' })
  t.after(function () { savings.reset(); return gocoder.projects.remove(name) })
  savings.reset()
  await gocoder.projects.outline(name, { files: ['a.go'] })
  const other = JSON.parse(savings.store.get()) // as another tab does
  other.today.find.calls += 5
  savings.store.set(JSON.stringify(other))
  await gocoder.projects.outline(name, { files: ['a.go'] })
  t.equal((await gocoder.savings()).today.find.calls, 7)
  for (const broken of ['{ "all": {}, "today": {} }', '{ "all": 1 }', 'no', '', '{ "all": { "since": "x", "find": { "calls": "1" } }, "today": null }']) {
    savings.store.set(broken)
    savings.show()
    t.equal((await gocoder.savings()).all.find.calls, 0, broken)
    await gocoder.projects.outline(name, { files: ['a.go'] })
    t.equal((await gocoder.savings()).all.find.calls, 1, 'it counts on after ' + broken)
  }
})
