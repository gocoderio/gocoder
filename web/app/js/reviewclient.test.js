// Host-only regression. Invoke with the trusted helper outside the reviewer page.
async function checkReviewerReload(reviewerPairing) {
  let reload, rejectOld, calls = 0
  const reports = []
  const tab = { id: 'test', url: 'https://test.gocoder.io/app/reviewer',
    onReload(fn) { reload = fn; return () => { reload = null } },
    call() { return ++calls === 1 ? new Promise((_, reject) => { rejectOld = reject }) : { ok: true } } }
  const stop = reviewerPairing('developer', 'reviewer').watch(tab, null, s => reports.push(s.ok))
  const pending = reload()
  rejectOld(Error('document closed'))
  await pending
  stop()
  if (calls !== 2 || reports.length !== 1 || !reports[0] || reload) throw Error('Missed reload')
  return true
}

test('reloaded reviewer rejects the previous document offer and preview pairing', async function (t) {
  const url = 'https://test.gocoder.io/app/reviewer'
  const doc = { URL: url, defaultView: {} }
  doc.defaultView.top = doc.defaultView
  doc.defaultView.document = doc
  const tools = reviewerPairTools(doc, () => true, () => { throw Error('unexpected pairing') })
  const offer = () => tools.find(tool => tool.name === 'review_pair_offer').execute({ context: 'reload' })
  doc.URL = 'https://test.gocoder.io/preview/app/reviewer.html'
  t.ok(!(await offer()).ok)
  doc.URL = url
  doc.defaultView.document = { URL: url }
  t.ok(!(await offer()).ok)
})

test('review_sign_off dispatches only to signOff', async function (t) {
  const client = { signOff: (id, at, note, goal) => [id, at, note, goal] }
  const sign = reviewerTools(() => client).find(tool => tool.name === 'review_sign_off')
  const input = { confirmedGoal: 'Original', round: 'r', shownAt: 42, note: 'Checked the current change.' }
  t.deepEqual(await sign.execute(input), ['r', 42, input.note, input.confirmedGoal])
  const technicalDetails = 'See input.js line 12.'
  t.deepEqual(await sign.execute({ ...input, technicalDetails }), ['r', 42, input.note + '\n\n' + technicalDetails, input.confirmedGoal])
  const back = reviewerTools(() => ({ sendBack: note => note })).find(tool => tool.name === 'review_send_back')
  t.equal(await back.execute({ ...input, technicalDetails }), input.note + '\n\n' + technicalDetails)
  t.equal((await sign.execute({ ...input, shownAt: undefined })).error.kind, 'input')
})

test('reviewer pairing tools bind one encrypted handoff to one document', async function (t) {
  let time = 0, calls = 0
  const doc = { URL: 'https://test.gocoder.io/app/reviewer', defaultView: {} }
  doc.defaultView.top = doc.defaultView
  doc.defaultView.document = doc
  const sample = 'app-' + '0'.repeat(32)
  const tools = reviewerPairTools(doc, () => true, code => { calls++; return code === sample }, () => time)
  const call = (name, input) => tools.find(tool => tool.name === 'review_pair_' + name).execute(input)
  async function prepare() {
    const context = 'synthetic'
    const offer = await call('offer', { context })
    const key = await crypto.subtle.importKey('spki', Uint8Array.from(atob(offer.publicKey), c => c.charCodeAt(0)),
      { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt'])
    const params = { name: 'RSA-OAEP', label: new TextEncoder().encode(context) }
    const bytes = await crypto.subtle.encrypt(params, key, new TextEncoder().encode(sample))
    const box = btoa(String.fromCharCode(...new Uint8Array(bytes)))
    return () => call('accept', { box })
  }
  const accept = await prepare()
  t.ok((await accept()).ok)
  t.equal((await accept()).ok, false)
  const expire = await prepare()
  time += 120000
  t.equal((await expire()).ok, false)
  const navigate = await prepare()
  const pending = navigate()
  doc.defaultView.document = { URL: doc.URL }
  t.equal((await pending).ok, false)
  t.equal(calls, 1)
})

test('the tools for files, runs and searches pass on what they are asked, and nothing else', async function (t) {
  const asked = []
  const client = {}
  for (const op of ['files', 'run', 'grep']) client[op] = async function () { asked.push([op].concat(Array.from(arguments))); return { ok: true } }
  const tools = reviewerTools(function () { return client })
  const run = function (name, input) { return tools.find(function (one) { return one.name === 'review_' + name }).execute(input) }
  await run('files', { logs: true, from: 5 })
  await run('run', { level: 'error' })
  await run('grep', { pattern: 'a', files: ['web'], max: 500 })
  await run('grep', { pattern: 'b' })
  t.deepEqual(asked, [['files', { logs: true, from: 5 }], ['run', { level: 'error' }], ['grep', 'a', { files: ['web'], max: 500 }], ['grep', 'b', {}]])
})
