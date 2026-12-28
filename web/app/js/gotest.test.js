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
