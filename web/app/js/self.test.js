// Tests of web/app/js/self.js and github.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

test('self.try requireOk preserves failed values and requires explicit success', function (t) {
  const failed = { ok: false, reason: 'sentinel' }
  for (const value of [failed, {}, null, undefined, true, { ok: 1 }, { ok: 'true' }, []]) {
    const result = selfCheckResult(value, true)
    t.equal(result.ok, false)
    t.equal(result.error.kind, 'check')
    t.deepEqual(result.value, value === undefined ? null : value)
  }
  t.deepEqual(selfCheckResult({ ok: true }, true), { ok: true, value: { ok: true } })
  t.deepEqual(selfCheckResult(failed), { ok: true, value: failed })
  t.deepEqual(selfCheckResult(undefined, false), { ok: true, value: null })
})

test('selfFileMatcher takes the files that scripts/selfbuild.go takes', async function (t) {
  const config = await (await fetch('/self/build.json')).json()
  const source = await (await fetch('/self/source.json')).json()
  const wanted = selfFileMatcher(config)
  t.deepEqual(Object.keys(source).filter(function (name) { return !wanted(name) }), [])
  t.ok(wanted('web/app/js/new.js'))
  t.ok(wanted('new.go'))
  t.ok(wanted('new_test.go'))
  t.ok(!wanted('proxy/main.go'))
  t.ok(!wanted('web/app/js/jquery.min.js'), 'a library')
  t.ok(!wanted('web/app/js/new/x.js'))
  t.ok(!wanted('README.md'))
})

test('changedLines tells from a diff which lines of the scripts changed', function (t) {
  const diff = '--- a/web/app/js/a.js\n+++ b/web/app/js/a.js\n@@ -2,3 +2,3 @@\n x\n-old\n+++ i\n y\n@@ -20,2 +20,1 @@\n-gone\n z\n--- a/llms.txt\n+++ b/llms.txt\n@@ -1 +1 @@\n-a\n+b\n--- /dev/null\n+++ b/web/app/js/new.js\n@@ -0,0 +1,2 @@\n+one\n+two\n'
  t.deepEqual(changedLines(diff), { 'web/app/js/a.js': [3, 3, 20], 'web/app/js/new.js': [1, 2] })
})

test('isBrowserGo leaves out files for other systems', function (t) {
  t.ok(isBrowserGo('package main\n'))
  t.ok(isBrowserGo('//go:build js && wasm\n\npackage main\n'))
  t.ok(!isBrowserGo('//go:build !js\n\npackage main\n'))
  t.ok(!isBrowserGo('//go:build ignore\n\npackage main\n'))
})
