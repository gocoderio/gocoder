// Checks the types of a TypeScript project, as tsc --noEmit does, for Run and for gocoder.web.check. The
// work is done by js/typecheck.worker.js, with TypeScript 5 or 6 in the version of the project. From 7
// TypeScript is a Go program, which is not used here yet: a project with that gets TYPESCRIPT.

const TYPESCRIPT = { version: '5.9.3', integrity: 'sha512-jl1vZzPDinLr9eUt3J/t7V6FgNEw9QjvBPdysz9KfQDD41fQrC2Y4vKQdiaUpFT4bXlb1RHhLpp8wtm6M5TgSw==' }
const TS_FILE = /\.(tsx?|mts|cts|jsx?|mjs|cjs|json)$/ // what TypeScript reads of a project

// tsProjectOf gives the folder of the TypeScript project that the file path is in: the nearest one with
// a tsconfig.json, package.json or index.html. It is '' when there is none, or for another kind of file.
function tsProjectOf(path) {
  if (!/\.(tsx?|mts|cts|jsx?|mjs|css|html)$/.test(path)) return ''
  for (let dir = getPath(trimSlashes(path)); dir.startsWith('home/src/'); dir = getPath(dir)) {
    if (['tsconfig.json', 'package.json', 'index.html'].some(function (name) { return easyfs.exists('/' + dir + '/' + name) })) return dir
  }
  return ''
}

// projectTexts gives the texts of the files of the folder dir whose names match.
function projectTexts(dir, match) {
  const files = {}
  projectFiles(dir).forEach(function (name) {
    if (!/(^|\/)(node_modules|dist)\//.test(name) && match.test(name)) files[name] = easyfs.readTextFile('/' + dir + '/' + name)
  })
  return files
}

const typeCheck = (function () {
  let worker = null
  let known = { dir: '', files: {} } // what the worker has
  let queue = Promise.resolve()
  const choices = new Map() // the version of TypeScript for a range

  // typescriptFor gives the version of TypeScript to use: { version, integrity, note }.
  async function typescriptFor(files) {
    const store = npmStore(files)
    const at = store.places.get('node_modules/typescript')
    if (!at || at.problem || at.name !== 'typescript') return TYPESCRIPT
    let is = at
    if (!at.version) {
      if (versionFits(TYPESCRIPT.version, at.range)) return TYPESCRIPT
      if (!choices.has(at.range)) choices.set(at.range, await npmChoice('typescript', at.range))
      is = choices.get(at.range)
    }
    const major = versionParts(is.version).numbers[0]
    if (major === 5 || major === 6) return { version: is.version, integrity: is.integrity }
    return Object.assign({ note: 'the project has TypeScript ' + is.version + ', which GoCoder cannot run yet: the types were checked with ' + TYPESCRIPT.version }, TYPESCRIPT)
  }

  function ask(message, onNote) {
    return new Promise(function (resolve, reject) {
      if (!worker) {
        const script = Array.from(document.scripts).find(function (s) { return /\/js\/tscheck\.js/.test(s.src) })
        worker = new Worker(new URL('js/typecheck.worker.js' + (script ? new URL(script.src).search : ''), location.href)) // of the same build
      }
      const end = function (done) { return function (value) { worker.onmessage = worker.onerror = null; done(value) } }
      worker.onmessage = function (event) {
        if (event.data.getting) return onNote && onNote('Getting types: ' + event.data.getting.join(', ') + ' …')
        if (event.data.failed) end(reject)(new ApiError(event.data.failed.kind, event.data.failed.message))
        else end(resolve)(event.data.result)
      }
      worker.onerror = function (event) {
        event.preventDefault()
        worker.terminate()
        worker = null
        known = { dir: '', files: {} }
        reject(new ApiError('internal', 'the type checker stopped: ' + (event.message || 'it could not be loaded')))
      }
      worker.postMessage(message)
    })
  }

  // checkFolder checks the project in the folder dir. onNote(text) gets what it is doing.
  function checkFolder(dir, onNote) {
    const turn = queue.then(async function () {
      const began = performance.now()
      const files = projectTexts(dir, TS_FILE)
      if (!Object.keys(files).some(function (name) { return /\.(tsx?|mts|cts)$/.test(name) })) throw new ApiError('missing', 'there are no TypeScript files')
      const all = known.dir !== dir
      const before = all ? {} : known.files
      const changed = {}
      for (const name in files) if (files[name] !== before[name]) changed[name] = files[name]
      for (const name in before) if (files[name] === undefined) changed[name] = null
      const typescript = await typescriptFor(files)
      known = { dir: '', files: {} } // until it has answered
      const result = await ask({ all: all, files: changed, typescript: typescript }, onNote)
      known = { dir: dir, files: files }
      const count = result.errors.length
      return {
        ok: count === 0,
        error: count === 0 ? null : { kind: 'types', message: problemText(result.errors[0]) + (count > 1 ? ' (and ' + (count - 1) + ' more)' : '') },
        errors: result.errors, checked: result.checked, typescript: typescript.version,
        warnings: result.problems.concat(typescript.note || []), timing: { total: Math.round(performance.now() - began) },
      }
    })
    queue = turn.catch(function () {})
    return turn
  }

  // check is gocoder.web.check. files and edits change the project first.
  async function check(options) {
    if (!options || typeof options !== 'object') throw new TypeError('gocoder.web.check: give { project: name }')
    checkOptions('gocoder.web.check', options, ['project', 'files', 'edits'])
    const changed = await changeProject(options)
    if (changed) return changed
    fileStore.saveEditor()
    return checkFolder(ownProject(options.project))
  }

  // report checks the project in dir and writes what is wrong with line, which outputLines made.
  async function report(dir, line) {
    const status = document.querySelector('#status')
    const before = status.textContent
    const say = function (text) { if (line.current()) status.textContent = (before ? before + ' · ' : '') + text }
    say('Checking the types …')
    try {
      const result = await checkFolder(dir, say)
      result.warnings.forEach(function (text) { line(text, '#8a6100') })
      result.errors.slice(0, 100).forEach(function (e) { line((e.file ? e.file + ':' + e.line + ':' + e.column + ': ' : '') + e.code + ': ' + e.message, '#b00020') })
      if (result.errors.length > 100) line('and ' + (result.errors.length - 100) + ' more type errors', '#b00020')
      say(result.ok ? 'types ok' : result.errors.length + (result.errors.length === 1 ? ' type error' : ' type errors'))
    } catch (err) {
      line('The types could not be checked: ' + err.message, '#8a6100')
      say('types not checked')
    }
  }

  // run is what Run does for a project without a page.
  async function run(dir) {
    const line = outputLines(dir)
    document.querySelector('#status').textContent = ''
    await report(dir, line)
    if (line.current() && document.querySelector('#output').textContent === '') line('No type errors. There is no index.html, so there is no page to show.')
  }

  return { check: check, folder: checkFolder, report: report, run: run }
})()

// outputLines empties the output box, and returns a function that adds a line to it: line(text, color).
// Names of files in the folder dir are links. Once something else uses the box, it adds nothing, and
// line.current() is false.
let outputTurn = 0
function outputLines(dir) {
  const output = document.querySelector('#output')
  const turn = ++outputTurn
  output.textContent = ''
  const line = function (text, color) {
    if (!line.current()) return
    const div = document.createElement('div')
    div.className = 'tsLine'
    div.style.cssText = 'flex-basis: 100%; white-space: pre-wrap'
    if (color) div.style.color = color
    div.textContent = text
    div.innerHTML = linkSources(div.innerHTML, dir)
    followOutput(function () { output.appendChild(div) })
  }
  line.current = function () { return turn === outputTurn }
  return line
}

// changeProject writes the options files and edits of a call into its project. It resolves to the
// result of what failed, or to null.
async function changeProject(options) {
  for (const change of ['files', 'edits']) {
    if (options[change] === undefined) continue
    const changed = await gocoder.projects[change === 'files' ? 'write' : 'edit'](options.project, options[change])
    if (!changed.ok) return changed
  }
  return null
}
