// Checks gocoder.projects, what keeps scripts out of the user's files, and what helps a script when
// something goes wrong. scripts/build.sh puts it on the site, so that it can check any build. In the
// browser console on https://test.gocoder.io/app/, https://gocoder.io/app/ or your own build:
//
//   await import('/check-projects.js?' + Date.now())
//
// It prints PASS or FAIL for each step. It makes a project "demo" and a folder
// /home/src/gocoder-check, deletes both at the end, and opens again what was open.
await (async function () {
  const OLD_VERSION = '2026-12-13-16bb8c7a27' // the last one without projects
  const PERSON = '/home/src/gocoder-check/main.go' // stands for a file of the user
  let failed = 0
  const step = function (name, ok, detail) {
    if (!ok) failed++
    console.log((ok ? 'PASS  ' : 'FAIL  ') + name, ...(ok || detail === undefined ? [] : [detail]))
  }
  const wait = function (ms) { return new Promise(function (resolve) { setTimeout(resolve, ms) }) }

  await gocoder.ready
  if (!gocoder.projects) return console.log('FAIL  this page has no gocoder.projects: is it the new version? ' + gocoder.version)
  if ((await gocoder.projects.list()).some(function (p) { return p.name === 'demo' })) {
    return console.log('There is a project "demo" already. If you do not need it, run  await gocoder.projects.remove("demo")  and paste this again.')
  }
  const wasOpen = document.querySelector('#fileName').title
  const main = 'package main\n\nimport (\n\t"fmt"\n\t"os"\n)\n\nfunc main() {\n\tfmt.Println("hi")\n\tos.WriteFile("out.txt", []byte("made by demo"), 0o644)\n}\n'

  // 1
  const made = await gocoder.projects.create('demo')
  const first = await gocoder.run({ project: 'demo', files: { 'main.go': main } })
  const listed = first.files.find(function (f) { return f.path === 'out.txt' })
  step('1. a run in a project prints hi and lists out.txt', made.ok && first.ok && first.stdout === 'hi\n' && first.project === 'demo' && listed && listed.bytes === 12, [made, first])
  const out = await gocoder.file('out.txt')
  step('1. gocoder.file returns its text', out.text === 'made by demo' && out.type === 'text/plain', out)

  // 2
  const before = JSON.stringify(await gocoder.projects.files('demo'))
  const scratch = await gocoder.run('package main\n\nimport (\n\t"fmt"\n\t"os"\n)\n\nfunc main() {\n\tfmt.Println(os.WriteFile("/home/src/projects/demo/main.go", nil, 0o644))\n\tfmt.Println(os.RemoveAll("/home/src/projects/demo"))\n}\n')
  step('2. a scratch run does not change the project, even when it tries', JSON.stringify(await gocoder.projects.files('demo')) === before && /permission denied[^]*permission denied/i.test(scratch.stdout), scratch)

  // 3
  const again = await gocoder.run({ project: 'demo' })
  step('3. a run without files runs what is saved', again.ok && again.stdout === 'hi\n', again)
  const link = await gocoder.link(again.id)
  step('3. gocoder.link works for it', link.includes('#run='), link)

  // 4
  for (const name of ['../x', '/etc', 'A B', '', 'a'.repeat(65)]) {
    const results = [await gocoder.projects.create(name), await gocoder.run({ 'main.go': main }, { project: name }), await gocoder.projects.remove(name)]
    step('4. the name ' + JSON.stringify(name.slice(0, 10)) + ' is refused', results.every(function (r) { return r.ok === false && r.error.kind === 'input' }), results)
  }
  const outside = await gocoder.projects.write('demo', { '../escape.go': 'x' })
  step('4. a file outside the project is refused', outside.ok === false && outside.error.kind === 'input' && !easyfs.exists('/home/src/projects/escape.go'), outside)

  // 5: the page is loaded again in a frame, which reads the files from the browser's storage.
  const modified = (await gocoder.projects.list()).find(function (p) { return p.name === 'demo' }).modified
  const frame = document.createElement('iframe')
  frame.src = location.pathname
  frame.style.cssText = 'position:fixed;left:-2000px;width:1000px;height:600px'
  document.body.append(frame)
  await new Promise(function (resolve) { frame.onload = resolve })
  await frame.contentWindow.gocoder.ready
  const loaded = (await frame.contentWindow.gocoder.projects.list()).find(function (p) { return p.name === 'demo' })
  step('5. after loading the page again, the project is there with its files', loaded && loaded.files.join() === 'main.go,out.txt' && loaded.modified === modified, [loaded, modified])
  frame.remove()

  // 6
  easyfs.writeFile(PERSON, 'package main\n\nfunc main() {}\n')
  pathOpen(PERSON)
  editor.replaceRange('// not saved yet\n', { line: 0, ch: 0 }) // as if typed
  const shown = await gocoder.run({ 'main.go': main }, { project: 'demo', show: true })
  step('6. show: true shows the program', shown.ok && document.querySelector('#fileName').title === 'home/src/projects/demo/main.go', shown)
  pathOpen(PERSON)
  step('6. and what the user had typed in another file is kept', editor.getValue() === '// not saved yet\npackage main\n\nfunc main() {}\n', editor.getValue())

  // 7
  const removed = await gocoder.projects.remove('demo')
  const left = await gocoder.projects.list()
  step('7. remove deletes the project', removed.ok && !left.some(function (p) { return p.name === 'demo' }) && !easyfs.exists('/home/src/projects/demo'), [removed, left])
  const gone = await gocoder.run({ project: 'demo' })
  step('7. and it cannot be run any more', gone.ok === false && gone.error.kind === 'missing', gone)

  // 8
  const help = await gocoder.help()
  step('8. help() says where programs go', help.includes('## Where your programs go'))
  step('8. the version has changed', gocoder.version !== OLD_VERSION, gocoder.version)

  // 9: a run that fails.
  const broken = 'package main\n\nfunc main() {\n\tprintln("a\n")\n}\n'
  const only = await gocoder.run({ 'main.go': broken }, { project: 'demo', saveOnlyIfOk: true })
  step('9. saveOnlyIfOk does not leave a new project that does not compile', only.ok === false && only.undone === true && !easyfs.exists('/home/src/projects/demo'), only)
  step('9. the hint is about the line break', /String\.raw/.test(only.hint) && /write \\\\n there/.test(only.hint), only.hint)
  await gocoder.run({ 'main.go': main, 'keep.txt': 'kept' }, { project: 'demo' })
  const good = (await gocoder.projects.list()).find(function (p) { return p.name === 'demo' })
  await gocoder.run({ 'main.go': broken, 'sub/new.go': 'package sub\n' }, { project: 'demo', saveOnlyIfOk: true })
  const same = (await gocoder.projects.list()).find(function (p) { return p.name === 'demo' })
  step('9. nor change one that is there', JSON.stringify(same) === JSON.stringify(good) && good.lastRun.ok === true && (await gocoder.projects.files('demo'))['main.go'] === main, [good, same])
  const bad = await gocoder.run({ 'main.go': broken }, { project: 'demo' })
  const failedRun = (await gocoder.projects.list()).find(function (p) { return p.name === 'demo' })
  step('9. without it the files are saved, and lastRun says that they do not compile', bad.undone === undefined && /saveOnlyIfOk/.test(bad.hint) && failedRun.lastRun.ok === false && failedRun.lastRun.kind === 'compile', [bad, failedRun])
  await gocoder.projects.remove('demo')

  // 10: time zones and requests. The program says nothing about what failed.
  const zone = await gocoder.run('package main\n\nimport (\n\t"fmt"\n\t"time"\n)\n\nfunc main() {\n\tl, err := time.LoadLocation("America/Chicago")\n\tfmt.Println(err, time.Date(2026, 12, 13, 14, 45, 0, 0, time.UTC).In(l).Format("Mon Jan 2, 3:04 PM MST"))\n}\n')
  step('10. time zones work', zone.stdout === '<nil> Sun Dec 13, 8:45 AM CST\n', zone)
  const asks = function (...addresses) {
    return gocoder.run('package main\n\nimport (\n\t"net/http"\n\t"os"\n)\n\nfunc main() {\n\tfor _, a := range os.Args[1:] {\n\t\tif r, err := http.Get(os.ExpandEnv(a)); err == nil {\n\t\t\tr.Body.Close()\n\t\t}\n\t}\n}\n', { args: addresses.join(' '), timeout: 20000 })
  }
  const asked = await asks(location.origin + '/llms.txt?key=secret', 'https://example.com/')
  const [own, other] = asked.network
  step('10. network lists the requests, without the query', asked.ok && asked.network.length === 2 && own.url === location.origin + '/llms.txt' && own.status === 200 && own.ms >= 0 && own.error === null &&
    other.status === null && /Failed to fetch|Load failed|NetworkError/.test(other.error) && !JSON.stringify(asked.network).includes('secret'), asked)
  step('10. the hint is about the proxy', /proxy/i.test(asked.hint), asked.hint)
  const proxied = await asks('https://example.com/', '${PROXY}https://example.com/')
  step('10. a request through the proxy says so, and then there is no hint', proxied.network.length === 2 && proxied.network[1].viaProxy && proxied.network[1].url === 'https://example.com/' && proxied.network[1].status === 200 && proxied.hint === undefined, proxied)
  step('10. the next program starts a new list', (await gocoder.run('package main\n\nfunc main() {}\n')).network.length === 0)

  // 11: what has changed.
  const quick = await gocoder.help('quick')
  step("11. help('quick') is short", quick.includes('## In short') && quick.length < help.length / 4, quick.length)
  const news = await gocoder.help({ since: '2026-12-13-c3884749cb' })
  step('11. help({ since }) gives the changes from that day on', news.includes('### 2026-12-13') && !news.includes('### 2026-12-12'), news)
  step('11. and that nothing has changed since this version', (await gocoder.help({ since: gocoder.version })).startsWith('Nothing has changed'))

  // As it was.
  if (wasOpen !== '' && easyfs.exists('/' + wasOpen)) pathOpen(wasOpen)
  else pathOpen('home/src')
  easyfs.remove('/home/src/gocoder-check')
  fileStore.changed()
  await wait(500)
  console.log(failed === 0 ? 'All steps passed. Version ' + gocoder.version : failed + ' steps failed. Version ' + gocoder.version)
})()
