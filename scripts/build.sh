#!/usr/bin/env bash
# Builds the GoCoder static site into ./site, ready to serve or deploy to Cloudflare Pages.
# The site is the editor and the in-browser Go runner (gocoder.wasm); it needs no server.
#
# Before the first build, fetch the example code and the Go tour (embedded in the app):
#   git submodule update --init
#
# Uses the go on your PATH; set GO=/path/to/go to use another.
set -euo pipefail
cd "$(dirname "$0")/.."

GO=${GO:-go}
if ! command -v "$GO" >/dev/null; then
  echo "No Go found. Install it from https://go.dev/dl/ or set GO=/path/to/go" >&2
  exit 1
fi
if [ -z "$(ls -A home/src/github.com/gocoderio/tour 2>/dev/null)" ]; then
  echo "The example code is missing. Fetch it first with: git submodule update --init" >&2
  exit 1
fi

# Example sources are embedded in the binary as src.zip (skip .git files, keep .github).
"$GO" run scripts/srczip.go

# GoCoder's copy of the yaegi interpreter, with the standard library types for the browser added.
GO="$GO" ./scripts/yaegi.sh

# The Go to build with, with a correction without which large packages crash it in the browser.
GO="$GO" ./scripts/goroot.sh

echo "Compiling gocoder.wasm with $("$GO" version)"
GO_COMMAND="$("$GO" env GOROOT)/bin/go"
go_js() { GOTOOLCHAIN=local GOROOT="$PWD/.goroot" GOOS=js GOARCH=wasm "$@"; }
# Without the folder of this computer and a build ID in it, GoCoder can make the same file itself.
FLAGS=(-trimpath -buildvcs=false -ldflags "-s -w -buildid=")
go_js "$GO_COMMAND" build -o gocoder.wasm "${FLAGS[@]}"

# ./site is ./web plus the compiled binary.
rm -rf site && cp -R web site
cp scripts/check-projects.js site/ # to check a deployed build: see the script
# wasm_exec.js must come from the same Go that compiled the binary.
GOROOT_DIR=$("$GO" env GOROOT)
cp "$GOROOT_DIR/lib/wasm/wasm_exec.js" site/app/wasm/ 2>/dev/null || cp "$GOROOT_DIR/misc/wasm/wasm_exec.js" site/app/wasm/
# Pages caps files at 25 MB and the binary is ~69 MB, so ship it gzipped (~13 MB);
# app/index.html unpacks it after download.
gzip -9 -n -c gocoder.wasm > site/app/wasm/gocoder.wasm.gz

# What GoCoder needs to build itself in the browser: Go's compiler and linker, and more. See
# scripts/selfbuild.go. The page gets these files only when somebody uses that.
mkdir -p site/self
for tool in compile link; do
  go_js "$GO_COMMAND" build -trimpath -ldflags "-s -w" -o "site/self/$tool" "cmd/$tool"
  gzip -9 -n "site/self/$tool" &
done
wait
"$GO" build -o .goroot/selfbuild scripts/selfbuild.go
go_js .goroot/selfbuild "$GO_COMMAND" "${FLAGS[@]}"

# What makes Mac apps in the browser: Go's assembler, the command in mac/, and the packages of Go and Wails for the
# Mac, compiled. See scripts/macbuild.go. The page gets these files only when somebody uses that.
"$GO" test -count=1 ./mac
(cd mac/wails && CGO_ENABLED=0 "$GO" test -count=1 -tags purego .)
mkdir -p site/mac
go_js "$GO_COMMAND" build -trimpath -ldflags "-s -w" -o site/mac/asm cmd/asm
go_js "$GO_COMMAND" build "${FLAGS[@]}" -o site/mac/mac ./mac
gzip -9 -n site/mac/asm site/mac/mac
"$GO" run scripts/macbuild.go "$GO_COMMAND"

# What compiles pages in TypeScript, which the page also gets only when somebody uses it.
./scripts/esbuild.sh

# Browsers keep scripts for hours, so a new page could run with old scripts.
# Stamp each local script, stylesheet and the binary with a hash of this build
# so a new build always loads its own files.
VERSION=$(cd site/app && find . -type f ! -name index.html | LC_ALL=C sort | xargs shasum | shasum | cut -c1-10)
perl -pi -e 's#((?:src|href)="(?!https?:|//)[^"?]+\.(?:js|css))"#$1?v='"$VERSION"'"#g; s#(wasm/gocoder\.wasm\.gz)\x27#$1?v='"$VERSION"'\x27#g' site/app/index.html

# gocoder.version tells scripts whether anything has changed since they last used the page.
SITE_VERSION=$(cat site/app/index.html site/llms.txt | shasum | cut -c1-10)
COMMIT_DATE=$(git log -1 --format=%cs 2>/dev/null || true)
grep -q "^const GOCODER_VERSION = 'not built'" site/app/index.html || { echo "Could not find where to put the version in app/index.html" >&2; exit 1; }
perl -pi -e 's#^(const GOCODER_VERSION = \x27)not built#${1}'"${COMMIT_DATE:+$COMMIT_DATE-}$SITE_VERSION"'#' site/app/index.html

echo "Built ./site ($(du -sh site | cut -f1))."
echo "Try it locally:  ./scripts/serve.sh"
echo "Deploy it:       ./scripts/deploy.sh"
