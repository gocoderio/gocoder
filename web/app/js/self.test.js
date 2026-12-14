// Tests of web/app/js/self.js and github.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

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

test('isBrowserGo leaves out files for other systems', function (t) {
  t.ok(isBrowserGo('package main\n'))
  t.ok(isBrowserGo('//go:build js && wasm\n\npackage main\n'))
  t.ok(!isBrowserGo('//go:build !js\n\npackage main\n'))
  t.ok(!isBrowserGo('//go:build ignore\n\npackage main\n'))
})
