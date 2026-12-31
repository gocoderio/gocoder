// Tests of web/app/js/cc.js and its workers: gocoder.self.jsTest() runs them in a preview of GoCoder. They use the real
// compiler, which comes from the npm registry the first time.

async function ccProject(t, files, name) {
  name = name || 'jstest-cc'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  const made = await gocoder.projects.create(name, files)
  t.ok(made.ok, 'create')
  t.after(function () { return gocoder.projects.remove(name) })
  return name
}
const ccRun = function (project, options) { return gocoder.cc.run(Object.assign({ project: project, wait: 120000 }, options)) }

test('C reads its input and arguments, and gives its exit status', async function (t) {
  const project = await ccProject(t, { 'main.c': '#include <stdio.h>\nint main(int argc, char **argv) {\n  int a, b;\n  scanf("%d %d", &a, &b);\n  printf("%d %s\\n", a + b, argv[1]);\n  fprintf(stderr, "careful\\n");\n  return 3;\n}\n' })
  const got = await ccRun(project, { stdin: '2 40', args: '"two words" x' })
  t.deepEqual([got.stdout, got.stderr, got.exitCode, got.ok, got.error.kind], ['42 two words\n', 'careful\n', 3, false, 'exit'])
  const again = await ccRun(project, { stdin: '1 1', args: ['x'] })
  t.equal(again.stdout, '2 x\n')
  t.ok(again.timing.steps[0].reused, 'the same file is not compiled again')
})

test('C++17 has its standard library, also in several files and folders', async function (t) {
  const project = await ccProject(t, {
    'src/main.cpp': '#include <iostream>\n#include <map>\n#include <optional>\n#include <string>\n#include "shapes/area.hpp"\nint main() {\n  std::map<std::string, int> m{{"b", area(2, 3)}, {"a", 1}};\n  for (const auto &[k, v] : m) std::cout << k << v << " ";\n  std::optional<int> none;\n  std::cout << none.value_or(9) << std::endl;\n}\n',
    'include/shapes/area.hpp': '#pragma once\nint area(int w, int h);\n', 'src/shapes/area.cc': '#include <shapes/area.hpp>\nint area(int w, int h) { return w * h; }\n' })
  const got = await ccRun(project)
  t.deepEqual([got.error, got.stdout, got.exitCode], [null, 'a1 b6 9\n', 0])
  t.deepEqual(got.sources, ['src/main.cpp', 'src/shapes/area.cc'])
})

test('C and C++ go together, and a change of only a header counts', async function (t) {
  const project = await ccProject(t, { 'main.cpp': '#include <cstdio>\nextern "C" {\n#include "n.h"\n}\nint main() { std::printf("%d %d\\n", n(), N); }\n', 'n.h': '#define N 1\nint n(void);\n', 'n.c': '#include "n.h"\nint n(void) { return N * 10; }\n' })
  t.equal((await ccRun(project)).stdout, '10 1\n')
  const changed = await ccRun(project, { edits: [{ file: 'n.h', old: 'N 1', new: 'N 2' }] })
  t.equal(changed.stdout, '20 2\n')
  t.ok(changed.timing.steps.every(function (step) { return !step.reused }))
})

test('two projects with the same names of files are kept apart', async function (t) {
  const source = function (n) { return { 'main.c': '#include <stdio.h>\n#include "v.h"\nint main(void) { printf("%d\\n", V); }\n', 'v.h': '#define V ' + n + '\n' } }
  const one = await ccProject(t, source(1))
  const two = await ccProject(t, source(2), 'jstest-cc-two')
  t.deepEqual([(await ccRun(one)).stdout, (await ccRun(two)).stdout, (await ccRun(one)).stdout], ['1\n', '2\n', '1\n'])
})

test('mistakes have their kind, file and line', async function (t) {
  const project = await ccProject(t, { 'main.c': '#include <stdio.h>\nint main(void) {\n  int x = 1\n  return x;\n}\n' })
  const syntax = await ccRun(project)
  t.deepEqual([syntax.error.kind, syntax.error.file, syntax.error.line, syntax.exitCode, syntax.stdout], ['compile', 'main.c', 3, null, ''])
  t.equal(syntax.diagnostics[0].column, 12)
  const header = await ccRun(project, { files: { 'main.c': '#include "gone.h"\nint main(void) { return 0; }\n' } })
  t.deepEqual([header.error.kind, header.error.line], ['compile', 1])
  t.match(header.error.message, /gone\.h' file not found/)
  const symbol = await ccRun(project, { files: { 'main.c': 'int other(void);\nint main(void) { return other(); }\n' } })
  t.equal(symbol.error.kind, 'link')
  t.match(symbol.error.message, /undefined symbol: other/)
  t.match(symbol.log, /main\.c/)
})

test('try and throw say that they do not work yet', async function (t) {
  const project = await ccProject(t, { 'main.cpp': '#include <stdexcept>\nint main() {\n  try { throw std::runtime_error("x"); } catch (...) { return 1; }\n}\n' })
  const got = await ccRun(project)
  t.deepEqual([got.error.kind, got.error.line], ['compile', 3])
  t.match(got.hint, /exceptions do not work in GoCoder yet/)
})

test('a crash, an endless loop and too much output end, and the next run works', async function (t) {
  const project = await ccProject(t, { 'main.c': '#include <assert.h>\nint main(void) { assert(1 == 2); }\n' })
  const crash = await ccRun(project)
  t.deepEqual([crash.error.kind, crash.exitCode], ['trap', null])
  t.match(crash.stderr, /1 == 2/)
  const loop = await ccRun(project, { timeout: 300, files: { 'main.c': '#include <stdio.h>\nint main(void) { puts("began"); for (volatile int i = 0;; i++); }\n' } })
  t.deepEqual([loop.error.kind, loop.stdout], ['timeout', 'began\n'])
  const flood = await ccRun(project, { files: { 'main.c': '#include <stdio.h>\nint main(void) { for (;;) puts("0123456789"); }\n' } })
  t.equal(flood.error.kind, 'limit')
  t.equal(flood.truncated.stdout, 1000000)
  const fine = await ccRun(project, { files: { 'main.c': '#include <stdio.h>\nint main(void) { puts("fine"); }\n' } })
  t.deepEqual([fine.ok, fine.stdout], [true, 'fine\n'])
})

test('stop ends a program at once, and nothing of it comes later', async function (t) {
  const project = await ccProject(t, { 'main.c': 'int main(void) { for (volatile int i = 0;; i++); }\n' })
  const first = await gocoder.cc.run({ project: project, timeout: 60000, wait: 0 })
  t.equal(first.running, true)
  t.equal((await gocoder.cc.run({ project: project })).error.kind, 'busy')
  t.equal(gocoder.cc.stop(), true)
  t.equal((await gocoder.cc.wait(first.id)).error.kind, 'stopped')
  t.equal(gocoder.cc.stop(), false)
  t.equal((await ccRun(project, { files: { 'main.c': '#include <stdio.h>\nint main(void) { puts("next"); }\n' } })).stdout, 'next\n')
})

test('a program gets a copy of its project, and no keys or other files', async function (t) {
  const project = await ccProject(t, { 'app/main.c': '#include <stdio.h>\nstatic void show(const char *name) {\n  char line[50] = "";\n  FILE *f = fopen(name, "r");\n  printf("%s: %s\\n", name, f ? fgets(line, 50, f) : "none");\n  if (f) fclose(f);\n}\nint main(void) {\n  show("beside.txt"); show("../top.txt"); show("../.env"); show("../keys/id_rsa"); show("../../jstest-cc-two/main.c"); show("/home/src/projects/jstest-cc/top.txt");\n  FILE *f = fopen("made.txt", "w"); fputs("made", f); fclose(f); show("made.txt");\n}\n',
    'app/beside.txt': 'B', 'top.txt': 'T', '.env': 'KEY=1', 'keys/id_rsa': 'K' })
  await ccProject(t, { 'main.c': 'secret' }, 'jstest-cc-two')
  const got = await ccRun(project)
  t.equal(got.stdout, 'beside.txt: B\n../top.txt: T\n../.env: none\n../keys/id_rsa: none\n../../jstest-cc-two/main.c: none\n/home/src/projects/jstest-cc/top.txt: none\nmade.txt: made\n')
  t.deepEqual(got.files, [{ path: 'app/made.txt', bytes: 4, text: 'made' }])
  t.ok(!easyfs.exists('/' + PROJECTS + '/' + project + '/app/made.txt'), 'the project is as it was')
})

test('with several programs one is chosen, and only its files are compiled', async function (t) {
  const say = function (text) { return '#include <stdio.h>\nint main(void) { puts("' + text + '"); }\n' }
  const project = await ccProject(t, { 'one.c': say('one'), 'two.c': say('two'), 'broken.c': 'this is not C\n', 'tests/sum_test.c': '#include "../sum.h"\nint main(void) { return sum(1, 2) != 4; }\n', 'sum.h': 'int sum(int a, int b);\n', 'sum.c': 'int sum(int a, int b) { return a + b; }\n' })
  const asked = await ccRun(project)
  t.equal(asked.error.kind, 'target')
  t.deepEqual(asked.error.targets.map(function (x) { return x.name }), ['one.c', 'two.c'])
  const two = await ccRun(project, { target: 'two.c' })
  t.deepEqual([two.stdout, two.sources], ['two\n', ['two.c']])
  const tested = await gocoder.cc.test({ project: project, wait: 120000 })
  t.deepEqual([tested.ok, tested.error.kind, tested.exitCode, tested.sources], [false, 'test', 1, ['tests/sum_test.c', 'sum.c']])
  const right = await gocoder.cc.test({ project: project, wait: 120000, edits: [{ file: 'tests/sum_test.c', old: '!= 4', new: '!= 3' }] })
  t.equal(right.ok, true)
  t.equal((await ccRun(project, { target: 'gone.c' })).error.kind, 'missing')
})

test('main is found where it is one', async function (t) {
  const files = { 'a.c': 'int main(void)\n{\n}\n', 'b.c': '// int main() {}\nconst char *s = "int main() {";\n', 'c.cpp': 'auto main(int argc, char *argv[]) -> int {}\n', 'd.c': 'int main(void);\nint domain(int x) { return x; }\n', 'e.h': 'int main() {}\n', 'latest.c': 'extern "C" int\nmain() {}\n', 'test_a.c': 'int main() {}\n' }
  const project = await ccProject(t, files)
  t.deepEqual((await gocoder.cc.targets({ project: project })).targets.map(function (x) { return x.name + ' ' + x.kind }), ['a.c program', 'c.cpp program', 'latest.c program', 'test_a.c test'])
})

test('Run, Stop and the choice of a program work in the page', async function (t) {
  const say = function (text) { return '#include <stdio.h>\nint main(void) { puts("<b>' + text + '</b>"); }\n' }
  const project = await ccProject(t, { 'one.c': say('one'), 'two.c': say('two'), 'notes.txt': 'x', 'loop.c': 'int main(void) { for (volatile int i = 0;; i++); }\n' })
  const root = PROJECTS + '/' + project
  const output = document.querySelector('#output')
  t.after(function () { ccode.stop(); try { localStorage.removeItem('gocoder.cc.program.' + root) } catch (err) {} })
  pathOpen(root + '/notes.txt')
  t.click('#runButton')
  await t.until(function () { return output.querySelectorAll('.ccChoices button').length === 3 }, 5000)
  Array.from(output.querySelectorAll('.ccChoices button')).find(function (b) { return b.textContent === 'two.c' }).click()
  await t.until(function () { return /<b>two<\/b>/.test(output.textContent) }, 60000)
  t.equal(output.querySelector('.ccOutput b'), null)
  await t.until(function () { return !ccode.busy() }, 5000)
  t.click('#runButton') // the choice is remembered
  await t.until(function () { return /<b>two<\/b>/.test(output.textContent) }, 60000)
  await t.until(function () { return !ccode.busy() }, 5000)
  pathOpen(root + '/loop.c')
  t.click('#runButton')
  await t.until(function () { return document.querySelector('#runButton').value === 'Stop' }, 5000)
  t.click('#runButton')
  await t.until(function () { return document.querySelector('#runButton').value === 'Run' }, 5000)
  t.match(output.textContent, /Stopped/)
})

test('a project opens at its program, and Run needs no open file', async function (t) {
  const project = await ccProject(t, { 'a.c': 'int f(void) { return 1; }\n', 'src/main.cpp': '#include <cstdio>\nint main() { std::puts("opened"); }\n' })
  const root = PROJECTS + '/' + project
  t.equal(ccode.mainOf(root), root + '/src/main.cpp')
  t.equal(defaultFile(root, ['a.c', 'README.md']), root + '/src/main.cpp')
  const name = document.querySelector('#fileName')
  pathOpen(root)
  name.title = ''
  editor.setValue('')
  t.click('#runButton')
  await t.until(function () { return /opened/.test(document.querySelector('#output').textContent) }, 60000)
})

test('an error in the page is a link to its line', async function (t) {
  const project = await ccProject(t, { 'main.c': '#include "part.h"\nint main(void) { return part(); }\n', 'part.h': 'int part(void);\n', 'part.c': '#include "part.h"\n\nint part(void) { return nothing; }\n' })
  pathOpen(PROJECTS + '/' + project + '/main.c')
  t.click('#runButton')
  const link = function () { return document.querySelector('#output .srcLink') }
  await t.until(function () { return link() !== null }, 60000)
  t.equal(link().dataset.line, '3')
  link().click()
  await t.until(function () { return document.querySelector('#fileName').title.endsWith('part.c') && editor.getCursor().line === 2 }, 5000)
  t.equal(editor.getOption('mode'), 'text/x-csrc')
})

test('Go and web projects run as before', async function (t) {
  const project = await ccProject(t, { 'main.go': 'package main\nfunc main() { println("go") }\n', 'extra/tool.c': 'int main(void) { return 0; }\n' })
  const root = PROJECTS + '/' + project
  t.equal(ccode.folderFor(root + '/main.go', 'run', root), '')
  t.equal(ccode.folderFor(root + '/README.md', 'run', root), '')
  t.equal(ccode.folderFor(root + '/extra/tool.c', 'run', root + '/extra'), root)
  t.match((await gocoder.runProject({ project: project })).stderr, /go/)
  t.equal((await gocoder.runProject({ project: project, target: 'extra/tool.c', wait: 120000 })).exitCode, 0)
  const web = await ccProject(t, { 'index.html': '<p>x</p>', 'native/a.c': 'int main(void) { return 0; }\n' }, 'jstest-cc-two')
  t.equal(ccode.folderFor(PROJECTS + '/' + web + '/index.html', 'run', PROJECTS + '/' + web), '')
})

test('the starters run, and pass their tests', async function (t) {
  for (const kind of ['c', 'cpp', 'mixed']) {
    const project = await ccProject(t, CC_EXAMPLES[kind], 'jstest-cc-start')
    const got = await ccRun(project)
    t.deepEqual([kind, got.error, got.exitCode], [kind, null, 0])
    if (kind !== 'mixed') t.equal((await gocoder.cc.test({ project: project, wait: 120000 })).ok, true)
  }
})

test('old C, operators, and data files at the top of the project work', async function (t) {
  const old = await ccProject(t, { 'src/main.c': '#include <stdio.h>\nint main(argc, argv)\n  int argc;\n  char **argv;\n{\n  char line[20] = "";\n  FILE *f = fopen("data/in.txt", "r");\n  if (!f) { perror("data"); return 1; }\n  printf("%d %s\\n", argc, fgets(line, 20, f));\n  return 0;\n}\n', 'data/in.txt': 'read' })
  const got = await ccRun(old, { args: 'x' })
  t.deepEqual([got.error, got.stdout, got.folder], [null, '2 read\n', ''])
  const beside = await ccRun(old, { files: { 'src/data/in.txt': 'near', 'src/list.csv': 'x' }, args: 'x' })
  t.deepEqual([beside.stdout, beside.folder], ['2 near\n', 'src'])
  const cpp = await ccProject(t, { 'main.cpp': '#include <cstdio>\n#include "v.h"\nint main() { V v = V{1} + V{2}; Dog d; Animal &a = d; std::printf("%d %d\\n", v.x, a.legs()); }\n',
    'v.h': '#pragma once\nstruct V { int x; };\nV operator+(V a, V b);\nstruct Animal { virtual int legs(); };\nstruct Dog : Animal { int legs() override; };\n',
    'lib/ops.cpp': '#include "../v.h"\nV operator+(V a, V b) { return V{a.x + b.x}; }\n', 'lib/all.cpp': '#include "../v.h"\nint Animal::legs() { return 0; }\nint Dog::legs() { return 4; }\n' }, 'jstest-cc-two')
  const made = await ccRun(cpp)
  t.deepEqual([made.error, made.stdout, made.added], [null, '3 4\n', ['lib/all.cpp', 'lib/ops.cpp']])
})

test('a program can make only so many files, folders and names', async function (t) {
  const project = await ccProject(t, { 'main.c': '#include <errno.h>\n#include <fcntl.h>\n#include <stdio.h>\n#include <string.h>\n#include <sys/stat.h>\n#include <unistd.h>\nint main(int argc, char **argv) {\n  static char name[5000];\n  int pad = argc > 1 ? 3000 : 0, n = 0;\n  memset(name, 97, pad);\n  for (;; n++) {\n    sprintf(name + pad, "%d", n);\n    int f = n % 2 ? mkdir(name, 0777) : open(name, O_CREAT | O_WRONLY, 0666);\n    if (f < 0) break;\n    if (n % 2 == 0) close(f);\n  }\n  printf("%d %s\\n", n, errno == ENOSPC ? "full" : strerror(errno));\n  if (pad) { memset(name, 98, 4999); printf("%d %s\\n", rename("main.c", name), errno == ENAMETOOLONG ? "long" : strerror(errno)); }\n  unlink("0"); printf("%d\\n", open("0", O_CREAT | O_WRONLY, 0666) >= 0);\n}\n' })
  const many = await ccRun(project, { timeout: 20000 })
  t.equal(many.stdout, '20000 full\n1\n')
  const long = await ccRun(project, { args: 'long', timeout: 20000 })
  t.match(long.stdout, /^1\d\d\d full\n-1 long\n1\n$/)
})

test('a file that cannot be opened is left as it is, and output that is moved is there', async function (t) {
  const project = await ccProject(t, { 'main.c': '#include <errno.h>\n#include <fcntl.h>\n#include <stdio.h>\n#include <string.h>\n#include <sys/stat.h>\n#include <unistd.h>\n#include <wasi/libc.h>\nint main(void) {\n  struct stat s;\n  int last = -1, f;\n  while ((f = open("keep.txt", O_RDONLY)) >= 0) last = f;\n  int many = errno == EMFILE;\n  f = open("keep.txt", O_WRONLY | O_TRUNC);\n  stat("keep.txt", &s);\n  printf("%d %d %d\\n", many, f, (int)s.st_size);\n  f = open("new.txt", O_CREAT | O_WRONLY, 0666);\n  printf("%d %d\\n", f, stat("new.txt", &s));\n  fflush(stdout);\n  __wasilibc_fd_renumber(1, last);\n  write(last, "moved\\n", 6);\n}\n', 'keep.txt': 'data' })
  const got = await ccRun(project)
  t.deepEqual([got.error, got.stdout, got.files], [null, '1 -1 4\n-1 -1\nmoved\n', []])
})

test('a deleted file takes its room until it is closed, and a project file gives none', async function (t) {
  const project = await ccProject(t, { 'main.c': '#include <errno.h>\n#include <fcntl.h>\n#include <stdio.h>\n#include <unistd.h>\nstatic char part[4 << 20];\nstatic int fds[100];\nstatic int fill(int gone) {\n  int n = 0;\n  for (; n < 100; n++) {\n    char name[20];\n    sprintf(name, "t%d", n);\n    fds[n] = open(name, O_CREAT | O_WRONLY, 0666);\n    int full = write(fds[n], part, sizeof part) != sizeof part;\n    if (gone) unlink(name);\n    if (full) return errno == ENOSPC ? n : -1;\n  }\n  return n;\n}\nint main(void) {\n  int first = fill(1);\n  unlink("big.txt");\n  int f = open("more", O_CREAT | O_WRONLY, 0666);\n  printf("%d %d ", first, write(f, part, sizeof part) == sizeof part);\n  close(f);\n  for (int i = 0; i <= first; i++) close(fds[i]);\n  printf("%d\\n", fill(0));\n}\n', 'big.txt': 'x'.repeat(8 << 20) })
  t.equal((await ccRun(project, { timeout: 20000 })).stdout, '16 0 16\n')
})

test('a program can save over the same file any number of times', async function (t) {
  const project = await ccProject(t, { 'main.c': '#include <fcntl.h>\n#include <stdio.h>\n#include <string.h>\n#include <unistd.h>\nint main(void) {\n  char from[1001], to[1001];\n  memset(from, 97, 1000); memset(to, 98, 1000); from[1000] = to[1000] = 0;\n  int n = 0;\n  for (; n < 6000; n++) {\n    int f = open(from, O_CREAT | O_WRONLY | O_TRUNC, 0666);\n    if (f < 0) break;\n    int wrote = write(f, "x", 1);\n    close(f);\n    if (wrote != 1 || rename(from, to) != 0) break;\n  }\n  printf("%d\\n", n);\n}\n' })
  t.equal((await ccRun(project, { timeout: 20000 })).stdout, '6000\n')
})

test('a program gets its locks on files, and fcntl does the rest as before', async function (t) {
  const project = await ccProject(t, { 'main.c': '#define _POSIX_C_SOURCE 200112L\n#include <errno.h>\n#include <fcntl.h>\n#include <stdio.h>\n#include <string.h>\n#include <unistd.h>\nint main(void) {\n  struct flock lock;\n  int fd = open("x.log", O_RDWR | O_CREAT, 0666);\n  memset(&lock, 0, sizeof lock);\n  lock.l_type = F_WRLCK;\n  lock.l_whence = SEEK_SET;\n  printf("%d ", fcntl(fd, F_SETLK, &lock));\n  printf("%d ", fcntl(fd, F_GETLK, &lock) == 0 && lock.l_type == F_UNLCK);\n  printf("%d ", fcntl(fd, F_SETFL, O_APPEND) == 0 && (fcntl(fd, F_GETFL) & O_APPEND) != 0);\n  printf("%d\\n", fcntl(99, F_SETLK, &lock) == -1 && errno == EBADF);\n}\n', 'same.cpp': '#include <fcntl.h>\n#include <cstdio>\nint main() { struct flock l{}; l.l_type = F_RDLCK; std::printf("%d\\n", fcntl(0, F_SETLKW, &l)); }\n', 'list.c': '#include <dirent.h>\n#include <stdio.h>\nint main(void) { DIR *d = opendir(".gocoder"); puts(d ? "seen" : "not there"); }\n' })
  const got = await ccRun(project, { target: 'main.c' })
  t.deepEqual([got.error, got.stdout, got.log], [null, '0 1 1 1\n', ''])
  t.equal((await ccRun(project, { target: 'same.cpp' })).stdout, '0\n')
  t.equal((await ccRun(project, { target: 'list.c' })).stdout, 'not there\n')
})

test('K&R functions give no warnings, and other mistakes do', async function (t) {
  const project = await ccProject(t, { 'main.c': '#include <stdio.h>\nint add();\nint add(a, b)\nint a, b;\n{\n  return a + b;\n}\nint main(argc, argv)\nint argc;\nchar *argv[];\n{\n  printf("%d\\n", add(argc, 2));\n  return 0;\n}\n' })
  const got = await ccRun(project)
  t.deepEqual([got.error, got.stdout, got.diagnostics], [null, '3\n', []])
  const wrong = await ccRun(project, { edits: [{ file: 'main.c', old: '"%d\\n", add(argc, 2)', new: '"%s\\n", add(argc, 2)' }], timeout: 500 })
  t.ok(wrong.diagnostics.some(function (d) { return d.severity === 'warning' && d.line === 12 }))
})

test('a project that uses long hears once that it is smaller here', async function (t) {
  const project = await ccProject(t, { 'main.c': '#include <stdio.h>\n#include "sum.h"\nint main(void) {\n  printf("%zu long\\n", sizeof(sum));\n}\n', 'sum.h': '/* long */\nstatic long sum = 1;\n' }, 'jstest-long-' + crypto.randomUUID())
  const got = await ccRun(project)
  t.equal(got.stdout, '4 long\n')
  t.match(got.note, /32 bits here.*int64_t.*sum\.h:2$/)
  t.equal((await ccRun(project)).note, undefined, 'once')
  const page = await ccProject(t, { 'web/a.c': '__attribute__((export_name("f"))) long f(void) { return 1; }\n' }, 'jstest-long-' + crypto.randomUUID())
  t.deepEqual((await ccode.forPage('/' + PROJECTS + '/' + page + '/web/a.c')).problems.map(function (p) { return [p.severity, p.file, p.line] }), [['warning', 'web/a.c', 1]])
  const none = await ccProject(t, { 'main.c': 'int main(void) {\n  long long a = 1; /* a long one */\n  return a == 1 ? 0 : 1;\n}\n' }, 'jstest-long-' + crypto.randomUUID())
  t.equal((await ccRun(none)).note, undefined)
  t.deepEqual(['long a;', 'long long a;\nlong double b;', 'x;\n\nunsigned long c;', '// long\n"long" /*\nlong */ belong', 'int64_t a;\nlong int b;'].map(ccode.parts.longIn), [1, 0, 3, 0, 2])
})

// One program with a mistake for each number that it gets.
const MISTAKES = '#include <climits>\n#include <cstdio>\n#include <cstdlib>\n#include <optional>\n#include <vector>\n#include "less.h"\nstruct P { int x; };\nnamespace {\nclass Box {\npublic:\n  int at(const std::vector<int> &v, int i) const;\n};\nint Box::at(const std::vector<int> &v, int i) const\n{\n  return v[i];\n}\n}\n' +
  '__attribute__((noinline)) int none(int a) { if (a > 50) return 1; }\nint main(int argc, char **argv) {\n  int c = std::atoi(argv[1]), n = argc + 2, a[4] = {1, 2, 3, 4};\n  std::printf("began");\n' +
  '  if (c == 1) a[0] = INT_MAX + n;\n  if (c == 2) a[1] = a[n];\n  if (c == 3) { P *p = n > 50 ? (P *)a : nullptr; a[0] = p->x; }\n  if (c == 4) a[0] = 7 / (n - 4);\n  if (c == 5) a[0] = 1 << (n + 40);\n  if (c == 6) a[0] = none(n);\n' +
  '  if (c == 7) { long long most = LLONG_MAX; a[0] = (most + n) > 0; }\n  if (c == 8) a[0] = Box().at({1, 2, 3}, 3);\n  if (c == 9) { std::optional<int> o; a[0] = *o + n; }\n  if (c == 10) a[0] = less(n);\n  if (c == 11) { __int128 wide = n; a[0] = (int)(wide / (n - 4)); }\n  if (c == 12) { long long wide = n; a[0] = (int)(wide % (n - 4)); }\n  if (c == 13) { __int128 wide = 1; wide <<= 126; a[0] = wide * n > 0; }\n  std::printf("%d\\n", a[0]);\n}\n'
const LESS = '// less than INT_MIN\ninline int less(int n) {\n  return -2147483647 - n;\n}\n'

test('with checks a program stops at its first mistake, and says what and where', async function (t) {
  const project = await ccProject(t, { 'src/main.cpp': MISTAKES, 'src/less.h': LESS })
  const want = [[1, 22, /^src\/main\.cpp:22: overflow: 2147483647 \+ 4 does not fit in 'int' \(in main\)$/], [2, 23, /: index 4 is outside of 'int\[4\]'/], [3, 24, /: a null pointer is used as '.*P'/], [4, 25, /: division by zero/],
    [5, 26, /: wrong shift: 1 by 44 bits, of 'int'/], [6, 18, /: a function that gives a value ended without return/], [7, 28, /: overflow: 9223372036854775807 \+ 4 does not fit in 'long long'/],
    [8, 13, /^src\/main\.cpp:13: vector\[\] index out of bounds \(in Box::at, called by main\)$/], [9, 19, /: optional operator\* called on a disengaged value/],
    [11, 32, /: division by zero/], [12, 33, /: division by zero/], [13, 34, /: overflow: a value \* a value does not fit in '__int128'/]]
  for (const [mistake, line, message] of want) {
    const got = await ccRun(project, { args: String(mistake), checks: true })
    t.deepEqual([mistake, got.ok, got.checks, got.error.kind, got.error.file, got.error.line, got.stdout], [mistake, false, true, 'trap', 'src/main.cpp', line, 'began'])
    t.match(got.error.message, message)
    t.ok(got.timing.steps.every(function (s) { return !s.name.includes('checks.c') }) && !got.sources.join().includes('checks.c'))
  }
  const header = await ccRun(project, { args: '10', checks: true })
  t.deepEqual([header.error.file, header.error.line], ['src/less.h', 3])
  const fine = await ccRun(project, { args: '0', checks: true })
  t.deepEqual([fine.ok, fine.stdout], [true, 'began1\n'])
})

// One program with a wrong use of memory for each number that it gets.
const MEMORY = String.raw`#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <map>
#include <memory>
#include <string>
#include <vector>
struct Node { int v; Node *next; };
struct Pair { double a, b; };
int g;
void fill(int *a, int n) {
  for (int i = 0; i <= n; i++) a[i] = i;
}
int main(int argc, char **argv) {
  int c = atoi(argv[1]), n = argc + 2;
  int *a = new int[n]();
  char *s = (char *)malloc(5);
  std::vector<int> v(n, 1);
  Node *x = new Node{1, nullptr};
  printf("began");
  switch (c) {
  case 1: fill(a, n); break;
  case 2: g = a[-1]; break;
  case 3: delete[] a; g = a[1]; break;
  case 4: delete x; delete x; break;
  case 5: free(&c); break;
  case 6: free(s + 1); break;
  case 7: strcpy(s, "hello"); break;
  case 8: sprintf(s, "%d", 123456789); free(s); break;
  case 9: memset(s, 0, n + 3); break;
  case 10: { int *p = &v[0]; for (int i = 0; i < 100; i++) v.push_back(i); g = *p; break; }
  case 11: { auto it = v.begin(); v.reserve(1000); g = *it; break; }
  case 12: { std::string t(n * 10, 'x'); const char *p = t.c_str(); t += std::string(100, 'y'); g = p[3]; break; }
  case 13: { std::map<int, int> m{{1, 2}, {3, 4}}; for (auto it = m.begin(); it != m.end(); ++it) m.erase(it->first); break; }
  case 14: { auto u = std::make_unique<int[]>(n); g = u[n + 2]; break; }
  case 15: a = (int *)realloc(malloc(16), 8); g = a[2]; break;
  case 16: memcpy(a, "0123456789abcdefXYZ", n * 4 + 1); break;
  case 17: memcpy(s, "abcde", 5); g = strlen(s); break;
  case 18: *(double *)(a + n - 1) = 1; break;
  case 19: { Pair p{1, 2}; *(Pair *)(void *)new double(1) = p; break; }
  case 20: free(s); s = (char *)realloc(s, 9); break;
  case 21: { char *big = (char *)malloc(20 << 20); free(big); g = big[19 << 20]; break; }
  }
  printf(" ended %d\n", g);
}
`

test('with checks a program stops at a wrong use of memory of malloc and new', async function (t) {
  const project = await ccProject(t, { 'main.cpp': MEMORY })
  const want = [[1, /^main\.cpp:11: it writes right past the end of a block of 16 bytes \(in fill, called by main\)$/], [2, /^main\.cpp:14: it reads 4 bytes before a block of 16 bytes \(in main\)$/],
    [3, /: it reads memory after it was freed: byte 4 of a block of 16 bytes/], [4, /: free of a block of 8 bytes that was freed already \(in main\)$/], [5, /: free of a pointer that is not the start of a block/], [6, /: free of a pointer that is not the start of a block/],
    [7, /: it writes right past the end of a block of 5 bytes \(in main\)$/], [8, /: something wrote past the end of a block of 5 bytes before this free, such as sprintf/], [9, /: it writes right past the end of a block of 5 bytes/],
    [10, /: it reads memory after it was freed: byte 0 of a block of 16 bytes/], [11, /: it reads memory after it was freed: byte 0 of a block of 16 bytes/], [12, /: it reads memory after it was freed: byte 3 of a block/], [13, /: it reads memory after it was freed/],
    [14, /: it reads 8 bytes past the end of a block of 16 bytes/], [15, /: (it reads right past the end of a block of 8 bytes|there is no room for)/], [16, /: it writes right past the end of a block of 16 bytes/], [17, /: it reads right past the end of a block of 5 bytes/],
    [18, /: (it writes right past the end of a block of 16 bytes|a pointer to an address that)/], [19, /: (it writes right past the end of a block of 8 bytes|a pointer to an address that)/], [20, /: realloc of a block of 5 bytes that was freed already/], [21, /: it reads memory after it was freed: byte 19922944 of a block of 20971520 bytes/]]
  for (const [mistake, message] of want) {
    const got = await ccRun(project, { args: String(mistake), checks: true })
    t.deepEqual([mistake, got.error && got.error.kind, got.error && got.error.file, got.stdout], [mistake, 'trap', 'main.cpp', 'began'])
    t.match(got.error.message, message)
    t.ok(!/gocoder_|asan|wrap/.test(got.error.message))
  }
  const fine = await ccRun(project, { args: '0', checks: true })
  t.deepEqual([fine.error, fine.stdout], [null, 'began ended 0\n'])
  // without checks nothing is different
  const free = await ccRun(project, { args: '1' })
  t.deepEqual([free.checks, free.stdout.startsWith('began')], [false, true])
})

test('a crash is not blamed on another function, and its reason is found after other output', async function (t) {
  const project = await ccProject(t, {
    'main.c': '#include <stdio.h>\n#include <stdlib.h>\n#include "a/b.h"\nstruct node { struct node *next; };\nstatic void delete(struct node *n, int twice) {\n  free(n);\n  if (twice) free(n);\n}\nint main(int argc, char **argv) {\n  int c = atoi(argv[1]), a[2] = {1, 2};\n  if (c == 1) delete(malloc(8), argc);\n  fprintf(stderr, "loading...");\n  if (c == 2) delete(malloc(8), argc);\n  if (c == 3) return a[argc + 1];\n  if (c == 4) return big(argc);\n  if (c == 5) delete((struct node *)&c, 0);\n  return 0;\n}\n',
    'a/b.h': 'static int big(int n) {\n  return 2147483647 + n;\n}\n', 'b.h': '',
  })
  const crash = async function (c, checks) { const got = await ccRun(project, { args: String(c), checks: checks }); return got.error && [got.error.file, got.error.line, got.error.message] }
  t.deepEqual(await crash(1, true), ['main.c', 5, 'main.c:5: free of a block of 8 bytes that was freed already (in delete, called by main)'])
  t.deepEqual(await crash(2, true), ['main.c', 5, 'main.c:5: free of a block of 8 bytes that was freed already (in delete, called by main)'])
  t.deepEqual(await crash(3, true), ['main.c', 14, "main.c:14: index 3 is outside of 'int[2]' (in main)"])
  t.deepEqual((await crash(4, true)).slice(0, 2), ['a/b.h', 2])
  t.deepEqual((await crash(5, true)).slice(0, 2), ['main.c', 5])
  t.equal(await crash(0, true), null)
})

test('checks of the C++ library do not take a hundred times as long', async function (t) {
  const project = await ccProject(t, { 'main.cpp': '#include <cstdio>\n#include <map>\n#include <string>\nint main(int argc, char **argv) {\n  std::map<int, std::string> m;\n  unsigned s = 1;\n  for (int i = 0; i < 60000; i++) {\n    s = s * 1103515245u + 12345u;\n    if (i % 4 == 0) m.erase((s >> 16) % 30000);\n    else m[(s >> 16) % 30000] = "text";\n  }\n  auto end = m.end();\n  if (argc > 1) printf("%d", end->first);\n  printf("%d\\n", (int)m.size() > 1000);\n}\n' })
  const got = await ccRun(project, { checks: true })
  t.deepEqual([got.error, got.stdout], [null, '1\n'])
  t.ok(got.timing.run < 3000, 'it took ' + got.timing.run + ' ms') // with the mode DEBUG it is above 10 s
})

test('right programs do not stop with checks, whatever they do with memory', async function (t) {
  const project = await ccProject(t, {
    'right.c': String.raw`#include <dirent.h>
#include <malloc.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
struct list { struct list *next; char name[]; };
static int by(const void *a, const void *b) { return strcmp(*(char **)a, *(char **)b); }
int main(void) {
  unsigned seed = 1;
  char *kept[500] = {0};
  size_t sizes[500] = {0};
  for (int i = 0; i < 60000; i++) { // blocks of all sizes, that are filled, grown and freed
    seed = seed * 1103515245u + 12345u;
    int k = (seed >> 16) % 500;
    size_t n = (seed >> 8) % (i % 50 == 0 ? 200000 : 90);
    for (size_t j = 0; j < sizes[k] && j < 40; j++) if (kept[k][j] != (char)k) return 1;
    if (i % 3 == 0) { kept[k] = realloc(kept[k], n); }
    else { free(kept[k]); kept[k] = i % 3 == 1 ? malloc(n) : calloc(n, 1); }
    if (!kept[k]) return 2;
    if (malloc_usable_size(kept[k]) != n) return 3;
    memset(kept[k], k, n);
    sizes[k] = n;
  }
  for (int k = 0; k < 500; k++) free(kept[k]);
  for (size_t a = 8; a <= 65536; a *= 2) {
    void *p, *q = aligned_alloc(a, a * 3);
    if (posix_memalign(&p, a, 7) || (uintptr_t)p % a || (uintptr_t)q % a) return 4;
    memset(p, 1, 7); memset(q, 1, a * 3);
    free(p); free(q);
  }
  char *line = NULL, *names[3] = { strdup("c"), strdup("a"), strdup("b") };
  size_t room = 0;
  FILE *f = fopen("lines.txt", "w+");
  for (int i = 0; i < 300; i++) fprintf(f, "%*d\n", i * 3, i);
  rewind(f);
  int lines = 0;
  while (getline(&line, &room, f) > 0) lines += atoi(line) == lines;
  fclose(f); free(line);
  DIR *d = opendir(".");
  while (readdir(d)) {}
  closedir(d);
  qsort(names, 3, sizeof *names, by);
  struct list *l = malloc(sizeof *l + 6);
  strcpy(l->name, "hello");
  char text[40] = "";
  strcat(strcat(strcat(text, names[0]), names[1]), l->name);
  time_t now = 0;
  void *volatile most = malloc((size_t)3 << 30);
  printf("%d %s %d %d %s", lines, text, (int)strlen(text), most == NULL, asctime(gmtime(&now)));
  for (int i = 0; i < 3; i++) free(names[i]);
  free(l); free(malloc(0)); free(NULL);
  return 0;
}
`,
    'right.cpp': String.raw`#include <algorithm>
#include <deque>
#include <functional>
#include <iostream>
#include <list>
#include <map>
#include <memory>
#include <set>
#include <sstream>
#include <string>
#include <unordered_map>
#include <vector>
struct alignas(64) Wide { double d[8]; };
struct Shape { virtual ~Shape() {} virtual int size() const = 0; };
struct Square : Shape { int n; std::string name; Square(int n) : n(n), name(n, 's') {} int size() const override { return n * n + (int)name.size(); } };
int main() {
  std::vector<std::unique_ptr<Shape>> shapes;
  for (int i = 0; i < 100; i++) shapes.push_back(std::make_unique<Square>(i));
  int sum = 0;
  for (auto &s : shapes) sum += s->size();
  shapes.erase(shapes.begin() + 5, shapes.begin() + 50);
  std::vector<int> v;
  v.reserve(100);
  for (int i = 0; i < 1000; i++) v.push_back((i * 7919) % 1000); // grows within its room, and past it
  std::sort(v.begin(), v.end());
  std::deque<std::string> q;
  for (int i = 0; i < 1000; i++) { q.push_back(std::to_string(i) + std::string(i % 40, '.')); if (i % 3 == 0) q.pop_front(); }
  std::list<int> l(v.begin(), v.end());
  l.remove_if([](int i) { return i % 2 == 0; });
  std::map<std::string, std::vector<int>> m;
  for (int i : l) m[std::to_string(i % 10)].push_back(i);
  std::unordered_map<int, std::string> u;
  for (int i = 0; i < 500; i++) u[i] = q[i % q.size()];
  for (auto it = u.begin(); it != u.end();) it = it->first % 2 ? u.erase(it) : std::next(it);
  std::set<std::shared_ptr<int>> shared;
  for (int i = 0; i < 10; i++) shared.insert(std::make_shared<int>(i));
  auto wide = std::make_unique<Wide[]>(3);
  wide[2].d[7] = 5;
  std::function<int(int)> f = [text = std::string(100, 'x'), sum](int i) { return (int)text.size() + sum + i; };
  std::stringstream out;
  out << sum << ' ' << v[999] << ' ' << q.size() << ' ' << l.size() << ' ' << m["1"].size() << ' ' << u.size() << ' ' << shared.size() << ' ' << wide[2].d[7] << ' ' << f(1);
  std::cout << out.str() << std::endl;
}
`,
  })
  const c = await ccRun(project, { target: 'right.c', checks: true })
  t.deepEqual([c.error, c.stdout], [null, '300 abhello 7 1 Thu Jan  1 00:00:00 1970\n'])
  const cpp = await ccRun(project, { target: 'right.cpp', checks: true })
  t.deepEqual([cpp.error, cpp.stdout], [null, '333300 999 666 500 100 250 10 5 333401\n'])
  t.equal((await ccRun(project, { target: 'right.cpp' })).stdout, cpp.stdout)
})

test('with checks a program can use up its memory, and get back what it freed', async function (t) {
  const project = await ccProject(t, { 'main.c': '#include <stdio.h>\n#include <stdlib.h>\nint main(void) {\n  int n = 0;\n  void *p[600];\n  while (n < 600 && (p[n] = malloc(1 << 20))) n++;\n  for (int i = 0; i < n; i++) free(p[i]);\n  int again = 0;\n  for (int i = 0; i < 2000; i++) { char *q = malloc(1 << 20); if (q) { again++; q[5] = 1; free(q); } }\n  printf("%d %d\\n", n > 400 && n < 512, again);\n}\n' })
  const got = await ccRun(project, { checks: true })
  t.deepEqual([got.error, got.stdout], [null, '1 2000\n'])
})

test('the body of a function is found, and not where it is called', function (t) {
  const bodiesIn = ccode.parts.bodiesIn
  t.deepEqual(bodiesIn('int f(int);\nvoid g() {\n  if (f(1)) {}\n  while (a && f((2))) { }\n}\nint f(int a) {\n}\n', 'f'), [6])
  t.deepEqual(bodiesIn('__attribute__((noinline)) char *f(p, q)\nint *p;\nint q;\n{\n}\n', 'f'), [1])
  t.deepEqual(bodiesIn('// f() {\nint Box::Lid::f(int (*g)(int),\n  int b) const noexcept\n{\n}\nint &f() { }', 'f'), [2, 6])
  t.deepEqual(bodiesIn('int f(', 'f'), [])
  // thousands of lines with no ; or { in them: each use looks only so far
  const began = performance.now()
  t.deepEqual(bodiesIn('X(f(1), 2)\n'.repeat(16000) + 'int f(int a) {}\n', 'f'), [16001])
  t.ok(performance.now() - began < 2000)
})

test('a test has checks, and a run only when it is asked', async function (t) {
  const project = await ccProject(t, { 'sum_test.c': '#include <stdio.h>\n#include <stdlib.h>\nint main(void) {\n  int big = 2147483647;\n  big += atoi("1");\n  printf("%d\\n", big);\n  return 0;\n}\n' })
  const run = await ccRun(project, { target: 'sum_test.c' })
  t.deepEqual([run.ok, run.checks, run.stdout], [true, false, '-2147483648\n'])
  const got = await gocoder.cc.test({ project: project, wait: 120000 })
  t.deepEqual([got.error.kind, got.error.line], ['trap', 5])
  t.ok((await gocoder.cc.test({ project: project, wait: 120000, checks: false })).ok)
  t.equal((await gocoder.testProject({ project: project, checks: true })).error.line, 5)
  t.equal((await gocoder.cc.run({ project: project, checks: 'yes' })).error.kind, 'input')
})

test('a crash without checks names the function and its place, and offers the checks', async function (t) {
  const project = await ccProject(t, { 'main.c': '__attribute__((noinline)) int deref(p)\nint *p;\n{\n  return *p;\n}\nint main(int argc, char **argv) {\n  return deref((int *)(argc * 2000000000L)) == 3 ? 4 : 5;\n}\n' })
  const got = await ccRun(project)
  t.deepEqual([got.error.kind, got.error.file, got.error.line], ['trap', 'main.c', 1])
  t.match(got.error.message, /memory that is not its own.*\(in deref, called by main\)/)
  t.match(got.hint, /checks: true/)
  // the same in the page, with a link that does it
  const root = PROJECTS + '/' + project
  t.after(function () { document.querySelector('#output').textContent = '' })
  await gocoder.projects.write(project, { 'main.c': 'int main(int argc, char **argv) {\n  int *p = argc > 5 ? &argc : 0;\n  int a[2] = {1, 2};\n  if (a[argc + 1]) __builtin_trap();\n  return *p;\n}\n' })
  const first = await ccode.run(root, 'program')
  t.deepEqual([first.checks, first.error.kind], [false, 'trap'])
  const output = document.querySelector('#output')
  const said = new Promise(function (resolve) {
    const look = new MutationObserver(function () { if (/runtime error.*main\.c:4: index/s.test(output.textContent)) { look.disconnect(); resolve() } })
    look.observe(output, { childList: true, subtree: true, characterData: true })
  })
  output.querySelector('.ccAgain').click()
  await said
  t.match(output.textContent, /main\.c:4: index 2 is outside of 'int\[2\]' \(in main\)/)
  t.ok(!document.querySelector('#output .ccAgain'))
})

test('usual warnings are on, and do not hide the output', async function (t) {
  const many = Array.from({ length: 30 }, function (_, i) { return '  int unused' + i + ';\n' }).join('')
  const project = await ccProject(t, { 'main.c': '#include <stdio.h>\nint main(int argc, char **argv) {\n  int x;\n  if (argc > 5) x = 1;\n' + many + '  puts("fine");\n  return x == 12345;\n}\n' })
  const got = await ccRun(project)
  t.deepEqual([got.ok, got.stdout], [true, 'fine\n'])
  t.ok(got.diagnostics.some(function (d) { return d.severity === 'warning' && /used uninitialized/.test(d.message) }))
  t.ok(got.diagnostics.some(function (d) { return /unused variable/.test(d.message) }) && !got.diagnostics.some(function (d) { return /unused parameter/.test(d.message) }))
  t.after(function () { document.querySelector('#output').textContent = '' })
  await ccode.run(PROJECTS + '/' + project, 'program')
  t.match(document.querySelector('#output').textContent, /And \d+ more lines of warnings\.\s*fine/)
})

test('the functions of a crash are read from the stack of each browser', async function (t) {
  const text = await fetch('js/ccrun.worker.js').then(function (r) { return r.text() })
  const insideOf = new Function(text.slice(text.indexOf('function insideOf'), text.indexOf('\n}\n', text.indexOf('function insideOf')) + 2) + '; return insideOf')()
  t.deepEqual(insideOf('RuntimeError: unreachable\n    at p.wasm.abort (wasm://wasm/p.wasm-1:wasm-function[67]:0x21d6)\n    at p.wasm.std::__2::vector<int, std::__2::allocator<int>>::operator[][abi:den220106](unsigned long) const (wasm://wasm/p.wasm-1:wasm-function[10]:0x394)\n    at p.wasm.(anonymous namespace)::Box::at(std::__2::vector<int> const&, int) const (wasm://wasm/p.wasm-1:wasm-function[9]:0x29b)\n    at p.wasm.int most<int>(int, int) (wasm://wasm/p.wasm-1:wasm-function[3]:0x1)\n    at p.wasm.main (wasm://wasm/p.wasm-1:wasm-function[12]:0x6de)\n    at self.onmessage (https://x/js/ccrun.worker.js:1:2)'), ['Box::at', 'most', 'main'])
  t.deepEqual(insideOf('p.wasm.sum(int)@https://x/js/ccrun.worker.js line 9 > WebAssembly.instantiate:wasm-function[3]:0x1\n@https://x/a.js:1:2'), ['sum'])
  t.deepEqual(insideOf('RuntimeError: unreachable\n    at p.wasm.gocoder_wrong (wasm://wasm/p.wasm-1:wasm-function[5]:0x1)\n    at p.wasm.__wrap_free (wasm://wasm/p.wasm-1:wasm-function[6]:0x1)\n    at p.wasm.operator delete[](void*) (wasm://wasm/p.wasm-1:wasm-function[7]:0x1)\n    at p.wasm.main (wasm://wasm/p.wasm-1:wasm-function[12]:0x6de)'), ['main'])
  t.deepEqual(insideOf('<?>.wasm-function[sum(int)]@[wasm code]\n<?>.wasm-function[12]@[wasm code]\nwasm-stub@[native code]'), ['sum'])
})

test('a command line is split as in a terminal', function (t) {
  t.deepEqual(ccode.parts.argsOf('a "b c" \'d "e\' f\\ g --x="y z" ""'), ['a', 'b c', 'd "e', 'f g', '--x=y z', ''])
})

test('a newer run may start while the one before compiles', async function (t) {
  const slow = '#include <iostream>\n#include <map>\n#include <regex>\nint main() { std::cout << "slow" << std::regex_match("a", std::regex("a")) << std::endl; }\n'
  const project = await ccProject(t, { 'main.cpp': slow, 'quick.c': '#include <stdio.h>\nint main(void) { puts("quick"); }\n' })
  await ccRun(project, { target: 'quick.c' }) // the compiler is there
  const first = await gocoder.cc.run({ project: project, target: 'main.cpp', wait: 100 })
  t.equal(first.running, true)
  const second = await ccRun(project, { target: 'quick.c', replace: true })
  t.equal(second.stdout, 'quick\n')
  t.ok(second.timing.total < 30000, 'it did not wait for the time limit of the other')
  t.equal((await gocoder.cc.wait(first.id)).error.kind, 'stopped')
})

test('sources are found by headers, by names that the linker misses, and not without need', async function (t) {
  const project = await ccProject(t, {
    'src/main.c': '#include <stdio.h>\n#include "app.h"\nint main(void) { printf("%d %d\\n", app_run(2), level); }\n', 'include/app.h': 'int app_run(int n);\nextern int level;\n',
    'src/core/run.c': '#include "app.h"\n#include "list.h"\nint level = 5;\nint app_run(int n) { return list_size() * n; }\n', 'include/list.h': 'int list_size(void);\n',
    'src/list.c': 'int list_size(void) { return 21; }\n#ifdef TEST_LIST\nint main(void) { return 0; }\n#endif\n', 'src/core/other.c': 'not C\n',
    'tests/test_list.c': 'int help(void);\nint main(void) { return help(); }\n', 'tests/helpers.c': 'int help(void) { return 0; }\n' })
  const got = await ccRun(project)
  t.deepEqual([got.error, got.stdout, got.sources], [null, '42 5\n', ['src/main.c', 'src/list.c', 'src/core/run.c']])
  t.equal((await gocoder.cc.test({ project: project, wait: 120000 })).ok, true)
})

test('files are told apart, and a full copy is emptied by renaming', async function (t) {
  const project = await ccProject(t, { 'main.c': '#include <stdio.h>\n#include <sys/stat.h>\nstatic char part[1 << 20];\nint main(void) {\n  struct stat a, b;\n  stat("a.txt", &a); stat("b.txt", &b);\n  printf("%d", a.st_ino != b.st_ino);\n  for (int i = 0; i < 40; i++) {\n    FILE *f = fopen("new", "w");\n    for (int j = 0; j < 4; j++) if (fwrite(part, 1, sizeof part, f) != sizeof part) { printf(" full at %d", i); return 1; }\n    fclose(f);\n    rename("new", "old");\n  }\n  puts(" done");\n}\n', 'a.txt': 'a', 'b.txt': 'b' })
  t.equal((await ccRun(project)).stdout, '1 done\n')
})

test('all that was printed before an endless loop is there', async function (t) {
  const project = await ccProject(t, { 'main.c': '#include <stdio.h>\nint main(void) { for (int i = 0; i < 1000; i++) printf("line %d\\n", i); for (volatile int i = 0;; i++); }\n' })
  const got = await ccRun(project, { timeout: 800, output: 'all' })
  t.equal(got.error.kind, 'timeout')
  t.match(got.stdout, /line 999\n$/)
})

test('a program gets no files of other projects, wherever its file is', function (t) {
  for (const file of ['home/src/jstest-loose.c', PROJECTS + '/jstest-loose.c']) {
    easyfs.writeFile('/' + file, 'int main(void) { return 0; }\n')
    t.after(function () { easyfs.remove('/' + file) })
    const root = ccode.parts.rootOf(file)
    t.equal(root, getPath(file))
    t.ok(Object.keys(ccode.parts.snapshot(root)).every(function (name) { return !name.includes('/') }))
  }
  t.equal(ccode.testsIn('home/src'), '')
  easyfs.writeFile('/home/src/github.com/jstest-o/r/a_test.c', 'int main(void) { return 0; }\n')
  t.after(function () { easyfs.remove('/home/src/github.com/jstest-o/r/a_test.c') })
  t.equal(ccode.testsIn('home/src/github.com/jstest-o'), '')
  t.equal(ccode.testsIn('home/src/github.com/jstest-o/r'), 'home/src/github.com/jstest-o/r')
})

test('a C file without a program leaves Run to the page or the Go program', async function (t) {
  const project = await ccProject(t, { 'index.html': '<p>x</p>', 'native.c': 'int f(void) { return 1; }\n', 'go/main.go': 'package main\nfunc main() {}\n', 'go/h.c': 'int g(void) { return 1; }\n' })
  const root = PROJECTS + '/' + project
  t.equal(ccode.folderFor(root + '/native.c', 'run', root), '')
  t.equal(ccode.folderFor(root + '/go/h.c', 'run', root + '/go'), '')
})

test('Run takes what is in the editor, also after the choice of a program', async function (t) {
  const project = await ccProject(t, { 'main.c': '#include <stdio.h>\nint main(void) { puts("before"); }\n' })
  const output = document.querySelector('#output')
  pathOpen(PROJECTS + '/' + project + '/main.c')
  await t.until(function () { return editor.getValue().includes('before') }, 5000)
  const at = editor.getValue().split('\n')[1].indexOf('before')
  editor.replaceRange('typed', { line: 1, ch: at }, { line: 1, ch: at + 6 }, '+input') // as typing does
  await ccode.run(PROJECTS + '/' + project, 'program', 'main.c')
  t.match(output.textContent, /typed/)
})

test('a use is no definition, and another program keeps its files', async function (t) {
  const project = await ccProject(t, { 'hw1/main.c': 'int sort(int);\nint run(void);\nint main(void) { return sort(1) + run(); }\n', 'hw2/main.c': 'int main(void) { return 0; }\n', 'hw2/sort.c': 'int sort(int x) { return 99; }\n',
    'lib/uses.c': '#include "nothere.h"\nint other(void) { if (run()) { return 1; } return sort(2); }\n' })
  const got = await ccRun(project, { target: 'hw1/main.c' })
  t.deepEqual([got.error.kind, got.sources], ['link', ['hw1/main.c']])
  t.match(got.error.message, /undefined symbol: (sort|run)/)
})

test('names are found where they are defined', function (t) {
  const names = function (text) { return Array.from(ccode.parts.definedIn(text)).sort() }
  t.deepEqual(names('int a = 1, *p;\nstatic int s;\nextern int e;\nint f(void);\nint list[3] = {1, 2};\nint g(int x)\n{ if (h(x)) { y = 2; } return k; }\n'), ['a', 'g', 'list', 'p'])
  t.deepEqual(names('namespace n { int f() { return 1; } }\nvoid Stack::push(int v) { a.push(v); }\nextern { int c(void) { return 2; } }\nclass Q { void push() {} };\n'), ['Q::push', 'Stack::push', 'c', 'n::f'])
})

test('a main for each system is one program, and a test does not take its place', async function (t) {
  const project = await ccProject(t, { 'src/main.c': '#ifdef _WIN32\nint main(int a, char **b) { return 1; }\n#else\nint main(void) { return 0; }\n#endif\n', 'tests/test_a.c': 'int main(void) { return 7; }\n' })
  const got = await ccRun(project)
  t.deepEqual([got.target, got.exitCode], ['src/main.c', 0])
})

test('stop during a compile leaves the next compiler alone', async function (t) {
  const project = await ccProject(t, { 'main.cpp': '#include <regex>\n#include <iostream>\nint main() { std::cout << std::regex_match("a", std::regex("a")) << std::endl; }\n' })
  const first = await gocoder.cc.run({ project: project, wait: 300 })
  t.equal(first.running, true)
  t.equal(gocoder.cc.stop(), true)
  t.equal(ccode.busy(), false)
  const next = await ccRun(project)
  t.equal(next.stdout, '1\n')
})
