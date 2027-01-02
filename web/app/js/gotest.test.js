// Tests of web/app/js/gotest.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

test('buildTagsHold is for js/wasm with gc', function (t) {
  t.ok(buildTagsHold('js && wasm', 'go1.26'))
  t.ok(!buildTagsHold('!js', 'go1.26'))
  t.ok(buildTagsHold('linux || (js && !windows)', 'go1.26'))
  t.ok(buildTagsHold('go1.21', 'go1.26'))
  t.ok(!buildTagsHold('go1.27', 'go1.26'))
  t.ok(!buildTagsHold('cgo', 'go1.26'))
})

test('fileHolds goes by names, both forms of build lines, and cgo', function (t) {
  t.ok(fileHolds('a.go', 'package a\n', 'go1.26'))
  t.ok(!fileHolds('a_linux.go', 'package a\n', 'go1.26'))
  t.ok(fileHolds('a_js.go', 'package a\n', 'go1.26'))
  t.ok(!fileHolds('a_windows_amd64.go', 'package a\n', 'go1.26'))
  t.ok(fileHolds('a_js_wasm_test.go', 'package a\n', 'go1.26'))
  t.ok(fileHolds('nodes_net.go', 'package a\n', 'go1.26'), 'net is not a system')
  t.ok(!fileHolds('_a.go', 'package a\n', 'go1.26'))
  t.ok(!fileHolds('a.go', '// Copyright\n\n//go:build !js\n\npackage a\n', 'go1.26'))
  t.ok(!fileHolds('a.go', '// Copyright\n\n// +build !js\n\npackage a\n', 'go1.26'))
  t.ok(fileHolds('a.go', '// +build linux js,wasm\n\npackage a\n', 'go1.26'))
  t.ok(!fileHolds('a.go', 'package a\n\n// #include <stdio.h>\nimport "C"\n', 'go1.26'))
})

test('goImports reads both forms, and leaves out comments', function (t) {
  t.deepEqual(goImports('package a\n\nimport "fmt"\nimport s "strings"\nimport (\n\t"os" // files\n\tx "example.com/x"\n\t// "not"\n)\n'),
    ['os', 'example.com/x', 'fmt', 'strings'])
})

test('compiled discovery ignores quoted examples, methods and unexported suffixes', function (t) {
  const source = [
    '// func TestLine(t *testing.T) {}', '/* func TestBlock(t *testing.T) {} */',
    'var example = "func TestString(t *testing.T) {}"',
    'var raw = \x60', 'func TestRaw(t *testing.T) {}', '\x60',
    'func (x S) TestMethod(t *testing.T) {}', 'func Testhelper() {}',
    'func TestMain(m *testing.M){}', 'func FuzzPrice(f *testing.F){}',
    'func TestQuote(t *testing.T){}', 'func\tTestBounds(\n t *testing.T,\n) {}',
  ].join('\n')
  t.deepEqual(compiledDeclarations({source}), {tests: ['TestQuote', 'TestBounds'], fuzz: ['FuzzPrice'], main: true})
})

test('compiled Go runs compact billing tests and cannot pass an empty selection', async function (t) {
  const name = 'jstest-quote-' + Date.now().toString(36)
  t.after(function () { return gocoder.projects.remove(name) })
  await gocoder.projects.write(name, {
    'go.mod': 'module example.com/quote\n\ngo 1.22\n',
    'quote.go': 'package quote\nfunc Total(n int) int { return 1600*n }\n',
    'quote_test.go': 'package quote\nimport "testing"\nimport "fmt"\nfunc TestMain(m *testing.M){fmt.Print("start");m.Run()}\nfunc TestQuote(t *testing.T){fmt.Print("hello");if Total(8)!=12800 {t.Fatal("price")}}\nfunc TestBounds(t *testing.T){if Total(0)!=0 {t.Fatal("bounds")}}\nfunc TestSkip(t *testing.T) { t.Skip() }\n',
    'external_test.go': 'package quote_test\nimport tt "testing"\nfunc\tTestExternal(\n t *tt.T,\n){t.Fatal("expected failure")}\n',
  })
  const run = args => gocoder.test(undefined, {project: name, compiled: true, args})
  const mixed = await run('')
  t.ok(!mixed.ok, 'a failing external test must fail the whole package')
  t.deepEqual(mixed.tests.map(x => [x.name, x.result]).sort(), [
    ['TestBounds', 'pass'], ['TestExternal', 'fail'], ['TestQuote', 'pass'], ['TestSkip', 'skip'],
  ])
  const selected = await run('-run ^TestQuote$')
  t.ok(selected.ok, JSON.stringify(selected.error))
  t.match(selected.stdout, /hello/)
  t.deepEqual(selected.tests.map(x => x.name), ['TestQuote'])
  const empty = await run('-run ^TestAbsent$')
  t.ok(!empty.ok && empty.exitCode !== 0)
  t.equal(empty.error.kind, 'test')
  t.deepEqual(empty.tests, [])
  t.match(empty.error.message, /No compiled tests ran.*TestAbsent/)
  await gocoder.projects.write(name, {
    'quote_test.go': 'package quote\nimport "testing"\nfunc BenchmarkTotal(b *testing.B){}\n',
    'external_test.go': 'package quote_test\nfunc ExampleTotal(){}\n',
  })
  const missing = await run('')
  t.ok(!missing.ok)
  t.equal(missing.error.kind, 'missing')
  t.match(missing.error.message, /Benchmarks and examples/)
  await gocoder.projects.write(name, {
    'quote_test.go': 'package quote\nimport "testing"\nfunc TestMain(m *testing.M){}\n',
  })
  const idle = await run('')
  t.ok(!idle.ok)
  t.equal(idle.error.kind, 'test')
  t.match(idle.error.message, /TestMain/)
  t.ok(!/^PASS$/m.test(empty.stdout))
})

test('when yaegi cannot load the tests of the Test button, Go compiles them', async function (t) {
  const name = 'jstest-ya-' + Date.now().toString(36)
  t.after(function () { return gocoder.projects.remove(name) })
  await gocoder.projects.write(name, {
    'go.mod': 'module example.com/ya\n\ngo 1.22\n',
    'a.go': 'package a\n\nfunc Two() int { return 2 }\n',
    'a_test.go': 'package a\n\nimport "testing"\n\nfunc TestTwo(t *testing.T) {\n\tif Two() != 2 {\n\t\tt.Fatal("not two")\n\t}\n}\n',
  })
  const dir = 'home/src/projects/' + name
  const stderr = 'Program compile error=[1 problem(s) found at load time: the code below cannot run in the VM\n ' + dir + '/a_test.go:3:1: unsupported: a test]'
  const result = await compiledAfterYaegi(dir, stderr)
  t.ok(result && result.ok && result.compiled, 'compiled and passed: ' + JSON.stringify(result && result.error))
  const output = document.querySelector('#output').textContent
  t.match(output, /--- PASS: TestTwo/)
  t.match(output, /Go compiled them/)
  t.match(document.querySelector('.testSummary').textContent, /1 passed/)
  // Replay the real completed result to exercise the late-output race without recompiling.
  t.stub(window, 'compiledTest', async () => result)
  const late = compiledAfterYaegi(dir, stderr)
  outputLines(dir)('of a newer run')
  t.ok((await late).ok)
  t.equal(document.querySelector('#output').textContent, 'of a newer run', 'what uses the box since then stays')
  t.equal(await compiledAfterYaegi(dir, 'Program runtime error=[exit status 1]'), null, 'nothing for other errors')
})
