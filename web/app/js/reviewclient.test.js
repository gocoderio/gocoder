test('review_sign_off dispatches only to signOff', async function (t) {
  const client = { signOff: (id, at, note) => [id, at, note] }
  const sign = reviewerTools(() => client).find(tool => tool.name === 'review_sign_off')
  const input = { round: 'r', shownAt: 42, note: 'Checked the current change.' }
  t.deepEqual(await sign.execute(input), ['r', 42, input.note])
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
