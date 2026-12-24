// A page is built with the exact versions of package-lock.json, as npm ci installs them (Doug 2026-12-17:
// @radix-ui/react-dropdown-menu 2.3.1 came out at 23:29 UTC and esm.sh served it for "^2.1.15", which broke
// a page that npm, from its lock, still built with 2.1.15).

const lockFiles = function (deps, lock) {
  const files = { 'package.json': JSON.stringify({ dependencies: deps }) }
  if (lock !== undefined) files['package-lock.json'] = typeof lock === 'string' ? lock : JSON.stringify(lock)
  return files
}

test('pages are built with the versions of package-lock.json, as npm ci installs them', function (t) {
  const deps = { '@radix-ui/react-dropdown-menu': '^2.1.15', react: '^18.3.1', 'react-dom': '^18.3.1', left: '^1.0.0', newer: '^3.0.0', tagged: 'latest', exact: '1.2.3', tilde: '~4.1.0' }
  const lock = { lockfileVersion: 3, packages: { '': { dependencies: deps },
    'node_modules/@radix-ui/react-dropdown-menu': { version: '2.1.15', resolved: 'https://registry.npmjs.org/@radix-ui/react-dropdown-menu/-/react-dropdown-menu-2.1.15.tgz' },
    'node_modules/react': { version: '18.3.1' }, 'node_modules/react-dom': { version: '18.3.1' },
    'node_modules/newer': { version: '2.9.0' }, 'node_modules/tagged': { version: '5.0.1' }, 'node_modules/exact': { version: '1.2.3' }, 'node_modules/tilde': { version: '4.2.0' },
    'node_modules/other/node_modules/react': { version: '17.0.2' } } }
  const got = lockedVersionsOf(lockFiles(deps, lock), deps)
  t.deepEqual(got.versions, { '@radix-ui/react-dropdown-menu': '2.1.15', react: '18.3.1', 'react-dom': '18.3.1', left: '^1.0.0', newer: '^3.0.0', tagged: '5.0.1', exact: '1.2.3', tilde: '~4.1.0' })
  t.deepEqual(got.unlocked.sort(), ['left', 'newer', 'tilde'], 'not in the lock, or the lock no longer fits package.json: the range, as before, and said')
  t.equal(got.problem, null)
  t.deepEqual(deps['react'], '^18.3.1', 'package.json\'s own ranges are not changed')
})

test('the address of a package asks esm.sh for the locked version, and for the locked React beside it', function (t) {
  const deps = { '@radix-ui/react-dropdown-menu': '^2.1.15', react: '^18.3.1', 'react-dom': '^18.3.1' }
  const lock = { lockfileVersion: 3, packages: { 'node_modules/@radix-ui/react-dropdown-menu': { version: '2.1.15' }, 'node_modules/react': { version: '18.3.1' }, 'node_modules/react-dom': { version: '18.3.1' } } }
  const versions = lockedVersionsOf(lockFiles(deps, lock), deps).versions
  const address = packageAddress('@radix-ui/react-dropdown-menu', versions, new Set())
  t.match(address, /@radix-ui\/react-dropdown-menu@2\.1\.15(\?|$)/)
  t.ok(!/%5E|\^/.test(address), 'no range left in it: ' + address)
  t.match(address, /react@18\.3\.1/)
})

test('an npm: alias is the package that it names, in the version of the lock', function (t) {
  const deps = { foo: 'npm:bar@^1.2.0', '@a/b': 'npm:@c/d@~2.0.0' }
  const lock = { packages: { 'node_modules/foo': { name: 'bar', version: '1.2.3' }, 'node_modules/@a/b': { name: '@c/d', version: '2.0.9' } } }
  const got = lockedVersionsOf(lockFiles(deps, lock), deps)
  t.deepEqual(got.unlocked, [])
  t.equal(packageAddress('foo', got.versions, new Set(), got.pins), 'https://esm.sh/bar@1.2.3')
  t.equal(packageAddress('@a/b/x.js', got.versions, new Set(), got.pins), 'https://esm.sh/@c/d@2.0.9/x.js')
  t.equal(packageAddress('foo', got.versions, new Set(['bar'])), 'https://esm.sh/bar@1.2.3?bundle')
  t.equal(packageAddress('foo', deps, new Set()), 'https://esm.sh/bar@%5E1.2.0', 'without a lock')
  t.equal(packageAddress('x', { x: '1.0.0', react: 'npm:@preact/compat@17.1.2' }, new Set()), 'https://esm.sh/x@1.0.0?alias=react:@preact/compat&deps=@preact/compat@17.1.2', 'another package for React')
  t.deepEqual(lockedVersionsOf(lockFiles({ foo: 'npm:bar@^2.0.0' }, lock), { foo: 'npm:bar@^2.0.0' }).unlocked, ['foo'], 'the lock no longer fits')
})

test('without a lock, or with one that is not readable, the ranges of package.json are used as before', function (t) {
  const deps = { react: '^18.3.1' }
  t.deepEqual(lockedVersionsOf(lockFiles(deps), deps), { versions: { react: '^18.3.1' }, unlocked: [], problem: null, pins: {} })
  const bad = lockedVersionsOf(lockFiles(deps, '{ not json'), deps)
  t.deepEqual(bad.versions, { react: '^18.3.1' })
  t.match(bad.problem, /package-lock\.json/)
  // An old lock (lockfileVersion 1) keeps its versions under dependencies.
  t.deepEqual(lockedVersionsOf(lockFiles(deps, { lockfileVersion: 1, dependencies: { react: { version: '18.3.1' } } }), deps).versions, { react: '18.3.1' })
})


test('a package\'s own dependencies are pinned to the lock too, as npm installed them', function (t) {
  // framer-motion 12.23.24 asks for motion-dom "^12.23.23": esm.sh served a newer motion-dom, which lacks an
  // export that 12.23.24 imports. npm, from the lock, installed 12.23.23.
  const deps = { 'framer-motion': '^12.23.24', react: '^18.3.1', 'react-dom': '^18.3.1' }
  const lock = { lockfileVersion: 3, packages: {
    'node_modules/framer-motion': { version: '12.23.24', dependencies: { 'motion-dom': '^12.23.23', 'motion-utils': '^12.23.6', tslib: '^2.4.0' }, peerDependencies: { react: '^18.0.0' } },
    'node_modules/motion-dom': { version: '12.23.23', dependencies: { 'motion-utils': '^12.23.6' } },
    'node_modules/motion-utils': { version: '12.23.6' },
    'node_modules/tslib': { version: '2.8.1' },
    'node_modules/framer-motion/node_modules/tslib': { version: '2.4.1' },
    'node_modules/loose-envify': { version: '1.4.0' }, 'node_modules/scheduler': { version: '0.23.2' },
    'node_modules/react': { version: '18.3.1', dependencies: { 'loose-envify': '^1.1.0' } },
    'node_modules/react-dom': { version: '18.3.1', dependencies: { 'loose-envify': '^1.1.0', scheduler: '^0.23.2' } } } }
  const got = lockedVersionsOf(lockFiles(deps, lock), deps)
  t.deepEqual(got.pins['framer-motion'], { 'motion-dom': '12.23.23', 'motion-utils': '12.23.6', tslib: '2.4.1' }, 'all the way down; a copy nested under the package wins, as Node finds it')
  const address = packageAddress('framer-motion', got.versions, new Set(), got.pins)
  t.match(address, /framer-motion@12\.23\.24\?deps=/)
  for (const pin of ['motion-dom@12.23.23', 'motion-utils@12.23.6', 'tslib@2.4.1', 'react@18.3.1', 'react-dom@18.3.1']) t.ok(address.indexOf(pin) !== -1, pin + ' in ' + address)
  // Every package imports React at its plain address: React with pins would be a second React, whose hooks fail.
  t.deepEqual(got.pins.react, {}, 'React keeps its plain address')
  t.deepEqual(got.pins['react-dom'], {}, 'and so does React DOM')
  t.equal(packageAddress('react', got.versions, new Set(), got.pins), PACKAGE_SITE + 'react@18.3.1', 'React as before')
  t.equal(packageAddress('react-dom/client', got.versions, new Set(), got.pins), PACKAGE_SITE + 'react-dom@18.3.1/client?deps=react@18.3.1', 'React DOM as before')
})


test('esm.sh takes at most 64 pinned dependencies in one address: type packages are left out, the nearest are kept', function (t) {
  // react-markdown 9.1.0 has 80 dependencies all the way down, and esm.sh answered "Invalid deps query" to them.
  const deps = { big: '^1.0.0', react: '^18.3.1', 'react-dom': '^18.3.1' }
  const packages = { 'node_modules/react': { version: '18.3.1' }, 'node_modules/react-dom': { version: '18.3.1' } }
  const own = { '@types/hast': '^3.0.0' }
  packages['node_modules/@types/hast'] = { version: '3.0.4' }
  for (let i = 0; i < 70; i++) {
    const name = 'dep' + String(i).padStart(2, '0')
    own[name] = '^1.0.0'
    packages['node_modules/' + name] = { version: '1.0.' + i }
  }
  packages['node_modules/big'] = { version: '1.2.3', dependencies: own }
  const got = lockedVersionsOf(lockFiles(deps, { lockfileVersion: 3, packages: packages }), deps)
  t.equal(Object.keys(got.pins.big).length, 62, 'room is left for React and React DOM')
  t.equal('@types/hast' in got.pins.big, false, 'types only, never loaded')
  t.equal(got.pins.big.dep00, '1.0.0')
  const address = packageAddress('big', got.versions, new Set(), got.pins)
  t.equal(address.split('?deps=')[1].split(',').length, 64)
})
