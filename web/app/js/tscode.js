// What uses what in the TypeScript of a project, or in its JavaScript when it has no TypeScript, for gocoder.code.uses (js/gocode.js). TypeScript 7 does
// the work: Microsoft's own build of it for the browser, which is experimental, so its version is fixed
// here. It runs in a worker (js/tscode.worker.js), on this computer: nothing of the project is sent
// anywhere. The type check of the page (js/tscheck.js) is apart from it, with TypeScript 5.
const TS_CODE = {
  version: '7.1.2',
  client: 'sha512-cdQgy9zeZD9/O33DgeCRmRCC2Krndfwy28I/iE3smiIe94nXIxVHOHTWDa/uVFOXVjsUlc6IWAgtn7cGAVIEog==', // the checksums that npm has for it
  wasm: 'sha512-FtNhzKDjYLAqHqgNfJhHuCwZCEyvJPBJMBkP+DsYc6O9dOU1NNj6iiqSAPp3bef9cCU63y5ePGb2np4FBI22pg==', // of 14 MB, which the browser keeps
}

const tsCode = (function () {
  const FILE = /\.(tsx?|mts|cts)$/
  const PLAIN = /\.([cm]?jsx?|html)$/ // JavaScript, also that in a page
  const LIBRARY = /\.min\.js$|(^|\/)(dist|vendor|build)\//
  const IDLE = 5 * 60 * 1000 // it has hundreds of MB, so it ends when nobody asked for so long
  let worker = null
  let ready = null // resolves when the worker has TypeScript
  let known = { dir: '', files: {}, paths: '' } // what the worker has
  let queue = Promise.resolve() // one question at a time
  let idle = null
  let turn = 0 // changes when it is stopped, so that a start from before ends

  const unzip = async function (data) { return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()) }

  // typescript gets TypeScript: { client, wasm }, the text of the module that talks to it, and the program.
  // Keep only the immutable compiler and client across worker restarts, never project data.
  let compiler = null
  async function typescript() {
    if (compiler) return compiler
    const [client, program, tool] = await Promise.all([
      npmFile('typescript', TS_CODE.version, TS_CODE.client).then(unzip).then(function (tar) { return untar(tar, function (name) { return /\.js$/.test(name) }) }),
      npmFile('@typescript/typescript-wasip1-wasm', TS_CODE.version, TS_CODE.wasm).then(unzip).then(function (tar) { return untar(tar, function (name) { return name === 'lib/tsc.wasm' }) }).then(tar => WebAssembly.compile(tar.get('lib/tsc.wasm'))),
      loadEsbuild(),
    ])
    const decoder = new TextDecoder()
    const made = await tool.build({
      stdin: { contents: 'export { API } from "/dist/api/async/api.js"\nexport { instantiateWasm, WasmTransport } from "/dist/wasm/index.js"\nexport { SyntaxKind } from "/dist/ast/index.js"\n', loader: 'js' },
      bundle: true, write: false, format: 'esm', target: 'es2022', logLevel: 'silent',
      plugins: [{ name: 'typescript', setup: function (build) {
        build.onResolve({ filter: /.*/ }, function (args) {
          if (!/^[./]/.test(args.path)) return { path: args.path, external: true } // of Node, for another way to run it
          const path = joinPath(getPath(args.importer), args.path)
          return { path: [path, path + '.js', path + '/index.js'].find(function (name) { return client.has(name) }) || path, namespace: 'typescript' }
        })
        build.onLoad({ filter: /.*/, namespace: 'typescript' }, function (args) {
          return client.has(args.path) ? { contents: decoder.decode(client.get(args.path)), loader: 'js' } : { errors: [{ text: 'typescript has no ' + args.path }] }
        })
      } }],
    })
    compiler = { client: made.outputFiles[0].text, wasm: program }
    return compiler
  }

  function send(message, transfer) {
    return new Promise(function (resolve, reject) {
      worker.onmessage = function (event) { if (event.data.failed) reject(new Error(event.data.failed)); else resolve(event.data) }
      worker.onerror = function (event) {
        event.preventDefault()
        reject(new Error(event.message || 'its worker stopped'))
      }
      worker.postMessage(message, transfer || [])
    })
  }

  function stop() {
    turn++
    clearTimeout(idle)
    if (worker) worker.terminate()
    worker = ready = null
    known = { dir: '', files: {}, paths: '' }
  }

  function start() {
    if (ready) return ready
    const mine = turn
    ready = (async function () {
      const got = await typescript()
      if (mine !== turn) throw new Error('it was stopped')
      const script = Array.from(document.scripts).find(function (s) { return /\/js\/tscode\.js/.test(s.src) })
      worker = new Worker(new URL('js/tscode.worker.js' + (script ? new URL(script.src).search : ''), location.href)) // of the same build
      await send(got)
    })()
    return ready
  }

  // namesOf gives the files that TypeScript reads. A project with TypeScript has its JavaScript left out, as that
  // is often made from it.
  function namesOf(dir) {
    const names = projectFiles(dir).filter(function (name) { return !/(^|\/)node_modules\//.test(name) })
    const typed = names.filter(function (name) { return FILE.test(name) })
    return typed.length > 0 ? typed : names.filter(function (name) { return PLAIN.test(name) && !LIBRARY.test(name) })
  }
  // scriptsOf gives the scripts of a page on the lines where they are, and blanks for all else.
  function scriptsOf(html) {
    const blank = function (text) { return text.replace(/[^\n]/g, ' ') }
    let out = ''
    let at = 0
    for (const m of html.matchAll(/(<script\b[^>]*>)([^]*?)<\/script>/gi)) {
      const type = /\btype\s*=\s*["']?([^"'\s>]*)/i.exec(m[1])
      const start = m.index + m[1].length
      if (type && !/^(module|(text|application)\/javascript)$/i.test(type[1])) continue
      out += blank(html.slice(at, start)) + m[2]
      at = start + m[2].length
    }
    return out + blank(html.slice(at))
  }
  // A page x.html is x.html.js for TypeScript.
  function filesOf(dir) {
    const files = {}
    namesOf(dir).forEach(function (name) {
      const text = easyfs.readTextFile('/' + dir + '/' + name)
      if (name.endsWith('.html')) files[name + '.js'] = scriptsOf(text)
      else files[name] = text
    })
    return files
  }
  const forTypeScript = function (name) { return name && name.endsWith('.html') ? name + '.js' : name }

  // ask finds the things with a name in the TypeScript of the folder dir, and what uses each.
  async function ask(dir, question) {
    await start()
    const files = filesOf(dir)
    const settings = {}
    ;['tsconfig.json', 'tsconfig.app.json', 'jsconfig.json'].forEach(function (name) { if (easyfs.exists('/' + dir + '/' + name)) settings[name] = easyfs.readTextFile('/' + dir + '/' + name) })
    const paths = {}
    aliasesOf(settings).forEach(function (alias) { paths[alias.start + '*'] = ['/p/' + (alias.folder ? alias.folder + '/' : '') + '*'] })
    const names = Object.keys(files)
    const change = { set: {}, all: known.dir !== dir }
    names.forEach(function (name) { if (change.all || known.files[name] !== files[name]) change.set[name] = files[name] })
    change.remove = change.all ? [] : Object.keys(known.files).filter(function (name) { return files[name] === undefined })
    const words = JSON.stringify(paths)
    const same = !change.all && known.paths === words && change.remove.length === 0 && Object.keys(change.set).length === 0
    known = { dir: '', files: {}, paths: '' } // until the worker has them
    question = Object.assign({}, question)
    if (question.file) question.file = forTypeScript(question.file)
    if (question.changed) question.changed = Object.fromEntries(Object.entries(question.changed).map(function ([name, lines]) { return [forTypeScript(name), lines] }))
    const result = await send({ change: same ? null : change, paths: paths, question: question })
    known = { dir: dir, files: files, paths: words }
    return JSON.parse(JSON.stringify(result.answer).replaceAll('.html.js"', '.html"'))
  }

  // answer is ask with a limit: a worker that says nothing would hold up every question after it.
  async function answer(dir, question) {
    clearTimeout(idle)
    let timer = null
    const late = new Promise(function (resolve, reject) {
      timer = setTimeout(function () { reject(new Error('it took more than ' + Math.round(self.limit / 1000) + ' seconds')) }, self.limit)
    })
    try {
      return await Promise.race([ask(dir, question), late])
    } catch (err) {
      stop()
      throw new ApiError('internal', 'TypeScript could not answer: ' + err.message, 'gocoder.projects.where searches the text instead.')
    } finally {
      clearTimeout(timer)
      idle = setTimeout(stop, IDLE)
    }
  }

  const self = {
    limit: 3 * 60 * 1000, // milliseconds for one question, with getting TypeScript
    has: function (dir) { return namesOf(dir).length > 0 },
    plain: function (dir) { return !namesOf(dir).some(function (name) { return FILE.test(name) }) }, // it has only JavaScript
    // question is { name, owner, file }, or { changed: { file: [lines] } } for what those lines touch (reach in the worker).
    uses: function (dir, question) {
      const mine = queue.then(function () { return answer(dir, question) })
      queue = mine.catch(function () {})
      return mine
    },
    stop: stop,
    running: function () { return worker !== null },
  }
  return self
})()
