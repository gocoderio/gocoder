#!/usr/bin/env bash
# Makes yaegi_js/go1_26_std_js_wasm.gz: the types of Go's standard library for the
# browser (js/wasm), which yaegi needs to load a program and does not ship.
#
# It is made by yaegi's own generator (cmd/stdexport), told to write js/wasm instead
# of the platforms yaegi supports. The data matches one Go release (1.26). Run this
# again after changing YAEGI_VERSION in scripts/yaegi.sh or the Go release in go.mod,
# then run scripts/yaegi.sh. It takes about a minute.
set -euo pipefail
cd "$(dirname "$0")/.."
REPO=$PWD

GO=${GO:-go}
YAEGI_VERSION=$(sed -n 's/^YAEGI_VERSION=//p' scripts/yaegi.sh)

SRC=$(cd "${TMPDIR:-/tmp}" && GOFLAGS=-mod=mod "$GO" mod download -json "github.com/traefik/yaegi/v2@$YAEGI_VERSION" | sed -n 's/^[[:space:]]*"Dir": "\(.*\)",\{0,1\}$/\1/p')
if [ -z "$SRC" ] || [ ! -d "$SRC" ]; then
  echo "Could not download yaegi $YAEGI_VERSION" >&2
  exit 1
fi

WORK=$(mktemp -d)
trap 'chmod -R u+w "$WORK"; find "$WORK" -delete' EXIT
cp -R "$SRC"/. "$WORK"/
chmod -R u+w "$WORK"

# Make js/wasm the only platform in yaegi's list (internal/gorelease), then run the generator
# with the Go release this repository builds with.
perl -0pi -e 's/var Platforms = \[\]string\{.*?\n\}/var Platforms = []string{"js\/wasm"}/s' "$WORK/internal/gorelease/gorelease.go"
grep -q '^var Platforms = \[\]string{"js/wasm"}$' "$WORK/internal/gorelease/gorelease.go" || {
  echo "Could not find the platform list in yaegi $YAEGI_VERSION" >&2
  exit 1
}
TOOLCHAIN=go$("$GO" list -m -f '{{.GoVersion}}')
(cd "$WORK/stdtypes" && GOTOOLCHAIN=$TOOLCHAIN GOFLAGS=-mod=mod "$GO" run ../cmd/stdexport -out .)

RELEASE=$(echo "$TOOLCHAIN" | sed -E 's/^go([0-9]+)\.([0-9]+).*/go\1_\2/')
OUT="$WORK/stdtypes/${RELEASE}_std_js_wasm.gz"
if [ ! -f "$OUT" ]; then
  echo "The generator did not write $(basename "$OUT")" >&2
  exit 1
fi
cp "$OUT" "$REPO/yaegi_js/"
echo "Wrote yaegi_js/$(basename "$OUT") ($(wc -c < "$OUT" | tr -d ' ') bytes)"
