// Tests of web/app/wasm/filestore.js: what append saves of a log, and what a load makes of it.

const logTest = async function (t) {
  const { openDatabase, savedFiles, writeBatch, writePart, joinParts, mergeParts, copy } = fileStore.testStorage
  const name = 'log-test-' + crypto.randomUUID()
  const db = await openDatabase(name)
  t.after(function () { db.close(); indexedDB.deleteDatabase(name) })
  const got = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error) })
  const bytes = text => new TextEncoder().encode(text)
  const path = '/home/src/projects/example/errors.log'
  const versions = new Map()
  const pairs = async (from, store) => { const s = from.transaction(store).objectStore(store); return new Map((await Promise.all([got(s.getAllKeys()), got(s.getAll())]).then(([keys, values]) => keys.map((k, i) => [k, values[i]])))) }
  return {
    db, bytes, path, versions, copy, openDatabase,
    whole: (text, at = path) => writeBatch(db, versions, new Map(), { put: new Map([[at, bytes(text)]]), remove: new Set(), add: new Map(), drop: new Set(), now: new Map([[at, { time: 1 }]]), open: '' }, () => versions),
    remove: () => writeBatch(db, versions, new Map(), { put: new Map(), remove: new Set([path]), add: new Map(), drop: new Set(), now: new Map(), open: '' }, () => versions),
    part: (at, text, to = path, allow) => writePart(db, versions, to, at, bytes(text), 5, allow, () => versions).then(before => before && new TextDecoder().decode(before)),
    merge: () => mergeParts(db, versions, path, () => versions),
    parts: async () => Array.from((await pairs(db, 'state')).keys()).filter(key => key.startsWith('part:')),
    /** The file as a load has it. */
    load: async (from = db, at = path) => {
      const state = await pairs(from, 'state')
      const records = savedFiles(await pairs(from, 'files'), state, versions)
      const many = joinParts(records, state)
      return { text: records.has(at) ? new TextDecoder().decode(records.get(at)) : null, many }
    },
  }
}

test('a log is saved in parts, and is whole again after a load', async function (t) {
  const s = await logTest(t)
  await s.whole('one\n')
  await s.part(4, 'zw\u00f6lf\n')
  await s.part(11, 'three\n')
  await s.whole('other', s.path + 'x.log') // a name that begins the same
  await s.part(5, '!', s.path + 'x.log')
  t.equal((await s.load()).text, 'one\nzw\u00f6lf\nthree\n')
  t.equal((await s.load(s.db, s.path + 'x.log')).text, 'other!')
})

test('a save of the whole log deletes its parts, and so does deleting it', async function (t) {
  const s = await logTest(t)
  await s.whole('one\n')
  await s.part(4, 'two\n')
  await s.whole('ONE\ntwo\nthree\n')
  t.deepEqual(await s.parts(), [])
  t.equal((await s.load()).text, 'ONE\ntwo\nthree\n')
  await s.part(14, 'four\n')
  await s.remove()
  t.deepEqual(await s.parts(), [])
  t.equal((await s.load()).text, null)
  await s.whole('new\n')
  t.equal((await s.load()).text, 'new\n')
})

test('two tabs that add to the same log lose nothing, and each gets what the other added', async function (t) {
  const s = await logTest(t)
  // each tab knows only how long its own copy is
  const tab = () => { let text = ''; return { get text() { return text }, add: async line => { const before = await s.part(text.length, line); text = (before ?? text) + line } } }
  const a = tab(), b = tab()
  for (const line of ['A1\n', 'A2\n', 'A3\n']) await a.add(line)
  await b.add('B1\n')
  for (const line of ['A4\n', 'A5\n']) await a.add(line)
  t.equal((await s.load()).text, 'A1\nA2\nA3\nB1\nA4\nA5\n')
  t.equal(a.text, 'A1\nA2\nA3\nB1\nA4\nA5\n')
  t.equal(b.text, 'A1\nA2\nA3\nB1\n')
  // both at once
  await Promise.all([a.add('A6\n'), b.add('B2\n')])
  t.deepEqual((await s.load()).text.split('\n').slice(6).sort(), ['', 'A6', 'B2'])
  // one deletes it, and the other goes on: what was deleted stays so
  await s.remove()
  await b.add('B3\n')
  t.equal((await s.load()).text, 'B3\n')
  t.equal(b.text, 'B3\n')
})

test('nothing is written when the log may not grow, and what it says of the size counts the other tab', async function (t) {
  const s = await logTest(t)
  const asked = []
  await s.part(0, 'one\n', s.path, (size, isThere) => { asked.push([size, isThere]) })
  let why = ''
  try { await s.part(0, 'two\n', s.path, (size, isThere) => { asked.push([size, isThere]); throw new Error('full') }) } catch (err) { why = err.message }
  t.equal(why, 'full')
  t.deepEqual(asked, [[0, false], [4, true]])
  t.equal((await s.load()).text, 'one\n')
})

test('the parts of a log go in its file, also while another tab adds to it', async function (t) {
  const s = await logTest(t)
  await s.part(0, 'one\n')
  await s.part(4, 'two\n')
  await Promise.all([s.merge(), s.part(8, 'three\n')])
  t.equal((await s.parts()).length, 1)
  t.equal((await s.load()).text, 'one\ntwo\nthree\n')
  await s.remove()
  await s.merge()
  t.equal((await s.load()).text, null, 'it does not come back')
})

test('a log of a project that is kept safe from old tabs is added to and read there', async function (t) {
  const s = await logTest(t)
  await s.whole('one\n')
  await fileStore.testStorage.protectProject(s.db, '/home/src/projects/example', new Map(), n => s.versions.set('/home/src/projects/example', n))
  t.equal(await s.part(4, 'two\n'), null)
  t.equal((await s.load()).text, 'one\ntwo\n')
  await s.merge()
  t.equal((await s.load()).text, 'one\ntwo\n')
  const { writePart } = fileStore.testStorage
  let why = ''
  try { await writePart(s.db, new Map(), s.path, 8, new Uint8Array(1), 5, () => {}, () => s.versions) } catch (err) { why = err.message }
  t.match(why, /another tab/)
})

test('a log that cannot be put together is left out, and the other files are there', async function (t) {
  const { joinParts } = fileStore.testStorage
  const said = []
  t.stub(console, 'error', function () { said.push(Array.from(arguments).join(' ')) })
  const part = path => ['part:' + path + '\0000000000001', new Uint8Array([66])]
  const records = new Map([['/bad.log', new Uint8Array([65])], ['/good.log', new Uint8Array([65])], ['/main.go', new Uint8Array([67])]])
  joinParts(records, new Map([part('/bad.log'), part('/good.log')]), function (start, parts) {
    if (!said.length) throw new RangeError('no memory')
    return new Uint8Array([start[0], parts[0].data[0]])
  })
  t.deepEqual(Array.from(records.keys()), ['/good.log', '/main.go'])
  t.equal(records.get('/good.log').length, 2)
  t.match(said[0], /bad\.log.*no memory/)
})

test('a backup has the parts of a log, and brings them back', async function (t) {
  const s = await logTest(t)
  const other = await s.openDatabase('log-test-backup')
  t.after(function () { other.close(); indexedDB.deleteDatabase('log-test-backup') })
  await s.whole('one\n')
  await s.part(4, 'two\n')
  await s.copy(s.db, other, false, s.versions)
  t.equal((await s.load(other)).text, 'one\ntwo\n')
  await s.part(8, 'three\n')
  await s.copy(other, s.db, true, s.versions)
  t.equal((await s.load()).text, 'one\ntwo\n')
})

test('a load says which logs have so many parts that they are better put in the file', async function (t) {
  const { joinParts, MOST_PARTS } = fileStore.testStorage
  const saved = new Map(Array.from({ length: MOST_PARTS + 1 }, (_, i) => ['part:/a.log\0' + String(i).padStart(12, '0'), new Uint8Array([65])]))
  const records = new Map([['/a.log', new Uint8Array(0)]])
  t.deepEqual(joinParts(records, saved), ['/a.log'])
  t.equal(records.get('/a.log').length, MOST_PARTS + 1)
  saved.delete('part:/a.log\0' + String(MOST_PARTS).padStart(12, '0'))
  t.deepEqual(joinParts(new Map([['/a.log', new Uint8Array(0)]]), saved), [])
})

test('append saves only what it adds, in order, and the database has it once it answers', async function (t) {
  await gocoder.ready
  const folder = '/home/src/filestore-test', path = folder + '/a.log'
  t.after(function () { easyfs.remove(folder); return fileStore.save() })
  easyfs.mkdir(folder)
  const line = n => 'line ' + n + ' ' + 'x'.repeat(40) + '\n'
  let written = 0
  const put = IDBObjectStore.prototype.put
  t.stub(IDBObjectStore.prototype, 'put', function (data, key) { if (String(key).includes(path) && data instanceof Uint8Array) written += data.length; return put.apply(this, arguments) })
  await Promise.all(Array.from({ length: 500 }, (_, n) => fileStore.append(path, new TextEncoder().encode(line(n)))))
  const all = Array.from({ length: 500 }, (_, n) => line(n)).join('')
  t.equal(easyfs.readTextFile(path), all)
  t.ok(written <= all.length * 1.1, written + ' bytes written for ' + all.length)
  await fileStore.save()
  t.ok(written <= all.length * 1.1, 'a save after it does not write it again')
  // as a load reads it
  const { openDatabase, joinParts } = fileStore.testStorage
  const read = async function () {
    const db = await openDatabase()
    const got = req => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error) })
    const tx = db.transaction(['files', 'state']), state = tx.objectStore('state')
    const [file, keys, values] = await Promise.all([got(tx.objectStore('files').get(path)), got(state.getAllKeys()), got(state.getAll())])
    db.close()
    const records = new Map(file ? [[path, file]] : [])
    joinParts(records, new Map(keys.map((key, i) => [key, values[i]])))
    return records.has(path) ? new TextDecoder().decode(records.get(path)) : null
  }
  t.equal(await read(), all)
  // the person changes it, and it goes on from there
  easyfs.writeFile(path, 'mine\n')
  await fileStore.append(path, new TextEncoder().encode('more\n'))
  t.equal(easyfs.readTextFile(path), 'mine\nmore\n')
  t.equal(await read(), 'mine\nmore\n')
  // it is deleted, and begins anew
  easyfs.remove(path)
  await fileStore.append(path, new TextEncoder().encode('again\n'))
  t.equal(await read(), 'again\n')
  // while a Go program runs that may write only in its own folder
  goLimitWrites('home/src/elsewhere')
  try { await fileStore.append(path, new TextEncoder().encode('go\n')) } finally { goLimitWrites('') }
  t.equal(await read(), 'again\ngo\n')
  let why = null
  try { await fileStore.append(path, new Uint8Array(20), function (size) { t.equal(size, 9); throw Object.assign(new Error('full'), { code: 'ENOSPC' }) }) } catch (err) { why = err }
  t.equal(why && why.code, 'ENOSPC')
  t.equal(easyfs.readTextFile(path), 'again\ngo\n', 'nothing is added in part')
})
