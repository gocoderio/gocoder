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
