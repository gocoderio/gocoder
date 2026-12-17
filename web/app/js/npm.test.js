// Tests of web/app/js/npm.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

test('versionFits takes the versions that npm does', function (t) {
  const fits = { '^1.2.3': '1.9.0', '~1.2.3': '1.2.9', '^0.1.2': '0.1.5', '1.x': '1.0.0', '>=1.2 <3': '2.1.0', '1.2 - 1.4': '1.4.9', '^18 || ^19': '19.2.0', '*': '3.0.0', '': '1.0.0', '>= 1.2': '1.2.0', '^1.0.0-beta.1': '1.0.0-beta.2' }
  for (const range in fits) t.ok(versionFits(fits[range], range), fits[range] + ' in ' + range)
  const not = { '^1.2.3': '2.0.0', '~1.2.3': '1.3.0', '^0.1.2': '0.2.0', '^0.0.1': '0.0.2', '<2': '2.0.0', '*': '2.0.0-rc.1', '^2.0.0-rc.1': '2.1.0-rc.1', latest: '1.0.0' }
  for (const range in not) t.ok(!versionFits(not[range], range), not[range] + ' not in ' + range)
})

test('compareVersions puts 1.0.0-beta before 1.0.0', function (t) {
  const sorted = ['10.0.0', '1.0.0', '1.0.0-beta.11', '1.0.0-beta.2', '1.2.0'].sort(function (a, b) { return compareVersions(versionParts(a), versionParts(b)) })
  t.deepEqual(sorted, ['1.0.0-beta.2', '1.0.0-beta.11', '1.0.0', '1.2.0', '10.0.0'])
})

test('npmStore has the packages of a lock file, and says which cannot be used', function (t) {
  const store = npmStore({ 'package.json': '{}', 'package-lock.json': JSON.stringify({ packages: {
    '': { name: 'x' },
    'node_modules/a': { version: '1.0.0', resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz', integrity: 'sha512-x' },
    'node_modules/a/node_modules/b': { version: '2.0.0', resolved: 'https://registry.npmjs.org/b/-/b-2.0.0.tgz', integrity: 'sha512-y' },
    'node_modules/b': { version: '1.0.0', resolved: 'https://registry.npmjs.org/b/-/b-1.0.0.tgz', integrity: 'sha512-z' },
    'node_modules/mine': { resolved: 'packages/mine', link: true },
  } }) })
  t.equal(store.above('node_modules/a', 'b'), 'node_modules/a/node_modules/b')
  t.equal(store.above('', 'b'), 'node_modules/b')
  t.equal(store.above('', 'c'), null)
  t.match(store.places.get('node_modules/mine').problem, /does not come from the npm registry/)
})

test('npmStore without a lock file takes what package.json asks for', function (t) {
  const store = npmStore({ 'package.json': JSON.stringify({ dependencies: { a: '^1.0.0', b: 'npm:other@^2.0.0', c: 'github:x/y', d: 'file:../d', e: 'x/y' } }) })
  t.equal(store.places.get('node_modules/a').problem, undefined)
  t.equal(store.places.get('node_modules/b').name, 'other')
  t.equal(store.places.get('node_modules/b').range, '^2.0.0')
  for (const name of ['c', 'd', 'e']) t.match(store.places.get('node_modules/' + name).problem, /only packages of the npm registry/)
})

test('a package without the right checksum is refused', async function (t) {
  let error = null
  try { await npmFile('isarray', '2.0.5', 'sha512-' + btoa('x'.repeat(64))) } catch (err) { error = err }
  t.match(error && error.message, /does not have the checksum/)
})

test('a package that could not be had is asked for again by the next run, and not by the same one', async function (t) {
  const store = npmStore({ 'package.json': JSON.stringify({ dependencies: { a: '^1.0.0', c: 'github:x/y' } }) })
  let asked = 0
  let up = false
  t.stub(window, 'npmChoice', async function () { asked++; if (!up) throw new Error('Failed to fetch'); return { version: '1.2.0', integrity: 'sha512-x' } })
  t.stub(window, 'npmFile', async function () { throw new Error('got as far as the file') })
  const load = async function (name) { try { await store.load('node_modules/' + name); return '' } catch (err) { return err.message } }
  t.equal(await load('a'), 'Failed to fetch')
  up = true
  t.equal(await load('a'), 'Failed to fetch', 'the same run does not ask again')
  t.equal(asked, 1)
  t.match(await load('c'), /only packages of the npm registry/)
  t.equal(store.again(), true)
  t.equal(await load('a'), 'got as far as the file', 'the next one does')
  t.match(await load('c'), /only packages of the npm registry/, 'what cannot be had here stays so')
  store.again()
  t.equal(store.again(), false, 'nothing is left to ask for')
})
