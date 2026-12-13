// Tests of web/app/js/projectbar.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

test('parseTests reads go test -v, where the logs come first', function (t) {
  const got = parseTests('=== RUN   TestA\n    a_test.go:6: got 1, want 2\n--- FAIL: TestA (0.00s)\n=== RUN   TestB\n--- PASS: TestB (0.00s)\n=== RUN   TestC\n    c_test.go:9: not here\n--- SKIP: TestC (0.00s)\nFAIL\n')
  t.deepEqual(got.failed, [{ name: 'TestA', notes: ['a_test.go:6: got 1, want 2'] }])
  t.deepEqual(got.passed, [{ name: 'TestB', notes: [] }])
  t.deepEqual(got.skipped, [{ name: 'TestC', notes: ['c_test.go:9: not here'] }])
})

test('parseTests reads the logs after a test too, and subtests', function (t) {
  const got = parseTests('--- FAIL: TestD (0.00s)\n    --- FAIL: TestD/one (0.00s)\n        d_test.go:3: after\nFAIL\n')
  t.deepEqual(got.failed.map(function (x) { return x.name + ' ' + x.notes.join('|') }), ['TestD ', 'TestD/one d_test.go:3: after'])
})

test('parseTests is null without tests', function (t) {
  t.equal(parseTests('hello\n'), null)
})

test('linkSources leaves a file that is not there as it is', function (t) {
  t.equal(linkSources('nothere_xyz.go:12: bad', 'home/src/projects/none'), 'nothere_xyz.go:12: bad')
})

test('linkSources links a file that is there', function (t) {
  easyfs.writeFile('/tmp/jstest_a_test.go', 'package a\n')
  try {
    const html = linkSources('    jstest_a_test.go:3:5: oops', 'tmp')
    t.match(html, /<a href="#" class="srcLink" data-file="tmp\/jstest_a_test.go" data-line="3">jstest_a_test.go:3:5<\/a>: oops/)
  } finally {
    easyfs.remove('/tmp/jstest_a_test.go')
  }
})
