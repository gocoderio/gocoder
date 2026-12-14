#!/usr/bin/env bash
# Puts esbuild in site/esbuild: the compiler for pages in TypeScript, see web/app/js/webpage.js. It is
# written in Go and compiled to WebAssembly: https://esbuild.github.io/getting-started/#wasm
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=0.28.2
SHA512=GccVwhv3mmOUVQHCQm2Ox/rby8n/EqUwvZxE6Pjfikrq/lWw9g9WX/u9EykWnpot3Ko6j426DgQdea2xWKIAQA==

PACKAGE=.esbuild/esbuild-wasm-$VERSION.tgz
if [ ! -f "$PACKAGE" ]; then
  mkdir -p .esbuild
  curl -fsSL -o "$PACKAGE.part" "https://registry.npmjs.org/esbuild-wasm/-/esbuild-wasm-$VERSION.tgz"
  mv "$PACKAGE.part" "$PACKAGE"
fi
if [ "$(openssl dgst -sha512 -binary "$PACKAGE" | openssl base64 -A)" != "$SHA512" ]; then
  rm -f "$PACKAGE"
  echo "The esbuild package is not the one that is expected" >&2
  exit 1
fi
mkdir -p site/esbuild
tar -xzf "$PACKAGE" -C site/esbuild --strip-components=1 package/LICENSE.md package/esbuild.wasm package/lib/browser.min.js
mv site/esbuild/lib/browser.min.js site/esbuild/ && rmdir site/esbuild/lib
gzip -9 -n site/esbuild/esbuild.wasm
