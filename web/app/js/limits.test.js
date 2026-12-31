// Tests of web/app/js/limits.js: gocoder.self.jsTest() runs them in a preview of GoCoder.
const limitsIn = function (line) { return limits.inLine(line).map(function (one) { return one.name + '=' + one.value }).join(', ') }

test('limits with a name are found, all of a line, in each language', function (t) {
  const want = {
    'const MOST_SHOWN = 20 // of the differences': 'MOST_SHOWN=20', '  const LIMITS = { output: 1000000, files: 64 << 20 }': 'LIMITS.output=1000000, LIMITS.files=64 << 20',
    'const MOST_NODES = 20000, MOST_NAMES = 4 << 20, LONGEST = 4096, MOST_OPEN = 1000': 'MOST_NODES=20000, MOST_NAMES=4 << 20, LONGEST=4096, MOST_OPEN=1000',
    '{ timeout: 60000, max: 5000 }': 'timeout=60000, max=5000', '  maxItems: 20,': 'maxItems=20', '  "timeout": 5000': 'timeout=5000', '  private limit = 20': 'limit=20', '  #max = 20': '#max=20', 'maxRows?: number = 500': 'maxRows=500',
    '  private readonly maxRows: number = 500;': 'maxRows=500', 'constexpr std::int64_t MAX_NUM = 1000000000;\t// largest': 'MAX_NUM=1000000000', 'static constexpr std::size_t LINE = 256;': 'LINE=256',
    'constexpr Price MAX_PRICE = 0x3fffffff;': 'MAX_PRICE=0x3fffffff', '#define BUFFER_SIZE (4 * 1024)': 'BUFFER_SIZE=4 * 1024', '\tMaxRetries = 5': 'MaxRetries=5', 'maxAge int = 90': 'maxAge=90', 'maxAge := 90': 'maxAge=90',
    'const idleTimeout = 30 * time.Second': 'idleTimeout=30 * time.Second', 'const KEEP = 1e7 // microseconds': 'KEEP=1e7', 'const COMPILE_MS = 120000': 'COMPILE_MS=120000',
    'const max = options.max || 20': 'max=20', 'const max = options.max ?? 20': 'max=20', 'cut(list, options.max ?? 20)': 'max=20', 'const most = Number(options.n) || 20': 'most=20', 'this.timeout ??= 5000': 'timeout=5000', 'const n = (options && options.limit) || 20': 'limit=20',
  }
  Object.keys(want).forEach(function (line) { t.equal(limitsIn(line), want[line], line) })
})

test('limits within a line are found, and other numbers are not', function (t) {
  const found = { 'this.lines = this.lines.concat(steps).slice(-60)': 60, 'list.length = Math.min(list.length, 20)': 20, 'text.slice(0, 500)': 500, 'list.splice(20)': 20, 'list.splice(0, list.length - 20)': 20, 'if (kept.length === 20) kept.shift()': 20, 'if (rows.length == 20) return': 20, 'if (tries === 3) stop()': 3, 'if (seen.size > 60000) seen.clear()': 60000, 'timer = setInterval(look, 1500)': 1500, '}, 5000)': 5000,
    'if (Date.now() - this.heard > 20000) again()': 20000, 'items = items[:100]': 100, 'if len(rows) > 50 {': 50, 'if (batch.size() >= 512) flush();': 512, 'n = std::min(n, 4096);': 4096, 'if (++tries > 5) return': 5, 'if (attempts >= 3) throw e': 3, 'if i >= 20 { break }': 20,
    'char name[64];': 64, 'std::array<Order, 1000> all;': 1000, 'ch := make(chan int, 100)': 100, 'r = io.LimitReader(r, 1<<20)': '1<<20', 'ctx, cancel := context.WithTimeout(ctx, time.Minute)': 'time.Minute', 'ctx, cancel := context.WithTimeout(ctx, 5*time.Second)': '5*time.Second', 'const q = "SELECT * FROM a LIMIT 20"': 20 }
  Object.keys(found).forEach(function (line) { t.equal(limitsIn(line), '=' + found[line], line) })
  const not = ['const price = 20', 'for (let i = 0; i < 3; i++) {', '// MOST = 20', ' * keeps 5000 of them', "const text = 'at most 5000, slice(-60)'", 'x = y[2] + 7', 'const x = a[10]', 'return a[10];', 'const a = list.slice(0, 1)', 'const POST_ONLY = 5', 'return n * 100', "color: '#fff', width: 300", 'const f = (a) => a << 24', 'x = y ? 7 : 9', 'const a = b || 20', 'if (parts.length === 2) {', 'if (args.length > 2) {', 'let count = 0', '']
  not.forEach(function (line) { t.equal(limitsIn(line), '', line) })
})

test('a program shows its limits with their place, and what was not looked at', function (t) {
  const files = { 'web/feed.ts': 'a\nconst MOST_SHOWN = 20 // of the differences\n', 'src/a.go': 'package a\n\nconst maxAge = 90\n' + 'x'.repeat(2001), 'web/feed.test.ts': 'const MOST = 5000', 'node_modules/x/i.js': 'const MAX = 50', 'README.md': 'MOST = 20', 'run.py': 'MOST = 20', 'picture.ts': null, 'logo.png': null }
  const got = limits.of(files)
  t.deepEqual(got.limits.map(function (one) { return [one.file, one.line, one.name, one.value, one.text] }), [['src/a.go', 3, 'maxAge', '90', 'const maxAge = 90'], ['web/feed.ts', 2, 'MOST_SHOWN', '20', 'const MOST_SHOWN = 20 // of the differences']])
  t.deepEqual(got.notRead.map(function (one) { return one.file + ': ' + one.why }).sort(), ['node_modules/x/i.js: made by a tool or by others', 'picture.ts: its text could not be read', 'run.py: a language that GoCoder does not read for limits', 'src/a.go: 1 line over 2000 characters', 'web/feed.test.ts: a test'])
  t.deepEqual(limits.counted([{ why: 'a test' }, { why: 'a test' }, { why: 'x' }]), { 'a test': 2, x: 1 })
  const long = limits.of({ 'a.ts': 'const MAX = 50 // ' + 'w'.repeat(300) }).limits[0].text
  t.ok(long.endsWith(' …') && long.length < 210)
})

const LIMIT_DIFF = '--- a/web/feed.ts\n+++ b/web/feed.ts\n@@ -10,2 +10,5 @@\n const x = 1\n-const MOST = 100 // rows\n+const MOST = 20 // rows\n+  shown.length = Math.min(shown.length, 40)\n+const later = 1\n+  moved.slice(-60)\n@@ -40,3 +43 @@\n y\n-  moved.slice(-60)\n-const MAX_AGE = 90\n--- a/web/feed.test.ts\n+++ b/web/feed.test.ts\n@@ -1 +1,2 @@\n a\n+const MAX = 7000\n--- /dev/null\n+++ b/new.go\n@@ -0,0 +1,2 @@\n+package a\n+const maxRows = 12\n'
const oneFile = function (before, after) { return '--- a/a.ts\n+++ b/a.ts\n@@ -1,' + before.length + ' +1,' + after.length + ' @@\n' + before.map(function (l) { return '-' + l + '\n' }).join('') + after.map(function (l) { return '+' + l + '\n' }).join('') }
const changesIn = function (before, after) { return limits.inDiff(oneFile(before, after)).changed.map(function (one) { return (one.name || one.line) + ' ' + one.was + ' ' + one.value }) }

test('of a diff only the limits count that are new, have another value, or are gone', function (t) {
  const found = limits.inDiff(LIMIT_DIFF)
  t.deepEqual(found.changed.map(function (one) { return [one.file, one.line, one.name, one.value, one.was] }), [['web/feed.ts', 11, 'MOST', '20', '100'], ['web/feed.ts', 12, '', '40', undefined], ['new.go', 2, 'maxRows', '12', undefined]])
  t.deepEqual(found.removed.map(function (one) { return one.name }), ['MAX_AGE'])
  t.deepEqual(found.notRead, [{ file: 'web/feed.test.ts', why: 'a test' }])
  t.deepEqual(changesIn(['const MOST = 20'], ['const MOST = 20 // rows']), []) // another comment
})

test('a limit that is changed is seen wherever it stands on its line', function (t) {
  t.deepEqual(changesIn(['const MOST_NODES = 20000, LONGEST = 4096, MOST_OPEN = 1000'], ['const MOST_NODES = 20000, LONGEST = 4096, MOST_OPEN = 10']), ['MOST_OPEN 1000 10'])
  t.deepEqual(changesIn(['run({ timeout: 60000, max: 5000 })'], ['run({ timeout: 500, max: 20 })']), ['timeout 60000 500', 'max 5000 20'])
  t.deepEqual(changesIn(['a.slice(0, 50); b.slice(0, 60)'], ['a.slice(0, 50); b.slice(0, 6)']), ['1 60 6'])
  t.deepEqual(changesIn(['const a = 1, MAX = 50'], ['const a = 2, MAX = 50']), [])
  // one that only moved, in its file and to another one
  t.deepEqual(changesIn(['const MAX = 50', 'x()'], ['x()', 'export const MAX = 50']), [])
  const other = function (name, before, after) { return oneFile(before, after).replaceAll('a.ts', name) }
  t.deepEqual(limits.inDiff(oneFile(['const MAX = 20'], []) + other('b.ts', [], ['const MAX = 20'])), { changed: [], removed: [], notRead: [] })
  // one that got the value that another one of its name had
  const got = limits.inDiff(oneFile(['const MAX = 20'], []) + other('b.ts', ['const MAX = 5000'], ['const MAX = 20']))
  t.deepEqual([got.changed.map(function (one) { return [one.file, one.was, one.value] }), got.removed.map(function (one) { return [one.file, one.value] })], [[['b.ts', '5000', '20']], [['a.ts', '20']]])
  t.deepEqual(changesIn(['feed: { max: 5000 },', 'log: { max: 20 },'], ['feed: { max: 20 },', 'log: { max: 5000 },']), ['max 5000 20', 'max 20 5000'])
  // which of two is meant is not certain, so both are shown
  t.deepEqual(changesIn(['a(max = 50)', 'b(max = 60)'], ['c(max = 60)', 'd(max = 50)']).length, 2)
  // lines that look like the names of files, as "++ n;" and "-- n;" do in a diff
  t.deepEqual(changesIn(['-- n;', 'const MAX = 50'], ['++ n;', 'const MAX = 5']), ['MAX 50 5'])
})

test('each limit needs all four words, by its name or its place, and keeps them while its value is the same', function (t) {
  const changed = limits.inDiff(LIMIT_DIFF).changed
  const full = { reached: 'The oldest goes.', lost: 'Its details.', seen: 'No.', why: 'Nobody reads more.' }
  const none = limits.said(changed, undefined)
  t.deepEqual(none.missing.map(function (one) { return [one.name, one.lacks] }), [['MOST', ['reached', 'lost', 'seen', 'why']], ['web/feed.ts:12', ['reached', 'lost', 'seen', 'why']], ['maxRows', ['reached', 'lost', 'seen', 'why']]])
  t.deepEqual(limits.said(changed, [Object.assign({ name: ['MOST', 'web/feed.ts:12'] }, full, { lost: ' ' }), { name: 'maxRows', not: 'the size of a grid' }]).missing.map(function (one) { return [one.name, one.lacks] }), [['MOST', ['lost']], ['web/feed.ts:12', ['lost']]])
  const good = limits.said(changed, [Object.assign({ name: ['MOST', 'web/feed.ts:12'] }, full), { name: 'maxRows', not: 'the size of a grid' }])
  t.deepEqual(good.missing, [])
  t.equal(limits.story(good.limits[0]), 'MOST = 20, before 100 (web/feed.ts:11): The oldest goes. Lost: Its details. Seen: No. Why: Nobody reads more.')
  t.equal(limits.story(good.limits[2]), 'maxRows = 12 (new.go:2): no limit, the size of a grid')
  // the next review of the round, with the lines at other places
  const moved = changed.map(function (one) { return Object.assign({}, one, { line: one.line + 5 }) })
  const again = limits.said(moved, undefined, good.limits)
  t.deepEqual([again.missing.length, again.limits[0].line, again.limits[0].lost, again.limits[2].not], [0, 16, 'Its details.', 'the size of a grid'])
  moved[0].value = '30'
  t.deepEqual(limits.said(moved, undefined, good.limits).missing.map(function (one) { return one.name }), ['MOST'])
})

test('one explanation does not cover two limits with the same name', function (t) {
  const full = { reached: 'r', lost: 'l', seen: 's', why: 'w' }
  const two = [{ file: 'a.ts', line: 1, name: 'MAX', value: '20', text: 'const MAX = 20' }, { file: 'b.ts', line: 7, name: 'MAX', value: '5000', text: 'const MAX = 5000' }]
  t.deepEqual(limits.said(two, [Object.assign({ name: 'MAX' }, full)]).missing.map(function (one) { return one.name }), ['a.ts:1', 'b.ts:7'])
  t.deepEqual(limits.said(two, [Object.assign({ name: 'a.ts:1' }, full)]).missing.map(function (one) { return one.name }), ['b.ts:7'])
  t.deepEqual(limits.said(two, [Object.assign({ name: ['a.ts:1', 'b.ts:7'] }, full)]).missing, [])
  // two on one line
  const line = [{ file: 'a.ts', line: 1, name: '', value: '50', text: 'x' }, { file: 'a.ts', line: 1, name: '', value: '60', text: 'x' }]
  t.deepEqual(limits.said(line, [Object.assign({ name: 'a.ts:1' }, full)]).missing.map(function (one) { return one.name }), ['a.ts:1 50', 'a.ts:1 60'])
  t.deepEqual(limits.said(line, [Object.assign({ name: 'a.ts:1 50' }, full), Object.assign({ name: 'a.ts:1 60' }, full)]).missing, [])
})
