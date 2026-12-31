// Tests of web/app/js/savings.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

test('round estimates measure both directions, rejected batches and active gaps only', async function(t) {
  const api = gocoder.rounds
  t.stub(rounds.after,'chime',()=>{})
  t.stub(projectBar,'active',()=> 'meter-test')
  const {id} = await api.start('Measure calls')
  t.after(()=>api.end())
  let now = Date.now()
  t.stub(Date,'now',()=>now)
  const mock = {run:async()=>({ok:false,exitCode:1}),projects:{
    read:async()=>{ now += 9000; return {ok:true,text:'abcdefgh'} },
    edit:async()=>({ok:false,error:{message:'no match'}}),
    write:async()=>({ok:true})
  },rounds:{test:async()=>({running:true}),finish:async()=>mock.projects.write('meter-test',{'a.js':'nested'})}}
  savings.count(mock)
  const totals = async()=> (await api.status()).session.estimate
  const result = await mock.projects.read('meter-test','a.js')
  t.equal((await totals()).inputTokens, Math.ceil(JSON.stringify(result).length/4))
  now += 2000
  const batch = [{file:'a.js',old:'a',new:'b'},{file:'b.js',old:'z',new:'q'}]
  await mock.projects.edit('meter-test',batch)
  await mock.projects.edit('meter-test',batch)
  const m = await totals()
  t.equal(m.agentMs,2000)
  t.equal(m.outputTokens,2*Math.ceil(JSON.stringify(batch).length/4))
  t.equal(m.rejected,4)
  t.equal(m.edits,4)
  await mock.rounds.test()
  now += 30000
  await mock.rounds.finish()
  t.equal((await totals()).agentMs,2000)
  t.equal((await totals()).edits,5)
  await mock.run({'main.go':'broken'}, {project:'meter-test'})
  t.equal((await totals()).rejected,4)
  await mock.projects.read('other','a.js')
  now += 61000
  await mock.projects.read('meter-test','a.js')
  t.equal((await totals()).reads,2)
  t.equal((await totals()).agentMs,2000)
  t.ok((await totals()).partial)
  const stored = JSON.parse(localStorage.getItem('gocoder.rounds')).find(r=>r.id===id)
  t.deepEqual(stored.estimate,await totals())
  t.ok(!stored.usage && !JSON.stringify(stored.estimate).includes('nested'))
})

test('WebMCP reads and writes reach the same round and rejected code stays out of its totals', async function(t) {
  const project = 'jstest-meter-'+Date.now(), file = 'a.js', tools = {}
  registerGoCoderTools({registerTool:tool=>{tools[tool.name]=tool}})
  t.ok((await gocoder.projects.create(project,{[file]:'one'})).ok)
  t.stub(projectBar,'active',()=>project)
  t.stub(rounds.after,'chime',()=>{})
  t.after(async()=>{await gocoder.rounds.end(); await gocoder.projects.remove(project)})
  t.ok((await tools.start_round.execute({goal:'Measure real edits'})).ok)
  t.ok((await tools.read_go_lines.execute({project,file,lines:[1,1]})).ok)
  const edits = [{file,old:'missing',new:'rejected sample'}]
  t.ok(!(await tools.edit_go_project.execute({project,edits})).ok)
  t.ok((await tools.write_go_project.execute({project,files:{[file]:'two'}})).ok)
  const m = rounds.currentRound().estimate
  t.equal(m.reads,1)
  t.equal(m.edits,2)
  t.equal(m.rejected,1)
  t.ok(m.inputTokens > 0 && m.outputTokens > 0)
  t.ok(!JSON.stringify(m).includes('rejected sample'))
})

test('internal suites contribute only the public summary while parallel reads still count', async function(t) {
  t.stub(projectBar,'active',()=> 'gocoder')
  await gocoder.rounds.start('Measure public results')
  t.after(()=>gocoder.rounds.end())
  let now = Date.now(), release
  t.stub(Date,'now',()=>now)
  const hidden = async()=>({ok:true,log:'x'.repeat(8000)})
  const files = {'a.js':'one'}, small = {ok:true}, read = {ok:true,text:'source'}
  const mock = {
    projects:{read:async()=>read,write:hidden},
    self:{jsTest:hidden,goTest:hidden},
    rounds:{finish:async options=>{
      await mock.projects.write('gocoder',options.files)
      now += 3000
      await mock.self.jsTest({onTestProgress:()=>{}})
      await new Promise(resolve=>{release=resolve})
      now += 9000
      await mock.self.goTest({onTestProgress:()=>{}})
      return small
    }}
  }
  savings.count(mock)
  const job = mock.rounds.finish({files})
  await t.until(()=>!!release,1000,'nested test started')
  now += 5000
  await Promise.all([mock.projects.read('gocoder','a.js'),mock.projects.read('gocoder','b.js')])
  release()
  await job
  now += 1200
  await mock.projects.read('gocoder','a.js')
  const m = rounds.currentRound().estimate
  const tokens = value => Math.ceil(JSON.stringify(value).length/4)
  t.equal(m.inputTokens,tokens(small)+3*tokens(read))
  t.equal(m.outputTokens,tokens(files))
  t.equal(m.agentMs,1200)
  t.equal(m.edits,1)
  t.equal(m.reads,3)
})

test('running saved programs is not an edit and other projects do not count', async function(t) {
  t.stub(projectBar,'active',()=> 'demo')
  await gocoder.rounds.start('Run saved code')
  t.after(()=>gocoder.rounds.end())
  const ok = async()=>({ok:true}), mock = {run:ok,test:ok}
  savings.count(mock)
  const totals = () => rounds.currentRound().estimate
  await mock.run({project:'demo'})
  await mock.test({project:'demo',files:true})
  await mock.run({}, {project:'demo'})
  t.equal(totals().outputTokens,0)
  t.equal(totals().edits,0)
  const before = totals(), files = {'main.go':'package main'}
  await mock.run({project:'elsewhere',files})
  await mock.test(files,{project:'elsewhere'})
  t.deepEqual(totals(),before)
  await mock.run({project:'demo',files})
  await mock.test(files,{project:'demo'})
  t.equal(totals().edits,2)
  t.equal(totals().outputTokens,2*Math.ceil(JSON.stringify(files).length/4))
})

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
