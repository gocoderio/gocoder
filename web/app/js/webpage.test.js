// Tests of web/app/js/webpage.js: gocoder.self.jsTest() runs them in a preview of GoCoder. None gets a
// package from esm.sh.

test('repository link asks before fetching and keeps Go links', async function (t) {
  t.equal(linkedRepo('#github.com/a/B-c'), 'a/B-c')
  for (const hash of ['#run=x', '#github.com/a/b@v1', '#github.com/a/..', '#github.com/a/b/sub', '#github.com/a/b.zip']) t.equal(linkedRepo(hash), '')
  let calls = 0
  let go = 0
  const get = async function () { calls++; return Response.json({ tree: [{ path: 'go.mod', mode: '100644', type: 'blob' }, { path: 'index.html', mode: '100644', type: 'blob' }] }) }
  await openLinkedRepo('a/b', () => go++, () => false, get)
  t.equal(calls, 0)
  await openLinkedRepo('a/b', () => go++, () => true, get)
  t.equal(calls, 1)
  t.equal(go, 1)
})

function linkedFixture(files) {
  const paths = Object.keys(files)
  return async function (url, options) {
    if (options.credentials !== 'omit') throw new Error('credentials')
    if (url.includes('/trees/')) return Response.json({ tree: paths.map((path, i) => ({ path, sha: String(i), size: new TextEncoder().encode(files[path]).length, type: 'blob', mode: '100644' })) })
    return new Response(files[paths[url.split('/').pop()]])
  }
}

for (const entry of ['index.html', 'main.js']) test('repository link opens and runs ' + entry, async function (t) {
  const files = entry === 'main.js' ? { 'main.js': 'document.body.textContent = "running JS"; console.log(document.body.textContent)' } :
    { 'index.html': '<p>ready</p><script src="js/start.js"></script>', 'js/start.js': 'document.querySelector("p").textContent = "running HTML"; console.log(document.body.textContent)' }
  const name = await openLinkedRepo('a/b', () => {}, () => true, linkedFixture(files))
  t.ok(name, document.querySelector('#output').textContent)
  t.after(function () { gocoder.web.close(); return gocoder.projects.remove(name) })
  const frame = document.querySelector('iframe[title="The page of ' + name + '"]')
  t.ok(frame && !frame.sandbox.contains('allow-same-origin'), 'isolated preview')
  t.ok(document.querySelector('#output').textContent.includes('running '), 'local script ran')
})

test('repository link embeds a local image and rejects oversized downloads', async function (t) {
  const files = await linkedFiles('a/b', linkedFixture({ 'index.html': '<img src="./images/a.png">', 'images/a.png': 'abc' }))
  const built = await buildPage(files, {}, new Set())
  t.ok(built.html.includes('data:image/png;base64,YWJj'))
  let error = ''
  try { await linkedFiles('a/b', async () => Response.json({ tree: [{ path: 'index.html', mode: '100644', type: 'blob', size: 10000001 }] })) } catch (err) { error = err.message }
  t.ok(error.includes('10 MB'))
})

test('repository link reports GitHub errors without opening a Go module', async function (t) {
  let imports = 0
  for (const failure of ['network unavailable', '403', '429']) {
    await openLinkedRepo('a/b', () => imports++, () => true, async function () {
      if (failure === 'network unavailable') throw new TypeError(failure)
      return new Response('', { status: Number(failure) })
    })
    const message = document.querySelector('#output').textContent
    t.ok(message.includes(failure) && message.includes('retry'), message)
  }
  t.equal(imports, 0)
})

// page gives the files of a page with main.ts as its script.
function pageWith(main, more) {
  return Object.assign({ 'index.html': '<p id="p">hi</p><script type="module" src="/main.ts"></script>', 'main.ts': main }, more)
}

// webProject makes a project for a test, which goes when it ends.
async function webProject(t, files) {
  const name = 'jstest-page'
  const left = '/' + PROJECTS + '/' + name // by a test that was cut short
  if (easyfs.exists(left + '/.gocoder')) easyfs.remove(left + '/.gocoder')
  if (easyfs.exists(left)) await gocoder.projects.remove(name)
  const made = await gocoder.projects.create(name, files)
  t.ok(made.ok, 'create')
  t.after(function () { gocoder.web.close(); return gocoder.projects.remove(name) })
  return name
}

test('joinPath stays in the project', function (t) {
  t.equal(joinPath('src/a', '../b.ts'), 'src/b.ts')
  t.equal(joinPath('src', '/x.ts'), 'x.ts')
  t.equal(joinPath('', './x.ts'), 'x.ts')
  t.equal(joinPath('src', '../../x.ts'), null)
})

test('findModule finds files without their extension, and index files', function (t) {
  const files = { 'a.tsx': '', 'lib/index.ts': '', 'c.ts': '' }
  t.equal(findModule(files, 'a'), 'a.tsx')
  t.equal(findModule(files, 'lib'), 'lib/index.ts')
  t.equal(findModule(files, 'c.js'), 'c.ts')
  t.equal(findModule(files, 'constructor'), null)
})

test('aliasesOf reads tsconfig.json with comments', function (t) {
  const got = aliasesOf({ 'tsconfig.json': '{ // a // b\n "compilerOptions": { /* c */ "baseUrl": ".", "paths": { "@/*": ["./src/*"], }, } }' })
  t.deepEqual(got, [{ start: '@/', folder: 'src' }])
})

test('packageAddress has the versions, and one React for all', function (t) {
  const versions = { react: '19.0.0', 'react-dom': '19.0.0', '@a/b': '1.0.0' }
  t.equal(packageAddress('react', versions), 'https://esm.sh/react@19.0.0')
  t.equal(packageAddress('react-dom/client', versions), 'https://esm.sh/react-dom@19.0.0/client?deps=react@19.0.0')
  t.equal(packageAddress('@a/b/c', versions), 'https://esm.sh/@a/b@1.0.0/c?deps=react@19.0.0,react-dom@19.0.0')
  t.equal(packageAddress('lodash', versions), null)
  t.equal(packageAddress('toString', versions), null)
})

test('envOf takes only what starts with VITE_', function (t) {
  t.deepEqual(envOf({ '.env': 'SECRET=1\nVITE_A = "x y"\n# VITE_B=2\n', '.env.local': 'VITE_A=z\n' }), { VITE_A: 'z' })
})

test('a compile error has the file, line and column', async function (t) {
  let error = null
  try { await buildPage(pageWith('const a = 1\nconst b = = 2\n')) } catch (err) { error = err }
  t.equal(error && error.kind, 'compile')
  t.match(error.message, /^main\.ts:2:11: /)
})

test('a package that package.json does not have is an error', async function (t) {
  let error = null
  try { await buildPage(pageWith('import "lodash"\n')) } catch (err) { error = err }
  t.match(error && error.message, /"lodash" is not in package\.json/)
})

test('tailwindOf tells which Tailwind builds the styles in the page, and with which settings', function (t) {
  const styles = '@tailwind base;\n.a { @apply font-bold }\n'
  t.equal(tailwindOf({}, {}, '.a { color: red }'), null)
  t.deepEqual(tailwindOf({}, {}, styles), { address: 'https://cdn.tailwindcss.com/3.4.17', config: null })
  t.deepEqual(tailwindOf({ 'tailwind.config.ts': '' }, { tailwindcss: '^3.4.17' }, styles), { address: 'https://cdn.tailwindcss.com/3.4.17', config: 'tailwind.config.ts' })
  t.deepEqual(tailwindOf({ 'tailwind.config.js': '', 'src/tailwind.config.ts': '' }, { tailwindcss: '~3.3.0' }, '.a { @apply font-bold }'), { address: 'https://cdn.tailwindcss.com/3.3.0', config: 'tailwind.config.js' })
  t.equal(tailwindOf({}, { tailwindcss: '^4.1.0' }, styles), null, 'only Tailwind 3')
  t.equal(tailwindOf({}, { tailwindcss: 'latest' }, styles).address, 'https://cdn.tailwindcss.com/3.4.17')
})

test('a page with Tailwind 3 gets it, its styles for it to build, and its settings', async function (t) {
  const built = await buildPage(pageWith('import "./a.css"\n', { 'a.css': '@tailwind base;\n.a { @apply font-bold }\n', 'tailwind.config.ts': 'export default { theme: { extend: { colors: { brand: "#010203" } } } }\n',
    'package.json': '{ "devDependencies": { "tailwindcss": "^3.4.17" } }' }))
  t.ok(!built.warnings.some(function (w) { return /Tailwind/.test(w.message) }), JSON.stringify(built.warnings))
  const page = new DOMParser().parseFromString(built.html, 'text/html')
  t.equal(page.querySelector('script[src^="https://cdn.tailwindcss.com/"]').getAttribute('src'), 'https://cdn.tailwindcss.com/3.4.17')
  t.match(page.querySelector('style[type="text/tailwindcss"]').textContent, /@tailwind base;[^]*@apply font-bold/)
  t.equal(page.querySelectorAll('style:not([type])').length, 0, 'not also as plain styles')
  t.match(built.html, /#010203[^]*tailwind\.config = /)
})

test('Tailwind 4 in the styles gives a warning', async function (t) {
  const built = await buildPage(pageWith('import "./a.css"\n', { 'a.css': '@import "tailwindcss";\n', 'package.json': '{ "devDependencies": { "tailwindcss": "^4.1.0" } }' }))
  t.ok(built.warnings.some(function (w) { return /Tailwind 4/.test(w.message) }), JSON.stringify(built.warnings))
  t.ok(!/cdn\.tailwindcss\.com/.test(built.html))
})

test('a page shows with the styles that Tailwind makes of its classes, its settings and @apply', async function (t) {
  const project = await webProject(t, pageWith('import "./a.css"\ndocument.querySelector("#p")!.className = "text-brand btn"\n', {
    'a.css': '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n@layer components { .btn { @apply font-bold } }\n',
    'tailwind.config.ts': 'export default { theme: { extend: { colors: { brand: "#010203" } } } }\n', 'package.json': '{ "devDependencies": { "tailwindcss": "^3.4.17" } }' }))
  const got = await gocoder.web.show({ project: project, timeout: 20000, check: 'const p = document.querySelector("#p")\nfor (let i = 0; i < 100 && getComputedStyle(p).color !== "rgb(1, 2, 3)"; i++) await new Promise(r => setTimeout(r, 100))\nreturn getComputedStyle(p).color + " " + getComputedStyle(p).fontWeight' })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.deepEqual(got.check, { ok: true, value: 'rgb(1, 2, 3) 700' })
  t.ok(!got.console.some(function (line) { return /cdn\.tailwindcss\.com should not be used/.test(line.text) }), 'not what Tailwind says of its script')
  t.ok(!got.warnings.some(function (w) { return /Tailwind/.test(w.message) }))
})

test('a page shows, and a check runs in it', async function (t) {
  const project = await webProject(t, pageWith('const p: HTMLElement = document.querySelector("#p")!\np.textContent = "</script><!-- " + import.meta.env.VITE_X\n', { '.env': 'VITE_X=env\n' }))
  const got = await gocoder.web.show({ project: project, check: function () { return document.querySelectorAll('p').length } })
  t.equal(got.error, null)
  t.equal(got.text.trim(), '</script><!-- env')
  t.deepEqual(got.check, { ok: true, value: 1 })
})

test('an error while the page runs has the line in the source', async function (t) {
  const project = await webProject(t, pageWith('import { boom } from "./boom"\n\nboom()\n', { 'boom.ts': 'interface A { a: number }\n\nexport function boom() {\n  throw new Error("boom")\n}\n' }))
  const got = await gocoder.web.show({ project: project })
  t.equal(got.error && got.error.kind, 'page')
  t.match(got.error.message, /boom\.ts:4:9/)
  t.match(got.error.message, /main\.ts:3:1/)
})

test('the page cannot reach GoCoder, or this computer', async function (t) {
  const project = await webProject(t, pageWith('export {}\n'))
  const got = await gocoder.web.show({ project: project, check: async function () {
    const tries = { parent: function () { return parent.gocoder }, cookie: function () { return document.cookie }, local: function () { return fetch('http://localhost:1/') } }
    const out = {}
    for (const name in tries) try { await tries[name](); out[name] = 'reached' } catch (err) { out[name] = err.name }
    return out
  } })
  t.deepEqual(got.check.value, { parent: 'SecurityError', cookie: 'SecurityError', local: 'TypeError' })
  t.ok(got.errors.some(function (e) { return /only https/.test(e) }), 'it says why')
})

test('Run shows the page of a project from any of its files, and a Go program from the files of one', async function (t) {
  const name = await webProject(t, pageWith('', { 'src/a.tsx': '', 'main.go': 'package main\n', 'supabase/functions/.env': 'A=1\n', 'supabase/functions/hello/index.ts': '', 'notes/readme.md': '', 'package.json': '{}',
    'tool/main.go': 'package main\n', 'tool/data.json': '{}', 'tool/web.ts': '' }))
  const dir = PROJECTS + '/' + name
  t.equal(webPage.folderOf('/' + dir + '/src/a.tsx'), dir)
  t.equal(webPage.folderOf(dir + '/main.go'), '')
  t.equal(webPage.folderOf('home/src/a.js'), '')
  // A file that is no script of the page, such as its settings: Run said "no main.go file found".
  t.equal(webPage.folderOf(dir + '/supabase/functions/.env'), dir, 'a file of settings')
  t.equal(webPage.folderOf(dir + '/supabase/functions/hello/index.ts'), dir, 'a function of its site')
  t.equal(webPage.folderOf(dir + '/notes/readme.md'), dir, 'a text')
  // A Go program in a folder of the project is still one.
  t.equal(webPage.folderOf(dir + '/tool/main.go'), '')
  t.equal(webPage.folderOf(dir + '/tool/data.json'), '', 'a file beside a main.go is of that program')
  t.equal(webPage.folderOf(dir + '/tool/web.ts'), dir, 'but a script is of the page')
  // Beside both a main.go and an index.html, as package.json here, a file that is no script stays with Go, as before.
  t.equal(webPage.folderOf(dir + '/package.json'), '')
})

test("a page imports files as Vite does, with ?raw, ?url and ?inline", async function (t) {
  const project = await webProject(t, pageWith(
    'import help from "./help.md?raw"\nimport logo from "./logo.svg?url"\nimport inline from "./logo.svg?inline"\nconst p = document.querySelector("#p")!\np.textContent = help.trim() + " | " + logo.slice(0, 18) + " | " + (inline === logo)\n',
    { 'help.md': '# Help\n', 'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' }))
  const got = await gocoder.web.show({ project: project })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.equal(got.text.trim(), '# Help | data:image/svg+xml | true')
})

test('a page runs C and C++ of its project, which it imports with ?wasm', async function (t) {
  const files = pageWith('import sum from "./lib/sum.c?wasm"\nimport twice from "./src/twice.cpp?wasm"\n' +
    'const start = async (bytes: Uint8Array) => (await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: new Proxy({}, { get: () => () => 52 }) as any })).instance.exports as any\n' +
    'const a = await start(sum), b = await start(twice)\na._initialize?.()\ndocument.querySelector("#p")!.textContent = a.sum(40, 1) + " " + a.sum(1, 1) + " " + b.twice(21)\n',
    { 'lib/sum.c': '#include "count.h"\n__attribute__((export_name("sum"))) int sum(int a, int b) { return a + b + count(); }\n', 'lib/count.h': 'int count(void);\n', 'lib/count.c': '#include "count.h"\nstatic int calls;\nint count(void) { return ++calls; }\n',
      'src/twice.cpp': '#include <vector>\nextern "C" __attribute__((export_name("twice"))) int twice(int n) { std::vector<int> v(2, n); return v[0] + v[1]; }\n',
      'main.c': '#include <stdio.h>\nint main(void) { puts("a program"); }\n' })
  const project = await webProject(t, files)
  const got = await gocoder.web.show({ project: project })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.equal(got.text.trim(), '42 4 42', 'what is in its memory stays')
  t.equal((await gocoder.cc.run({ project: project, target: 'main.c', wait: 120000 })).stdout, 'a program\n', 'a program beside it runs as before')
})

test('a mistake in the C of a page has its file and line, and a warning does not stop the page', async function (t) {
  const project = await webProject(t, pageWith('import c from "./src/a.c?wasm"\ndocument.querySelector("#p")!.textContent = String(c instanceof Uint8Array)\n', { 'src/a.c': 'int f(void) {\n  return x;\n}\n' }))
  const wrong = await gocoder.web.show({ project: project })
  t.equal(wrong.error.kind, 'compile')
  t.match(wrong.error.message, /^src\/a\.c:2:10: use of undeclared identifier 'x'/)
  const good = await gocoder.web.show({ project: project, files: { 'src/a.c': '#warning careful\n__attribute__((export_name("f"))) int f(void) { return 1; }\n' } })
  t.equal(good.error, null, JSON.stringify(good.error))
  t.equal(good.text.trim(), 'true')
  t.match(good.warnings[0].message, /careful/)
  const none = await gocoder.web.show({ project: project, files: { 'main.ts': 'import c from "./b.c?wasm"\nconsole.log(c)\n' } })
  t.match(none.error.message, /no C or C\+\+ file/)
})

test('a stylesheet of a package becomes a stylesheet of the page', async function (t) {
  const project = await webProject(t, Object.assign(pageWith('import "katex/dist/katex.min.css"\ndocument.querySelector("#p")!.textContent = "ok"\n'), { 'package.json': '{ "dependencies": { "katex": "^0.16.11" } }' }))
  const got = await gocoder.web.show({ project: project, check: function () { return Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(function (l) { return l.href }).join(' ') } })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.match(got.check.value, /katex.*katex\.min\.css/)
})

test('a package that cannot load is named, with why', async function (t) {
  const project = await webProject(t, Object.assign(pageWith('import pad from "left-pad"\ndocument.querySelector("#p")!.textContent = pad("x", 3)\n'), { 'package.json': '{ "dependencies": { "left-pad": "^999.0.0" } }' }))
  const got = await gocoder.web.show({ project: project })
  t.equal(got.error && got.error.kind, 'page')
  t.match(got.error.message, /left-pad/)
})

test('a package with a version for browsers gets that one, as with Vite', async function (t) {
  const real = window.fetch
  t.stub(window, 'fetch', function (input) {
    const address = String(input && input.url || input)
    if (address === 'https://esm.sh/fakebrowserpkg@%5E1.0.0/package.json') {
      return Promise.resolve(new Response(JSON.stringify({ name: 'fakebrowserpkg', exports: { '.': { browser: './browser.js', default: './index.js' } } }), { headers: { 'Content-Type': 'application/json' } }))
    }
    if (address === 'https://esm.sh/oldbrowserpkg@%5E2.0.0/package.json') {
      return Promise.resolve(new Response(JSON.stringify({ name: 'oldbrowserpkg', main: 'index.js', browser: './dist/browser.js' }), { headers: { 'Content-Type': 'application/json' } }))
    }
    return real.apply(window, arguments)
  })
  const project = await webProject(t, Object.assign(pageWith('import a from "fakebrowserpkg"\nimport b from "oldbrowserpkg"\nimport c from "fakebrowserpkg/other"\nconsole.log(a, b, c)\n'),
    { 'package.json': '{ "dependencies": { "fakebrowserpkg": "^1.0.0", "oldbrowserpkg": "^2.0.0" } }' }))
  const got = await gocoder.web.show({ project: project })
  t.ok(got.packages.includes('https://esm.sh/fakebrowserpkg@%5E1.0.0/browser.js'), JSON.stringify(got.packages))
  t.ok(got.packages.includes('https://esm.sh/oldbrowserpkg@%5E2.0.0/dist/browser.js'), JSON.stringify(got.packages))
  t.ok(got.packages.includes('https://esm.sh/fakebrowserpkg@%5E1.0.0/other'), 'a path in the package stays as it is')
})

function immediatePageSignals(t) {
  // These fixtures need the page's load and answer events without the UI grace periods.
  const source = String(inPage)
    .replace('setTimeout(function () { tell({ loaded: true }) }, 100)', 'queueMicrotask(function () { tell({ loaded: true }) })')
    .replace('setTimeout(function () { tell({ answer: answer }) }, 50)', 'queueMicrotask(function () { tell({ answer: answer }) })')
  t.stub(inPage, 'toString', () => source)
}

test('a package that needs require is got bundled, and the page loads', async function (t) {
  immediatePageSignals(t)
  const project = await webProject(t, Object.assign(pageWith('import rehypeMathjax from "rehype-mathjax"\ndocument.querySelector("#p")!.textContent = typeof rehypeMathjax\n'),
    { 'package.json': '{ "dependencies": { "rehype-mathjax": "^7.1.0", "react": "^18.3.1" } }' }))
  const got = await gocoder.web.show({ project: project, timeout: 20000 })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.equal(got.text.trim(), 'function')
  t.deepEqual(got.bundled, ['rehype-mathjax'])
})

test('a page may show frames from https addresses, such as a payment form', async function (t) {
  const project = await webProject(t, pageWith('const f = document.createElement("iframe")\nf.src = "https://example.com/"\ndocument.body.append(f)\ndocument.querySelector("#p")!.textContent = "ok"\n'))
  const got = await gocoder.web.show({ project: project, check: async function () { await new Promise(function (r) { setTimeout(r, 300) }); return 1 } })
  t.ok(!got.errors.some(function (e) { return /frame-src/.test(e) }), JSON.stringify(got.errors))
})

test('Run shows the errors of the last build only, after a package had to come bundled', async function (t) {
  // Keep Run, the real preview and retry. Supply the two package builds locally.
  const project = await webProject(t, { 'index.html': '<script type="module" src="/main.js"></script>', 'main.js': 'import "fixture104"' })
  const build = buildPage
  const attempts = []
  t.stub(window, 'buildPage', async function (files, env, bundled, ...rest) {
    const retry = bundled.has('fixture104')
    attempts.push(retry)
    const main = retry ? 'console.log("final build ready")' : 'throw new Error("require is not defined")'
    const made = await build({ ...files, 'main.js': main }, env, bundled, ...rest)
    made.packages = [PACKAGE_SITE + 'fixture104@1' + (retry ? '?bundle' : '')]
    return made
  })
  // Only the package probe's import is simulated. The adjacent test loads the real package.
  const probe = JSON.stringify('throw new Error("require is not defined")')
  const source = String(inPage).replace('(event.data.check)()', '(event.data.check.replace("await import(a)", ' + probe + '))()')
  t.stub(inPage, 'toString', () => source)
  await webPage.run(PROJECTS + '/' + project)
  const output = document.querySelector('#output').textContent
  t.deepEqual(attempts, [false, true])
  t.match(output, /final build ready/)
  t.ok(!/require is not defined/.test(output), output.slice(0, 300))
})

test('an old-style package gives its names to import * and named imports, as with Vite', async function (t) {
  const project = await webProject(t, Object.assign(pageWith('import * as pdfjsLib from "pdfjs-dist"\nimport { GlobalWorkerOptions } from "pdfjs-dist"\ndocument.querySelector("#p")!.textContent = typeof pdfjsLib.GlobalWorkerOptions + " " + typeof GlobalWorkerOptions\n'),
    { 'package.json': '{ "dependencies": { "pdfjs-dist": "^3.11.174" } }' }))
  const got = await gocoder.web.show({ project: project, timeout: 20000 })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.equal(got.text.trim(), 'object object')
})

test('a page may start a worker, also from a blob: address', async function (t) {
  const project = await webProject(t, pageWith('const url = URL.createObjectURL(new Blob(["postMessage(42)"], { type: "text/javascript" }))\nconst w = new Worker(url)\nwindow.workerDone = new Promise(resolve => { w.onmessage = (e) => { document.querySelector("#p")!.textContent = String(e.data); resolve() } })\n'))
  const got = await gocoder.web.show({ project: project, check: async function () { await window.workerDone; return document.querySelector('#p').textContent } })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.deepEqual(got.check, { ok: true, value: '42' })
})

// A frame that is not in the window gets its timers once a second from the browser, and is not drawn.
test('timers in the page of a test run at their own speed', async function (t) {
  const project = await webProject(t, pageWith('export {}\n'))
  const got = await gocoder.web.show({ project: project, check: 'const began = performance.now()\nfor (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 10))\nreturn performance.now() - began' })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.ok(got.check.value < 1000, 'five timers of 10 ms took ' + Math.round(got.check.value) + ' ms')
})

test('a link to another address does not take the page there: it stays, and says where the link goes', async function (t) {
  immediatePageSignals(t)
  const project = await webProject(t, { 'index.html': '<p id="p">here</p><a id="out" href="https://example.com/auth/authorize?token=secret#x"><b>out</b></a><a id="in" href="#low">in</a><div style="height: 3000px"></div><i id="low">low</i>' })
  const got = await gocoder.web.show({ project: project, check: 'document.querySelector("#in").click()\ndocument.querySelector("#out b").click()\nif (scrollY <= 1000) await new Promise(r => addEventListener("scroll", r, { once: true }))\nreturn document.querySelector("#p").textContent + (scrollY > 1000 ? " and scrolled" : "")' })
  t.deepEqual(got.check, { ok: true, value: 'here and scrolled' }, 'a link to a place in the page scrolls there')
  t.equal(got.errors.length, 1, JSON.stringify(got.errors))
  t.match(got.errors[0], /^the page tried to go to https:\/\/example\.com\/auth\/authorize: /)
  t.ok(!/secret/.test(got.errors[0]), 'without what is after the ?')
})

test('a page that goes to another address, as for a sign-in, is not left blank: GoCoder says why, and can show it again', async function (t) {
  immediatePageSignals(t)
  const project = await webProject(t, { 'index.html': '<p id="p">here</p>' })
  const began = Date.now()
  const got = await gocoder.web.show({ project: project, check: 'location.assign("https://example.com/auth/authorize?token=secret")\nawait new Promise(() => {})', timeout: 3000 })
  t.ok(Date.now() - began < 2500, 'the check does not wait for a page that is gone')
  t.equal(got.error && got.error.kind, 'page')
  t.match(got.errors[0], /^the page went to another address, /)
  t.match(got.errors[0], /sign-in/)
  t.match(got.check.error.message, /went to another address/)
  const frame = document.querySelector('#webPage iframe')
  t.match(frame.srcdoc, /went to another address/)
  t.match(frame.srcdoc, /Show the page again/)
})

test('a page keeps its localStorage and sessionStorage when it is built again, until it is closed', async function (t) {
  immediatePageSignals(t)
  const project = await webProject(t, pageWith('document.querySelector("#p")!.textContent = (localStorage.getItem("n") || "none") + " " + (sessionStorage.getItem("s") || "none") + " " + localStorage.length\n'))
  const first = await gocoder.web.show({ project: project, check: 'localStorage.setItem("n", "1")\nsessionStorage.setItem("s", "2")\nlocalStorage.setItem("gone", "x")\nlocalStorage.removeItem("gone")\nreturn 1' })
  t.equal(first.text.trim(), 'none none 0')
  const second = await gocoder.web.show({ project: project, check: 'sessionStorage.clear()\nreturn localStorage.getItem("gone")' })
  t.equal(second.error, null, JSON.stringify(second.error))
  t.equal(second.text.trim(), '1 2 1', 'as a signed-in page stays signed in')
  t.deepEqual(second.check, { ok: true, value: null })
  t.equal((await gocoder.web.show({ project: project })).text.trim(), '1 none 1', 'what the page cleared stays cleared')
  gocoder.web.close()
  t.equal((await gocoder.web.show({ project: project })).text.trim(), 'none none 0', 'closing the page forgets it')
})

test('what a page keeps outlasts a reload of GoCoder, in the session storage of the tab, until the page is closed', async function (t) {
  immediatePageSignals(t)
  const project = await webProject(t, pageWith('document.querySelector("#p")!.textContent = localStorage.getItem("n") || "none"\n'))
  const dir = PROJECTS + '/' + project
  const stored = function () { return (JSON.parse(sessionStorage.getItem('gocoder.pageStorage') || '{}'))[dir] }
  await gocoder.web.show({ project: project, check: 'localStorage.setItem("n", "1")\nreturn 1' })
  await t.until(function () { return stored() !== undefined }, 2000, 'it is put in the session storage soon')
  t.deepEqual(stored(), { localStorage: [['n', '1']], sessionStorage: [] })
  t.equal(localStorage.getItem('gocoder.pageStorage'), null, 'not where it would outlast the tab')
  webPage.storage.load() // as when GoCoder loads again, after a commit of its own is approved
  t.equal((await gocoder.web.show({ project: project })).text.trim(), '1', 'as a signed-in page stays signed in')
  gocoder.web.close()
  t.equal(stored(), undefined, 'closing the page forgets it there too')
})

test('the page that was open opens again after GoCoder reloads for a commit of its own', async function (t) {
  immediatePageSignals(t)
  // A commit to GoCoder reloads the tab into the new build, which closed the page: Doug had to press Run (2026-12-16).
  const project = await webProject(t, { 'index.html': '<p id="p">here</p>' })
  const dir = PROJECTS + '/' + project
  t.equal(webPage.reopen.open(), '', 'nothing to open when nothing was kept')
  await gocoder.web.show({ project: project })
  webPage.reopen.remember() // as GoCoder does just before it reloads
  gocoder.web.close()
  t.equal(webPage.reopen.open({contains: p => p === dir + '-other'}), '', 'never restore an unrelated project')
  await gocoder.web.show({ project: project })
  webPage.reopen.remember()
  gocoder.web.close()
  t.equal(webPage.reopen.restore({locked:false,contains:()=>true}, '#example.org/demo@v1.0.0'), '', 'a Go module link never runs a saved web project')
  t.ok(!document.body.classList.contains('wpPageShown'))
  t.equal(webPage.reopen.restore({locked:true,contains: p => p === dir}, ''), dir, 'restore the confirmed checkout')
  await t.until(function () { return document.body.classList.contains('wpPageShown') && !!document.querySelector('#codePageTabs .wpPage') }, 15000, 'the page shows again')
  t.equal(webPage.reopen.open(), '', 'once only, not at each later load')
  gocoder.web.close()
  webPage.reopen.remember() // with no page open, nothing opens later
  t.equal(webPage.reopen.open(), '')
})

test('a request to an address of the page\'s own site, which it does not have, fails and says why', async function (t) {
  const project = await webProject(t, pageWith('fetch("/api/where?key=secret").then((r) => r.text(), (e) => "failed: " + e.message).then((text) => { document.querySelector("#p")!.textContent = text.slice(0, 200) })\n'))
  const got = await gocoder.web.show({ project: project, check: 'await new Promise(r => setTimeout(r, 300))\nlet xhr = "sent"\ntry { new XMLHttpRequest().open("GET", "api/other") } catch (e) { xhr = e.message }\nreturn document.querySelector("#p").textContent + " | " + xhr' })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.match(got.check.value, /^failed: .*\/api\/where.* \| .*api\/other/)
  const said = got.console.filter(function (line) { return line.level === 'warn' && /\/api\/where/.test(line.text) })
  t.equal(said.length, 1, JSON.stringify(got.console))
  t.match(said[0].text, /no site of its own/)
  t.ok(!/secret/.test(JSON.stringify(got.console)), 'without what is after the ?')
})

test('a page has the Locks API, which a browser denies a page without an address of its own', async function (t) {
  // Supabase's client takes a lock before it reads the sign-in: denied, each of its requests failed
  // with "Access to the Locks API is denied in this context".
  const project = await webProject(t, pageWith('export {}\n'))
  const got = await gocoder.web.show({ project: project, check: 'const order = []\nconst wait = (ms) => new Promise((r) => setTimeout(r, ms))\nconst first = navigator.locks.request("a", async (lock) => { order.push("1 in " + lock.name + " " + lock.mode); await wait(40); order.push("1 out"); return "one" })\nconst second = navigator.locks.request("a", { mode: "exclusive" }, async () => { order.push("2 in"); return "two" })\nconst busy = await navigator.locks.request("a", { ifAvailable: true }, async (lock) => lock === null ? "busy" : "free")\nconst other = await navigator.locks.request("b", async () => "other")\nconst failed = await navigator.locks.request("c", async () => { throw new Error("mine") }).catch((e) => e.message)\nconst after = await navigator.locks.request("c", async () => "after")\nreturn { got: [await first, await second, busy, other, failed, after], order, free: await navigator.locks.request("a", { ifAvailable: true }, async (lock) => lock === null ? "busy" : "free") }' })
  t.ok(got.check && got.check.ok, JSON.stringify(got.error) + JSON.stringify(got.check))
  t.deepEqual(got.check.value.got, ['one', 'two', 'busy', 'other', 'mine', 'after'])
  t.deepEqual(got.check.value.order, ['1 in a exclusive', '1 out', '2 in'], 'one holder of a name at a time, in the order they asked')
  t.equal(got.check.value.free, 'free')
})

test('siteRoutesOf finds the functions of a site, as Cloudflare Pages routes them', function (t) {
  const routes = siteRoutesOf({ 'functions/api/hello.ts': '', 'functions/api/index.ts': '', 'functions/api/_helper.ts': '', 'functions/_lib/x.ts': '', 'functions/api/hello.test.ts': '',
    'functions/users/[id].ts': '', 'functions/files/[[path]].ts': '', 'src/functions/no.ts': '', 'functions/readme.md': '' })
  t.deepEqual(routes.map(function (r) { return r.path }), ['/api/hello', '/api', '/users/:id', '/files/*'], 'the exact ones first')
  t.equal(routes[0].file, 'functions/api/hello.ts')
  t.deepEqual(siteRoutesOf({ 'index.html': '', 'src/main.ts': '' }), [])
})

test('siteEnvOf gives the functions .dev.vars, and what the page has without its VITE_', function (t) {
  t.deepEqual(siteEnvOf({ '.env': 'VITE_SUPABASE_URL=https://x.supabase.co\nSERVICE_KEY=never\nVITE_NAME="a"\n', '.dev.vars': '# for wrangler\nNAME=b\nTOKEN = "t"\n' }),
    { SUPABASE_URL: 'https://x.supabase.co', NAME: 'b', TOKEN: 't' })
  t.deepEqual(siteEnvOf({}), {})
})

// A site with functions: one with a helper, env, a body and the address; one with a part of its path as a parameter;
// one that answers after it has returned, as a function does that keeps a slow answer alive.
const SITE = {
  'functions/_lib/greet.ts': 'export const greet = (name: string, from: string) => "hi " + name + " from " + from\n',
  'functions/api/hello.ts': 'import { greet } from "../_lib/greet"\nexport const onRequestPost = async ({ request, env }: any) => {\n  const body = await request.json()\n  return new Response(JSON.stringify({ text: greet(body.name, env.PLACE), q: new URL(request.url).searchParams.get("q"), auth: request.headers.get("Authorization") }), { headers: { "Content-Type": "application/json" } })\n}\n',
  'functions/users/[id].ts': 'export const onRequest = ({ params }: any) => new Response("user " + params.id)\n',
  'functions/api/slow.ts': 'export const onRequest = ({ waitUntil }: any) => {\n  const { readable, writable } = new TransformStream()\n  const out = writable.getWriter()\n  waitUntil((async () => { await out.write(new TextEncoder().encode(" ")); await new Promise((r) => setTimeout(r, 30)); await out.write(new TextEncoder().encode("late")); await out.close() })())\n  return new Response(readable)\n}\n',
  'functions/api/broken.ts': 'export const onRequest = () => { throw new Error("it broke") }\n',
  '.dev.vars': 'PLACE=the page\n',
}
const ASK_SITE = 'const out: string[] = []\n' +
  'const ask = async (path: string, init?: RequestInit) => { try { const r = await fetch(path, init); out.push(r.status + " " + (await r.text()).trim()) } catch (e) { out.push("failed: " + (e as Error).message) } }\n' +
  'await ask("/api/hello?q=1", { method: "POST", headers: { Authorization: "Bearer t" }, body: JSON.stringify({ name: "Ann" }) })\n' +
  'await ask("/api/hello")\nawait ask("/users/42")\nawait ask("/api/slow")\nawait ask("/api/broken")\nawait ask("/api/none")\n' +
  'document.querySelector("#p")!.textContent = out.join(" ## ")\n'

test('a page with a functions folder is served by its own functions, in the page', async function (t) {
  const project = await webProject(t, pageWith(ASK_SITE, SITE))
  const got = await gocoder.web.show({ project: project, check: 'for (let i = 0; i < 40 && !/##.*##.*##.*##.*##/.test(document.querySelector("#p").textContent); i++) await new Promise(r => setTimeout(r, 50))\nreturn document.querySelector("#p").textContent.split(" ## ")' })
  t.ok(got.check && got.check.ok, JSON.stringify(got.error) + JSON.stringify(got.warnings))
  const said = got.check.value
  t.deepEqual(JSON.parse(said[0].slice(4)), { text: 'hi Ann from the page', q: '1', auth: 'Bearer t' }, said[0])
  t.equal(said[0].slice(0, 3), '200')
  t.equal(said[1], '405 Method Not Allowed', 'a method that the function does not have')
  t.equal(said[2], '200 user 42', 'a part of the path as a parameter')
  t.equal(said[3], '200 late', 'what waitUntil writes after the function returned')
  t.match(said[4], /^500 .*it broke/)
  t.match(said[5], /^failed: .*\/api\/none.*no function of the site/, 'no function for it: ' + said[5])
  t.ok(got.console.some(function (line) { return line.level === 'error' && /functions\/api\/broken\.ts.*it broke/.test(line.text) }), 'the error of a function is told: ' + JSON.stringify(got.console))
})

test('the middleware of a site runs before its functions, the outermost first', async function (t) {
  t.deepEqual(siteMiddlewareOf({ 'functions/api/_middleware.ts': '', 'functions/_middleware.js': '', 'functions/api/me.ts': '', 'functions/api/_middleware.test.ts': '' }).map(function (m) { return m.path }), ['/', '/api'])
  const project = await webProject(t, pageWith('const out: string[] = []\nfor (const [path, key] of [["/api/me", "k"], ["/api/me", ""], ["/api/throws", "k"], ["/none", "k"], ["/other", "k"]]) {\n  try { const r = await fetch(path, { headers: { "x-key": key } }); out.push(r.status + " " + await r.text() + " " + r.headers.get("x-by")) } catch (e) { out.push("failed") }\n}\ndocument.querySelector("#p")!.textContent = out.join(" ## ")\n', {
    'functions/_middleware.ts': 'const errors = async ({ next }: any) => { try { return await next() } catch (e) { return new Response("caught " + (e as Error).message, { status: 503 }) } }\nconst by = async ({ next, data }: any) => { data.seen = ["root"]; const r = await next(); if (r.status === 404) return r; const own = new Response(r.body, r); own.headers.set("x-by", "root"); return own }\nexport const onRequest = [errors, by]\n',
    'functions/api/_middleware.ts': 'export const onRequest = ({ request, next, data }: any) => { if (!request.headers.get("x-key")) return new Response("sign in", { status: 401 }); data.seen.push("api"); data.user = "Ann"; return next() }\n',
    'functions/api/me.ts': 'export const onRequestGet = ({ data }: any) => new Response(data.user + " " + data.seen.join("+"))\n',
    'functions/api/throws.ts': 'export const onRequest = () => { throw new Error("no") }\n',
    'functions/other.ts': 'export const onRequest = () => new Response("other")\n',
  }))
  const got = await gocoder.web.show({ project: project, check: 'for (let i = 0; i < 40 && !/##.*##.*##.*##/.test(document.querySelector("#p").textContent); i++) await new Promise(r => setTimeout(r, 50))\nreturn document.querySelector("#p").textContent.split(" ## ")' })
  t.ok(got.check && got.check.ok, JSON.stringify(got.error) + JSON.stringify(got.warnings))
  t.deepEqual(got.check.value, ['200 Ann root+api root', '401 sign in root', '503 caught no null', 'failed', '200 other root'])
})

test('a Supabase function that could not load is loaded again for the next request', async function (t) {
  const real = window.buildEdge
  // Each retry gets a new backend frame. Fail only in the first one.
  let frames = 0
  const backend = String(inBackend)
  t.stub(inBackend, 'toString', () => ++frames === 1 ? 'function(config) { globalThis.failLoad = true; (' + backend + ')(config) }' : backend)
  t.stub(window, 'buildEdge', async (files, name) => 'if (globalThis.failLoad) throw new Error("no package")\n' + await real(files, name))
  const base = 'https://jstest-relay.example.workers.dev'
  const project = await webProject(t, pageWith('(window as any).ask = async () => { const r = await fetch("' + base + '/functions/v1/hi"); return r.status + " " + await r.text() }\n', {
    '.env': 'VITE_SUPABASE_URL=' + base + '\n', 'supabase/functions/.env': 'GOCODER_FUNCTIONS=*\nSUPABASE_URL=' + base + '\n', 'supabase/functions/hi/index.ts': 'Deno.serve(() => new Response("hi"))\n' }))
  const got = await gocoder.web.show({ project: project, timeout: 15000, check: 'const first = await window.ask()\nreturn [first, await window.ask()]' })
  t.ok(got.check && got.check.ok, JSON.stringify(got.error) + JSON.stringify(got.check))
  t.match(got.check.value[0], /^500 .*no package/)
  t.equal(got.check.value[1], '200 hi')
})

test('an address built from location.origin, which is "null" here, reaches the page\'s own site', async function (t) {
  // CaseReader asks `${location.origin}/api/where`: a page here has no address, so that was null/api/where,
  // and the request failed (Doug 2026-12-16).
  const project = await webProject(t, pageWith('fetch(location.origin + "/api/x?k=1").then((r) => r.text(), (e) => "failed: " + e.message).then((text) => { document.querySelector("#p")!.textContent = text })\n', { 'functions/api/x.ts': 'export const onRequest = ({ request }: any) => new Response("site: " + new URL(request.url).pathname)\n' }))
  const got = await gocoder.web.show({ project: project, check: 'for (let i = 0; i < 50 && document.querySelector("#p").textContent === "hi"; i++) await new Promise(r => setTimeout(r, 100))\nreturn document.querySelector("#p").textContent' })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.deepEqual(got.check, { ok: true, value: 'site: /api/x' })
})

test('a page has IndexedDB, which a browser denies a page without an address of its own', async function (t) {
  // CaseReader keeps a recording that is not yet sent in IndexedDB: it failed here with "access to the
  // Indexed Database API is denied in this context" (Doug 2026-12-16).
  const project = await webProject(t, pageWith('const open = indexedDB.open("notes", 1)\nopen.onupgradeneeded = () => open.result.createObjectStore("n")\nopen.onerror = () => { document.querySelector("#p")!.textContent = "failed: " + open.error }\nopen.onsuccess = () => {\n  const tx = open.result.transaction("n", "readwrite")\n  tx.objectStore("n").put("kept", "a")\n  tx.oncomplete = () => {\n    const get = open.result.transaction("n").objectStore("n").get("a")\n    get.onsuccess = () => { document.querySelector("#p")!.textContent = String(get.result) }\n  }\n}\n'))
  const got = await gocoder.web.show({ project: project, check: 'for (let i = 0; i < 80 && document.querySelector("#p").textContent === "hi"; i++) await new Promise(r => setTimeout(r, 100))\nreturn document.querySelector("#p").textContent' })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.deepEqual(got.check, { ok: true, value: 'kept' })
})

test('functions that do not build leave the page as it is, with a warning that says why', async function (t) {
  const project = await webProject(t, pageWith('fetch("/api/x").then((r) => r.text(), (e) => "failed: " + e.message).then((text) => { document.querySelector("#p")!.textContent = text })\n', { 'functions/api/x.ts': 'import { gone } from "./nowhere"\nexport const onRequest = () => new Response(gone)\n' }))
  const got = await gocoder.web.show({ project: project, check: 'await new Promise(r => setTimeout(r, 300))\nreturn document.querySelector("#p").textContent' })
  t.match(got.check.value, /^failed: /)
  t.ok(got.warnings.some(function (w) { return /functions of the site do not run here/.test(w.message) && /nowhere/.test(w.message) }), JSON.stringify(got.warnings))
})

test('edgeFunctionsOf and edgeEnvOf: the Supabase functions of a project, and their secrets, which the person must give', function (t) {
  const files = { 'supabase/functions/hello/index.ts': '', 'supabase/functions/bye/index.js': '', 'supabase/functions/_shared/cors.ts': '', 'supabase/functions/hello/helper.ts': '', 'supabase/functions/notes.md': '' }
  t.deepEqual(edgeFunctionsOf(files), ['bye', 'hello'])
  // Which of them run here is the person's choice, by name: with all of them here, one whose key was
  // missing, or that Supabase refuses from a browser, broke a page that worked with the deployed ones.
  const chosen = function (line) { return edgeChosenOf(Object.assign({ 'supabase/functions/.env': 'A=1\n' + line }, files)) }
  t.deepEqual(chosen(''), [], 'none without the line')
  t.deepEqual(chosen('GOCODER_FUNCTIONS=hello, nothere\n'), ['hello'], 'those of the line that the project has')
  t.deepEqual(chosen('GOCODER_FUNCTIONS = "bye hello"\n'), ['bye', 'hello'])
  t.deepEqual(chosen('GOCODER_FUNCTIONS=*\n'), ['bye', 'hello'], 'all of them, when asked')
  t.ok(!('GOCODER_FUNCTIONS' in edgeEnvOf({ '.env': 'VITE_SUPABASE_URL=https://x.supabase.co\n', 'supabase/functions/.env': 'GOCODER_FUNCTIONS=hello\n' })), 'the line is for GoCoder, not for the functions')
  t.equal(edgeEnvOf(Object.assign({ '.env': 'VITE_SUPABASE_URL=https://x.supabase.co/\nVITE_SUPABASE_ANON_KEY=anon\n' }, files)), null, 'without supabase/functions/.env they are not run here')
  t.deepEqual(edgeEnvOf({ '.env': 'VITE_SUPABASE_URL=https://x.supabase.co/\nVITE_SUPABASE_ANON_KEY=anon\nVITE_OTHER=o\n', 'supabase/functions/.env': '# test project\nSUPABASE_SERVICE_ROLE_KEY="svc"\nGEMINI_API_KEY=g\n' }),
    { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc', GEMINI_API_KEY: 'g' })
  // The page's requests are known by the address of Supabase that the page has, whatever the functions get as theirs.
  t.equal(edgeBaseOf({ '.env': 'VITE_SUPABASE_URL=https://x.supabase.co/\n', 'supabase/functions/.env': 'SUPABASE_URL=https://relay.example.workers.dev\n' }), 'https://x.supabase.co/functions/v1/')
  t.equal(edgeEnvOf({ '.env': 'VITE_SUPABASE_URL=https://x.supabase.co/\n', 'supabase/functions/.env': 'SUPABASE_URL=https://relay.example.workers.dev/\n' }).SUPABASE_URL, 'https://relay.example.workers.dev', 'without a slash at its end, as the page\'s')
  t.equal(edgeEnvOf({ 'supabase/functions/.env': 'A=1\n' }), null, 'nor without the address of the Supabase project, which says which requests are theirs')
  // A person who keeps the keys of a test and a production project under names of their own points the
  // name that the functions ask for at one of those lines.
  const pointed = edgeEnvOf({ '.env': 'VITE_SUPABASE_URL=https://x.supabase.co\n', 'supabase/functions/.env': 'SUPABASE_SERVICE_KEY_TEST=svc-test\nSUPABASE_SERVICE_KEY_PROD=svc-prod\nSUPABASE_SERVICE_ROLE_KEY=$SUPABASE_SERVICE_KEY_TEST\nGEMINI_API_KEY=${GEMINI_TEST}\nGEMINI_TEST="g"\nLOST=$NOT_THERE\nPRICE=$5 off\nSELF=$SELF\n' })
  t.equal(pointed.SUPABASE_SERVICE_ROLE_KEY, 'svc-test')
  t.equal(pointed.GEMINI_API_KEY, 'g', 'also a line further down, and with braces')
  t.ok(!('LOST' in pointed), 'a pointer at a line that is not there gives no value, so that the function says the key is missing')
  t.equal(pointed.PRICE, '$5 off', 'only a value that is a name and nothing else is a pointer')
  t.ok(!('SELF' in pointed))
})

test('edgeHereOf: a function whose own code reads a key that was not given stays at Supabase', function (t) {
  const files = {
    'supabase/functions/a/index.ts': 'Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")\nconst k = Deno.env.get(\'GEMINI_API_KEY\')\n',
    'supabase/functions/a/helper.ts': 'export const o = Deno.env.get( "OTHER_KEY" )\n',
    'supabase/functions/a/index.test.ts': 'Deno.env.get("ONLY_IN_A_TEST")\n',
    'supabase/functions/b/index.ts': 'import "../_shared/push.ts"\nDeno.env.get("SUPABASE_URL")\n',
    'supabase/functions/_shared/push.ts': 'Deno.env.get("APNS_KEY_P8")\n',
    'supabase/functions/c/index.ts': 'Deno.env.get("GEMINI_API_KEY")\nDeno.env.get("STRIPE_SECRET_KEY")\n',
  }
  // GEMINI_API_KEY is given with no value: the person says that a function may run here without it.
  const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'svc', GEMINI_API_KEY: '' }
  const where = edgeHereOf(files, env, ['a', 'b', 'c'])
  t.deepEqual(where.here, ['b'], 'what shared code reads does not count: only some of its paths need it')
  t.deepEqual(where.away, [{ name: 'a', missing: ['OTHER_KEY'] }, { name: 'c', missing: ['STRIPE_SECRET_KEY'] }])
  const note = edgeNoteOf(where.here, where.away)
  t.match(note, /^1 of the project's Supabase functions runs here\. 2 stay at Supabase/)
  t.match(note, /OTHER_KEY \(1\), STRIPE_SECRET_KEY \(1\)/)
  t.equal(edgeNoteOf(['a', 'b'], []), '')
})

test('supabaseAddress: with a relay, only what carries its token goes there', function (t) {
  // A function asks Supabase as itself, with the service key, which here is the relay's token, or as
  // the person, with the public key and their sign-in. The relay refuses what does not carry its
  // token, so a function's request as the person failed: "Engagement not found".
  const env = { SUPABASE_URL: 'https://relay.example.workers.dev', SUPABASE_ANON_KEY: 'public', SUPABASE_SERVICE_ROLE_KEY: 'token' }
  const site = 'https://x.supabase.co'
  t.equal(supabaseAddress('https://relay.example.workers.dev/rest/v1/user_classes?id=eq.1', 'public', env, site), 'https://x.supabase.co/rest/v1/user_classes?id=eq.1', 'as the person: to Supabase itself')
  t.equal(supabaseAddress('https://relay.example.workers.dev/rest/v1/user_classes', 'token', env, site), null, 'as itself: to the relay, as asked')
  t.equal(supabaseAddress('https://relay.example.workers.dev/auth/v1/user', null, env, site), null, 'without a key: as asked')
  t.equal(supabaseAddress('https://other.example/rest/v1/x', 'public', env, site), null, 'another address: as asked')
  t.equal(supabaseAddress('https://relay.example.workers.dev.evil.example/rest/v1/x', 'public', env, site), null, 'an address that only starts like the relay: as asked')
  t.equal(supabaseAddress('https://x.supabase.co/rest/v1/x', 'public', { SUPABASE_URL: site, SUPABASE_ANON_KEY: 'public' }, site), null, 'without a relay nothing changes')
})

test('edgeSource: where a package is, for a function that reads a file of it', function (t) {
  // Deno gives the place of a package with import.meta.resolve, and a function reads a file beside it:
  // new URL("magick.wasm", import.meta.resolve("npm:@imagemagick/magick-wasm@0.0.30")). A browser gives
  // "npm:..." back, which is no address: "Invalid URL", and the function did not start.
  const made = edgeSource('const at = new URL("magick.wasm", import.meta.resolve("npm:@imagemagick/magick-wasm@0.0.30"))\nconst b = import.meta.resolve(\'jsr:@std/path@1\')\nconst c = import.meta.resolve("./x.ts")\n')
  t.ok(made.includes('new URL("magick.wasm", "https://esm.sh/@imagemagick/magick-wasm@0.0.30/")'), 'a package of npm: its folder at esm.sh')
  t.equal(new URL('magick.wasm', 'https://esm.sh/@imagemagick/magick-wasm@0.0.30/').href, 'https://esm.sh/@imagemagick/magick-wasm@0.0.30/magick.wasm', 'so a file of it has an address')
  t.ok(made.includes('const b = "https://esm.sh/jsr/@std/path@1/"'), 'a package of jsr too')
  t.ok(made.includes('import.meta.resolve("./x.ts")'), 'a file of the project stays as written')
  t.equal(edgeSource('const a = 1\n'), 'const a = 1\n', 'other code is not changed')
})

test('denoRead: Deno.readFile of an address, in a browser', async function (t) {
  const asked = []
  const fake = function (address) { asked.push(String(address)); return Promise.resolve(String(address).endsWith('missing') ? new Response('no', { status: 404 }) : new Response(new Uint8Array([1, 2, 3]))) }
  const bytes = await denoRead(fake, new URL('https://esm.sh/pkg@1/file.wasm'), false)
  t.ok(bytes instanceof Uint8Array && bytes.length === 3 && bytes[2] === 3, 'the bytes of the file')
  t.equal(asked[0], 'https://esm.sh/pkg@1/file.wasm', 'asked at its address')
  t.equal(await denoRead(function () { return Promise.resolve(new Response('hello')) }, 'https://esm.sh/pkg@1/a.txt', true), 'hello', 'or its text')
  let said = ''
  try { await denoRead(fake, 'https://esm.sh/pkg@1/missing', false) } catch (err) { said = err.message }
  t.ok(said.includes('404') && said.includes('https://esm.sh/pkg@1/missing'), 'a file that is not there: an error that names it: ' + said)
  said = ''
  try { await denoRead(fake, './local.txt', false) } catch (err) { said = err.message }
  t.ok(said.includes('./local.txt') && said.includes('no files'), 'a file of the disk: an error in plain words: ' + said)
})

test('edgeAsksFirst: which requests a browser asks leave for before it sends them', function (t) {
  t.ok(edgeAsksFirst('POST', { authorization: 'Bearer k', 'content-type': 'application/json' }), 'with a key and JSON')
  t.ok(edgeAsksFirst('POST', { 'content-type': 'application/json' }), 'JSON alone')
  t.ok(edgeAsksFirst('DELETE', {}), 'a method such as DELETE')
  t.ok(!edgeAsksFirst('POST', { 'content-type': 'application/x-www-form-urlencoded' }), 'not a plain form')
  t.ok(!edgeAsksFirst('GET', { accept: 'application/json' }), 'not a plain GET')
})

test('edgeOutside: a service that refuses browsers is asked through the proxy', async function (t) {
  // Resend, which sends the email of a sign-in code, answers no request from a browser: the function
  // failed with "Failed to fetch" and no email came. A HEAD request finds that out first, so that the
  // email itself is sent once, through the proxy.
  const asked = []
  const fake = async function (request) {
    asked.push({ url: request.url, method: request.method, key: request.headers.get('authorization'), body: /^(GET|HEAD)$/.test(request.method) ? '' : await request.text() })
    if (request.url.startsWith('https://api.resend.com/')) throw new TypeError('Failed to fetch')
    if (request.url.startsWith('https://half.example/') && request.method !== 'HEAD') throw new TypeError('Failed to fetch')
    if (request.url.startsWith('https://plain.example/')) throw new TypeError('Failed to fetch')
    return new Response('ok from ' + request.url)
  }
  const hosts = new Map()
  const send = function (url, init) { return edgeOutside(fake, 'https://proxy.example/', hosts, url, init) }
  const mail = { method: 'POST', headers: { authorization: 'Bearer key', 'content-type': 'application/json' }, body: '{"to":"a"}' }
  t.equal(await (await send('https://api.open.example/v1', mail)).text(), 'ok from https://api.open.example/v1', 'a service that answers browsers is asked itself')
  t.deepEqual(asked.map(function (a) { return a.method }), ['HEAD', 'POST'])
  const answer = await send('https://api.resend.com/emails', mail)
  t.equal(await answer.text(), 'ok from https://proxy.example/https://api.resend.com/emails', 'refused: asked again through the proxy')
  t.equal(asked.filter(function (a) { return a.url === 'https://api.resend.com/emails' && a.method === 'POST' }).length, 0, 'the email was not sent to the service itself')
  t.deepEqual(asked[3], { url: 'https://proxy.example/https://api.resend.com/emails', method: 'POST', key: 'Bearer key', body: '{"to":"a"}' }, 'with the same method, key and body')
  await send('https://api.resend.com/emails', mail)
  t.equal(asked.length, 5, 'the next request to that service goes through the proxy at once')
  t.equal(asked[4].url, 'https://proxy.example/https://api.resend.com/emails')
  let said = ''
  try { await send('https://plain.example/form', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'a=1' }) } catch (err) { said = err.message }
  t.equal(said, 'Failed to fetch', 'a request that the browser sends without asking may have arrived: it is not sent twice')
  // A service can take a request and still refuse the browser its answer: the request has arrived then.
  said = ''
  asked.length = 0
  try { await send('https://half.example/pay', mail) } catch (err) { said = err.message }
  t.equal(said, 'Failed to fetch')
  t.deepEqual(asked.map(function (a) { return a.method + ' ' + a.url }), ['HEAD https://half.example/pay', 'POST https://half.example/pay'], 'a payment is not sent twice')
  said = ''
  try { await edgeOutside(fake, '', new Map(), 'https://api.resend.com/emails', mail) } catch (err) { said = err.message }
  t.equal(said, 'Failed to fetch', 'without a proxy the error is as it was')
})

test('edgeOutside and proxyAnswer: the page asks the proxy for the frame of the functions', async function (t) {
  // The proxy answers GoCoder's page, not a sealed frame, whose origin is "null": the request of a
  // function that went to the proxy from its frame failed as the one to Resend itself, and still no
  // email came. So the frame hands the request to the page, which asks the proxy.
  const direct = async function (request) { throw new TypeError('Failed to fetch') }
  const handed = []
  const askPage = async function (request) { handed.push({ url: request.url, method: request.method, key: request.headers.get('authorization'), body: await request.text() }); return new Response('sent', { status: 200 }) }
  const hosts = new Map()
  const mail = { method: 'POST', headers: { authorization: 'Bearer key', 'content-type': 'application/json' }, body: '{"to":"a"}' }
  const answer = await edgeOutside(direct, 'https://proxy.example/', hosts, 'https://api.resend.com/emails', mail, askPage)
  t.equal(await answer.text(), 'sent', 'the answer is the one that the page got')
  t.deepEqual(handed, [{ url: 'https://api.resend.com/emails', method: 'POST', key: 'Bearer key', body: '{"to":"a"}' }], 'the page gets the request as the function made it')
  await edgeOutside(direct, 'https://proxy.example/', hosts, 'https://api.resend.com/emails', mail, askPage)
  t.equal(handed.length, 2, 'and the next one at once')

  const asked = []
  const fake = async function (url, options) { asked.push({ url: url, options: options }); if (url.includes('down.example')) throw new TypeError('Failed to fetch'); return new Response('{"id":"1"}', { status: 201, headers: { 'content-type': 'application/json' } }) }
  const body = new TextEncoder().encode('{"to":"a"}').buffer
  const got = await proxyAnswer(fake, 'https://proxy.example/', { id: '7', url: 'https://api.resend.com/emails', method: 'POST', headers: [['authorization', 'Bearer key']], body: body })
  t.equal(asked[0].url, 'https://proxy.example/https://api.resend.com/emails', 'the page asks the proxy')
  t.equal(asked[0].options.method, 'POST')
  t.equal(asked[0].options.credentials, 'omit', 'without the cookies of GoCoder')
  t.equal(got.id, '7')
  t.equal(got.status, 201)
  t.equal(new TextDecoder().decode(got.body), '{"id":"1"}', 'and gives the answer back')
  t.ok((await proxyAnswer(fake, 'https://proxy.example/', { id: '8', url: 'https://down.example/x', method: 'GET', headers: [] })).failed, 'a request that fails says so')
  t.ok((await proxyAnswer(fake, 'https://proxy.example/', { id: '9', url: 'http://localhost:11434/x', method: 'GET', headers: [] })).failed, 'only https addresses go through the proxy')
  t.equal(asked.length, 2, 'and that one is not asked')
})

test('envLines reads a settings file as its tools do: comments, quotes and values over several lines', function (t) {
  const text = '# a comment\r\nA=https://x.example # staging\r\nexport B = "b # c" # note\nC=\'it"s\'\nD=pass#word\nE=\nF= # none\nKEY="-----BEGIN-----\nabc=\n-----END-----"\nG="a\\nb"\nH=\'a\\nb\'\nI="open\nJ=last'
  const want = { A: 'https://x.example', B: 'b # c', C: 'it"s', D: 'pass', E: '', F: '', KEY: '-----BEGIN-----\nabc=\n-----END-----', G: 'a\nb', H: 'a\\nb', I: '"open', J: 'last' }
  t.deepEqual(envLines(text), want, 'as Vite and wrangler')
  t.deepEqual(envLines(text, true), Object.assign({}, want, { D: 'pass#word' }), 'as Supabase: only a # after a space starts a comment')
  t.deepEqual(envLines('A=#fff\n', true), { A: '#fff' })
  t.deepEqual(envLines(undefined), {})
  t.deepEqual(envOf({ '.env': 'VITE_URL=https://x.example # staging\nOTHER=1\n' }), { VITE_URL: 'https://x.example' })
})

test('a function that starts as the template of Supabase does is built without its types', async function (t) {
  const made = await buildEdge({ 'supabase/functions/hello/index.ts': 'import "jsr:@supabase/functions-js/edge-runtime.d.ts"\nDeno.serve(function (): Response { return new Response("hi") })\n' }, 'hello')
  t.ok(!/import/.test(made), made)
  t.match(made, /Deno\.serve/)
})

test('edgeImport: what a Deno function imports, for a browser', function (t) {
  t.deepEqual(edgeImport('https://deno.land/std@0.168.0/http/server.ts'), { serve: true })
  t.deepEqual(edgeImport('https://esm.sh/@supabase/supabase-js@2.45.0'), { address: 'https://esm.sh/@supabase/supabase-js@2.45.0' })
  t.deepEqual(edgeImport('npm:pdf-lib@1.17.1'), { address: 'https://esm.sh/pdf-lib@1.17.1' })
  t.deepEqual(edgeImport('jsr:@supabase/supabase-js@2'), { address: 'https://esm.sh/jsr/@supabase/supabase-js@2' })
  t.deepEqual(edgeImport('node:buffer'), { address: 'https://esm.sh/node/buffer.mjs' })
  t.deepEqual(edgeImport('https://deno.land/std@0.224.0/encoding/base64.ts'), { address: 'https://esm.sh/gh/denoland/std@0.224.0/encoding/base64.ts' })
  t.deepEqual(edgeImport('https://deno.land/std@0.168.0/encoding/base64.ts'), { address: 'https://esm.sh/gh/denoland/std@0.168.0/encoding/base64.ts' }, 'a version that jsr does not have')
  t.deepEqual(edgeImport('https://deno.land/std/http/server.ts'), { serve: true }, 'without a version')
  t.deepEqual(edgeImport('jsr:@supabase/functions-js/edge-runtime.d.ts'), { empty: true }, 'only types, as in the template of Supabase')
  t.deepEqual(edgeImport('https://esm.sh/@supabase/functions-js/src/edge-runtime.d.ts'), { empty: true })
  t.deepEqual(edgeImport('https://deno.land/x/xhr@0.1.0/mod.ts'), { empty: true }, 'XMLHttpRequest for Deno, which a browser has')
  t.deepEqual(edgeImport('https://deno.land/x/zod@v3.22.4/mod.ts'), { address: 'https://esm.sh/zod@3.22.4' }, 'a package of deno.land/x, by its name')
  t.equal(edgeImport('../_shared/cors.ts'), null, 'a file of the project')
})

// A project with two Supabase functions, a helper of theirs, a secret, and a function of the site that
// asks one of them with a header that a browser would not let through to Supabase.
const EDGE = {
  '.env': 'VITE_SUPABASE_URL=https://jstest-edge.supabase.co\nVITE_SUPABASE_ANON_KEY=anon\n',
  // SUPABASE_URL here is where the functions themselves reach Supabase: a relay that has the real key.
  'supabase/functions/.env': 'SECRET=s3cr3t-of-a-test\nGOCODER_FUNCTIONS=hello,bye,nobuild,chain,needy\nSUPABASE_URL=https://jstest-relay.example.workers.dev/\n',
  'supabase/functions/chain/index.ts': 'Deno.serve(async () => {\n  const r = await fetch(Deno.env.get("SUPABASE_URL") + "/functions/v1/hello", { method: "POST", body: JSON.stringify({ name: "chain" }) })\n  return new Response("chained " + r.status + " " + (await r.text()))\n})\n',
  'supabase/functions/_shared/shout.ts': 'export const shout = (name: string) => name.toUpperCase() + "!"\n',
  'supabase/functions/hello/index.ts': 'import { serve } from "https://deno.land/std@0.168.0/http/server.ts"\nimport { shout } from "../_shared/shout.ts"\nimport "https://deno.land/x/xhr@0.1.0/mod.ts"\nserve(async (req: Request) => {\n  const body = await req.json()\n  return new Response(JSON.stringify({ text: shout(body.name), secret: Deno.env.get("SECRET") === "s3cr3t-of-a-test", url: Deno.env.get("SUPABASE_URL"), auth: req.headers.get("Authorization"), via: req.headers.get("x-casereader-via"), method: req.method, locks: await navigator.locks.request("a", async () => "held") }), { status: 201, headers: { "Content-Type": "application/json", "x-made-by": "hello" } })\n})\n',
  'supabase/functions/bye/index.ts': 'Deno.serve(() => { throw new Error("bye broke") })\n',
  'supabase/functions/nobuild/index.ts': 'import { gone } from "../_shared/nowhere.ts"\nDeno.serve(() => new Response(gone))\n',
  'supabase/functions/needy/index.ts': 'Deno.serve(() => new Response(Deno.env.get("A_KEY_NOT_GIVEN")))\n',
  'functions/api/relay.ts': 'export const onRequest = async ({ env }: any) => {\n  const r = await fetch(env.SUPABASE_URL + "/functions/v1/hello", { method: "POST", headers: { "x-casereader-via": "the site", Authorization: "Bearer t" }, body: JSON.stringify({ name: "site" }) })\n  return new Response("relayed " + r.status + " " + (await r.text()))\n}\n',
}
const ASK_EDGE = 'const out: string[] = []\n' +
  'const ask = async (path: string, init?: RequestInit) => { try { const r = await fetch(path, init); out.push(r.status + " " + (r.headers.get("x-made-by") || "-") + " " + (await r.text()).trim()) } catch (e) { out.push("failed: " + (e as Error).message) } }\n' +
  'const base = import.meta.env.VITE_SUPABASE_URL + "/functions/v1/"\n' +
  'await ask(base + "hello?x=1", { method: "POST", headers: { Authorization: "Bearer u", "x-casereader-via": "the page" }, body: JSON.stringify({ name: "ann" }) })\n' +
  'await ask("/api/relay")\nawait ask(base + "bye")\nawait ask(base + "nobuild")\nawait ask(base + "chain")\n' +
  'document.querySelector("#p")!.textContent = out.join(" ## ")\n'
const EDGE_DONE = 'for (let i = 0; i < 80 && !/##.*##.*##.*##/.test(document.querySelector("#p").textContent); i++) await new Promise(r => setTimeout(r, 50))\n'

test('a project\'s Supabase functions answer the page, from a frame of their own that keeps their secrets', async function (t) {
  const project = await webProject(t, pageWith(ASK_EDGE, EDGE))
  const got = await gocoder.web.show({ project: project, check: EDGE_DONE + 'return { said: document.querySelector("#p").textContent.split(" ## "), page: document.documentElement.outerHTML.includes("s3cr3t"), frames: window.frames.length }' })
  t.ok(got.check && got.check.ok, JSON.stringify(got.error) + JSON.stringify(got.warnings))
  const said = got.check.value.said
  t.equal(said[0].slice(0, 10), '201 hello ', said[0])
  t.deepEqual(JSON.parse(said[0].slice(10)), { text: 'ANN!', secret: true, url: 'https://jstest-relay.example.workers.dev', auth: 'Bearer u', via: 'the page', method: 'POST', locks: 'held' })
  t.match(said[4], /^200 - chained 201 .*"text":"CHAIN!"/, 'a function asks another by the address it has for Supabase, the relay, and gets the one here: ' + said[4])
  t.match(said[1], /^200 - relayed 201 .*"text":"SITE!".*"via":"the site"/, 'a function of the site asks it too, with any header: ' + said[1])
  t.match(said[2], /^500 - .*bye broke/, said[2])
  t.match(said[3], /^500 - .*nobuild.*nowhere/, 'a function that does not build says why: ' + said[3])
  t.ok(got.warnings.some(function (w) { return /4 of the project's Supabase functions run here\. 1 stays at Supabase.*A_KEY_NOT_GIVEN/.test(w.message) }), 'which run here, and which not, and why: ' + JSON.stringify(got.warnings))
  t.equal(got.check.value.page, false, 'the secret is not in the page')
  t.equal(got.check.value.frames, 0, 'nor in a frame that the page can reach')
  t.ok(got.console.some(function (line) { return line.level === 'error' && /supabase\/functions\/bye.*bye broke/.test(line.text) }), 'the error of a function is told: ' + JSON.stringify(got.console))
  const frames = document.querySelectorAll('#webPage iframe')
  t.equal(frames.length, 2, 'the page and the frame of the functions')
  t.ok(!frames[0].srcdoc.includes('s3cr3t'), 'not in what the page is made of')
  t.equal(frames[1].getAttribute('sandbox'), 'allow-scripts', 'sealed, as the page is')
  gocoder.web.close()
  t.equal(document.querySelectorAll('#webPage iframe').length, 0)
})

test('siteRequest: which requests of a function are for the site of its own project', function (t) {
  t.ok(siteRequest('https://site.example/api/tools', 'https://site.example'), 'an address of the site')
  t.ok(siteRequest('https://site.example/api/tools?x=1', 'https://site.example/'), 'also when SITE_URL ends in /')
  t.ok(!siteRequest('https://site.example.evil.example/api/tools', 'https://site.example'), 'not an address that only starts like it')
  t.ok(!siteRequest('https://other.example/api/tools', 'https://site.example'), 'not another site')
  t.ok(!siteRequest('https://site.example/api/tools', ''), 'not without SITE_URL')
})

test('a Supabase function that asks the site of its project gets the site\'s own function, here', async function (t) {
  // CaseReader's search function asks its site for /api/agent-tools, at SITE_URL. From the sealed frame
  // of the functions that went to the deployed site, which answers no such frame: "Failed to fetch".
  // And it would have been the deployed code, not the project's.
  const project = await webProject(t, pageWith(
    'const r = await fetch(import.meta.env.VITE_SUPABASE_URL + "/functions/v1/ask")\ndocument.querySelector("#p")!.textContent = r.status + " " + (await r.text())\n', {
      '.env': 'VITE_SUPABASE_URL=https://x.supabase.co\nVITE_SUPABASE_ANON_KEY=public\n',
      'functions/api/tools.ts': 'export const onRequestPost = async ({ request }: any) => new Response("tools for " + request.headers.get("x-who") + " with " + (await request.text()))\n',
      'supabase/functions/ask/index.ts': 'Deno.serve(async () => {\n  const r = await fetch(Deno.env.get("SITE_URL") + "/api/tools", { method: "POST", headers: { "x-who": "ask" }, body: "a body" })\n  return new Response("site said: " + (await r.text()), { headers: { "Access-Control-Allow-Origin": "*" } })\n})\n',
      'supabase/functions/.env': 'GOCODER_FUNCTIONS=ask\nSITE_URL=https://site.example\n',
    }))
  const got = await gocoder.web.show({ project: project, timeout: 20000, check: 'for (let i = 0; i < 100 && document.querySelector("#p").textContent === "hi"; i++) await new Promise(r => setTimeout(r, 100))\nreturn document.querySelector("#p").textContent' })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.deepEqual(got.check, { ok: true, value: '200 site said: tools for ask with a body' })
})

test('a Supabase function that streams its answer reaches the page as it comes, not at its end', async function (t) {
  // CaseReader's search says how far it is, in events: GoCoder held them all until the end, so the page
  // said "Searching the matter…" for a minute while the search ran (Doug 2026-12-16).
  const project = await webProject(t, pageWith(
    'const r = await fetch(import.meta.env.VITE_SUPABASE_URL + "/functions/v1/feed")\nconst reader = r.body!.getReader()\nconst dec = new TextDecoder()\nlet text = "", first = false\nfor (;;) {\n  const { value, done } = await reader.read()\n  if (done) break\n  if (!first) { first = true; await fetch(import.meta.env.VITE_SUPABASE_URL + "/functions/v1/feed?ack=1") }\n  text += dec.decode(value)\n}\ndocument.querySelector("#p")!.textContent = (first ? "as it came " : "all at once ") + JSON.stringify(text)\n', {
      '.env': 'VITE_SUPABASE_URL=https://x.supabase.co\nVITE_SUPABASE_ANON_KEY=public\n',
      'supabase/functions/feed/index.ts': 'let release: () => void\nDeno.serve((req) => {\n  if (new URL(req.url).searchParams.has("ack")) { release(); return new Response("ok", {headers:{"Access-Control-Allow-Origin":"*"}}) }\n  const enc = new TextEncoder()\n  const body = new ReadableStream({ async start(c) {\n    c.enqueue(enc.encode("data: one\\n\\n"))\n    await new Promise<void>(r => { release = r })\n    c.enqueue(enc.encode("data: two\\n\\n"))\n    c.close()\n  } })\n  return new Response(body, { headers: { "Content-Type": "text/event-stream", "Access-Control-Allow-Origin": "*" } })\n})\n',
      'supabase/functions/.env': 'GOCODER_FUNCTIONS=feed\n',
    }))
  const got = await gocoder.web.show({ project: project, timeout: 20000, check: 'for (let i = 0; i < 150 && document.querySelector("#p").textContent === "hi"; i++) await new Promise(r => setTimeout(r, 100))\nreturn document.querySelector("#p").textContent' })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.deepEqual(got.check, { ok: true, value: 'as it came "data: one\\n\\ndata: two\\n\\n"' })
})


test('without supabase/functions/.env, requests to Supabase functions go to Supabase, as before', async function (t) {
  const files = Object.assign({}, EDGE)
  delete files['supabase/functions/.env']
  const project = await webProject(t, pageWith('document.querySelector("#p")!.textContent = "ready"\n', files))
  const got = await gocoder.web.show({ project: project })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.ok(!/gocoderEdge|functions\/v1\/"/.test(document.querySelector('#webPage iframe').srcdoc.split('/* the scripts of the page')[0].slice(-600)), 'the page is not told of functions to ask here')
  t.equal(document.querySelectorAll('#webPage iframe').length, 1)
})

// A page of React Router: "/" has a link to "/about".
function routerPage(main) {
  return Object.assign(pageWith(main), { 'package.json': '{ "dependencies": { "react": "^18.3.1", "react-dom": "^18.3.1", "react-router-dom": "^6.30.0" } }' })
}
const DATA_ROUTER = 'import { createElement as h } from "react"\nimport { createRoot } from "react-dom/client"\nimport { createBrowserRouter, RouterProvider, Link } from "react-router-dom"\nconst router = createBrowserRouter([{ path: "/", element: h(Link, { to: "/about", id: "go" }, "home") }, { path: "/about", element: h("b", null, "about") }])\ncreateRoot(document.querySelector("#p")!).render(h(RouterProvider, { router }))\n'
const OLD_ROUTER = 'import { createElement as h } from "react"\nimport { createRoot } from "react-dom/client"\nimport { BrowserRouter, Routes, Route } from "react-router-dom"\ncreateRoot(document.querySelector("#p")!).render(h(BrowserRouter, null, h(Routes, null, h(Route, { path: "/", element: "home" }), h(Route, { path: "/about", element: "about" }))))\n'
const TEXT_SOON = 'for (let i = 0; i < 50 && !/home|about/.test(document.querySelector("#p").textContent); i++) await new Promise(r => setTimeout(r, 100))\n'

test('React Router runs in memory in a page, from "/", and its links move it, with a warning that says so', async function (t) {
  const project = await webProject(t, routerPage(DATA_ROUTER))
  const got = await gocoder.web.show({ project: project, timeout: 20000, check: TEXT_SOON + 'const before = document.querySelector("#p").textContent\ndocument.querySelector("#go").click()\nawait new Promise(r => setTimeout(r, 300))\nreturn before + " " + document.querySelector("#p").textContent' })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.deepEqual(got.check, { ok: true, value: 'home about' })
  t.ok(got.warnings.some(function (w) { return /React Router runs in memory here, from "\/"/.test(w.message) }), JSON.stringify(got.warnings))
})

test('path says where React Router starts', async function (t) {
  const project = await webProject(t, routerPage(DATA_ROUTER))
  const got = await gocoder.web.show({ project: project, path: '/about', timeout: 20000, check: TEXT_SOON + 'return document.querySelector("#p").textContent' })
  t.deepEqual(got.check, { ok: true, value: 'about' }, JSON.stringify(got.error))
})

test('path says where BrowserRouter starts too', async function (t) {
  const project = await webProject(t, routerPage(OLD_ROUTER))
  const old = await gocoder.web.show({ project: project, path: '/about', timeout: 20000, check: TEXT_SOON + 'return document.querySelector("#p").textContent' })
  t.deepEqual(old.check, { ok: true, value: 'about' }, JSON.stringify(old.error))
})

test('a page without React Router has no warning of it, and path starts with /', async function (t) {
  const project = await webProject(t, pageWith('document.querySelector("#p")!.textContent = "x"\n'))
  const got = await gocoder.web.show({ project: project })
  t.ok(!got.warnings.some(function (w) { return /React Router/.test(w.message) }), JSON.stringify(got.warnings))
  const bad = await gocoder.web.show({ project: project, path: 'about' })
  t.match(bad.error && bad.error.message, /path is an address in the page, such as "\/about"/)
})

// codeShown tells whether the editor shows, and pageShown whether the page does, over it. The preview
// that tests run in is hidden, so seen shows its body for a test, as the person sees it.
function seen(t) { t.stub(document.body.style, 'visibility', 'visible') }
function codeShown() { return getComputedStyle(document.querySelector('.CodeMirror')).visibility !== 'hidden' }
function pageShown() { const p = document.querySelector('#webPage'); return !!p && getComputedStyle(p).display !== 'none' }
function tab(name) { return Array.from(document.querySelectorAll('#codePageTabs [role="tab"]')).find(function (b) { return b.textContent.startsWith(name) }) }

test('a page shows in the place of the code, under the tabs Code and Page', async function (t) {
  seen(t)
  const project = await webProject(t, pageWith('document.querySelector("#p")!.textContent = "here"\n'))
  const got = await gocoder.web.show({ project: project })
  t.equal(got.error, null, JSON.stringify(got.error))
  t.ok(document.querySelector('#codePageTabs'), 'tabs')
  t.equal(tab('Page').getAttribute('aria-selected'), 'true')
  t.ok(pageShown(), 'page')
  t.ok(!codeShown(), 'not the code')
  const page = document.querySelector('#webPage').getBoundingClientRect()
  const code = document.querySelector('.CodeMirror').getBoundingClientRect()
  t.ok(Math.abs(page.left - code.left) < 2 && Math.abs(page.width - code.width) < 2, 'as wide as the code: ' + JSON.stringify([page.left, page.width, code.left, code.width]))
  t.ok(Math.abs(page.top - code.top) < 2 && Math.abs(page.height - code.height) < 2, 'as high as the code: ' + JSON.stringify([page.top, page.height, code.top, code.height]))
})

test('Code shows the code again, and Page the same page, as it was', async function (t) {
  seen(t)
  const project = await webProject(t, pageWith('document.querySelector("#p")!.textContent = "here"\n'))
  await gocoder.web.show({ project: project })
  const frame = document.querySelector('#webPage iframe')
  tab('Code').click()
  t.ok(codeShown(), 'code')
  t.ok(!pageShown(), 'no page')
  t.equal(tab('Code').getAttribute('aria-selected'), 'true')
  tab('Page').click()
  t.ok(pageShown(), 'page')
  t.ok(document.querySelector('#webPage iframe') === frame, 'not built again')
})

test('a file or a link of an error brings the code back, and the close button takes the page away', async function (t) {
  seen(t)
  const project = await webProject(t, pageWith('document.querySelector("#p")!.textContent = "here"\n'))
  await gocoder.web.show({ project: project })
  const link = document.createElement('a')
  link.href = '#'
  link.onclick = function (e) { e.preventDefault() }
  document.querySelector('#output').appendChild(link)
  t.after(function () { link.remove() })
  link.click()
  t.ok(codeShown() && !pageShown(), 'a link of an error')
  tab('Page').click()
  const file = document.querySelector('#fileDirs button[data-path]:not([data-folder])')
  if (file) { file.click(); t.ok(codeShown() && !pageShown(), 'a file') }
  tab('Page').click()
  document.querySelector('#codePageTabs .wpClose').click()
  t.ok(!document.querySelector('#codePageTabs') && !document.querySelector('#webPage'), 'gone')
  t.ok(codeShown(), 'the code')
})

// ---- appendFile of the functions of a site ----

const LOG_SITE = {
  '.gitignore': '*.log\n!kept.log\n', 'logs/.keep': '', 'lib/a.ts': 'export const a = 1\n',
  'functions/log.ts': 'import { appendFile } from "node:fs/promises"\nexport const onRequestPost = async ({ request }: any) => {\n  const { file, text } = await request.json()\n  try { await appendFile(file, text); return new Response("ok") } catch (e: any) { return new Response(e.code + " " + e.message, { status: 500 }) }\n}\n',
}
// logged asks the page's function for each [file, text], and gives its answers.
const logged = function (asks) {
  return 'const out = []\nfor (const [file, text] of ' + JSON.stringify(asks) + ') { const r = await fetch("/log", { method: "POST", body: JSON.stringify({ file, text }) }); out.push(await r.text()) }\nreturn out'
}

test('the function of a site adds to a log of the project, as in Node', async function (t) {
  const project = await webProject(t, pageWith('', LOG_SITE))
  const got = await gocoder.web.show({ project: project, check: logged([['errors.log', 'one\n'], ['./errors.log', 'zw\u00f6lf\n'], ['logs/a.log', 'x']]) })
  t.deepEqual(got.check, { ok: true, value: ['ok', 'ok', 'ok'] }, JSON.stringify([got.error, got.warnings]))
  t.deepEqual(got.warnings, [])
  const dir = '/' + PROJECTS + '/' + project + '/'
  t.equal(easyfs.readTextFile(dir + 'errors.log'), 'one\nzw\u00f6lf\n')
  t.equal(easyfs.readTextFile(dir + 'logs/a.log'), 'x')
  // all at once: each is whole
  const many = await gocoder.web.show({ project: project, check: 'const r = await Promise.all(Array.from({ length: 40 }, (_, n) => fetch("/log", { method: "POST", body: JSON.stringify({ file: "many.log", text: "line " + n + ";" }) }).then(r => r.text())))\nreturn r.filter(text => text !== "ok")' })
  t.deepEqual(many.check, { ok: true, value: [] })
  t.equal(easyfs.readTextFile(dir + 'many.log'), Array.from({ length: 40 }, (_, n) => 'line ' + n + ';').join(''))
})

test('a page can add to nothing but a log that git leaves out', async function (t) {
  const project = await webProject(t, pageWith('', LOG_SITE))
  const before = JSON.stringify(await gocoder.projects.files(project))
  const refused = [['main.ts', 'EACCES'], ['errors.txt', 'EACCES'], ['errors.LOG', 'EACCES'], ['kept.log', 'EACCES'], ['../other/a.log', 'EACCES'], ['a/../../b.log', 'EACCES'], ['/errors.log', 'EACCES'], ['/' + PROJECTS + '/' + project + '/errors.log', 'EACCES'],
    ['.log', 'EACCES'], ['.gocoder/a.log', 'EACCES'], ['a\\\\b.log', 'EACCES'], ['a\u0000.log', 'EACCES'], ['none/a.log', 'ENOENT'], ['main.ts/a.log', 'ENOTDIR'], ['', 'EACCES'], [5, 'EINVAL']]
  const got = await gocoder.web.show({ project: project, check: logged(refused.map(function (one) { return [one[0], 'x'] })) })
  t.deepEqual(got.check.value.map(function (text) { return text.split(' ')[0] }), refused.map(function (one) { return one[1] }), JSON.stringify(got.check.value, null, 1))
  t.equal(JSON.stringify(await gocoder.projects.files(project)), before)
  // a script of the page that asks GoCoder itself gets no further
  const own = await gocoder.web.show({ project: project, check: 'const out = []\nfor (const [file, data] of [["main.ts", new Uint8Array([65])], ["a.log", "text"], ["a.log", null], [{}, new Uint8Array(1)], ["big.log", new Uint8Array(1000001)]]) await window.gocoderAppend(file, data).then(() => out.push("ok"), e => out.push(e.code))\nreturn out' })
  t.deepEqual(own.check.value, ['EACCES', 'EINVAL', 'EINVAL', 'EINVAL', 'ENOSPC'])
  t.equal(JSON.stringify(await gocoder.projects.files(project)), before)
})

test('a log that is in the repository, a folder, or one log too many is refused', async function (t) {
  const files = Object.assign({}, LOG_SITE)
  for (let i = 0; i < 20; i++) files['logs/' + i + '.log'] = 'x'
  const project = await webProject(t, pageWith('', files))
  const dir = PROJECTS + '/' + project
  easyfs.writeFile('/' + dir + '/.gocoder/repo.json', JSON.stringify({ repo: 'a/b', base: { 'logs/3.log': 'sha' } }))
  t.after(function () { easyfs.remove('/' + dir + '/.gocoder') }) // or the project counts as one with changes, and stays
  easyfs.mkdir('/' + dir + '/folder.log')
  const code = async function (file, bytes) { try { await appendLog(dir, file, bytes || new Uint8Array([66])); return 'ok' } catch (err) { return err.code } }
  t.deepEqual([await code('logs/3.log'), await code('folder.log'), await code('new.log'), await code('logs/4.log')], ['EACCES', 'EISDIR', 'ENOSPC', 'ok'])
  t.equal(easyfs.readTextFile('/' + dir + '/logs/4.log'), 'xB')
  // a page that is no project, and one in a folder of it
  try { await appendLog('home/src/other', 'a.log', new Uint8Array(1)); t.ok(false) } catch (err) { t.equal(err.code, 'EACCES') }
  easyfs.mkdir('/' + dir + '/site')
  easyfs.remove('/' + dir + '/logs/5.log')
  await appendLog(dir + '/site', 'a.log', new Uint8Array([67]))
  t.equal(easyfs.readTextFile('/' + dir + '/site/a.log'), 'C')
  // its folder is deleted while a call waits, and does not come back
  const late = code('site/a.log')
  easyfs.remove('/' + dir + '/site')
  t.equal(await late, 'ENOENT')
  t.equal(easyfs.exists('/' + dir + '/site'), false)
  t.stub(easyfs, 'stat', (function (stat) { return function (path) { const is = stat(path); return /9\.log$/.test(path) ? Object.assign({}, is, { size: 49999990 }) : is } })(easyfs.stat))
  t.equal(await code('logs/4.log'), 'ENOSPC', 'all logs of the project count together')
})

test('a page that asks for many new logs at once gets no more than the limit', async function (t) {
  const project = await webProject(t, pageWith('', LOG_SITE))
  const got = await gocoder.web.show({ project: project, check: 'const out = await Promise.all(Array.from({ length: 60 }, (_, n) => window.gocoderAppend("n" + n + ".log", new Uint8Array([65])).then(() => "ok", e => e.code)))\nreturn [out.filter(x => x === "ok").length, out.filter(x => x === "ENOSPC").length]' })
  t.deepEqual(got.check, { ok: true, value: [20, 40] })
  t.equal(Object.keys(await gocoder.projects.files(project)).filter(function (name) { return /\.log$/.test(name) }).length, 20)
})

test('the rest of node:fs says that it is not there, and a page itself has none of it', async function (t) {
  const project = await webProject(t, pageWith('', { '.gitignore': '*.log\n',
    'functions/a.ts': 'import fs, { readFile, existsSync, appendFile, promises } from "fs"\nimport { rm } from "fs/promises"\nexport const onRequest = async () => {\n  const out: string[] = []\n  for (const run of [() => readFile("a"), () => existsSync("a"), () => fs.writeFileSync("main.ts", ""), () => rm("main.ts"), () => (appendFile as any)("a.log", "x"), () => promises.appendFile("a.log", "x", { flag: "w" } as any), () => promises.appendFile("a.log", 5 as any)]) { try { await run(); out.push("ran") } catch (e: any) { out.push(e.code || e.name) } }\n  out.push(await new Promise((r) => appendFile("a.log", new Uint8Array([72, 105]), (err) => r(String(err)))))\n  return new Response(out.join(" "))\n}\n' }))
  const got = await gocoder.web.show({ project: project, check: 'return (await fetch("/a")).text()' })
  t.deepEqual(got.check, { ok: true, value: 'ENOSYS ENOSYS ENOSYS ENOSYS TypeError TypeError TypeError null' }, JSON.stringify(got.warnings))
  t.equal(easyfs.readTextFile('/' + PROJECTS + '/' + project + '/a.log'), 'Hi')
  let why = null
  try { await buildPage(pageWith('import { appendFile } from "node:fs/promises"\nconsole.log(appendFile)\n'), {}, new Set()) } catch (err) { why = err }
  t.match(why && why.message, /node:fs\/promises/)
})

test('a log changes neither what a commit has nor the review of a round', async function (t) {
  const project = await webProject(t, pageWith('', LOG_SITE))
  const dir = PROJECTS + '/' + project
  easyfs.writeFile('/' + dir + '/.gocoder/repo.json', JSON.stringify({ repo: 'a/b', base: {} }))
  t.after(function () { easyfs.remove('/' + dir + '/.gocoder') })
  const before = await repoChanges(project)
  await appendLog(dir, 'errors.log', new Uint8Array([65]))
  const after = await repoChanges(project)
  t.deepEqual(after.ignored, ['errors.log'])
  t.deepEqual([after.now, after.added, after.changed], [before.now, before.added, before.changed])
})

// ---- What a page prints ----

test('pageLog keeps all lines whole, and says how many old ones went', function (t) {
  const log = pageLog(12000)
  const long = 'x'.repeat(5000)
  log.add('log', long)
  t.equal(log.read({}).lines[0].text, long)
  for (let i = 2; i <= 60; i++) log.add(i === 3 ? 'error' : 'log', 'line ' + i, i === 4)
  t.equal(log.read({}).gone, undefined)
  t.equal(log.count, 60)
  for (let i = 61; i <= 500; i++) log.add('log', 'line ' + i)
  const got = log.read({ from: 1 })
  t.equal(got.count, 500)
  t.equal(got.gone.lines + got.lines.length, 500, 'each line is there, or counted')
  t.equal(got.gone.errors, 2)
  t.match(got.gone.until, /^20\d\d-/)
  t.equal(got.lines.at(-1).text, 'line 500')
  t.equal(got.lines[0].n, got.gone.lines + 1)
  t.equal(log.firstError, 'line 4')
  // one that is longer than all of it
  log.add('log', 'y'.repeat(20000))
  const last = log.read({}).lines
  t.deepEqual([last.length, last[0].text.length, last[0].cut], [1, 12000, 20000])
})

test('pageLog reads by line, words and level, and goes on where an answer ended', function (t) {
  const log = pageLog(1e7)
  for (let i = 1; i <= 2500; i++) log.add(i % 10 === 0 ? 'warn' : 'log', 'line ' + i)
  log.add('error', 'said')
  log.add('error', 'thrown', true)
  const newest = log.read({})
  t.deepEqual([newest.lines.length, newest.lines[0].n, newest.lines.at(-1).n, newest.found], [200, 2303, 2502, 2502])
  t.deepEqual(log.read({ level: 'error' }).lines.map(function (l) { return [l.text, l.thrown || false] }), [['said', false], ['thrown', true]])
  t.equal(log.read({ level: 'warn' }).found, 250)
  t.deepEqual(log.read({ grep: /line 1?77$/ }).lines.map(function (l) { return l.n }), [77, 177])
  const all = []
  for (let next = { from: 1 }; next; ) { const part = log.read(next); part.lines.forEach(function (l) { all.push(l.n) }); next = part.next }
  t.deepEqual(all, Array.from({ length: 2502 }, function (_, i) { return i + 1 }))
  // a line longer than one answer comes in pieces
  const text = Array.from({ length: 25000 }, function (_, i) { return String(i).padStart(10, '0') }).join('')
  log.add('log', text)
  log.add('log', 'after')
  let got = ''
  const seen = []
  for (let next = { from: 2503 }; next; ) { const part = log.read(next); part.lines.forEach(function (l) { seen.push(l.n); if (l.n === 2503) got += l.text }); next = part.next }
  t.ok(got === text, 'all of it, once')
  t.deepEqual(seen, [2503, 2503, 2503, 2504])
  t.equal(log.read({ grep: /^0000000000/ }).next.from, 2503)
})

test('a page is asked what it printed long after, whole, and so is the one before it', async function (t) {
  const project = await webProject(t, pageWith('for (let i = 1; i <= 230; i++) console.log("line " + i)\nconsole.debug("x".repeat(50000))\nfor (let i = 1; i <= 60; i++) setTimeout(() => { throw new Error("broke " + i) })\n'))
  const got = await gocoder.web.show({ project: project, check: 'console.info("last")' })
  t.equal(got.consoleCount, 232)
  t.equal(got.console.length, 200)
  t.equal(got.console.at(-1).text, 'last')
  t.equal(got.errorCount, 60)
  t.equal(got.errors.length, 60)
  t.match(got.error.message, /broke 1\b/)
  t.match(got.hint, /gocoder\.web\.console/)
  const first = await gocoder.web.console({ project: project, from: 1 })
  t.deepEqual([first.ok, first.open, first.project, first.count, first.lines[0].text], [true, true, project, 292, 'line 1'])
  t.equal((await gocoder.web.console({ level: 'debug' })).lines[0].text.length, 50000)
  t.equal((await gocoder.web.console({ level: 'error', grep: 'broke 60' })).lines[0].thrown, true)
  // what comes later, after show has answered
  const frame = document.querySelector('iframe[title="The page of ' + project + '"]')
  frame.contentWindow.postMessage({ check: 'console.warn("hours later")', id: 'x' }, '*')
  let late = null
  for (let i = 0; i < 100 && !(late && late.found); i++) { await t.wait(0); late = await gocoder.web.console({ grep: 'hours later' }) }
  t.equal(late.lines[0].level, 'warn')
  // built again, and closed
  await gocoder.web.show({ project: project, edits: [{ file: 'main.ts', old: 'i <= 230', new: 'i <= 3' }] })
  t.equal((await gocoder.web.console({ before: true, grep: 'hours later' })).found, 1)
  gocoder.web.close()
  const closed = await gocoder.web.console()
  t.deepEqual([closed.ok, closed.open, closed.lines[0].text], [true, false, 'line 1'])
  for (const wrong of [{ from: 0 }, { at: 5 }, { from: 1.5 }, { level: 'loud' }, { grep: '(' }, { grep: 5 }, { lines: 5 }]) t.equal((await gocoder.web.console(wrong)).ok, false, JSON.stringify(wrong))
  t.equal((await gocoder.web.console({ project: 'another' })).error.kind, 'missing')
})

test('all that the console prints is kept, and an error without a text', async function (t) {
  const project = await webProject(t, pageWith('console.table([{ a: 1 }])\nconsole.dir({ b: 2 })\nconsole.group("part", 1)\nconsole.group()\nconsole.groupEnd()\nconsole.assert(true, "holds")\nconsole.assert(false, "is", "wrong")\nconsole.assert(false)\nconsole.count("n")\nconsole.count("n")\nconsole.count()\nconsole.time("t")\nconsole.timeLog("t", "so far")\nconsole.timeEnd("t")\nconsole.timeEnd("t")\nconsole.trace("here")\nPromise.reject("")\n'))
  await gocoder.web.show({ project: project })
  const lines = (await gocoder.web.console({ from: 1 })).lines
  t.deepEqual(lines.map(function (l) { return l.level + ' ' + l.text.split('\n')[0].replace(/[\d.]+ ms/, 'N ms') + (l.thrown ? ' thrown' : '') }), ['log [{"a":1}]', 'log {"b":2}', 'log part 1', 'error Assertion failed: is wrong', 'error Assertion failed',
    'log n: 1', 'log n: 2', 'log default: 1', 'log t: N ms so far', 'log t: N ms', 'log there is no timer t', 'log Trace: here', 'error an error without a text thrown'])
  t.match(lines[11].text, /\n.*main\.ts/, 'where trace was called: ' + lines[11].text)
  // a page that is up to no good sends a level of its own
  const frame = document.querySelector('iframe[title="The page of ' + project + '"]')
  frame.contentWindow.postMessage({ check: 'parent.postMessage({ gocoderPage: true, console: { level: "L".repeat(1000000), text: "sly" } }, "*")', id: 'x' }, '*')
  let sly = null
  for (let i = 0; i < 200 && !(sly && sly.found); i++) { await t.wait(0); sly = await gocoder.web.console({ grep: '^sly$' }) }
  t.equal(sly.lines[0].level, 'log')
})

test('a page that floods GoCoder keeps its newest lines, and the output box stays small', async function (t) {
  const project = await webProject(t, pageWith('for (let i = 1; i <= 100000; i++) console.log("line " + i + " " + "x".repeat(200))\n'))
  const start = performance.now()
  await webPage.run(PROJECTS + '/' + project)
  t.ok(performance.now() - start < 6000, 'it took ' + Math.round(performance.now() - start) + ' ms')
  await t.until(function () { return /line 100000 /.test(document.querySelector('#output').textContent) })
  const box = document.querySelector('#output')
  t.ok(box.children.length <= 1010, box.children.length + ' lines in the box')
  t.match(box.textContent, /9\d,\d{3} earlier lines of the page are not shown here/)
  const got = await gocoder.web.console({ from: 1 })
  t.equal(got.count, 100000)
  t.ok(got.gone.lines > 30000 && got.gone.lines < 40000, JSON.stringify(got.gone))
  t.equal(got.lines[0].n, got.gone.lines + 1)
})

test('noteLines cuts a long line in the box, and says how long it is', function (t) {
  const line = outputLines(PROJECTS + '/x')
  const notes = noteLines(line)
  notes.add('y'.repeat(3000), 'warn')
  notes.now()
  t.match(document.querySelector('#output').textContent, /^y{2000} … \(3000 characters\)$/)
  notes.add('late', '')
  outputLines(PROJECTS + '/x') // something else uses the box
  notes.now()
  t.equal(document.querySelector('#output').textContent, '')
})

test('a page is told once when its storage is too full to be kept', async function (t) {
  const project = await webProject(t, pageWith('(window as any).fill = (n: number) => localStorage.setItem("a", "x".repeat(n))\n'))
  const set = sessionStorage.setItem
  t.stub(sessionStorage, 'setItem', function (key, value) { if (value.length > 5000) throw new Error('QuotaExceededError'); return set.call(sessionStorage, key, value) })
  const got = await gocoder.web.show({ project: project, check: 'fill(9000); return localStorage.getItem("a").length' })
  t.equal(got.check.value, 9000)
  webPage.storage.save()
  webPage.storage.save()
  const said = async function () { return (await gocoder.web.console({ grep: 'the browser has no room for it' })).found }
  t.equal(await said(), 1)
  t.match((await gocoder.web.console({ grep: 'no room for it' })).lines[0].text, /goes on with what was saved at 20/)
  // built again without emptying it: the new page is told too, once
  await gocoder.web.show({ project: project, check: 'return localStorage.getItem("a").length' })
  webPage.storage.save()
  t.equal(await said(), 1)
  await gocoder.web.show({ project: project, check: 'fill(10)' })
  webPage.storage.save()
  await gocoder.web.show({ project: project })
  t.equal(await said(), 0, 'it fits again')
})
