// Tests of web/app/js/macapp.js: gocoder.self.jsTest() runs them in a preview of GoCoder. The worker is not the true
// one, which needs a minute and the parts for the Mac: go test ./mac has tests of what it runs.

async function wailsProject(t, name, more) {
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  const title = document.querySelector('#fileName').title
  t.after(function () {
    document.querySelector('#fileName').title = title
    if (document.querySelector('#macPanel')) macApp.toggle()
    macApp.button()
    return gocoder.projects.remove(name)
  })
  await gocoder.projects.create(name, Object.assign({ 'main.go': 'package main\n', 'go.mod': 'module a\n\ngo 1.25\n', 'wails.json': '{ "name": "a" }',
    'frontend/index.html': '<!DOCTYPE html><title>a</title><div id="root"></div><script type="module" src="/src/main.ts"></script>',
    'frontend/src/main.ts': 'import "./style.css"\nconst text: string = import.meta.env.MODE + "</script>"\ndocument.body.append(text)\n', 'frontend/src/style.css': 'body { color: red }\n',
    'frontend/public/robots.txt': 'x' }, more))
  document.querySelector('#fileName').title = '/' + PROJECTS + '/' + name + '/main.go'
  macApp.button()
}

test('a Wails app gets the button Mac app, and the person downloads what it makes', async function (t) {
  await wailsProject(t, 'jstest-mac')
  const sent = []
  let end
  t.stub(macApp, 'work', function (message, told) {
    sent.push(message)
    told({ progress: 'compiling', done: 3, total: 9 })
    return new Promise(function (resolve) { end = resolve })
  })
  t.equal(document.querySelector('#macButton').textContent, 'Mac app')
  const early = await gocoder.mac.build({ project: 'jstest-mac', wait: 0 })
  t.ok(early.running, JSON.stringify(early))
  await t.until(function () { return end }, 8000, 'the page is built')
  t.match(document.querySelector('#macPanel').textContent, /Compiling: 3 of 9 packages/)
  t.match(document.querySelector('#macButton').textContent, /Making/)
  t.equal((await gocoder.mac.build({ project: 'jstest-mac' })).error.kind, 'busy')
  const m = sent[0]
  t.equal(m.frontend, 'frontend')
  t.ok(m.files['main.go'] instanceof Uint8Array)
  t.deepEqual(Object.keys(m.page).sort(), ['assets/index.css', 'assets/index.js', 'index.html', 'robots.txt'])
  t.match(m.page['index.html'], /<script type="module" src="\/assets\/index\.js"><\/script>/)
  t.ok(!/Content-Security-Policy|src\/main\.ts/.test(m.page['index.html']), 'the page of an app, not that of the panel')
  t.match(m.page['assets/index.js'], /production/)
  end({ zip: new Uint8Array([80, 75]), app: { name: 'A', identifier: 'com.wails.a.gocoder', version: '1.0.0' }, packages: { all: 9, compiled: 9 }, steps: [], needsC: ['c.go'], wails: 'v3' })
  const done = await gocoder.mac.wait()
  t.ok(done.ok, JSON.stringify(done))
  t.deepEqual([done.file, done.bytes, done.zip], ['A.zip', 2, undefined])
  const link = document.querySelector('#macPanel a')
  t.deepEqual([link.download, link.protocol], ['A.zip', 'blob:'])
  t.match(document.querySelector('#macPanel').textContent, /Open Anyway.*Left out.*c\.go/s)
  t.match(document.querySelector('#macButton').textContent, /ready/)
})

test('a Mac app that does not compile says why, and which files have C', async function (t) {
  await wailsProject(t, 'jstest-mac2')
  t.stub(macApp, 'work', async function () { return { errors: 'main.go:3:2: undefined: keychainRead', package: '', needsC: ['keychain_darwin.go'] } })
  const made = await gocoder.mac.build({ project: 'jstest-mac2' })
  t.equal(made.error.kind, 'compile')
  t.match(made.error.message, /undefined: keychainRead/)
  t.match(made.hint, /keychain_darwin\.go.*darwin && !cgo/)
  t.match(document.querySelector('#macPanel').textContent, /could not be built.*keychainRead.*Try again/s)
})

test('a project that is not a Wails app has no such button', async function (t) {
  const name = 'jstest-mac3'
  await wailsProject(t, name, { 'wails.json': '{ "name": "a" }' })
  removeFile(PROJECTS + '/' + name, 'wails.json')
  macApp.button()
  t.equal(document.querySelector('#macButton'), null)
  t.equal((await gocoder.mac.build({ project: name })).error.kind, 'missing')
})

// zipOf makes a zip of texts by their names, the first one not compressed.
async function zipOf(files) {
  const bytes = function (text) { return new TextEncoder().encode(text) }
  const parts = [], heads = []
  let at = 0
  const number = function (n, size) { return Array.from({ length: size }, function (_, i) { return n >>> 8 * i & 255 }) }
  for (const [i, [name, text]] of Object.entries(files).entries()) {
    const data = i === 0 ? bytes(text) : new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer())
    const both = number(20, 2).concat(number(0, 2), number(i === 0 ? 0 : 8, 2), number(0, 8), number(data.length, 4), number(bytes(text).length, 4), number(bytes(name).length, 2), number(0, 2))
    heads.push([80, 75, 1, 2, 20, 0].concat(both, number(0, 10), number(at, 4), Array.from(bytes(name))))
    const local = [80, 75, 3, 4].concat(both, Array.from(bytes(name)), Array.from(data))
    parts.push(local)
    at += local.length
  }
  const list = heads.flat()
  return new Uint8Array(parts.flat().concat(list, [80, 75, 5, 6, 0, 0, 0, 0], number(heads.length, 2), number(heads.length, 2), number(list.length, 4), number(at, 4), [0, 0]))
}

test('the zip of a module has the checksum that go.sum says, and another text has another', async function (t) {
  const source = await (await fetch('wasm/macbuild.js')).text()
  const { sumOf, sumsOf, checked } = new Function(source.slice(source.indexOf('// sums: start'), source.indexOf('// sums: end')) + '\nreturn { sumOf: sumOf, sumsOf: sumsOf, checked: checked }')()
  // The hash of golang.org/x/mod/sumdb/dirhash for these two files.
  const hex = async function (text) { return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))), function (b) { return b.toString(16).padStart(2, '0') }).join('') }
  const list = await hex('module a\n') + '  a.b/c@v1.0.0/go.mod\n' + await hex('package c\n') + '  a.b/c@v1.0.0/z.go\n'
  const want = 'h1:' + btoa(String.fromCharCode.apply(null, (await hex(list)).match(/../g).map(function (x) { return parseInt(x, 16) })))
  t.equal(await sumOf(await zipOf({ 'a.b/c@v1.0.0/z.go': 'package c\n', 'a.b/c@v1.0.0/go.mod': 'module a\n' })), want)
  t.ok(await sumOf(await zipOf({ 'a.b/c@v1.0.0/z.go': 'package d\n', 'a.b/c@v1.0.0/go.mod': 'module a\n' })) !== want)
  // Go could read these in another way: more files than the end says, something after the end, and a zip64.
  const good = await zipOf({ 'a.b/c@v1.0.0/z.go': 'package c\n', 'a.b/c@v1.0.0/go.mod': 'module a\n' })
  const refused = async function (zip) { t.match(await sumOf(zip).then(String, String), /cannot be read/) }
  const more = await zipOf({ 'a.b/c@v1.0.0/z.go': 'package c\n', 'a.b/c@v1.0.0/go.mod': 'module a\n', 'a.b/c@v1.0.0/evil.go': 'package c\n' })
  more[more.length - 12] = 2
  await refused(more)
  const longer = new Uint8Array(good.length + 1)
  longer.set(good)
  await refused(longer)
  const large = good.slice()
  large[large.length - 12] = large[large.length - 11] = 255
  await refused(large)
  await refused(new Uint8Array(30))
  // One that is wrong, or cut off, is thrown away.
  const say = new Map([['a.b/c v1.0.0', [want]]])
  let dropped = 0
  const drop = async function () { dropped++ }
  t.deepEqual([await checked('a.b/c@v1.0.0', good, say, drop), await checked('a.b/d@v1.0.0', good, say, drop), dropped], ['right', 'unknown', 0])
  t.deepEqual([await checked('a.b/c@v1.0.0', good.slice(0, 60), say, drop), await checked('a.b/d@v1.0.0', good.slice(0, 60), say, drop), dropped], ['wrong', 'wrong', 2])
  t.deepEqual([await checked('a.b/c@v1.0.0', good, new Map([['a.b/c v1.0.0', ['h1:x=']]]), drop), dropped], ['wrong', 3])
  const sums = sumsOf('a.b/c v1.0.0 h1:x=\na.b/c v1.0.0/go.mod h1:y=\n\na.b/c v1.0.0 h1:z=\n')
  t.deepEqual(Array.from(sums), [['a.b/c v1.0.0', ['h1:x=', 'h1:z=']]])
})

test('a Mac app is not built with a module that go.sum does not know as this one, and names those it cannot check', async function (t) {
  await wailsProject(t, 'jstest-mac4')
  t.stub(macApp, 'work', async function () { return { errors: 'go.sum has another checksum for a.b/c@v1.0.0', unsafe: true } })
  const made = await gocoder.mac.build({ project: 'jstest-mac4' })
  t.deepEqual([made.ok, made.error.kind], [false, 'checksum'])
  t.stub(macApp, 'work', async function () { return { zip: new Uint8Array([80, 75]), app: { name: 'A', identifier: 'a', version: '1' }, packages: {}, steps: [], needsC: [], unchecked: ['a.b/c@v1.0.0'], wails: 'v3' } })
  const done = await gocoder.mac.build({ project: 'jstest-mac4' })
  t.ok(done.ok, JSON.stringify(done))
  t.match(done.warnings.map(function (w) { return w.message }).join(), /not in go\.sum.*a\.b\/c@v1\.0\.0/)
})
