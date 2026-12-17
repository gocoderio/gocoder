// Tests of sameFiles in web/app/js/self.js, which gives the preview a project of this page:
// gocoder.self.jsTest() runs them in a preview of GoCoder.

test('sameFiles copies a folder, and then only what differs, and removes what is gone', function (t) {
  const from = '/tmp/jstest-from/p', to = '/tmp/jstest-to/p'
  t.after(function () { for (const dir of ['/tmp/jstest-from', '/tmp/jstest-to']) if (easyfs.exists(dir)) easyfs.remove(dir) })
  easyfs.writeFile(from + '/a.txt', 'one')
  easyfs.writeFile(from + '/src/b.ts', 'two')
  easyfs.writeFile(from + '/img.png', new Uint8Array([0, 255, 7]))
  easyfs.writeFile(from + '/zz_gocoder_main.go', 'package main')
  t.deepEqual(sameFiles(easyfs, from, easyfs, to), { files: 3, copied: 3, removed: 0 })
  t.equal(easyfs.readTextFile(to + '/src/b.ts'), 'two')
  t.deepEqual(Array.from(easyfs.readFile(to + '/img.png')), [0, 255, 7])
  t.ok(!easyfs.exists(to + '/zz_gocoder_main.go'), 'a file of GoCoder itself')
  t.deepEqual(sameFiles(easyfs, from, easyfs, to), { files: 3, copied: 0, removed: 0 })

  easyfs.writeFile(from + '/a.txt', 'eno') // as long as it was
  easyfs.remove(from + '/src/b.ts')
  easyfs.writeFile(from + '/src/b.ts/c.ts', 'a folder where a file was')
  easyfs.writeFile(to + '/old/x.txt', 'not here')
  t.deepEqual(sameFiles(easyfs, from, easyfs, to), { files: 3, copied: 2, removed: 2 })
  t.equal(easyfs.readTextFile(to + '/a.txt'), 'eno')
  t.equal(easyfs.readTextFile(to + '/src/b.ts/c.ts'), 'a folder where a file was')
  t.ok(!easyfs.exists(to + '/old/x.txt'))
})

test('sameFiles makes the folder also when it has no files, and empties one that is not here', function (t) {
  t.after(function () { for (const dir of ['/tmp/jstest-from', '/tmp/jstest-to']) if (easyfs.exists(dir)) easyfs.remove(dir) })
  easyfs.mkdir('/tmp/jstest-from/p')
  easyfs.writeFile('/tmp/jstest-to/p/x.txt', 'x')
  t.deepEqual(sameFiles(easyfs, '/tmp/jstest-from/p', easyfs, '/tmp/jstest-to/p'), { files: 0, copied: 0, removed: 1 })
  t.ok(easyfs.exists('/tmp/jstest-to/p'))
  t.deepEqual(sameFiles(easyfs, '/tmp/jstest-from/p', easyfs, '/tmp/jstest-to/q'), { files: 0, copied: 0, removed: 0 })
  t.ok(easyfs.stat('/tmp/jstest-to/q').isDirectory)
})

test('the person\'s own rules for the project "gocoder" are no change of GoCoder', function (t) {
  t.stub(window, 'projectFiles', function () { return ['.gocoder/rules.md', 'go.mod'] })
  t.stub(easyfs, 'readTextFile', function (path) { return path })
  t.deepEqual(Object.keys(selfFiles()), ['go.mod'])
})
