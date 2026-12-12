#!/usr/bin/env bash
# Makes ./.goroot, the Go that GoCoder is built for the browser with: links to the Go on
# your PATH, and a copy of its reflect package with two lines changed.
#
# In the browser Go's code addresses are in the same range as memory addresses. reflect
# keeps the address of a method's code in a variable that Go's garbage collector takes for
# a pointer to memory. When that memory has been freed, Go stops with "found bad pointer in
# Go heap". It happens to programs that load large packages, such as
# github.com/kkdai/youtube/v2. The change makes the variables plain numbers.
# See "make function addresses play nice with heap addresses" in cmd/link/internal/wasm/asm.go.
#
# scripts/build.sh runs this. When a Go release corrects it, this script stops with
# "Could not find", and can be removed.
set -euo pipefail
cd "$(dirname "$0")/.."

GO=${GO:-go}
GOROOT_DIR=$("$GO" env GOROOT)

if [ -d .goroot ]; then
  chmod -R u+w .goroot/src/reflect 2>/dev/null || true
  find .goroot -delete # the links, not what they point at
fi
mkdir -p .goroot/src
for path in "$GOROOT_DIR"/*; do
  [ "$(basename "$path")" = src ] || ln -s "$path" .goroot/
done
for path in "$GOROOT_DIR"/src/*; do
  [ "$(basename "$path")" = reflect ] || ln -s "$path" .goroot/src/
done
cp -R "$GOROOT_DIR/src/reflect" .goroot/src/reflect
chmod -R u+w .goroot/src/reflect

perl -pi -e 's/^\ttfn := t\.textOff\(p\.Tfn\)$/\ttfn := uintptr(t.textOff(p.Tfn))/' .goroot/src/reflect/type.go
perl -pi -e 's/^\t\tifn := textOffFor\(v\.typ\(\), m\.Ifn\)$/\t\tifn := uintptr(textOffFor(v.typ(), m.Ifn))/' .goroot/src/reflect/value.go
grep -q '^	tfn := uintptr(' .goroot/src/reflect/type.go && grep -q '^		ifn := uintptr(' .goroot/src/reflect/value.go || {
  echo "Could not find what to change in the reflect package of $("$GO" version)" >&2
  exit 1
}
