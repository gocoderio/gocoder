#!/usr/bin/env bash
# Makes ./.goroot, the Go that GoCoder is built for the browser with: links to the Go on
# your PATH, and a copy of its reflect and syscall packages with three lines changed.
#
# reflect: in the browser Go's code addresses are in the same range as memory addresses. reflect
# keeps the address of a method's code in a variable that Go's garbage collector takes for
# a pointer to memory. When that memory has been freed, Go stops with "found bad pointer in
# Go heap". It happens to programs that load large packages, such as
# github.com/kkdai/youtube/v2. The change makes the variables plain numbers.
# See "make function addresses play nice with heap addresses" in cmd/link/internal/wasm/asm.go.
#
# syscall: to write to a file, Go calls fs.write of the page and waits for it to call back, as
# a disk needs time. That takes about 70 microseconds, for each line that a program prints.
# The files here are in memory (web/app/wasm/easyfs.js), so fs.writeSync does it at once.
#
# scripts/build.sh runs this. When a Go release corrects reflect, or changes these lines, this
# script stops with "Could not find".
set -euo pipefail
cd "$(dirname "$0")/.."

GO=${GO:-go}
GOROOT_DIR=$("$GO" env GOROOT)

if [ -d .goroot ]; then
  chmod -R u+w .goroot/src/reflect .goroot/src/syscall 2>/dev/null || true
  find .goroot -delete # the links, not what they point at
fi
mkdir -p .goroot/src
for path in "$GOROOT_DIR"/*; do
  [ "$(basename "$path")" = src ] || ln -s "$path" .goroot/
done
for path in "$GOROOT_DIR"/src/*; do
  case "$(basename "$path")" in
    reflect | syscall) cp -R "$path" .goroot/src/ ;;
    *) ln -s "$path" .goroot/src/ ;;
  esac
done
chmod -R u+w .goroot/src/reflect .goroot/src/syscall

perl -pi -e 's/^\ttfn := t\.textOff\(p\.Tfn\)$/\ttfn := uintptr(t.textOff(p.Tfn))/' .goroot/src/reflect/type.go
perl -pi -e 's/^\t\tifn := textOffFor\(v\.typ\(\), m\.Ifn\)$/\t\tifn := uintptr(textOffFor(v.typ(), m.Ifn))/' .goroot/src/reflect/value.go
grep -q '^	tfn := uintptr(' .goroot/src/reflect/type.go && grep -q '^		ifn := uintptr(' .goroot/src/reflect/value.go || {
  echo "Could not find what to change in the reflect package of $("$GO" version)" >&2
  exit 1
}

perl -0pi -e 's/(\nfunc Write\(fd int, b \[\]byte\) \(int, error\) \{.*?)fsCall\("write", fd, buf, 0, len\(b\), nil\)/$1writeNow(fd, buf)/s' .goroot/src/syscall/fs_js.go
grep -q '^	n, err := writeNow(fd, buf)$' .goroot/src/syscall/fs_js.go || {
  echo "Could not find what to change in the syscall package of $("$GO" version)" >&2
  exit 1
}
cat >> .goroot/src/syscall/fs_js.go <<'GO'

// writeNow is fsCall("write"), without a callback. GoCoder adds it (scripts/goroot.sh).
func writeNow(fd int, buf js.Value) (n js.Value, err error) {
	defer recoverErr(&err)
	return jsFS.Call("writeSync", fd, buf), nil
}
GO
