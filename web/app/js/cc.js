// C and C++ in the browser: Run and Test for C and C++ files, and gocoder.cc for scripts. The compiler is Clang 22
// with its linker, libc and libc++, compiled to WebAssembly by https://yowasp.org (@yowasp/clang). It comes from npm
// when somebody first uses it, with a fixed version and checksum, and the browser keeps it. It works in
// js/cc.worker.js, and each program runs in a js/ccrun.worker.js of its own. Nothing of a project is sent anywhere.
//
// Not there yet: C++ exceptions (try, throw, catch), threads, the network and graphics.
const CC_CLANG = {
  version: '22.0.0-git20695-13',
  integrity: 'sha512-nNIUdoQKrttdSEvO7gpkgczB1fhRtiWEqxYNJHloD9EBf0HBu1bvcYnkTYTmUacXDItRGTFWnogWKnfSe+04Cg==', // that npm has for it
  size: '27 MB',
}

// Headers that stand before those of the C library, with what it leaves out here. fcntl.h: locks on files. A program
// has its own copy of the files, so nobody else can hold one, and it always gets it.
const CC_HEADERS = {
  'fcntl.h': '#include_next <fcntl.h>\n#ifndef F_SETLK\n#include <stdarg.h>\n#define F_RDLCK 0\n#define F_WRLCK 1\n#define F_UNLCK 2\n#define F_GETLK 5\n#define F_SETLK 6\n#define F_SETLKW 7\n' +
    'static __inline__ int gocoder_fcntl(int fd, int cmd, ...) {\n  va_list more;\n  int result;\n  va_start(more, cmd);\n' +
    '  if (cmd == F_GETLK || cmd == F_SETLK || cmd == F_SETLKW) {\n    struct flock *lock = va_arg(more, struct flock *);\n    result = fcntl(fd, F_GETFL) < 0 ? -1 : 0;\n    if (cmd == F_GETLK && result == 0) lock->l_type = F_UNLCK;\n' +
    '  } else if (cmd == F_SETFD || cmd == F_SETFL) {\n    result = fcntl(fd, cmd, va_arg(more, int));\n  } else {\n    result = fcntl(fd, cmd);\n  }\n  va_end(more);\n  return result;\n}\n#define fcntl gocoder_fcntl\n#endif\n',
  // What the library of C++ does when one of its checks fails: say why. Its own does not, but for the mode DEBUG.
  '__assertion_handler': '#include <__config>\n#include <__verbose_abort>\n#define _LIBCPP_ASSERTION_HANDLER(message) _LIBCPP_VERBOSE_ABORT("%s", message)\n',
}

// CC_CHECKS is what a program with checks calls when it does something wrong: see CHECKED. Clang puts the calls in, and has
// no such functions for WebAssembly. Each says where and what, in the last line of stderr, and ends the program. What
// Clang gives them is laid out as in compiler-rt/lib/ubsan/ubsan_handlers.h.
const CC_CHECKS = String.raw`#include <errno.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define EACH(name) __attribute__((noreturn, used)) void __ubsan_handle_##name
struct at { const char *file; uint32_t line, column; };
struct type { uint16_t kind, info; char name[]; };
struct typed { struct at at; const struct type *type, *other; };
static _Noreturn void gocoder_stop(const struct at *at, const char *what) {
  fflush(stdout);
  fprintf(stderr, "%s:%u:%u: runtime error: %s\n", at->file ? at->file : "?", at->line, at->column, what);
  abort();
}
static const char *gocoder_value(char *to, const struct type *t, uintptr_t v) {
  int bits = t->kind == 0 ? 1 << (t->info >> 1) : 0;
  if (!bits || bits > 64) return "a value";
  uint64_t n = bits > 32 ? *(uint64_t *)v : v;
  if (t->info & 1) snprintf(to, 24, "%lld", bits > 32 ? (long long)n : (long long)((int64_t)(n << (64 - bits)) >> (64 - bits)));
  else snprintf(to, 24, "%llu", (unsigned long long)n);
  return to;
}
static _Noreturn void gocoder_overflow(const struct typed *d, uintptr_t a, const char *sign, uintptr_t b) {
  char x[24], y[24], s[300];
  snprintf(s, sizeof s, "overflow: %s %s %s does not fit in %s", gocoder_value(x, d->type, a), sign, gocoder_value(y, d->type, b), d->type->name);
  gocoder_stop(&d->at, s);
}
EACH(add_overflow_abort)(struct typed *d, uintptr_t a, uintptr_t b) { gocoder_overflow(d, a, "+", b); }
EACH(sub_overflow_abort)(struct typed *d, uintptr_t a, uintptr_t b) { gocoder_overflow(d, a, "-", b); }
EACH(mul_overflow_abort)(struct typed *d, uintptr_t a, uintptr_t b) { gocoder_overflow(d, a, "*", b); }
EACH(negate_overflow_abort)(struct typed *d, uintptr_t a) {
  char x[24], s[300];
  snprintf(s, sizeof s, "overflow: -(%s) does not fit in %s", gocoder_value(x, d->type, a), d->type->name);
  gocoder_stop(&d->at, s);
}
static int gocoder_is_zero(const struct type *t, uintptr_t v) {
  int bits = t->kind == 0 ? 1 << (t->info >> 1) : 0;
  if (bits <= 32) return bits && !v;
  for (int i = 0; i < bits / 8; i++) if (((const char *)v)[i]) return 0;
  return 1;
}
EACH(divrem_overflow_abort)(struct typed *d, uintptr_t a, uintptr_t b) {
  char x[24], y[24], s[300];
  if (gocoder_is_zero(d->type, b)) gocoder_stop(&d->at, "division by zero");
  snprintf(s, sizeof s, "overflow: %s / %s does not fit in %s", gocoder_value(x, d->type, a), gocoder_value(y, d->type, b), d->type->name);
  gocoder_stop(&d->at, s);
}
EACH(shift_out_of_bounds_abort)(struct typed *d, uintptr_t a, uintptr_t b) {
  char x[24], y[24], s[300];
  snprintf(s, sizeof s, "wrong shift: %s by %s bits, of %s", gocoder_value(x, d->type, a), gocoder_value(y, d->other, b), d->type->name);
  gocoder_stop(&d->at, s);
}
EACH(out_of_bounds_abort)(struct typed *d, uintptr_t i) {
  char x[24], s[300];
  snprintf(s, sizeof s, "index %s is outside of %s", gocoder_value(x, d->other, i), d->type->name);
  gocoder_stop(&d->at, s);
}
EACH(type_mismatch_v1_abort)(struct { struct at at; const struct type *type; unsigned char align, kind; } *d, uintptr_t p) {
  char s[300];
  if (!p) snprintf(s, sizeof s, "a null pointer is used as %s", d->type->name);
  else if (p & (((uintptr_t)1 << d->align) - 1)) snprintf(s, sizeof s, "a pointer to an address that %s cannot have, as it is not aligned", d->type->name);
  else snprintf(s, sizeof s, "there is no room for %s at this address", d->type->name);
  gocoder_stop(&d->at, s);
}
EACH(alignment_assumption_abort)(struct at *at, uintptr_t p, uintptr_t a, uintptr_t o) { gocoder_stop(at, "a pointer is not aligned as the code says"); }
EACH(pointer_overflow_abort)(struct at *at, uintptr_t p, uintptr_t q) { gocoder_stop(at, p ? "a pointer moved past the end of memory" : "a null pointer was moved"); }
EACH(builtin_unreachable)(struct at *at) { gocoder_stop(at, "it came to a place that the code says it never comes to"); }
EACH(missing_return)(struct at *at) { gocoder_stop(at, "a function that gives a value ended without return"); }
EACH(vla_bound_not_positive_abort)(struct typed *d, uintptr_t n) { gocoder_stop(&d->at, "an array with a size below 1"); }
EACH(float_cast_overflow_abort)(struct typed *d, uintptr_t v) {
  char s[300];
  snprintf(s, sizeof s, "a value of %s does not fit in %s", d->type->name, d->other->name);
  gocoder_stop(&d->at, s);
}
EACH(load_invalid_value_abort)(struct typed *d, uintptr_t v) {
  char s[300];
  snprintf(s, sizeof s, "a value that %s cannot have: it may never have been set", d->type->name);
  gocoder_stop(&d->at, s);
}
EACH(invalid_builtin_abort)(struct at *at) { gocoder_stop(at, "zero was given to a function that counts its bits"); }
EACH(nonnull_arg_abort)(struct at *at) { gocoder_stop(at, "a null pointer was given to a function that takes none"); }
EACH(nullability_arg_abort)(struct at *at) { gocoder_stop(at, "a null pointer was given to a function that takes none"); }
EACH(nonnull_return_v1_abort)(struct at *d, struct at *at) { gocoder_stop(at, "a function that never gives null gave it"); }
EACH(nullability_return_v1_abort)(struct at *d, struct at *at) { gocoder_stop(at, "a function that never gives null gave it"); }
// The library of C++ calls this one, std::__libcpp_verbose_abort. Its own does not write what the program printed.
_Noreturn void gocoder_library(const char *format, ...) __asm__("_ZNSt3__222__libcpp_verbose_abortEPKcz");
_Noreturn void gocoder_library(const char *format, ...) {
  va_list more;
  fflush(stdout);
  va_start(more, format);
  vfprintf(stderr, format, more);
  abort();
}

// Memory of malloc and new. With -fsanitize=address Clang calls __asan_load4 and so on before each use of memory, and
// the linker gives the calls of malloc, free and some others to the __wrap_ functions here: see WRAPPED.
void *__real_malloc(size_t);
void __real_free(void *);
// One byte says how many of 8 bytes of memory may be used: 0 all, 1 to 7 only the first ones, below 0 none. Only pieces
// of 64 KB with something of malloc in them have such bytes, so all other memory may be used.
enum { PIECE = 16, EDGE = 16, OUTSIDE = -1, FREED = -2, FILL = 0xa5, UNSET = 0xbe, LIVE = 0x4c495645, GONE = 0x474f4e45 };
static const size_t KEEP = 32 << 20; // bytes of freed blocks that are kept, so that a use of them is seen
static signed char *gocoder_shadow[1 << (32 - PIECE)];
// A block has at least EDGE bytes that are not to be used at both ends. This stands right before what the program gets.
struct block { uint32_t size, state, back; struct block *next; }; // back is how far before that the memory of __real_malloc begins
static struct block *gocoder_first, *gocoder_last; // of the freed ones
static size_t gocoder_kept;

static _Noreturn void gocoder_wrong(const char *what) {
  fflush(stdout);
  fprintf(stderr, "runtime error: %s\n", what);
  abort();
}
// gocoder_mark says for size bytes from at, a multiple of 8, whether they may be used.
static void gocoder_mark(uintptr_t at, size_t size, int how) {
  while (size > 0) {
    size_t in = at & ((1 << PIECE) - 1), n = (1 << PIECE) - in;
    if (n > size) n = size;
    signed char *s = gocoder_shadow[at >> PIECE];
    if (!s) {
      s = __real_malloc(1 << (PIECE - 3));
      if (!s) return; // there is no room to look after it
      gocoder_shadow[at >> PIECE] = memset(s, 0, 1 << (PIECE - 3));
    }
    memset(s + (in >> 3), how, (n + 7) >> 3);
    if (how == 0 && (n & 7)) s[(in + n) >> 3] = n & 7;
    at += n;
    size -= n;
  }
}
static inline int gocoder_bad(uintptr_t at) {
  const signed char *s = gocoder_shadow[at >> PIECE];
  if (!s) return 0;
  int how = s[(at & ((1 << PIECE) - 1)) >> 3];
  return how && (int)(at & 7) >= how;
}
static __attribute__((noinline)) _Noreturn void gocoder_report(uintptr_t at, size_t size, int writes) {
  const char *does = writes ? "writes" : "reads";
  char s[200];
  for (; size > 1 && !gocoder_bad(at); size--) at++;
  int freed = gocoder_shadow[at >> PIECE][(at & ((1 << PIECE) - 1)) >> 3] == FREED;
  const struct block *b = NULL;
  for (uintptr_t p = at & ~(uintptr_t)7; !b && p > 1024; p -= 8) {
    const struct block *c = (const struct block *)p;
    if ((c->state == LIVE || c->state == GONE) && c->back >= EDGE + sizeof *c && c->back <= p) b = c;
  }
  if (!b) gocoder_wrong(writes ? "it writes memory that is not its own" : "it reads memory that is not its own");
  uintptr_t start = (uintptr_t)(b + 1), end = start + b->size;
  if (freed) snprintf(s, sizeof s, "it %s memory after it was freed: byte %u of a block of %u bytes", does, (unsigned)(at - start), (unsigned)b->size);
  else if (at == end) snprintf(s, sizeof s, "it %s right past the end of a block of %u bytes", does, (unsigned)b->size);
  else if (at > end) snprintf(s, sizeof s, "it %s %u bytes past the end of a block of %u bytes", does, (unsigned)(at - end), (unsigned)b->size);
  else snprintf(s, sizeof s, "it %s %u bytes before a block of %u bytes", does, (unsigned)(start - at), (unsigned)b->size);
  gocoder_wrong(s);
}
static inline void gocoder_check(uintptr_t at, size_t size, int writes) {
  if (__builtin_expect(gocoder_bad(at) || gocoder_bad(at + size - 1), 0)) gocoder_report(at, size, writes);
}
static void gocoder_range(const void *from, size_t size, int writes) {
  uintptr_t at = (uintptr_t)from;
  if (size == 0) return;
  gocoder_check(at, size, writes);
  for (uintptr_t p = (at | 7) + 1; p < at + size; p += 8) if (gocoder_bad(p)) gocoder_report(at, size, writes);
}
#define USE(n) void __asan_load##n(uintptr_t at) { gocoder_check(at, n, 0); } void __asan_store##n(uintptr_t at) { gocoder_check(at, n, 1); }
USE(1) USE(2) USE(4) USE(8) USE(16)
void __asan_loadN(uintptr_t at, size_t n) { gocoder_range((void *)at, n, 0); }
void __asan_storeN(uintptr_t at, size_t n) { gocoder_range((void *)at, n, 1); }
void *__asan_memmove(void *to, const void *from, size_t n) { gocoder_range(from, n, 0); gocoder_range(to, n, 1); return memmove(to, from, n); }
void *__asan_memcpy(void *to, const void *from, size_t n) { return __asan_memmove(to, from, n); }
void *__asan_memset(void *to, int c, size_t n) { gocoder_range(to, n, 1); return memset(to, c, n); }
void __asan_init(void) {}
void __asan_version_mismatch_check_v8(void) {}
void __asan_handle_no_return(void) {}
// The library of C++ would say here which part of a vector is in use. operator[] and iterators see that already.
void __sanitizer_annotate_contiguous_container(const void *a, const void *b, const void *c, const void *d) {}
void __sanitizer_annotate_double_ended_contiguous_container(const void *a, const void *b, const void *c, const void *d, const void *e, const void *f) {}

static size_t gocoder_whole(const struct block *b) { return b->back + ((b->size + 7) & ~(size_t)7) + EDGE; }
// gocoder_forget gives the oldest freed blocks back, until not more than most bytes of them are left.
static void gocoder_forget(size_t most) {
  while (gocoder_kept > most) {
    struct block *b = gocoder_first;
    gocoder_first = b->next;
    if (!gocoder_first) gocoder_last = NULL;
    size_t whole = gocoder_whole(b);
    char *base = (char *)(b + 1) - b->back;
    gocoder_kept -= whole;
    gocoder_mark((uintptr_t)base, whole, 0);
    b->state = 0;
    __real_free(base);
  }
}
static void *gocoder_take(size_t size, size_t align) {
  if (align < 16) align = 16;
  size_t front = (EDGE + sizeof(struct block) + align - 1) & ~(align - 1);
  if (align > 1 << 24 || size > (1u << 30)) { errno = ENOMEM; return NULL; }
  size_t used = (size + 7) & ~(size_t)7, all = front + align + used + EDGE;
  char *base = __real_malloc(all);
  if (!base) { gocoder_forget(0); base = __real_malloc(all); }
  if (!base) return NULL;
  char *p = (char *)(((uintptr_t)base + front + align - 1) & ~(uintptr_t)(align - 1));
  struct block *b = (struct block *)p - 1;
  *b = (struct block){ size, LIVE, p - base, NULL };
  gocoder_mark((uintptr_t)base, gocoder_whole(b), OUTSIDE);
  gocoder_mark((uintptr_t)p, size, 0);
  memset(p + size, FILL, used - size + EDGE);
  return p;
}
// gocoder_block gives the block of a pointer that is to be freed.
static struct block *gocoder_block(void *p, const char *does) {
  struct block *b = (struct block *)p - 1;
  char s[200];
  if (((uintptr_t)p & 15) || (uintptr_t)p < 1024 || (b->state != LIVE && b->state != GONE)) {
    snprintf(s, sizeof s, "%s of a pointer that is not the start of a block of malloc or new", does);
    gocoder_wrong(s);
  }
  if (b->state == GONE) {
    snprintf(s, sizeof s, "%s of a block of %u bytes that was freed already", does, (unsigned)b->size);
    gocoder_wrong(s);
  }
  // The functions of the C library do not call __asan_store4, but what they write stays.
  const unsigned char *end = (unsigned char *)p + ((b->size + 7) & ~(size_t)7) + EDGE;
  for (const unsigned char *e = (unsigned char *)p + b->size; e < end; e++) if (*e != FILL) {
    snprintf(s, sizeof s, "something wrote past the end of a block of %u bytes before this %s, such as sprintf", (unsigned)b->size, does);
    gocoder_wrong(s);
  }
  return b;
}
void *__wrap_malloc(size_t n) {
  void *p = gocoder_take(n, 16);
  return p ? memset(p, UNSET, n) : NULL; // not 0, which would hide that nothing was set
}
void *__wrap_calloc(size_t n, size_t each) {
  size_t all;
  if (__builtin_mul_overflow(n, each, &all)) { errno = ENOMEM; return NULL; }
  void *p = gocoder_take(all, 16);
  return p ? memset(p, 0, all) : NULL;
}
void __wrap_free(void *p) {
  if (!p) return;
  struct block *b = gocoder_block(p, "free");
  gocoder_mark((uintptr_t)p, (b->size + 7) & ~(size_t)7, FREED);
  b->state = GONE;
  if (gocoder_last) gocoder_last->next = b;
  else gocoder_first = b;
  gocoder_last = b;
  gocoder_kept += gocoder_whole(b);
  gocoder_forget(KEEP);
}
void *__wrap_realloc(void *p, size_t n) {
  if (!p) return __wrap_malloc(n);
  struct block *b = gocoder_block(p, "realloc");
  void *to = __wrap_malloc(n);
  if (!to) return NULL;
  memcpy(to, p, b->size < n ? b->size : n);
  __wrap_free(p);
  return to;
}
void *__wrap_aligned_alloc(size_t align, size_t n) { return gocoder_take(n, align); }
void *__wrap_memalign(size_t align, size_t n) { return gocoder_take(n, align); }
int __wrap_posix_memalign(void **to, size_t align, size_t n) {
  void *p = gocoder_take(n, align);
  if (!p) return ENOMEM;
  *to = p;
  return 0;
}
size_t __wrap_malloc_usable_size(void *p) { return p ? ((struct block *)p - 1)->size : 0; }
size_t __wrap_strlen(const char *s) {
  for (size_t n = 0;; n++) {
    gocoder_check((uintptr_t)s + n, 1, 0);
    if (!s[n]) return n;
  }
}
char *__wrap_strcpy(char *to, const char *from) { return __asan_memmove(to, from, __wrap_strlen(from) + 1); }
char *__wrap_strcat(char *to, const char *from) { __wrap_strcpy(to + __wrap_strlen(to), from); return to; }
`

const ccode = (function () {
  const SOURCE = /\.(c|cc|cpp|cxx)$/
  const CODE = /\.(c|cc|cpp|cxx|h|hh|hpp|hxx)$/
  const LEFT_OUT = /(^|\/)(\.git|\.gocoder|node_modules|CMakeFiles)\//
  // What a program does not get, as it can read all that it is given: files that hold keys.
  const KEYS = /\.(pem|key|p12|pfx|jks|keystore)$|(^|\/)(id_(rsa|dsa|ecdsa|ed25519)|\.npmrc|\.netrc|\.pgpass|\.git-credentials|credentials(\.json)?|service-account[^/]*\.json)$/i
  const HEADERS = '.gocoder/cc' // a project has no files of its own there
  // A K&R function, int f(a) int a; { }, is still C17: a warning for each would hide the others.
  const FLAGS = { c: ['-std=gnu17', '-Wno-deprecated-non-prototype'], cpp: ['-std=gnu++17', '-fno-exceptions'],
    both: ['-O1', '-Wall', '-Wextra', '-Wno-unused-parameter', '-isystem', HEADERS, '-D_WASI_EMULATED_SIGNAL', '-D_WASI_EMULATED_PROCESS_CLOCKS', '-D_WASI_EMULATED_GETPID', '-D_WASI_EMULATED_MMAN'] }
  // With checks a program ends at the first overflow, wrong index, null pointer and so on, and C++ also at wrong use of
  // its library. Left out are two: vptr needs what is not there, and function would stop old C without prototypes.
  // The mode DEBUG of the library goes through a whole std::map at each change, and can take a hundred times as long.
  // Without inlining each function is in the stack of a crash, for some 12% of the time. The driver has no address
  // sanitizer for WebAssembly, but the compiler does. It calls a function for each use of memory, as what it would put in
  // the program itself, also for the stack and for global variables, needs memory at a fixed place.
  const CHECKED = { both: ['-fno-inline', '-fsanitize=undefined', '-fno-sanitize=vptr,function', '-fno-sanitize-recover=all',
    '-Xclang', '-fsanitize=address'].concat(['-asan-instrumentation-with-call-threshold=0', '-asan-stack=0', '-asan-globals=0'].flatMap(function (flag) { return ['-mllvm', flag] })), cpp: ['-D_LIBCPP_HARDENING_MODE=_LIBCPP_HARDENING_MODE_EXTENSIVE'] }
  // The stack is 8 MB, as on a desktop, and stands first, so that a program that uses more stops instead of writing
  // over its own data. A program gets at most 512 MB.
  const LINK = ['-lwasi-emulated-signal', '-lwasi-emulated-process-clocks', '-lwasi-emulated-getpid', '-lwasi-emulated-mman',
    '-Wl,-z,stack-size=8388608,--stack-first,--max-memory=536870912']
  // With checks these are those of CC_CHECKS, in the program and in the libraries.
  const WRAPPED = ['malloc', 'calloc', 'realloc', 'free', 'aligned_alloc', 'memalign', 'posix_memalign', 'malloc_usable_size', 'strlen', 'strcpy', 'strcat'].map(function (name) { return '-Wl,--wrap=' + name })
  const LIMITS = { output: 1000000, files: 64 << 20 }      // bytes that a program may print, and that its files may take
  const SNAPSHOT = 64 << 20                                // bytes of a project that it gets
  const COMPILE_MS = 120000
  const IDLE = 5 * 60 * 1000 // the compiler has some hundred MB, so it ends when nobody used it for so long

  // ---- What a project has ----

  // rootOf gives the project of a file or folder: that of gocoder.projects, a repository, or else its folder.
  function rootOf(path, isFolder) {
    path = trimSlashes(path)
    const project = path.startsWith(PROJECTS + '/') ? path.split('/').slice(0, PROJECTS.split('/').length + 1).join('/')
      : (/^home\/src\/[\w-]+(?:\.[\w-]+)+\/[^/]+\/[^/]+/.exec(path) || [''])[0]
    return project && (isFolder || project !== path) ? project : isFolder ? path : getPath(path)
  }
  // Folders that hold projects, not one of their own: a program in a file there gets only the files beside it.
  const HOLDER = /^(home(\/src(\/(projects|shared|examples|[\w-]+(\.[\w-]+)+(\/[^/]+)?))?)?)?$/
  function namesOf(root) {
    if (HOLDER.test(root)) return easyfs.readdir('/' + root).filter(function (name) { return !easyfs.stat('/' + root + '/' + name).isDirectory })
    return projectFiles(root).filter(function (name) { return !LEFT_OUT.test(name) })
  }
  const QUIET = /\/\/[^\n]*|\/\*[^]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g // comments, and what is in quotes
  const plain = function (text) { return text.replace(QUIET, ' ') }
  const quiet = function (text) { return text.replace(QUIET, function (part) { return part.replace(/[^\n]/g, ' ') }) } // with every line where it was
  const MAIN = /(?:^|[\n;}])[ \t\w]{0,80}?\bmain\s*\([^)]*\)\s*(?:noexcept\s*)?(?:->\s*int\s*)?(?:\w[\w\s*,\[\]]{0,80};\s*){0,4}\{/ // also main(argc, argv) int argc; char **argv; {
  const isTest = function (name) { return /(^|\/)tests?\//i.test(name) || /(^|[_.-])tests?([_.-]|$)/i.test(name.split('/').pop().replace(/\.\w+$/, '')) }

  // look reads the C and C++ files of a project: { names, code: { file: { main, includes } } }. What it knows of a
  // file is kept until its text changes.
  const seen = new Map()
  // hasSureMain tells whether a text has a main that is there without more being defined: not in #ifdef TEST_LIST or
  // #if 0. One after #else or #ifndef counts.
  function hasSureMain(text) {
    return Array.from(text.matchAll(new RegExp(MAIN.source, 'g'))).some(function (at) {
      const open = []
      text.slice(0, at.index + at[0].length).split('\n').forEach(function (row) {
        const m = /^\s*#\s*(ifdef|ifndef|if|elif|else|endif)\b\s*(.*)$/.exec(row)
        if (!m) return
        if (m[1] === 'endif') open.pop()
        else if (m[1] === 'else' || m[1] === 'elif') open[open.length - 1] = m[1] === 'elif'
        else open.push(m[1] === 'ifdef' || m[1] === 'if' && !/^\s*(1\b|!)/.test(m[2]))
      })
      return !open.some(Boolean)
    })
  }

  function look(root) {
    const names = namesOf(root)
    const code = {}
    names.filter(function (name) { return CODE.test(name) }).forEach(function (name) {
      const path = '/' + root + '/' + name
      const text = easyfs.readTextFile(path)
      let known = seen.get(path)
      if (!known || known.text !== text) {
        const bare = SOURCE.test(name) ? plain(text) : ''
        const main = MAIN.test(bare)
        known = { text: text, sure: main && hasSureMain(bare), main: main, defines: SOURCE.test(name) ? definedIn(bare) : null,
          includes: Array.from(text.matchAll(/^[ \t]*#[ \t]*include[ \t]*["<]([^">\n]+)[">]/gm), function (m) { return m[1] }) }
        seen.set(path, known)
      }
      code[name] = Object.assign({}, known)
    })
    // One that is not sure counts only when no other program, a test aside, is.
    if (Object.keys(code).some(function (name) { return code[name].sure && !isTest(name) })) Object.keys(code).forEach(function (name) { code[name].main = code[name].sure })
    return { names: names, code: code }
  }

  // longIn gives the line of the first long of a text, or 0. long long and long double are as large here as elsewhere.
  function longIn(text) {
    const bare = quiet(text)
    const at = bare.search(/(?<!\blong\s+)\blong\b(?!\s+(long|double)\b)/)
    return at < 0 ? 0 : bare.slice(0, at).split('\n').length
  }
  // longNote says, once for each project until the page loads again, that long is smaller here: { file, line, message }, or null. A program that is
  // right on a Mac or Linux can be wrong here without any warning of the compiler.
  const longTold = new Set()
  function longNote(root, target) {
    if (longTold.has(root)) return null
    const project = look(root)
    const file = filesOf(project, target).find(function (name) { return longIn(project.code[name].text) > 0 })
    if (!file) return null
    longTold.add(root)
    const line = longIn(project.code[file].text)
    return { file: file, line: line, message: 'long has 32 bits here, and 64 on a Mac or Linux, so numbers above 2147483647 go wrong only here. Use int64_t for those. The first long is in ' + file + ':' + line }
  }

  // filesOf gives the files of the project that a program is made of, with the headers.
  function filesOf(project, target) {
    if (!project.code[target.name]) return []
    return Array.from(new Set(target.sources.concat(Array.from(sourcesOf(target.name, project).reads)))).filter(function (name) { return project.code[name] }).sort()
  }
  // placeOf finds where the first of some functions, such as Book::cancel, is written: { file, line }, or null. One that
  // could be in two places is left out.
  function placeOf(root, target, names) {
    const project = look(root)
    const files = filesOf(project, target)
    for (const name of names) {
      const last = name.split('::').pop()
      if (!/^[A-Za-z_]\w*$/.test(last)) continue
      const found = []
      files.forEach(function (file) { bodiesIn(project.code[file].text, last).forEach(function (line) { found.push({ file: file, line: line }) }) })
      if (found.length === 1) return found[0]
    }
    return null
  }
  // bodiesIn gives the lines of a text where the function name has its body. It looks only so far after each use of the
  // name, as a file can have thousands of them.
  const LONGEST_HEAD = 2000 // characters of the parameters, and of what stands between them and the {
  function bodiesIn(text, name) {
    const bare = quiet(text)
    const lines = []
    for (const at of bare.matchAll(new RegExp('\\b' + name + '[ \\t]*\\(', 'g'))) {
      let end = at.index + at[0].length
      const most = end + LONGEST_HEAD
      for (let deep = 1; deep > 0 && end < most && end < bare.length; end++) {
        if (bare[end] === '(') deep++
        else if (bare[end] === ')') deep--
        else if (/[;{}]/.test(bare[end])) break
      }
      if (bare[end - 1] !== ')') continue
      if (!/^(?:[^;{}()]*|\s*\n(?:[^;{}()]*;)+\s*)\{/.test(bare.slice(end, end + LONGEST_HEAD))) continue // also old C, with its types before the {
      const before = bare.slice(Math.max(bare.lastIndexOf('\n', at.index - 1) + 1, at.index - 200), at.index).replace(/(\w+::)+$/, '')
      if (/([=(!|?,<+\-/.:]|&&|\b(if|while|for|switch|return|else|do))\s*$/.test(before)) continue // it is called there
      lines.push(bare.slice(0, at.index).split('\n').length)
    }
    return lines
  }

  // foldersOf gives the folders in which the compiler looks for headers.
  function foldersOf(names) {
    return [''].concat(['include', 'inc', 'src'].filter(function (dir) { return names.some(function (name) { return name.startsWith(dir + '/') }) }))
  }

  // sourcesOf gives the files that a program is made of, and only those: the one with its main, the sources that go
  // with the headers that these include (sum.h and sum.c), and, when its folder has no other program than tests, the
  // other sources of that folder.
  function sourcesOf(entry, project) {
    const code = project.code
    const folders = foldersOf(project.names)
    const parts = Object.keys(code).filter(function (name) { return SOURCE.test(name) && !code[name].main })
    const stem = function (name) { return name.split('/').pop().replace(/\.\w+$/, '') }
    const beside = Object.keys(code).filter(function (name) { return getPath(name) === getPath(entry) && code[name].main && !isTest(name) })
    const sources = new Set([entry])
    if (beside.length < 2) parts.forEach(function (name) { if (getPath(name) === getPath(entry) && (isTest(entry) || !isTest(name))) sources.add(name) })
    const included = new Set()
    const queue = Array.from(sources)
    const done = new Set()
    while (queue.length > 0) {
      const name = queue.shift()
      if (done.has(name)) continue
      done.add(name)
      code[name].includes.forEach(function (text) {
        const file = [getPath(name)].concat(folders).map(function (dir) { return joinPath(dir, text) }).find(function (path) { return path !== null && code[path] })
        if (!file) return // of the standard library, or not there: the compiler says so
        queue.push(file)
        if (SOURCE.test(file)) { included.add(file); return }
        const same = parts.filter(function (part) { return stem(part) === stem(file) })
        const near = same.filter(function (part) { return getPath(part) === getPath(file) })
        ;(near.length > 0 ? near : same.length === 1 ? same : []).forEach(function (part) { sources.add(part); queue.push(part) })
      })
    }
    included.forEach(function (name) { if (name !== entry) sources.delete(name) }) // it is a part of another one
    return { sources: [entry].concat(Array.from(sources).filter(function (name) { return name !== entry }).sort()), reads: done }
  }

  // definedIn gives the functions and variables that a text defines for other files, such as run and Stack::push: what
  // stands outside any function. text has no comments, and nothing in quotes.
  function definedIn(text) {
    const names = new Set()
    const scopes = [] // of the braces that are open: a name, or '' for extern "C"
    text = text.replace(/^[ \t]*#(?:[^\n\\]|\\[^])*/gm, '')
    let from = 0
    const full = function (name) { return scopes.filter(Boolean).concat(name).join('::') }
    const variable = function (part) {
      if (/\b(extern|typedef|using|static|friend|return|class|struct\s+\w+\s*$|enum)\b/.test(part) || /[()]/.test(part.split('=')[0])) return
      // int a = 1, *b, c[2]: the first has the type before it.
      part.replace(/\([^()]*\)/g, '').replace(/=[^,]*/g, '').split(',').forEach(function (one, i) {
        const m = (i === 0 ? /[\w>][\s*&]+((?:\w+::)*\w+)\s*(?:\[[^\]]*\]\s*)*$/ : /^[\s*&]*(\w+)\s*(?:\[[^\]]*\]\s*)*$/).exec(one)
        if (m) names.add(full(m[1]))
      })
    }
    for (let i = 0; i < text.length; i++) {
      const c = text[i]
      if (c === ';') { variable(text.slice(from, i)); from = i + 1 } else if (c === '}') { scopes.pop(); from = i + 1 } else if (c === '{') {
        const part = text.slice(from, i)
        const space = /\bnamespace\b\s*([\w:]*)\s*$/.exec(part)
        const kind = /\b(?:class|struct|union)\s+(\w+)[^(){};=]*$/.exec(part)
        if (space || kind && !part.includes('=') || /^\s*extern\s*$/.test(part)) {
          scopes.push(space ? space[1] : kind ? kind[1] : '')
          from = i + 1
          continue
        }
        const f = !/=\s*$/.test(part) && /((?:[\w~]+\s*(?:<[^<>()]*>)?\s*::\s*)*(?:operator\s*(?:\(\s*\)|[^\s\w(]+)|~?\w+))\s*\(/.exec(part)
        if (f && !/\bstatic\b/.test(part)) names.add(full(f[1].replace(/\s+/g, '')))
        else if (!f) variable(part.replace(/=?\s*$/, ''))
        let depth = 1 // what is inside is of the function
        while (++i < text.length && depth > 0) depth += text[i] === '{' ? 1 : text[i] === '}' ? -1 : 0
        i--
        from = i + 1
      }
    }
    return names
  }

  // definers finds the other sources that have what the linker did not find, when only one file has it. A folder with a
  // program of its own is that program's.
  function definers(root, target, problems) {
    const code = look(root).code
    const under = function (name, dir) { return dir === '' || name.startsWith(dir + '/') }
    const others = Object.keys(code).filter(function (name) { return code[name].main && !isTest(name) && !under(target.name, getPath(name)) }).map(getPath)
    const parts = Object.keys(code).filter(function (name) {
      return SOURCE.test(name) && !code[name].main && !target.sources.includes(name) && !others.some(function (dir) { return under(name, dir) })
    })
    const more = new Set()
    problems.forEach(function (p) {
      const m = /undefined symbol: ((?:[\w~]+::)*(?:operator(?:\(\)|[^\s\w(]+)|[\w~]+))(?:\(|$)/.exec(p.message)
      const kind = /undefined symbol: (?:vtable|typeinfo) for ([\w:]+)$/.exec(p.message) // it is where the functions of the class are
      const found = parts.filter(function (name) {
        const defines = code[name].defines
        return m ? defines.has(m[1]) : kind ? Array.from(defines).some(function (one) { return one.startsWith(kind[1] + '::') && !code[name].text.includes('class ' + kind[1].split('::').pop() + ' ') }) : false
      })
      if (found.length === 1) more.add(found[0])
    })
    return Array.from(more).sort()
  }

  // targetsOf gives the programs and tests of a project: { name, kind, sources }.
  function targetsOf(root) {
    const project = look(root)
    return Object.keys(project.code).filter(function (name) { return project.code[name].main }).sort().map(function (name) {
      return Object.assign({ name: name, kind: isTest(name) ? 'test' : 'program' }, sourcesOf(name, project))
    })
  }

  const shown = function (t) { return { name: t.name, kind: t.kind, sources: t.sources } }

  // The program that the person chose is remembered for each project, in this browser.
  const slot = function (root, kind) { return 'gocoder.cc.' + kind + '.' + root }
  function remembered(root, kind) { try { return localStorage.getItem(slot(root, kind)) || '' } catch (err) { return '' } }
  function remember(root, kind, name) { try { localStorage.setItem(slot(root, kind), name) } catch (err) {} }

  // pick finds the program that a run means. With several, and none chosen, it throws target, with their names.
  function pick(root, kind, options) {
    const all = targetsOf(root)
    let list = all.filter(function (t) { return t.kind === kind })
    if (list.length === 0 && kind === 'program') list = all // such as a lone test.c
    if (options.sources !== undefined) {
      if (!Array.isArray(options.sources) || options.sources.length === 0) throw new ApiError('input', 'sources is a list of the C and C++ files of the program')
      const names = namesOf(root)
      const wrong = options.sources.find(function (name) { return typeof name !== 'string' || !SOURCE.test(name) || !names.includes(name) })
      if (wrong !== undefined) throw new ApiError('missing', 'the project has no source file ' + wrong)
      const name = options.target || options.sources[0]
      return { target: { name: name, kind: kind, sources: Array.from(new Set(options.sources)) }, list: all }
    }
    if (options.target !== undefined) {
      const found = all.find(function (t) { return t.name === options.target })
      if (!found) throw Object.assign(new ApiError('missing', 'there is no program ' + options.target + ', a C or C++ file with a main function', all.length > 0 ? 'There are: ' + all.map(function (t) { return t.name }).join(', ') : ''))
      return { target: found, list: list }
    }
    if (list.length === 0) {
      throw new ApiError('missing', kind === 'test' ? 'there is no test: a C or C++ file with a main function and test in its name, such as sum_test.c'
        : 'there is no C or C++ file with a main function to run')
    }
    const open = options.open && (kind === 'test' ? list : all).find(function (t) { return t.name === options.open })
    if (open) return { target: open, list: list }
    const last = list.find(function (t) { return t.name === remembered(root, kind) })
    const uses = options.open ? list.filter(function (t) { return t.sources.includes(options.open) }) : []
    const target = list.length === 1 ? list[0] : last && (uses.length === 0 || uses.includes(last)) ? last : uses.length === 1 ? uses[0] : last
    if (target) return { target: target, list: list }
    throw Object.assign(new ApiError('target', 'there are ' + list.length + (kind === 'test' ? ' tests' : ' programs') + ': choose one', 'Pass target, one of: ' + list.map(function (t) { return t.name }).join(', ')),
      { details: { targets: list.map(shown) } })
  }

  // withHeaders adds CC_HEADERS and CC_CHECKS, for the compiler only: the program does not see them.
  function withHeaders(files) {
    const all = Object.assign({}, files, { [HEADERS + '/checks.c']: CC_CHECKS })
    Object.keys(CC_HEADERS).forEach(function (name) { all[HEADERS + '/' + name] = CC_HEADERS[name] })
    return all
  }

  // homeOf gives the folder that a program runs in: that of its file, as with a terminal there. One in src or tests
  // runs at the top of the project, as with make, unless there are files for it to read beside it.
  function homeOf(name, names) {
    const dir = getPath(name)
    if (!/^(src|source|tests?)(\/|$)/.test(dir)) return dir
    return names.some(function (one) { return getPath(one) === dir && !CODE.test(one) && !/(^|\/)(\.[^/]*|makefile|cmakelists\.txt|[^/]*\.(md|mk|cmake|am|in|build|tpp|inl|ipp))$/i.test(one) }) ? dir : ''
  }

  // snapshot copies the files of a project, without those that hold keys.
  function snapshot(root) {
    const files = {}
    let size = 0
    namesOf(root).forEach(function (name) {
      if (secretFile(name) || KEYS.test(name)) return
      const data = easyfs.readFile('/' + root + '/' + name)
      size += data.length
      if (size > SNAPSHOT) throw new ApiError('input', 'the project has more than ' + (SNAPSHOT >> 20) + ' MB of files, which is more than a C or C++ program gets here')
      files[name] = data.slice()
    })
    return files
  }

  // ---- The compiler ----

  let compiler = null
  let ready = null // resolves when the compiler has its files
  let idle = null

  function workerOf(name) {
    const script = Array.from(document.scripts).find(function (s) { return /\/js\/cc\.js/.test(s.src) })
    return new Worker(new URL('js/' + name + (script ? new URL(script.src).search : ''), location.href)) // of the same build
  }
  // send gives the compiler a message, and resolves to its answer.
  function send(worker, message, transfer, onProgress) {
    return new Promise(function (resolve, reject) {
      worker.onmessage = function (event) { if (event.data.progress) { if (onProgress) onProgress(event.data.progress) } else resolve(event.data) }
      worker.onerror = function (event) { event.preventDefault(); reject(new Error(event.message || 'its worker could not be loaded')) }
      worker.postMessage(message, transfer || [])
    })
  }
  function endCompiler() {
    clearTimeout(idle)
    if (compiler) compiler.terminate()
    compiler = ready = null
  }
  function startCompiler(onProgress) {
    if (ready) return ready
    const mine = ready = (async function () {
      onProgress('Getting the C and C++ compiler, ' + CC_CLANG.size + ' the first time …')
      let data
      try { data = await npmFile('@yowasp/clang', CC_CLANG.version, CC_CLANG.integrity) } catch (err) {
        throw new ApiError('assets', 'GoCoder could not get the C and C++ compiler: ' + err.message, 'Check the internet connection, and run it again. The browser keeps the compiler once it has it.')
      }
      const tar = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer())
      const files = untar(tar, function (name) { return name.startsWith('gen/') })
      const parts = {}
      files.forEach(function (bytes, name) { if (name.startsWith('gen/') && name !== 'gen/bundle.js') parts[name.slice(4)] = bytes })
      if (ready !== mine) throw new ApiError('stopped', 'the compiler was stopped')
      onProgress('Starting the compiler …')
      const worker = compiler = workerOf('cc.worker.js')
      const said = await send(worker, { client: new TextDecoder().decode(files.get('gen/bundle.js')), parts: parts }, Object.values(parts).map(function (part) { return part.buffer }))
      if (said.failed) throw new ApiError('assets', 'the C and C++ compiler does not start in this browser: ' + said.failed.message, 'Load the page again. It needs a browser of 2024 or newer.')
      return worker
    })()
    mine.catch(function () { if (ready === mine) endCompiler() }) // the next run tries again
    return mine
  }

  // problemsOf reads what Clang and its linker say: { kind, file, line, column, message }.
  function problemsOf(log) {
    const list = []
    log.split('\n').forEach(function (text) {
      const m = /^(.+?):(\d+):(\d+): (fatal error|error|warning|note): (.*)$/.exec(text)
      if (m) { list.push({ severity: m[4] === 'fatal error' ? 'error' : m[4], file: m[1].replace(/^\.\//, ''), line: Number(m[2]), column: Number(m[3]), message: m[5] }); return }
      const l = /^(?:clang(?:\+\+)?|wasm-ld|lld): (error|warning): (?:(\S+\.(?:c|cc|cpp|cxx)): )?(.*)$/.exec(text)
      if (l) list.push({ severity: l[1], file: l[2] || null, line: null, column: null, message: l[3] })
    })
    return list
  }
  function hintOf(kind, problems, target) {
    const all = problems.map(function (p) { return p.message }).join('\n')
    if (/cannot use '(try|throw)' with exceptions disabled/.test(all)) return 'C++ exceptions do not work in GoCoder yet. Report the error with a return value, such as std::optional, or end the program with std::exit.'
    if (/setjmp|longjmp/i.test(all)) return 'setjmp and longjmp do not work in GoCoder yet.'
    const missing = /undefined symbol: ([^\n]+)/.exec(all)
    if (missing) return missing[1] === 'main' || missing[1] === '__main_void' ? 'A program needs a main function.' : 'The program is made of ' + target.sources.join(', ') + '. No other file of the project clearly has ' + missing[1] + '.'
    const header = /'([^']+)' file not found/.exec(all)
    if (header && /^(pthread|sys\/socket|netinet|arpa|netdb|ncurses|curses|SDL|GL|X11|windows|conio)/.test(header[1])) return 'Programs here have no network, graphics or parts of an operating system.'
    if (header && header[1] === 'bits/stdc++.h') return 'bits/stdc++.h is only in GCC. Include the headers that the program uses, such as <iostream>, <vector> and <algorithm>.'
    if (header) return 'Headers are found beside the file, in the project\'s own folder, and in include, inc and src. The standard library of C and C++ is there; other libraries are not.'
    return ''
  }

  // ---- One run ----

  let runs = 0 // how many the page has started: see goRunner in index.html
  let current = null // the run that is at work: { id, root, target, cancel }
  let count = 0
  const jobs = new Map() // id -> run, the last ones

  function stop(why) {
    if (!current) return false
    current.cancel(new ApiError('stopped', why || 'stopped'))
    return true
  }

  // start begins to build and run a program. on has functions that hear of it: progress(text), print(text, fd).
  function start(root, picked, options, on) {
    const target = Object.assign({}, picked.target)
    const run = { id: 'cc' + Math.random().toString(36).slice(2, 6) + (++count), root: root, target: target, stdout: '', stderr: '', result: null, began: performance.now(), runner: null }
    let cancelled
    const cancel = new Promise(function (resolve, reject) { cancelled = reject })
    cancel.catch(function () {})
    // Everything of the run ends here and now, not a moment later: a newer run may take the compiler in the same breath.
    run.cancel = function (err) {
      if (run.over) return
      run.over = true
      clearTimeout(run.timer)
      if (run.compiling) endCompiler() // it cannot stop in the middle, so a new one takes its place
      if (run.runner) run.runner.terminate()
      if (current === run) current = null
      cancelled(err)
    }
    current = run
    jobs.set(run.id, run)
    if (jobs.size > 10) jobs.delete(jobs.keys().next().value)
    const progress = function (text) { if (!run.over && on && on.progress) on.progress(text) }
    const decoders = { 1: new TextDecoder(), 2: new TextDecoder() }
    const print = function (fd, bytes) {
      const text = decoders[fd].decode(bytes, { stream: true })
      if (fd === 1) run.stdout += text
      else run.stderr += text
      if (!run.over && on && on.print) on.print(text, fd)
    }
    const checks = Boolean(options.checks) && !options.page
    const result = { id: run.id, ok: false, running: false, target: target.name, checks: checks, sources: null, stdout: '', stderr: '', exitCode: null, error: null, diagnostics: [], files: [], timing: {} }

    const work = async function () {
      const files = snapshot(root) // before anything else: what is run is what was there at the click
      const names = Object.keys(files)
      const folders = foldersOf(names).map(function (dir) { return '-I' + (dir || '.') })
      clearTimeout(idle)
      progress(compiler ? '' : 'Getting the C and C++ compiler, ' + CC_CLANG.size + ' the first time …') // another run may have asked for it
      const worker = await startCompiler(progress)
      if (run.over) return
      run.compiling = true
      const began = performance.now()
      const late = new Promise(function (resolve, reject) {
        run.timer = setTimeout(function () { reject(new ApiError('timeout', 'compiling took more than ' + COMPILE_MS / 1000 + ' seconds')) }, COMPILE_MS)
      })
      const problems = function () { return problemsOf((made.log || '').replace(/gocoder-(\d+)\.o/g, function (all, i) { return target.sources[Number(i)] || all })) }
      let made
      let first = null // what the linker said at first: a guess that does not compile must not hide it
      const own = target.sources
      try {
        for (let round = 0; ; round++) {
        made = await Promise.race([late, send(worker, { build: { project: root, version: CC_CLANG.version, files: withHeaders(files), link: options.page ? LINK.concat('-mexec-model=reactor') : checks ? LINK.concat(WRAPPED) : LINK, units: target.sources.map(function (name) {
          const cpp = !name.endsWith('.c')
          return { file: name, cpp: cpp, flags: FLAGS[cpp ? 'cpp' : 'c'].concat(FLAGS.both, checks ? CHECKED.both.concat(cpp ? CHECKED.cpp : []) : [], folders) }
        }).concat(checks ? [{ file: HEADERS + '/checks.c', cpp: false, flags: ['-std=gnu17', '-O2', '-fno-builtin'] }] : []) } }, [], progress)])
        if (run.over) return
        // What is missing may be in a source whose name says nothing, such as core/run.c for app.h.
        const more = made.failed && made.failed.kind === 'link' && round < 10 && !options.fixed ? definers(root, target, problems()) : []
        if (first && made.failed && (made.failed.kind === 'compile' || made.failed.kind === 'link' && more.length === 0)) { if (made.failed.kind === 'compile') result.tried = target.sources.filter(function (name) { return !own.includes(name) }); made = first; target.sources = own; break }
        if (more.length === 0) break
        first = first || made
        target.sources = target.sources.concat(more)
        }
        result.added = target.sources.filter(function (name) { return !own.includes(name) })
      } catch (err) {
        if (!run.over) endCompiler() // it may still be at work
        throw err instanceof ApiError ? err : new ApiError('internal', 'the compiler stopped: ' + err.message)
      } finally {
        clearTimeout(run.timer)
        run.compiling = false
      }
      if (run.over) return
      result.timing.build = Math.round(performance.now() - began)
      result.timing.steps = (made.steps || []).filter(function (step) { return !step.name.startsWith(HEADERS) })
      const log = (made.log || '').replace(/gocoder-(\d+)\.o/g, function (all, i) { return target.sources[Number(i)] || all })
      result.diagnostics = problemsOf(log)
      result.log = log
      if (made.failed) {
        if (made.failed.kind === 'internal') { endCompiler(); throw new ApiError('internal', 'the compiler stopped: ' + made.failed.message) }
        const first = result.diagnostics.find(function (p) { return p.severity === 'error' }) || { message: log.trim().split('\n')[0] || 'it failed', file: null, line: null }
        const errors = result.diagnostics.filter(function (p) { return p.severity === 'error' }).length
        result.error = { kind: made.failed.kind, message: (first.file ? first.file + (first.line ? ':' + first.line : '') + ': ' : '') + first.message + (errors > 1 ? ' (and ' + (errors - 1) + ' more)' : ''), file: first.file, line: first.line }
        const hint = result.tried ? result.tried.join(', ') + ' has what is missing, but does not compile. Open it and click Run, or compile it with its own program, to see why.' : hintOf(made.failed.kind, result.diagnostics, target)
        if (hint) result.hint = hint
        return
      }
      const long = longNote(root, target)
      if (long) result.note = long.message
      run.long = long
      if (on && on.built) on.built(result)
      progress('')
      if (options.page) { run.wasm = made.wasm; result.ok = true; return }
      await execute(made.wasm, files)
    }

    const execute = async function (wasm, files) {
      const runner = run.runner = workerOf('ccrun.worker.js')
      const home = result.folder = homeOf(target.name, Object.keys(files))
      const timeout = options.timeout
      let timer = null
      let ended
      try {
        ended = await new Promise(function (resolve, reject) {
          runner.onerror = function (event) { event.preventDefault(); reject(new ApiError('internal', 'the program could not run: ' + (event.message || 'its worker could not be loaded'))) }
          runner.onmessage = function (event) {
            const data = event.data
            if (run.over) return
            if (data.started) {
              run.started = performance.now()
              timer = setTimeout(function () { resolve({ exitCode: null, limit: 'time', files: [], ms: timeout }) }, timeout)
            } else if (data.out) print(data.fd, data.out)
            else resolve(data.ended)
          }
          runner.postMessage({ wasm: wasm, name: target.name.split('/').pop().replace(/\.\w+$/, ''), args: options.args, stdin: new TextEncoder().encode(options.stdin),
            files: files, folder: home, limits: LIMITS }, [wasm.buffer])
        })
      } finally {
        clearTimeout(timer)
        runner.terminate()
        run.runner = null
      }
      result.exitCode = ended.exitCode
      result.timing.run = ended.ms
      result.files = ended.files.map(function (file) {
        const out = { path: file.path, bytes: file.bytes }
        if (file.data) {
          try { out.text = new TextDecoder('utf-8', { fatal: true }).decode(file.data) } catch (err) { out.type = 'binary' }
        }
        return out
      })
      if (ended.megabytes) result.megabytes = ended.megabytes
      if (ended.limit === 'time') {
        result.error = { kind: 'timeout', message: 'the program was stopped after ' + timeout / 1000 + ' seconds' }
        result.hint = 'Pass a larger timeout, in milliseconds, if it needs longer. It gets all of its input before it starts, so it does not wait for any.'
      } else if (ended.limit === 'output') {
        result.error = { kind: 'limit', message: 'the program was stopped, as it printed more than ' + LIMITS.output + ' bytes' }
      } else if (ended.trap) {
        const deep = /call stack|too much recursion/i.test(ended.trap)
        const inside = (ended.inside || []).filter(function (name, i, list) { return name !== list[i - 1] }).slice(0, 4)
        // What a check said is the end of stderr. That of the library names its own file, and
        // that of malloc and new none, so then, and without checks, the place is that of the innermost function of the project.
        const wrong = checks && /([^\n]+?):(\d+):\d+: runtime error: ([^\n]*)\n$/.exec(run.stderr)
        const library = checks && /libc\+\+ Hardening assertion [^\n]* failed: ([^\n]*)\n$/.exec(run.stderr) || checks && /runtime error: ([^\n]*)\n$/.exec(run.stderr)
        // The program may have printed something before it on the same line, so then it is the longest name at the end.
        const named = wrong && joinPath('', wrong[1])
        const own = !wrong || files[named] ? named : Object.keys(files).filter(function (name) { return wrong[1].endsWith(name) }).sort(function (a, b) { return b.length - a.length })[0]
        const place = own && files[own] ? { file: own, line: Number(wrong[2]) } : placeOf(root, target, inside)
        const what = deep ? 'the stack is full: too many calls inside each other' : ended.trap === 'unreachable' ? 'it stopped itself, as abort, a failed assert or undefined behavior does'
          : /out of bounds/.test(ended.trap) ? 'it used memory that is not its own, such as through a wrong pointer or index' : ended.trap
        const said = wrong ? wrong[3] : library ? library[1] : ''
        result.error = Object.assign({ kind: 'trap', message: (said && place ? place.file + ':' + place.line + ': ' : '') + (said || 'the program crashed: ' + what) + (inside.length > 0 ? ' (in ' + inside.join(', called by ') + ')' : '') }, place)
        if (/thread constructor failed/.test(run.stderr)) result.hint = 'Threads do not work in GoCoder yet.'
        else if (!checks && !deep && !/Assertion failed/.test(run.stderr)) result.hint = 'With checks (checks: true) it stops at the first mistake, and says what is wrong and in which line.'
      } else if (ended.exitCode !== 0) {
        result.error = { kind: target.kind === 'test' ? 'test' : 'exit', message: (target.kind === 'test' ? 'the test failed: ' : '') + 'exit status ' + ended.exitCode }
      }
      result.ok = result.error === null
      if (!result.ok && !result.hint && /No such file or directory/.test(run.stdout + run.stderr)) result.hint = 'The program ran in ' + (home ? 'the folder ' + home + ' of the project' : 'the top folder of the project') + ': names of files are from there.'
    }

    run.promise = Promise.race([work(), cancel]).catch(function (err) {
      if (!(err instanceof ApiError)) console.error(err)
      result.error = { kind: err.kind || 'internal', message: err.message }
      if (err.hint) result.hint = err.hint
    }).then(function () {
      run.over = true
      if (current === run) current = null
      result.sources = target.sources
      result.stdout = run.stdout
      result.stderr = run.stderr
      result.timing.total = Math.round(performance.now() - run.began)
      run.result = result
      clearTimeout(idle)
      if (!current) idle = setTimeout(endCompiler, IDLE)
      return result
    })
    return run
  }

  // forPage compiles a C or C++ file for a page that imports it with ?wasm: { wasm, problems }. path is that of the file.
  // It is a library, not a program: it needs no main, and gives the functions with an export_name. One at a time, as
  // esbuild asks for several at once.
  let pages = Promise.resolve()
  function forPage(path) {
    const mine = pages.then(async function () {
      const root = rootOf(path)
      const name = trimSlashes(path).slice(root.length + 1)
      const project = look(root)
      if (!SOURCE.test(name) || !project.code[name]) throw new ApiError('missing', 'there is no C or C++ file ' + name)
      stop('a page of the project took its place')
      const status = document.querySelector('#status')
      const run = start(root, { target: { name: name, kind: 'program', sources: sourcesOf(name, project).sources } }, { page: true }, { progress: function (text) { status.textContent = text } })
      const result = await run.promise
      jobs.delete(run.id) // nobody asks for its output
      const problems = result.diagnostics.filter(function (p) { return p.severity === 'error' || p.severity === 'warning' })
      if (result.error) throw Object.assign(new ApiError(result.error.kind, result.error.message, result.hint), { problems: problems.filter(function (p) { return p.severity === 'error' }) })
      if (run.long) problems.push({ severity: 'warning', file: run.long.file, line: run.long.line, column: 1, message: run.long.message })
      return { wasm: run.wasm, problems: problems }
    })
    pages = mine.catch(function () {})
    return mine
  }

  // argsOf splits a command line as a terminal does, with quotes.
  function argsOf(line) {
    if (Array.isArray(line)) return line.map(String)
    return Array.from(String(line || '').matchAll(/(?:[^\s"'\\]|\\.|"(?:\\.|[^"\\])*"|'[^']*')+/g), function (m) {
      return m[0].replace(/"((?:\\.|[^"\\])*)"|'([^']*)'|\\(.)/g, function (all, double, single, one) { return double !== undefined ? double.replace(/\\(["\\])/g, '$1') : single !== undefined ? single : one })
    })
  }

  // ---- The page ----

  // folderFor gives the project whose C or C++ program Run, or Test, is about, or '': the file that is open is in C or
  // C++, or it is a text of a folder that has nothing else to run. Go, web and TypeScript projects are as they were.
  function folderFor(file, button, folder) {
    file = trimSlashes(file || '')
    folder = trimSlashes(folder || '')
    if (!folder.startsWith('home/src/') || isSelf(folder) || !easyfs.exists('/' + folder)) return ''
    if (CODE.test(file) && file.startsWith('home/src/')) {
      // A C file of a Go program or a page without a program in C, such as one for cgo, is a part of that.
      const root = rootOf(file)
      if (button === 'test' ? testsIn(folder) : !goOrTypeScript(getPath(file), false) || targetsOf(root).some(function (t) { return t.reads.has(file.slice(root.length + 1)) })) return root
    }
    if (button === 'test') return goOrTypeScript(folder, true) ? '' : testsIn(folder)
    if (/\.(go|js|mjs|jsx|ts|tsx|html|css)$/.test(file) || goOrTypeScript(folder, false)) return ''
    const root = rootOf(folder, true)
    return easyfs.exists('/' + root) && targetsOf(root).length > 0 ? root : ''
  }
  function goOrTypeScript(folder, tests) {
    const go = Object.keys(goLs(folder)).some(function (name) { return name.endsWith(tests ? '_test.go' : '.go') })
    return go || (tests ? tsTestsIn(folder) !== '' : webPage.folderOf(folder + '/README.md') !== '')
  }
  // testsIn gives the project of a folder, when it has tests in C or C++, or ''. The file list asks it.
  function testsIn(folder) {
    folder = trimSlashes(folder)
    if (!folder.startsWith('home/src/') || folder === PROJECTS || isSelf(folder) || !easyfs.exists('/' + folder)) return ''
    const root = rootOf(folder, true)
    if (root.split('/').length < 3 || !easyfs.exists('/' + root)) return ''
    return namesOf(root).some(function (name) { return SOURCE.test(name) && isTest(name) }) && targetsOf(root).some(function (t) { return t.kind === 'test' }) ? root : ''
  }

  // mainOf gives the file to open first of a project in C or C++, as a path, or '': its program, main.c before others.
  function mainOf(root) {
    const programs = targetsOf(root).filter(function (t) { return t.kind === 'program' })
    const first = programs.find(function (t) { return /(^|\/)main\.\w+$/.test(t.name) }) || programs[0]
    return first ? root + '/' + first.name : ''
  }

  function buttonIs(stops) {
    const button = document.querySelector('#runButton')
    button.value = stops ? 'Stop' : 'Run'
    button.classList.toggle('stop', stops)
    document.querySelector('#output').setAttribute('aria-busy', String(stops))
  }

  // choices shows a button for each program.
  function choices(root, kind, list, line) {
    line(kind === 'test' ? 'Which test do you want to run?' : 'Which program do you want to run?')
    const box = document.createElement('div')
    box.className = 'ccChoices'
    box.style.cssText = 'flex-basis: 100%; display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0'
    list.forEach(function (target) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = target.name
      button.onclick = function () { remember(root, kind, target.name); runFolder(root, kind, target.name) }
      box.appendChild(button)
    })
    document.querySelector('#output').appendChild(box)
    const first = box.querySelector('button')
    if (first) first.focus()
  }

  // runFolder is what Run and Test do. checks is whether Run does it with checks: Test always does.
  async function runFolder(root, kind, name, checks) {
    stop('a newer run took its place')
    runs++
    fileStore.saveEditor()
    const line = outputLines(root) // it empties the box
    const output = document.querySelector('#output')
    const status = document.querySelector('#status')
    status.textContent = ''
    document.querySelectorAll('.red').forEach(function (row) { row.classList.remove('red') }) // the mark of an error before
    output.querySelectorAll('.ccChoices').forEach(function (box) { box.remove() })
    const file = trimSlashes(document.getElementById('fileName').getAttribute('title') || '')
    let picked
    try {
      picked = pick(root, kind, Object.assign({ open: file.startsWith(root + '/') ? file.slice(root.length + 1) : '' }, name ? { target: name } : {}))
    } catch (err) {
      if (err.kind === 'target') choices(root, kind, err.details.targets, line)
      else line(err.message.replace(/^there/, 'There') + '.', '#b00020')
      return null
    }
    if (picked.list.length > 1) {
      line('Runs ' + picked.target.name + '.')
      const other = document.createElement('a')
      other.href = '#'
      other.textContent = 'Choose another one'
      other.style.marginLeft = '8px'
      other.onclick = function (event) {
        event.preventDefault()
        stop('stopped')
        choices(root, kind, picked.list, outputLines(root))
      }
      output.lastElementChild.appendChild(other)
    }
    const box = document.createElement('div')
    box.className = 'ccOutput'
    box.style.cssText = 'flex-basis: 100%; white-space: pre-wrap; overflow-wrap: anywhere'
    output.appendChild(box)
    let last = null
    let printed = [] // what is not in the page yet: it is drawn ten times a second, however often the program prints
    const draw = function () {
      if (printed.length === 0 || !line.current()) return
      const parts = printed
      printed = []
      followOutput(function () {
        parts.forEach(function (part) {
          if (!last || last.fd !== part.fd) {
            last = { fd: part.fd, span: document.createElement('span') }
            if (part.fd === 2) last.span.style.fontWeight = 'bold'
            box.appendChild(last.span)
          }
          last.span.append(part.text) // as text, never as HTML
        })
      })
    }
    const timeout = runTimeout
    let run = null
    let doing = ''
    const clock = setInterval(function () {
      if (!line.current()) return
      draw()
      status.textContent = doing || (run && run.started ? ((performance.now() - run.started) / 1000).toFixed(1) + ' s' : '')
    }, 100)
    run = start(root, picked, { args: argsOf(document.querySelector('#argString').value), stdin: document.querySelector('#stdinText').value, timeout: timeout, checks: checks === true || kind === 'test' }, {
      progress: function (text) { doing = text; if (line.current()) status.textContent = text },
      built: function (result) {
        if (!line.current()) return
        if (result.log) showLog(result.log, line, root, box)
        if (result.note) { line(result.note, '#8a6100'); box.before(output.lastElementChild) }
        if (result.added.length > 0) { line('Also compiled ' + result.added.join(', ') + ', as the linker missed what it has.', '#666'); box.before(output.lastElementChild) }
      },
      print: function (text, fd) {
        const before = printed[printed.length - 1]
        if (before && before.fd === fd) before.text += text
        else printed.push({ fd: fd, text: text })
      },
    })
    buttonIs(true)
    const result = await run.promise
    clearInterval(clock)
    draw()
    if (!current && running === 0) buttonIs(false)
    if (!line.current()) return result
    const kindOf = result.error && result.error.kind
    if (kindOf === 'compile' || kindOf === 'link') {
      line(kindOf === 'link' ? 'The program could not be linked:' : 'The program did not compile:', '#b00020')
      showLog(result.log, line, root, null)
      markLine(result.error, root)
    } else if (result.error) {
      line((kind === 'test' && kindOf === 'test' ? '✗ ' : '') + result.error.message.replace(/^\w(?!\S*:\d)/, function (c) { return c.toUpperCase() }), kindOf === 'exit' || kindOf === 'stopped' ? '#8a6100' : '#b00020')
      if (kindOf === 'trap') markLine(result.error, root)
    } else if (kind === 'test') {
      line('✓ ' + result.target + ' passed', '#0a7a2f')
    } else if (result.stdout === '' && result.stderr === '') {
      line('The program ended, and printed nothing.', '#666')
    }
    if (kindOf === 'trap' && !result.checks) {
      line('')
      const again = document.createElement('a')
      again.href = '#'
      again.className = 'ccAgain'
      again.textContent = 'Run it with checks, to see what is wrong and in which line'
      again.onclick = function (event) { event.preventDefault(); runFolder(root, kind, result.target, true) }
      output.lastElementChild.appendChild(again)
    } else if (result.hint && kindOf !== 'timeout') line(result.hint, '#666')
    if (result.files.length > 0) line('It wrote ' + result.files.map(function (f) { return f.path + ' (' + f.bytes + ' bytes)' }).join(', ') + ' in its own copy of the project. These are not saved.', '#666')
    if (kindOf === 'timeout' && result.exitCode === null && run.started) offerLongerRun(timeout, kind === 'test' ? 'test' : 'run')
    if (kindOf === 'compile' || kindOf === 'link') output.scrollTop = 0 // the first error matters most
    const parts = []
    if (result.exitCode !== null) parts.push('exit ' + result.exitCode)
    if (result.timing.build !== undefined) parts.push((kindOf === 'compile' || kindOf === 'link' ? 'failed in ' : 'built in ') + (result.timing.build / 1000).toFixed(1) + ' s')
    if (result.timing.run !== undefined) parts.push('ran in ' + (result.timing.run < 1000 ? result.timing.run + ' ms' : (result.timing.run / 1000).toFixed(2) + ' s'))
    status.textContent = parts.join(' · ')
    return result
  }

  // showLog writes what the compiler said, each file:line a link, with its errors in red.
  function showLog(log, line, root, before) {
    const rows = log.trimEnd().split('\n')
    const most = before ? 40 : 300 // before is the output of a program that runs: its warnings must not hide that
    rows.slice(0, most).forEach(function (text) {
      if (/^\d+ (warning|error)s?( and \d+ errors?)? generated\.$/.test(text)) return
      line(text, /(^|: )(fatal )?error: /.test(text) ? '#b00020' : /: warning: /.test(text) ? '#8a6100' : '')
      const added = document.querySelector('#output').lastElementChild
      added.style.fontFamily = 'monospace'
      const at = /^(.+?):(\d+):\d+: /.exec(text) // a name with spaces, which linkSources does not take for one
      if (at && !added.querySelector('.srcLink') && easyfs.exists('/' + root + '/' + at[1])) {
        const link = document.createElement('a')
        link.href = '#'
        link.className = 'srcLink'
        link.dataset.file = root + '/' + at[1]
        link.dataset.line = at[2]
        link.textContent = at[1] + ':' + at[2]
        added.replaceChildren(link, text.slice(link.textContent.length))
      }
      if (before) before.before(added)
    })
    if (before && rows.length > most) { line('And ' + (rows.length - most) + ' more lines of warnings.', '#666'); before.before(document.querySelector('#output').lastElementChild) }
  }
  function markLine(error, root) {
    const open = trimSlashes(document.getElementById('fileName').getAttribute('title') || '')
    if (error.file && error.line && open === root + '/' + error.file) highlightCodeMirrorRow(editor, error.line - 1, 'red')
  }

  // ---- For scripts ----

  const KNOWN = ['project', 'target', 'sources', 'args', 'stdin', 'timeout', 'files', 'edits', 'output', 'wait', 'replace', 'checks']
  const cut = function (text, most) {
    if (text.length <= most) return text
    const head = Math.floor(most / 4)
    return text.slice(0, head) + '\n... ' + (text.length - most) + ' characters are left out: pass output to get more ...\n' + text.slice(head - most)
  }
  function resultOf(run, most) {
    if (!run.result) {
      return { id: run.id, ok: null, running: true, project: run.project, target: run.target.name, stdout: cut(run.stdout, most), stderr: cut(run.stderr, most), exitCode: null, error: null,
        hint: 'It is still at work. gocoder.cc.wait("' + run.id + '") goes on waiting, and gocoder.cc.stop() ends it.' }
    }
    const result = Object.assign({ project: run.project }, run.result)
    if (result.stdout.length > most || result.stderr.length > most) result.truncated = { stdout: result.stdout.length, stderr: result.stderr.length }
    result.stdout = cut(result.stdout, most)
    result.stderr = cut(result.stderr, most)
    if (result.log) result.log = cut(result.log, most)
    result.diagnostics = result.diagnostics.slice(0, 50)
    return result
  }
  const mostOf = function (output) { return output === 'all' ? Infinity : output === undefined ? 8000 : output }
  async function waitFor(run, ms, most) {
    await Promise.race([run.promise, new Promise(function (resolve) { setTimeout(resolve, ms) })])
    return resultOf(run, most)
  }
  const isNumber = function (value, least, most) { return typeof value === 'number' && value >= least && value <= most }

  function caller(kind) {
    const call = 'gocoder.cc.' + (kind === 'test' ? 'test' : 'run')
    return async function (options) {
      if (!options || typeof options !== 'object') throw new TypeError(call + ': give { project: name }')
      checkOptions(call, options, KNOWN)
      if (options.timeout !== undefined && !isNumber(options.timeout, 1, MAX_TIMEOUT)) throw new ApiError('input', call + ': timeout is a number of milliseconds, at most ' + MAX_TIMEOUT)
      if (options.wait !== undefined && !isNumber(options.wait, 0, MAX_TIMEOUT)) throw new ApiError('input', call + ': wait is a number of milliseconds')
      if (options.output !== undefined && options.output !== 'all' && !isNumber(options.output, 1, 1e9)) throw new ApiError('input', call + ': output is a number of characters, or "all"')
      if (options.checks !== undefined && typeof options.checks !== 'boolean') throw new ApiError('input', call + ': checks is true or false')
      if (options.stdin !== undefined && typeof options.stdin !== 'string') throw new ApiError('input', call + ': stdin is a text')
      const changed = await changeProject(options)
      if (changed) return changed
      fileStore.saveEditor()
      const root = ownProject(options.project)
      const picked = pick(root, kind, options)
      if (current && !options.replace) throw new ApiError('busy', 'another C or C++ program is at work', 'gocoder.cc.wait("' + current.id + '") waits for it. Pass replace: true to stop it.')
      stop('a newer run took its place')
      const run = start(root, picked, { args: argsOf(options.args), stdin: options.stdin || '', timeout: options.timeout || DEFAULT_TIMEOUT, fixed: options.sources !== undefined, checks: options.checks === undefined ? kind === 'test' : options.checks })
      run.project = options.project
      buttonIs(true)
      run.promise.then(function () { if (!current && running === 0) buttonIs(false) })
      return waitFor(run, options.wait === undefined ? 25000 : options.wait, mostOf(options.output))
    }
  }

  // anyProject runs or tests a project in the language that it is in, for an agent that need not know which.
  async function anyProject(kind, options) {
    if (!options || typeof options !== 'object') throw new TypeError('give { project: name }')
    const changed = await changeProject(options)
    if (changed) return changed
    const root = ownProject(options.project)
    const names = namesOf(root)
    const rest = Object.assign({}, options)
    delete rest.files
    delete rest.edits
    const has = function (match) { return names.some(function (name) { return match.test(name) && !/(^|\/)vendor\//.test(name) }) }
    const c = targetsOf(root).filter(function (t) { return kind === 'program' || t.kind === 'test' })
    if (options.target !== undefined || options.sources !== undefined) return caller(kind)(rest)
    delete rest.output
    delete rest.checks // they are for C and C++
    if (has(kind === 'test' ? /_test\.go$/ : /\.go$/) && Array.isArray(rest.args)) rest.args = rest.args.map(function (arg) { return /^[\w./=:@%+,-]+$/.test(arg) ? arg : '"' + String(arg).replace(/(["\\])/g, '\\$1') + '"' }).join(' ')
    if (has(kind === 'test' ? /_test\.go$/ : /\.go$/)) return gocoder[kind === 'test' ? 'test' : 'run'](options.output === undefined ? rest : Object.assign(rest, { output: options.output }))
    if (has(kind === 'test' ? /\.(test|spec)\.[cm]?[jt]sx?$/ : /^index\.html$/)) {
      if (options.args !== undefined || options.stdin !== undefined) throw new ApiError('input', 'a web project takes no args and no stdin')
      const web = { project: options.project }
      if (options.timeout !== undefined) web.timeout = options.timeout
      return kind === 'test' ? gocoder.web.test(web) : gocoder.web.show(web)
    }
    if (c.length > 0) return caller(kind)(Object.assign(rest, options.output === undefined ? {} : { output: options.output }, options.checks === undefined ? {} : { checks: options.checks }))
    throw new ApiError('missing', 'the project has nothing to ' + (kind === 'test' ? 'test' : 'run') + ' that GoCoder knows: Go, C, C++, or a web page')
  }

  function api() {
    return {
      run: apiCall(caller('program')),
      test: apiCall(caller('test')),
      // targets gives the programs and tests: { targets: [{ name, kind, sources }] }.
      targets: apiCall(async function (options) {
        checkOptions('gocoder.cc.targets', options || {}, ['project'])
        return { ok: true, error: null, targets: targetsOf(ownProject((options || {}).project)).map(shown) }
      }),
      wait: apiCall(async function (id, options) {
        const run = jobs.get(id) || (id === undefined ? Array.from(jobs.values()).pop() : null)
        if (!run) throw new ApiError('missing', 'gocoder.cc.wait: there is no run ' + id)
        const known = options || {}
        return waitFor(run, known.wait === undefined ? 25000 : known.wait, mostOf(known.output))
      }),
      stop: function () { return stop('stopped') },
      example: apiCall(example),
    }
  }

  // ---- Starters ----

  // example makes a project to start from: 'c', 'cpp' or 'mixed'.
  async function example(options) {
    const kind = options && options.kind || 'c'
    if (!Object.prototype.hasOwnProperty.call(CC_EXAMPLES, kind)) throw new ApiError('input', 'gocoder.cc.example: kind is c, cpp or mixed')
    const name = options && options.project || { c: 'hello-c', cpp: 'hello-cpp', mixed: 'hello-mixed' }[kind]
    return gocoder.projects.create(name, CC_EXAMPLES[kind])
  }

  // starter makes one with a name that is free, for the list of projects, and gives the name.
  async function starter(kind) {
    const base = { c: 'hello-c', cpp: 'hello-cpp', mixed: 'hello-mixed' }[kind]
    let name = base
    for (let i = 2; easyfs.exists('/' + PROJECTS + '/' + name); i++) name = base + '-' + i
    const made = await example({ kind: kind, project: name })
    return made.ok ? name : ''
  }

  return { api: api, any: anyProject, starter: starter, run: runFolder, forPage: forPage, stop: stop, busy: function () { return current !== null }, runs: function () { return runs }, folderFor: folderFor, testsIn: testsIn, mainOf: mainOf, end: endCompiler,
    parts: { longIn: longIn, bodiesIn: bodiesIn, definedIn: definedIn, targetsOf: targetsOf, argsOf: argsOf, problemsOf: problemsOf, pick: pick, snapshot: snapshot, remember: remember, rootOf: rootOf, compiler: function () { return compiler } } } // for its tests
})()

const CC_EXAMPLES = {
  c: {
    'main.c': '#include <stdio.h>\n#include "stats.h"\n\n// Adds up the numbers in Options, Input. Without any, it uses its own.\nint main(void) {\n    double values[100];\n    int count = 0;\n    while (count < 100 && scanf("%lf", &values[count]) == 1) count++;\n    if (count == 0) {\n        double own[] = {3, 5, 8, 13};\n        for (; count < 4; count++) values[count] = own[count];\n    }\n    printf("%d numbers, sum %g, mean %g\\n", count, sum(values, count), mean(values, count));\n    return 0;\n}\n',
    'stats.h': '#ifndef STATS_H\n#define STATS_H\n\ndouble sum(const double *values, int count);\ndouble mean(const double *values, int count);\n\n#endif\n',
    'stats.c': '#include "stats.h"\n\ndouble sum(const double *values, int count) {\n    double total = 0;\n    for (int i = 0; i < count; i++) total += values[i];\n    return total;\n}\n\ndouble mean(const double *values, int count) {\n    return count > 0 ? sum(values, count) / count : 0;\n}\n',
    'stats_test.c': '#include <stdio.h>\n#include "stats.h"\n\n// A test is a program that ends with 0 when all is well.\nstatic int failed = 0;\n#define CHECK(what) do { if (!(what)) { printf("%s:%d: wrong: %s\\n", __FILE__, __LINE__, #what); failed = 1; } } while (0)\n\nint main(void) {\n    double values[] = {1, 2, 6};\n    CHECK(sum(values, 3) == 9);\n    CHECK(mean(values, 3) == 3);\n    CHECK(mean(values, 0) == 0);\n    return failed;\n}\n',
  },
  cpp: {
    'main.cpp': '#include <iostream>\n#include "words.hpp"\n\n// Counts the words in Options, Input. Without any, it uses its own.\nint main() {\n    std::string text, line;\n    while (std::getline(std::cin, line)) text += line + "\\n";\n    if (text.empty()) text = "the cat and the dog and the bird";\n    for (const auto &[word, count] : count_words(text)) {\n        std::cout << word << ": " << count << "\\n";\n    }\n}\n',
    'words.hpp': '#pragma once\n#include <map>\n#include <string>\n\nstd::map<std::string, int> count_words(const std::string &text);\n',
    'words.cpp': '#include "words.hpp"\n#include <sstream>\n\nstd::map<std::string, int> count_words(const std::string &text) {\n    std::map<std::string, int> counts;\n    std::istringstream in(text);\n    for (std::string word; in >> word;) counts[word]++;\n    return counts;\n}\n',
    'words_test.cpp': '#include <iostream>\n#include "words.hpp"\n\n// A test is a program that ends with 0 when all is well.\nint main() {\n    auto counts = count_words("a b a");\n    if (counts["a"] != 2 || counts["b"] != 1 || counts.size() != 2) {\n        std::cout << "count_words is wrong\\n";\n        return 1;\n    }\n    return 0;\n}\n',
  },
  mixed: {
    'main.cpp': '#include <iostream>\n#include "square.h"\n\nint main() {\n    std::cout << "7 squared is " << square(7) << " (from C)\\n";\n}\n',
    'square.h': '#pragma once\n\n#ifdef __cplusplus\nextern "C" {\n#endif\n\nint square(int n);\n\n#ifdef __cplusplus\n}\n#endif\n',
    'square.c': '#include "square.h"\n\nint square(int n) { return n * n; }\n',
  },
}
