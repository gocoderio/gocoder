#!/usr/bin/env bash
# Makes ./.yaegi, GoCoder's copy of the yaegi interpreter, which go.mod points at.
#
# yaegi does not support the browser (js/wasm). The copy is yaegi as released, plus the
# files in ./yaegi_js, which make it work there:
#   - go1_26_std_js_wasm.gz, zz_gocoder_js_wasm.go: the standard library types for
#     js/wasm. yaegi cannot load a program on a platform it has no types for.
#   - getg_other.go, getg_wasm.s: a fast way to tell goroutines apart. yaegi's own
#     way on wasm is so slow that sort.Slice of 10,000 numbers takes 11 seconds.
#   - yield.go: lets timers and the page run while a program computes, so that it can be
#     stopped. Two lines of yaegi's vm/budget.go are changed to call it. It also tells when
#     a program's own code starts, for which a line is added to vm/plugin.go.
#   - testing.go: what running tests needs: loading _test.go files, and panics.
#     vm/srcload.go, vm/exit.go and vm/callers.go are changed to call it.
#   - testlog.go: the line numbers in the messages of tests. It is the fix offered to yaegi in
#     https://github.com/traefik/yaegi/issues/1788, with its changes to vm/exit.go,
#     vm/callers.go and vm/compile.go. Remove it when a yaegi release has it.
#   - module.go: finds the packages of a module in a folder with another name than the module.
#     vm/gopath.go is changed to call it.
# Nothing else is changed.
#
# scripts/build.sh runs this. Run it yourself before "go test" in a new clone.
# The yaegi version is YAEGI_VERSION below: to move to another, change it, make the
# data again with scripts/yaegi-jsdata.sh, and run this script.
set -euo pipefail
cd "$(dirname "$0")/.."

YAEGI_VERSION=v2.0.2
GO=${GO:-go}

# Each file of ./yaegi_js and where it goes in the copy. The Go files are kept as .txt
# so that they are not built as part of GoCoder itself.
add_files() { # $1 is "cmp -s" to check the copy, or "cp" to make it
  $1 yaegi_js/go1_26_std_js_wasm.gz .yaegi/stdtypes/go1_26_std_js_wasm.gz &&
    $1 yaegi_js/zz_gocoder_js_wasm.go.txt .yaegi/stdtypes/zz_gocoder_js_wasm.go &&
    $1 yaegi_js/getg_other.go.txt .yaegi/vm/getg_other.go &&
    $1 yaegi_js/getg_wasm.s.txt .yaegi/vm/getg_wasm.s &&
    $1 yaegi_js/yield.go.txt .yaegi/vm/yield.go &&
    $1 yaegi_js/testing.go.txt .yaegi/vm/gocoder_testing.go &&
    $1 yaegi_js/testlog.go.txt .yaegi/vm/testlog.go &&
    $1 yaegi_js/module.go.txt .yaegi/vm/gocoder_module.go
}

# Whether vm/budget.go and vm/plugin.go in the copy call yield.go in all three places.
calls_yield() {
  grep -q '^	yield()$' .yaegi/vm/budget.go && grep -q '^	cx.limit = yieldLimit(lim, cx.steps)$' .yaegi/vm/budget.go &&
    grep -q '^		callOnInit()$' .yaegi/vm/plugin.go
}

# Whether the copy calls testing.go in all four places.
calls_testing() {
  [ "$(grep -c 'importTested(&' .yaegi/vm/srcload.go)" = 2 ] && grep -q '^	if fn, ok := testMethod(t, name); ok {$' .yaegi/vm/exit.go &&
    grep -q '^	cx.noteTestPanic(val)$' .yaegi/vm/callers.go
}

# Whether the copy calls testlog.go in all four places.
calls_testlog() {
  grep -q '^	if fn, ok := testMethods()\[methodKey{t, name}\]; ok {$' .yaegi/vm/exit.go &&
    grep -q '"runtime/debug" || i.Path() == "testing" {$' .yaegi/vm/callers.go &&
    grep -q '^	testLogs \*sync.Map$' .yaegi/vm/compile.go && grep -q '^		testLogs: new(sync.Map),$' .yaegi/vm/compile.go
}

calls_module() {
  grep -q '^	return ownPackage(l.goPathSrc, path, filepath.ToSlash(rel)), nil$' .yaegi/vm/gopath.go
}

if [ -f .yaegi/.version ] && [ "$(cat .yaegi/.version)" = "$YAEGI_VERSION" ] && add_files "cmp -s" && calls_yield && calls_testing && calls_testlog && calls_module; then
  exit 0 # already made
fi

# Download yaegi (checked against the Go checksum database) outside this module,
# so the replace line in go.mod does not get in the way.
SRC=$(cd "${TMPDIR:-/tmp}" && GOFLAGS=-mod=mod "$GO" mod download -json "github.com/traefik/yaegi/v2@$YAEGI_VERSION" | sed -n 's/^[[:space:]]*"Dir": "\(.*\)",\{0,1\}$/\1/p')
if [ -z "$SRC" ] || [ ! -d "$SRC" ]; then
  echo "Could not download yaegi $YAEGI_VERSION" >&2
  exit 1
fi

if [ -d .yaegi ]; then
  chmod -R u+w .yaegi
  find .yaegi -mindepth 1 -delete
fi
mkdir -p .yaegi
cp -R "$SRC"/. .yaegi/
chmod -R u+w .yaegi
add_files cp
perl -pi -e 's/^(func \(cx \*ctx\) refill\(\) \{)$/$1\n\tyield()/; s/^\tcx\.limit = lim$/\tcx.limit = yieldLimit(lim, cx.steps)/' .yaegi/vm/budget.go
perl -pi -e 's/^(\t\tm\.runInits\(ctx, inits\))$/\t\tcallOnInit()\n$1/' .yaegi/vm/plugin.go
calls_yield || {
  echo "Could not find where to call yield.go in vm/budget.go and vm/plugin.go of yaegi $YAEGI_VERSION" >&2
  exit 1
}
perl -pi -e 's/\bl\.ctx\.ImportDir\(dir, 0\)/importTested(&l.ctx, dir)/; s/:= ctx\.ImportDir\(dir, 0\)/:= importTested(&ctx, dir)/' .yaegi/vm/srcload.go
perl -pi -e 's/^(func \(m \*Machine\) lookupMethod\(.*\{)$/$1\n\tif fn, ok := testMethods()[methodKey{t, name}]; ok {\n\t\treturn &methodFunc{t: t, fn: fn, replaced: true}\n\t}/' .yaegi/vm/exit.go
perl -pi -e 's/(i\.Path\(\) == "runtime\/debug") \{$/$1 || i.Path() == "testing" {/' .yaegi/vm/callers.go
perl -pi -e 's/^(\tclosureFuncs \*sync\.Map .*)$/$1\n\ttestLogs *sync.Map/; s/^(\t\tclosureFuncs: new\(sync\.Map\),)$/$1\n\t\ttestLogs: new(sync.Map),/' .yaegi/vm/compile.go
perl -pi -e 's/^(func \(m \*Machine\) lookupMethod\(.*\{)$/$1\n\tif fn, ok := testMethod(t, name); ok {\n\t\treturn &methodFunc{t: t, fn: fn, replaced: true}\n\t}/' .yaegi/vm/exit.go
perl -pi -e 's/^(func \(cx \*ctx\) notePanic\(val any\) \{)$/$1\n\tcx.noteTestPanic(val)/' .yaegi/vm/callers.go
perl -0pi -e 's/(func \(l \*srcLoader\) goPathResolve\(.*?\n\t\}\n)\treturn path, nil\n\}/$1\treturn ownPackage(l.goPathSrc, path, filepath.ToSlash(rel)), nil\n}/s' .yaegi/vm/gopath.go
calls_module || {
  echo "Could not find where to call module.go in vm/gopath.go of yaegi $YAEGI_VERSION" >&2
  exit 1
}
calls_testing || {
  echo "Could not find where to call testing.go in vm/srcload.go, vm/exit.go and vm/callers.go of yaegi $YAEGI_VERSION" >&2
  exit 1
}
calls_testlog || {
  echo "Could not find where to call testlog.go in vm/exit.go, vm/callers.go and vm/compile.go of yaegi $YAEGI_VERSION" >&2
  exit 1
}
echo "$YAEGI_VERSION" > .yaegi/.version
echo "Made ./.yaegi from yaegi $YAEGI_VERSION"
