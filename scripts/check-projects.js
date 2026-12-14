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

  // 12: edits, instead of giving whole files again.
  const prog = 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfmt.Println("one")\n\tfmt.Println("two")\n}\n'
  await gocoder.projects.create('demo', { 'main.go': prog })
  const e1 = await gocoder.run({ project: 'demo', edits: [{ file: 'main.go', old: '"one"', new: '"uno"' }] })
  step('12. an edit changes one place, and the program runs', e1.ok && e1.stdout === 'uno\ntwo\n' && e1.edited.length === 1 && e1.edited[0].line === 6, e1)
  const uno = prog.replace('"one"', '"uno"')
  const e2 = await gocoder.projects.edit('demo', [{ old: 'fmt.Println', new: 'fmt.Print' }])
  step('12. an old that is there twice changes nothing, and says where', e2.ok === false && e2.error.kind === 'ambiguous' && e2.error.lines.join() === '6,7' && (await gocoder.projects.files('demo'))['main.go'] === uno, e2)
  const e3 = await gocoder.projects.edit('demo', [{ old: '"two"', new: '"dos"' }, { old: 'not in it', new: 'x' }])
  step('12. edits are made all, or none', e3.ok === false && e3.error.kind === 'nomatch' && e3.error.edit === 1 && (await gocoder.projects.files('demo'))['main.go'] === uno, e3)
  const e4 = await gocoder.projects.edit('demo', [{ old: '    fmt.Println("two")', new: '    fmt.Println("two")' }])
  step('12. an old with other spaces is found, and new gets the indentation of the file', e4.ok === true && e4.edited[0].loose === true && e4.edited[0].line === 7 && (await gocoder.projects.files('demo'))['main.go'] === uno, e4)
  const e5 = await gocoder.projects.edit('demo', [{ old: 'fmt.Println', new: 'fmt.Print', all: true }, { lines: 7, new: '\tfmt.Println("two")' }])
  step('12. all: true, and lines', e5.ok === true && e5.edited.map(function (e) { return e.count }).join() === '2,1' && (await gocoder.projects.files('demo'))['main.go'] === uno.replace('fmt.Println("uno")', 'fmt.Print("uno")'), e5)
  const kept = (await gocoder.projects.files('demo'))['main.go']
  const e6 = await gocoder.run({ project: 'demo', saveOnlyIfOk: true, edits: [{ lines: [7, 7], new: '\tfmt.Println(two)' }] })
  step('12. a compile error has the source line, and saveOnlyIfOk undoes the edits', e6.ok === false && e6.error.errors[0].source === '\tfmt.Println(two)' && e6.undone === true && (await gocoder.projects.files('demo'))['main.go'] === kept, e6)
  const e7 = await gocoder.run('package main\n\nfunc main() {}\n', { edits: [{ old: 'a', new: 'b' }] }).catch(function (err) { return err })
  step('12. edits is for a project', e7 instanceof TypeError && /project/.test(e7.message), e7)
  await gocoder.projects.remove('demo')

  // 13: a long output, and why a test failed.
  const lines = 'package main\n\nimport "fmt"\n\nfunc main() {\n\tfor i := 0; i < 5000; i++ {\n\t\tfmt.Println("line", i)\n\t}\n\tfmt.Println("the answer is 42")\n}\n'
  const loud = await gocoder.run(lines, { timeout: 30000 })
  step('13. a long output is cut, and keeps its start and end', loud.ok && loud.stdout.length < 8300 && loud.truncated.stdout > 40000 && loud.stdout.startsWith('line 0\n') && loud.stdout.endsWith('the answer is 42\n') && /gocoder\.output/.test(loud.hint), [loud.stdout.length, loud.truncated])
  const found = await gocoder.output(loud.id, { grep: 'line 2500$', context: 1 })
  step('13. gocoder.output finds lines', found.found === 1 && found.lines.map(function (l) { return l.text }).join() === 'line 2499,line 2500,line 2501' && found.lines[1].line === 2501, found)
  const part = await gocoder.output(loud.id, { from: 0, to: 7 })
  step('13. and gives a part', part.text === 'line 0\n' && part.length === loud.truncated.stdout, part)
  const whole = await gocoder.run(lines, { timeout: 30000, output: 'all' })
  step('13. output: "all" gives all of it', whole.truncated === undefined && whole.stdout.split('\n').length === 5002, whole.stdout.length)
  const failing = await gocoder.test('package calc\n\nfunc Add(a, b int) int { return a - b }\n', 'package calc\n\nimport "testing"\n\nfunc TestAdd(t *testing.T) {\n\tif got := Add(2, 3); got != 5 {\n\t\tt.Errorf("Add(2, 3) = %d, want 5", got)\n\t}\n}\n')
  step('13. a test that failed has what it logged', failing.tests[0].result === 'fail' && /Add\(2, 3\) = -1, want 5/.test(failing.tests[0].output), failing.tests)

  // 14: status, in one call.
  await gocoder.projects.create('demo', { 'main.go': 'package main\n\nfunc main() {}\n' })
  await gocoder.run({ project: 'demo' })
  const st1 = await gocoder.status()
  const mine = st1.projects.find(function (p) { return p.name === 'demo' })
  step('14. status has the version, the site and the projects', st1.version === gocoder.version && st1.site === location.origin && mine && mine.files === 1 && mine.lastRun === 'ok' && mine.changed === false && st1.running.length === 0 && st1.queued === 0, st1)
  await wait(20)
  await gocoder.projects.edit('demo', [{ old: 'func main() {}', new: 'func main() { println() }' }])
  step('14. and whether a project changed after its last run', (await gocoder.status()).projects.find(function (p) { return p.name === 'demo' }).changed === true)
  const slow = await gocoder.run('package main\n\nimport "time"\n\nfunc main() { time.Sleep(3 * time.Second) }\n', { timeout: 10000, wait: 500 })
  const st2 = await gocoder.status()
  step('14. and what runs', slow.running && st2.running.length === 1 && st2.running[0].id === slow.id && st2.running[0].ms >= 0, st2.running)
  gocoder.stop()
  await gocoder.wait(slow.id, 5000)
  await gocoder.projects.remove('demo')

  // 15: GoCoder builds GoCoder. Not when there is such a project already, as it can have changes.
  if (easyfs.exists('/home/src/projects/gocoder')) {
    console.log('SKIP  15. there is a project "gocoder"')
  } else {
    const self = await gocoder.self.open()
    step('15. open gives the source of GoCoder', self.ok && self.files.includes('gocoder.go') && self.files.includes('web/app/index.html') && self.changed.length === 0, self)
    await gocoder.projects.edit('gocoder', [{ file: 'web/app/index.html', old: 'Use from a script or AI</a>', new: 'Use from a check</a>' }])
    const built = await gocoder.self.build()
    step('15. build makes a preview, without compiling when no Go file was changed', built.ok && built.compiled === false && built.changed.join() === 'web/app/index.html', built)
    const frame = document.createElement('iframe')
    const preview = async function () {
      frame.src = built.url + '?' + Date.now()
      if (!frame.isConnected) document.body.appendChild(frame)
      await new Promise(function (resolve) { frame.onload = resolve })
      await frame.contentWindow.gocoder.ready
      return frame.contentWindow
    }
    const page = await preview()
    step('15. the preview is the changed page', page.gocoder.version === built.version && page.document.querySelector('#scriptLink').textContent === 'Use from a check', page.gocoder.version)
    step('15. with files of its own', (await page.gocoder.projects.list()).length === 0 && (await page.gocoder.run('package main\n\nfunc main() { println(1) }\n')).ok)
    await gocoder.projects.edit('gocoder', [{ file: 'web/app/js/options.js', old: 'const DEFAULT_PROXY =', new: 'const DEFAULT_PROXY = =' }])
    const broken = await gocoder.self.build()
    step('15. a script that does not parse is an error', broken.ok === false && broken.error.kind === 'script' && broken.error.errors[0].file === 'web/app/js/options.js', broken)
    if (globalThis.CHECK_BUILD) { // it gets 59 MB
      await gocoder.self.open({ fresh: true })
      const ended = async function (result) {
        while (result.running) result = await gocoder.self.wait()
        return result
      }
      const same = await ended(await gocoder.self.build({ compile: true }))
      step('16. GoCoder compiles GoCoder, and gets the same program', same.ok && same.same === true, same)
      await gocoder.projects.edit('gocoder', [{ file: 'gocoder_wasm.go', old: '"go": runtime.Version()', new: '"go": runtime.Versions()' }])
      const wrong = await ended(await gocoder.self.build())
      step('16. a compile error has the line', wrong.ok === false && wrong.error.kind === 'compile' && /runtime\.Versions\(\)/.test(wrong.error.errors[0].source), wrong)
      await gocoder.projects.edit('gocoder', [{ file: 'gocoder_wasm.go', old: 'runtime.Versions()', new: 'runtime.Version() + " by GoCoder"' }])
      const changed = await ended(await gocoder.self.build())
      step('16. a changed Go file is compiled', changed.ok && changed.compiled === true, changed)
      step('16. and runs in the preview', / by GoCoder$/.test((await (await preview()).gocoder.info()).go))
    }
    frame.remove()
    await gocoder.projects.remove('gocoder')
  }

  // 17: a web page in TypeScript, without packages from esm.sh.
  const web = await gocoder.web.show({ project: 'demo-page', files: {
    'index.html': '<p id="p"></p><button>Add</button><script type="module" src="/main.ts"></script>',
    'main.ts': 'import { next } from "./next"\nimport "./page.css"\nlet n: number = 1\nconst p = document.querySelector<HTMLElement>("#p")!\nconst show = () => { p.textContent = "n is " + n }\ndocument.querySelector("button")!.onclick = () => { n = next(n); show() }\nshow()\n',
    'next.ts': 'export function next(n: number): number { return n + 1 }\n',
    'page.css': '#p { color: rgb(1, 2, 3) }\n',
  }, check: function () { document.querySelector('button').click(); return document.body.innerText + getComputedStyle(document.querySelector('#p')).color } })
  step('17. a page in TypeScript is built and shown', web.ok && web.text.includes('n is 1') && /n is 2[^]*rgb\(1, 2, 3\)/.test(web.check.value), web)
  const webWrong = await gocoder.web.show({ project: 'demo-page', edits: [{ file: 'main.ts', old: './next', new: './nothere' }] })
  step('17. an error in it has the file and line', !webWrong.ok && webWrong.error.kind === 'compile' && webWrong.error.errors[0].file === 'main.ts' && webWrong.error.errors[0].line === 1, webWrong)
  gocoder.web.close()
  await gocoder.projects.remove('demo-page')

  // 18: types and tests in TypeScript. They get TypeScript and Vitest from the npm registry.
  const typed = await gocoder.web.check({ project: 'demo-types', files: {
    'sum.ts': 'export const sum = (a: number, b: number): string => a + b\n',
    'sum.test.ts': 'import { sum } from "./sum"\ntest("adds", () => {\n  expect(sum(1, 2)).toBe(4)\n})\ntest("is kept apart", async () => {\n  await expect(fetch("https://gocoder.io/")).rejects.toThrow()\n  expect(() => (globalThis as any).parent.gocoder).toThrow()\n})\n',
  } })
  step('18. a wrong type has the file and line', !typed.ok && typed.error.kind === 'types' && typed.errors.some(function (e) { return e.file === 'sum.ts' && e.line === 1 && e.code === 'TS2322' }), typed)
  const tested = await gocoder.web.test({ project: 'demo-types' })
  step('18. a failed test has the file and line, and tests are kept apart', tested.passed === 1 && tested.failed === 1 && tested.failures[0].file === 'sum.test.ts' && tested.failures[0].line === 3, tested)
  await gocoder.projects.remove('demo-types')

  // As it was.
  if (wasOpen !== '' && easyfs.exists('/' + wasOpen)) pathOpen(wasOpen)
  else pathOpen('home/src')
  easyfs.remove('/home/src/gocoder-check')
  fileStore.changed()
  await wait(500)
  console.log(failed === 0 ? 'All steps passed. Version ' + gocoder.version : failed + ' steps failed. Version ' + gocoder.version)
})()
