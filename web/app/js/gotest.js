// Compiled tests: gocoder.test with { project, compiled: true } runs the tests of a project as go test
// does, compiled by Go's own compiler (wasm/gobuild.js), in place of the yaegi interpreter that runs
// them otherwise. Without compiled, tests that yaegi cannot load are run compiled instead, when they
// can be. For now a project's package may import only the standard library: GoCoder has that
// compiled already, in the same files as the compiler.

const GOOS_LIST = 'aix android darwin dragonfly freebsd hurd illumos ios js linux nacl netbsd openbsd plan9 solaris wasip1 windows zos'.split(' ')
const GOARCH_LIST = '386 amd64 amd64p32 arm armbe arm64 arm64be loong64 mips mipsle mips64 mips64le mips64p32 mips64p32le ppc ppc64 ppc64le riscv riscv64 s390 s390x sparc sparc64 wasm'.split(' ')

// buildTagsHold tells whether a //go:build expression holds for js/wasm, with Go's gc compiler.
function buildTagsHold(expr, goVersion) {
  const minor = Number((/^go1\.(\d+)/.exec(goVersion) || [0, 26])[1])
  const holds = function (tag) {
    if (tag === 'js' || tag === 'wasm' || tag === 'gc') return true
    const m = /^go1\.(\d+)$/.exec(tag)
    return Boolean(m) && Number(m[1]) <= minor
  }
  const tokens = expr.match(/\(|\)|!|&&|\|\||[\w.]+/g) || []
  let at = 0
  const or = function () {
    let value = and()
    while (tokens[at] === '||') { at++; value = and() || value }
    return value
  }
  const and = function () {
    let value = not()
    while (tokens[at] === '&&') { at++; value = not() && value }
    return value
  }
  const not = function () {
    const token = tokens[at++]
    if (token === '!') return !not()
    if (token === '(') {
      const value = or()
      at++ // )
      return value
    }
    return holds(token)
  }
  return or()
}

// fileHolds tells whether go build takes a file for js/wasm: by its name, such as x_linux.go, and by
// its //go:build line. Files that import "C" need cgo, which a browser does not have.
function fileHolds(name, text, goVersion) {
  if (/^[_.]/.test(name)) return false
  const parts = name.replace(/(_test)?\.go$/, '').split('_').slice(1)
  const last = parts[parts.length - 1]
  const before = parts[parts.length - 2]
  if (GOARCH_LIST.includes(last)) {
    if (last !== 'wasm') return false
    if (GOOS_LIST.includes(before) && before !== 'js') return false
  } else if (GOOS_LIST.includes(last) && last !== 'js') {
    return false
  }
  const head = text.slice(0, Math.max(0, text.search(/^package\s/m)))
  const constraint = /^\/\/go:build\s+(.+)$/m.exec(head)
  if (constraint && !buildTagsHold(constraint[1], goVersion)) return false
  // The old form, // +build a,b c: a space is or, a comma and, and each line must hold.
  if (!constraint) {
    for (const m of head.matchAll(/^\/\/ \+build\s+(.+)$/gm)) {
      const expr = m[1].trim().split(/\s+/).map(function (option) { return '(' + option.split(',').join(' && ') + ')' }).join(' || ')
      if (!buildTagsHold(expr, goVersion)) return false
    }
  }
  return !goImports(text).includes('C')
}

// goImports gives the packages that a Go file imports.
function goImports(text) {
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  const out = []
  for (const m of code.matchAll(/^import\s*\(([\s\S]*?)^\)/gm)) for (const q of m[1].matchAll(/"([^"]+)"/g)) out.push(q[1])
  for (const m of code.matchAll(/^import\s+(?:[\w.]+\s+)?"([^"]+)"/gm)) out.push(m[1])
  return out
}

function goPackageName(text) {
  const m = /^package\s+(\w+)/m.exec(text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, ''))
  return m ? m[1] : null
}

// Find declarations, not examples inside comments or literals. Only a free
// function has a name directly after func. Let Go type-check the references
// in the generated test table instead of assuming gofmt spacing or import names.
function compiledDeclarations(files) {
  const tests = [], fuzz = []
  let main = false
  for (const source of Object.values(files)) {
    const code = source.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|\x60[^\x60]*\x60|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, ' ')
    for (const match of code.matchAll(/(?<![\p{L}\p{Nd}_])func\s+((?:Test|Fuzz)(?!\p{Ll})[\p{L}\p{Nd}_]*)\s*\(([^)]*)\)/gu)) {
      const [, name, params] = match
      if (name === 'TestMain' && /\*\s*(?:[\p{L}\p{Nd}_]+\s*\.\s*)?M\s*,?\s*$/u.test(params)) main = true
      else if (name.startsWith('Fuzz')) fuzz.push(name)
      else tests.push(name)
    }
  }
  return { tests, fuzz, main }
}

let compiledPackages = null // the packages that the compiler has compiled already, from /self/build.json

async function compiledStd() {
  if (!compiledPackages) {
    const config = await (await fetch('/self/build.json', { cache: 'no-cache' })).json()
    compiledPackages = { config: config, all: new Set(), goVersion: config.goVersion, lang: config.lang }
    config.parts.forEach(function (part) { Object.keys(part.packages).forEach(function (path) { compiledPackages.all.add(path) }) })
  }
  return compiledPackages
}

// compileGo has wasm/gobuild.js compile packages and link the last into a program.
function compileGo(packages) {
  const worker = new Worker(new URL('wasm/gobuild.js', location.href))
  return new Promise(function (resolve, reject) {
    worker.onmessage = function (event) {
      if (event.data.progress) return
      if (event.data.failed) reject(new ApiError('internal', event.data.failed, 'It can be too little memory. Close other tabs, and try again.'))
      else resolve(event.data)
    }
    worker.onerror = function (event) { reject(new Error(event.message || 'the worker wasm/gobuild.js did not start')) }
    worker.postMessage({ packages: packages, config: compiledPackages && compiledPackages.config })
  }).finally(function () { worker.terminate() })
}

// compiledTest runs the tests of a project, or of options.folder in it, compiled as go test compiles
// them, and resolves to a result like that of gocoder.test, with compiled: true and tests.
async function compiledTest(name, options) {
  options = options || {}
  const began = performance.now()
  const timing = {}
  const dir = ownProject(name)
  const folder = options.folder ? trimSlashes(options.folder) : ''
  const where = '/' + dir + (folder ? '/' + folder : '')
  fileStore.saveEditor()
  const std = await compiledStd()
  let module = name
  let lang = std.lang
  if (easyfs.exists('/' + dir + '/go.mod')) {
    const mod = easyfs.readTextFile('/' + dir + '/go.mod')
    const m = /^module\s+(\S+)/m.exec(mod)
    if (m) module = m[1].replace(/^"|"$/g, '')
    const v = /^go\s+(1\.\d+)/m.exec(mod)
    if (v && Number(v[1].split('.')[1]) <= Number(std.lang.split('.')[1])) lang = 'go' + v[1]
  }
  const importPath = module + (folder ? '/' + folder : '')
  const lib = {}
  const inTests = {}
  const exTests = {}
  let pkg = null
  for (const file of easyfs.readdir(where)) {
    if (!file.endsWith('.go') || easyfs.stat(where + '/' + file).isDirectory) continue
    const text = easyfs.readTextFile(where + '/' + file)
    if (!fileHolds(file, text, std.goVersion)) continue
    const own = goPackageName(text)
    if (!file.endsWith('_test.go')) {
      lib[file] = text
      pkg = pkg || own
    } else if (own && own.endsWith('_test') && own !== 'main_test') {
      exTests[file] = text
    } else {
      inTests[file] = text
      pkg = pkg || own
    }
  }
  if (Object.keys(inTests).length + Object.keys(exTests).length === 0) {
    throw new ApiError('missing', 'there are no tests in ' + (folder ? name + '/' + folder : name), 'Tests are in files name_test.go.')
  }
  pkg = pkg || goPackageName(Object.values(exTests)[0]).replace(/_test$/, '')
  const all = Object.assign({}, lib, inTests, exTests)
  const outside = new Set()
  const embeds = []
  for (const [file, text] of Object.entries(all)) {
    for (const path of goImports(text)) if (!std.all.has(path) && path !== importPath && path !== 'unsafe') outside.add(path) // unsafe is in the compiler
    if (/^\/\/go:embed\s/m.test(text)) embeds.push(file)
  }
  if (outside.size) {
    throw new ApiError('unsupported', 'compiled tests take only the standard library for now, and ' + (folder ? name + '/' + folder : name) + ' imports ' + Array.from(outside).sort().join(', '),
      'Without compiled, yaegi runs the tests.')
  }
  if (embeds.length) throw new ApiError('unsupported', 'compiled tests do not take //go:embed yet, which ' + embeds.join(', ') + ' have', 'Without compiled, yaegi runs the tests.')
  const { tests: inNames, fuzz: inFuzz, main: mainIn } = compiledDeclarations(inTests)
  const { tests: exNames, fuzz: exFuzz, main: mainEx } = compiledDeclarations(exTests)
  const usesIn = inNames.length + inFuzz.length > 0 || mainIn
  const usesEx = exNames.length + exFuzz.length > 0 || mainEx
  const hasEx = Object.keys(exTests).length > 0
  const list = function (names, from, type) { return names.map(function (n) { return '\t\t{Name: "' + n + '", ' + (type === 'fuzz' ? 'Fn' : 'F') + ': ' + from + '.' + n + '},\n' }).join('') }
  const args = ['"' + pkg + '.test"', '"-test.v"']
  // -run as options.run, or in options.args as for go test, such as "-run TestParse".
  const runFlag = options.run || (/-(?:test\.)?run[= ](\S+)/.exec(String(options.args || '')) || [])[1]
  if (runFlag) args.push(JSON.stringify('-test.run=' + String(runFlag)))
  const testMain = [
    '// The main of go test, for this package: GoCoder makes it (web/app/js/gotest.js).',
    'package main', '',
    'import (', '\t"errors"', '\t"fmt"', '\t"io"', '\t"os"', '\t"reflect"', '\t"regexp"', '\t"testing"', '\t"time"', '',
    '\t' + (usesIn ? '_test' : '_') + ' ' + JSON.stringify(importPath),
    hasEx ? '\t' + (usesEx ? '_xtest' : '_') + ' ' + JSON.stringify(importPath + '_test') : '',
    ')', '',
    'var tests = []testing.InternalTest{', list(inNames, '_test') + list(exNames, '_xtest') + '}', '',
    'var fuzzTargets = []testing.InternalFuzzTarget{', list(inFuzz, '_test', 'fuzz') + list(exFuzz, '_xtest', 'fuzz') + '}', '',
    'func main() {',
    '\tos.Args = []string{' + args.join(', ') + '}',
    '\tm := testing.MainStart(testDeps{}, tests, nil, fuzzTargets, nil)',
    mainIn || mainEx ? '\t' + (mainIn ? '_test' : '_xtest') + '.TestMain(m)\n\tos.Exit(int(reflect.ValueOf(m).Elem().FieldByName("exitCode").Int()))' : '\tos.Exit(m.Run())',
    '}', '',
    '// testDeps is what package testing needs from go test.',
    'type testDeps struct{}', '',
    'func (testDeps) ImportPath() string                        { return ' + JSON.stringify(importPath) + ' }',
    'func (testDeps) ModulePath() string                        { return ' + JSON.stringify(module) + ' }',
    'func (testDeps) MatchString(pat, str string) (bool, error) { return regexp.MatchString(pat, str) }',
    'func (testDeps) SetPanicOnExit0(bool)                      {}',
    'func (testDeps) StartCPUProfile(io.Writer) error           { return errNoProfile }',
    'func (testDeps) StopCPUProfile()                           {}',
    'func (testDeps) StartTestLog(io.Writer)                    {}',
    'func (testDeps) StopTestLog() error                        { return nil }',
    'func (testDeps) WriteProfileTo(string, io.Writer, int) error { return errNoProfile }',
    'func (testDeps) ResetCoverage()                            {}',
    'func (testDeps) SnapshotCoverage()                         {}',
    'func (testDeps) InitRuntimeCoverage() (string, func(string, string) (string, error), func() float64) {',
    '\treturn "", nil, nil',
    '}',
    'func (testDeps) CoordinateFuzzing(time.Duration, int64, time.Duration, int64, int, []corpusEntry, []reflect.Type, string, string) error {',
    '\treturn errNoFuzzing',
    '}',
    'func (testDeps) RunFuzzWorker(func(corpusEntry) error) error              { return errNoFuzzing }',
    'func (testDeps) ReadCorpus(string, []reflect.Type) ([]corpusEntry, error) { return nil, nil }',
    'func (testDeps) CheckCorpus(values []any, types []reflect.Type) error {',
    '\tif len(values) != len(types) {',
    '\t\treturn fmt.Errorf("wrong number of values in corpus entry: %d, want %d", len(values), len(types))',
    '\t}',
    '\tfor i, value := range values {',
    '\t\tif reflect.TypeOf(value) != types[i] {',
    '\t\t\treturn fmt.Errorf("mismatched types in corpus entry: %T, want %v", value, types[i])',
    '\t\t}',
    '\t}',
    '\treturn nil',
    '}', '',
    'type corpusEntry = struct {',
    '\tParent     string',
    '\tPath       string',
    '\tData       []byte',
    '\tValues     []any',
    '\tGeneration int',
    '\tIsSeed     bool',
    '}', '',
    'var (',
    '\terrNoProfile = errors.New("profiles do not work in GoCoder")',
    '\terrNoFuzzing = errors.New("the flag -fuzz does not work in GoCoder")',
    ')', '',
  ].join('\n')
  const packages = [{ path: importPath, name: pkg, files: Object.assign({}, lib, inTests), lang: lang }]
  if (hasEx) packages.push({ path: importPath + '_test', name: pkg + '_test', files: exTests, lang: lang })
  packages.push({ path: 'main', name: 'main', files: { '_testmain.go': testMain } })
  let lap = performance.now()
  const made = await compileGo(packages)
  timing.compile = Math.round(performance.now() - lap)
  const steps = made.steps
  if (!made.wasm) {
    // Errors name files as p0/file.go, by the package's place in the list: here as the project has them.
    const text = made.errors.replace(/(^|\s)(?:\/src\/|\.\/)?p\d+\//g, '$1' + (folder ? folder + '/' : '')).trim()
    const byName = {}
    for (const [file, t] of Object.entries(all)) byName[(folder ? folder + '/' : '') + file] = t
    return { ok: false, running: false, compiled: true, stdout: '', stderr: text, exitCode: 2,
      error: { kind: 'compile', message: text.split('\n')[0], errors: goErrors(text, byName) }, steps: steps, timing: timing }
  }
  // The tests run in a worker with the files of the project, in the folder of the package, as go test
  // runs them, so that they find testdata.
  const files = {}
  for (const path of filesIn('/' + dir)) files[path] = easyfs.readFile(path)
  lap = performance.now()
  const output = await runTestWorker(made.wasm, all, options.timeout || 120000, { files: files, cwd: where })
  timing.run = Math.round(performance.now() - lap)
  timing.total = Math.round(performance.now() - began)
  const results = Array.from(output.text.matchAll(/--- (PASS|FAIL|SKIP): (\S+) \((\d+\.\d+)s\)$/gm), function (m) {
    return { name: m[2], result: m[1].toLowerCase(), ms: Math.round(Number(m[3]) * 1000) }
  })
  const failed = results.filter(function (t) { return t.result === 'fail' }).map(function (t) { return t.name })
  // Go exits successfully even when no tests matched. Do not report that as a pass.
  // TestMain and tests can print without a newline before Go's verbose markers.
  const ran = /=== RUN   \S/.test(output.text)
  if (output.exit === 0 && !output.error && (!ran || results.length === 0)) {
    const missing = !usesIn && !usesEx && !runFlag
    const message = missing ? 'No compiled tests found. Benchmarks and examples are not run.'
      : runFlag ? 'No compiled tests ran with -run ' + runFlag : 'No compiled tests ran. Check the test declarations and TestMain.'
    return { ok: false, running: false, compiled: true, tests: [], steps, timing, exitCode: 1,
      stdout: output.text.replace(/^PASS\s*$/gm, '').trimEnd() + '\nFAIL: ' + message + '\n', stderr: message,
      error: { kind: missing ? 'missing' : 'test', message } }
  }
  const ok = output.exit === 0 && !output.error && failed.length === 0
  const result = { ok: ok, running: false, compiled: true, error: null, stdout: output.text, stderr: '', exitCode: output.exit === null ? 2 : output.exit,
    tests: results, steps: steps, timing: timing }
  if (!ok) result.error = output.error ? { kind: 'timeout', message: output.error } : { kind: 'test', message: failed.length ? 'failed: ' + failed.join(', ') : 'exit status ' + output.exit }
  return result
}

// testProject is gocoder.test for a project's tests, with the option compiled: true, compiled by Go;
// false, interpreted by yaegi only; or neither: by yaegi, and compiled when yaegi cannot load some of
// the test files. run is gocoder.test without this file, which takes the same arguments.
function testProject(run, files, options) {
  const onlyOptions = files && typeof files === 'object' && ('project' in files || 'files' in files) && !Object.keys(files).some(function (f) { return f.endsWith('.go') })
  const all = Object.assign({}, options || {}, onlyOptions ? files : {})
  const compiled = all.compiled
  if (compiled === undefined || compiled === false) {
    if (onlyOptions) files = Object.assign({}, files)
    else options = Object.assign({}, options)
    delete (onlyOptions ? files : options).compiled
    const yaegi = run(files, options)
    if (compiled === false || all.project === undefined) return yaegi
    return yaegi.then(async function (result) {
      if (!result || result.running || !result.skipped || result.skipped.length === 0) return result
      const instead = await apiCall(compiledTest)(all.project, all)
      if (!instead.ok && instead.error && ['unsupported', 'internal'].includes(instead.error.kind)) return result
      return Object.assign(instead, { yaegiSkipped: result.skipped,
        hint: 'yaegi could not load ' + result.skipped.map(function (s) { return s.file }).join(', ') + ', so Go compiled the tests in place of yaegi, as go test does: all of them ran.' })
    })
  }
  if (compiled !== true) return Promise.reject(new TypeError('gocoder.test: compiled is true or false'))
  return apiCall(async function () {
    if (all.project === undefined) throw new TypeError('gocoder.test: compiled is for the tests of a project, such as { project: "uuid", compiled: true }')
    const given = onlyOptions ? (typeof files.files === 'object' ? files.files : null) : files
    if (given && Object.keys(given).length) {
      const written = await gocoder.projects.write(all.project, given)
      if (!written.ok) return written
    }
    return compiledTest(all.project, all)
  })()
}

// compiledAfterYaegi runs the tests of the Test button compiled by Go when yaegi could not load some
// of the test files (stderr says so), and shows them in the output box as the Test button does. It
// resolves to the result of the compiled tests, or null when there is nothing to do.
async function compiledAfterYaegi(pathName, stderr) {
  const dir = trimSlashes(pathName || '')
  const m = new RegExp('^' + PROJECTS + '/([^/]+)(?:/(.+))?$').exec(dir)
  if (!m || !/problem\(s\) found at load time/.test(stderr) || !/_test\.go:\d+/.test(stderr)) return null
  const output = document.querySelector('#output')
  const say = function (text) {
    const note = document.createElement('div')
    note.className = 'compiledNote' // above the summary of the tests, not one
    note.style.cssText = 'flex-basis: 100%; margin: 0 0 6px; color: #555; font: 13px system-ui, sans-serif'
    note.textContent = text
    output.prepend(note)
    return note
  }
  const turn = outputTurn
  const waiting = say('yaegi could not load some of the tests, so Go compiles them, as go test does …')
  const result = await apiCall(compiledTest)(m[1], { folder: m[2] })
  if (!result.ok && result.error && ['unsupported', 'internal', 'missing'].includes(result.error.kind)) {
    waiting.textContent = 'yaegi could not load some of the tests, and Go cannot run them here either: ' + result.error.message
    return result
  }
  projectBar.ran(dir, 'test', result.stdout || '', result.ok ? '' : 'Program runtime error=[' + (result.error ? result.error.message : 'failed') + ']')
  if (turn !== outputTurn) return result // something else has the output box now
  const escape = function (s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }
  output.innerHTML = "<span style='flex-basis:100%'>" + linkSources(escape(result.stdout || result.stderr || ''), dir) + '</span>'
  showTests(dir, result.stdout || '')
  say('yaegi could not load some of the tests, so Go compiled them, as go test does' + (result.timing && result.timing.total ? ', in ' + (result.timing.total / 1000).toFixed(1) + ' s' : '') + '.')
  return result
}
