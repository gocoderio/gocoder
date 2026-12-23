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
