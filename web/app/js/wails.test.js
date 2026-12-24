// Tests of web/app/js/wails.js: gocoder.self.jsTest() runs them in a preview of GoCoder. None gets a
// module or a package: the program of an app is stood in for.

test('wailsFolder and wailsAppOf find the page of a Wails app', async function (t) {
  const name = 'jstest-wails'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  await gocoder.projects.create(name, { 'wails.json': '{"frontend:dir": "ui"}', 'main.go': 'package main\n', 'ui/index.html': '<p>hi</p>' })
  t.after(function () { return gocoder.projects.remove(name) })
  const dir = PROJECTS + '/' + name
  t.equal(wailsFolder('/' + dir + '/'), dir + '/ui')
  t.equal(wailsAppOf(dir + '/ui'), dir)
  t.equal(wailsAppOf(dir + '/other'), '')
  easyfs.writeFile('/' + dir + '/wails.json', '{}')
  t.equal(wailsFolder(dir), dir + '/frontend')
  easyfs.writeFile('/' + dir + '/wails.json', '{"frontend:dir": "../../other"}')
  t.equal(wailsFolder(dir), '')
  t.equal(wailsFolder(PROJECTS), '')
})

test('wailsPattern fits names as the filters of a dialog do', function (t) {
  const image = wailsPattern('*.png; *.jpg')
  t.deepEqual(['a.png', 'B.JPG', 'a.png.txt', 'apng'].map(image), [true, true, false, false])
  t.ok(wailsPattern('')('x'))
  t.ok(wailsPattern('*.*')('x'))
})

test('a window passes messages between its page and the program, and tells when it is closed', async function (t) {
  const name = 'jstest-wails'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  await gocoder.projects.create(name, { 'wails.json': '{}', 'main.go': 'package main\n', 'frontend/index.html': '<p id="p">hi</p><script type="module" src="/main.ts"></script>', 'frontend/main.ts': '(window as any).send("Chello")\n' })
  t.after(function () { gocoder.web.close(); return gocoder.projects.remove(name) })
  const refused = await gocoder.web.show({ project: name })
  t.equal(refused.error.kind, 'input')
  const got = []
  const folder = PROJECTS + '/' + name + '/frontend'
  await webPage.window.open(folder, { title: 'My app', script: 'window.send = function (text) { window.webkit.messageHandlers.external.postMessage(text) }', receive: function (text) { got.push(text) } })
  t.deepEqual(got.slice().sort(), ['Chello', 'DomReady'])
  t.equal(document.querySelector('#codePageTabs b').textContent, 'My app')
  webPage.window.exec(folder, 'document.querySelector("#p").textContent = "from Go"')
  const again = await gocoder.web.show({ project: name, check: 'window.send("Cagain"); return document.querySelector("#p").textContent' })
  t.equal(again.check.value, 'hi')
  t.ok(got.includes('Cagain'))
  gocoder.web.close()
  t.equal(got[got.length - 1], 'Close')
})

// openWindow opens the window of an app for a test, as its Go program does, while a program runs.
async function openWindow(t, name, receive) {
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  await gocoder.projects.create(name, { 'wails.json': '{}', 'main.go': 'package main\n', 'frontend/index.html': '<p>' + name + '</p>' })
  const folder = PROJECTS + '/' + name + '/frontend'
  const was = running
  running = 1
  t.after(function () { running = was; webPage.window.close(folder); gocoder.web.close(); return gocoder.projects.remove(name) })
  return { folder: folder, open: function () { return webPage.window.open(folder, { title: 'My app', script: '', receive: receive }) } }
}

test('a window stays while its app does not let it close, and goes when the app ends', async function (t) {
  const got = []
  const w = await openWindow(t, 'jstest-wails-stay', function (text) { got.push(text) })
  await w.open()
  document.querySelector('#codePageTabs .wpClose').click()
  t.equal(got[got.length - 1], 'Close', 'the app is asked')
  t.ok(document.querySelector('#webPage iframe'), 'and has not said yes')
  webPage.window.close(w.folder)
  t.equal(document.querySelector('#webPage'), null)
})

test('an app that ends while its page is built shows no window', async function (t) {
  const w = await openWindow(t, 'jstest-wails-early', function () {})
  const opening = w.open().then(function () { return 'opened' }, function (err) { return err.kind })
  webPage.window.close(w.folder)
  t.equal(await opening, 'stopped')
  t.equal(document.querySelector('#webPage'), null)
})

test('removeHelpers takes away what a run leaves when GoCoder stops, and nothing of the person', async function (t) {
  const name = 'jstest-helpers'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  await gocoder.projects.create(name, { 'main.go': 'package main\n', 'gocoder.txt': 'mine' })
  t.after(function () { return gocoder.projects.remove(name) })
  const dir = '/' + PROJECTS + '/' + name
  for (const file of ['zz_gocoder_main.go', 'zz_gocoder_wails.go', 'frontend/dist/zz_gocoder_embed.txt', 'zz_gocoder_test/zz_gocoder_main.go']) easyfs.writeFile(dir + '/' + file, 'x')
  removeHelpers(dir)
  t.deepEqual(filesIn(dir).map(function (path) { return path.slice(dir.length + 1) }).sort(), ['gocoder.txt', 'main.go'])
  t.ok(!easyfs.exists(dir + '/frontend'), 'and the folders that it made')
})
