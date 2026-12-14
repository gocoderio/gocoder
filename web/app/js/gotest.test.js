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
