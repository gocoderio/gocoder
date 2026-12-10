#!/usr/bin/env bash
# Builds the Go toolchain GoCoder needs, in ./.goroot.
#
# GoCoder runs Go programs in the browser, so its WebAssembly build needs a Go 1.20.1
# whose os, syscall and io/fs packages can use an in-memory file system (easyfs).
# Those changes live in toolchain/go1.20.1-gocoder.patch. This script fetches the
# official Go 1.20.1 source, checks it is the real release, applies the patch and
# builds it. It needs git and an installed Go (1.17.13 or newer) to build with.
#
# Run it again after changing the patch; it does nothing if .goroot is already current.
# Set GO_REPO to build from a local clone of the Go repository instead of go.googlesource.com.
set -euo pipefail
cd "$(dirname "$0")/.."

GO_VERSION=go1.20.1
GO_COMMIT=202a1a57064127c3f19d96df57b9f9586145e21c # the go1.20.1 release tag
GO_REPO=${GO_REPO:-https://go.googlesource.com/go}
PATCH=toolchain/go1.20.1-gocoder.patch
DEST=.goroot

if [ -x "$DEST/bin/go" ] && cmp -s "$DEST/.gocoder-patch" "$PATCH" 2>/dev/null; then
  echo ".goroot is already built with the current patch: $("$DEST/bin/go" version)"
  exit 0
fi

if ! command -v go >/dev/null; then
  echo "Building Go needs an installed Go (1.17.13 or newer). Install one from https://go.dev/dl/" >&2
  exit 1
fi
BOOTSTRAP=$(go env GOROOT)

echo "Fetching $GO_VERSION source from $GO_REPO"
rm -rf "$DEST"
case "$GO_REPO" in /*) GO_REPO="file://$GO_REPO" ;; esac # --depth needs a URL, not a plain path
git -c advice.detachedHead=false clone --quiet --depth 1 --branch "$GO_VERSION" "$GO_REPO" "$DEST"
actual=$(git -C "$DEST" rev-parse HEAD)
if [ "$actual" != "$GO_COMMIT" ]; then
  echo "The $GO_VERSION tag from $GO_REPO is commit $actual, expected $GO_COMMIT. Stopping." >&2
  exit 1
fi

echo "Applying $PATCH"
git -C "$DEST" apply --whitespace=nowarn "$PWD/$PATCH"

echo "Building (takes a few minutes) with bootstrap Go at $BOOTSTRAP"
(cd "$DEST/src" && GOROOT_BOOTSTRAP="$BOOTSTRAP" ./make.bash)

cp "$PATCH" "$DEST/.gocoder-patch"
echo "Done: $("$DEST/bin/go" version) in ./$DEST"
