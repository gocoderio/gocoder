#!/bin/bash
# Builds the static demo that runs on Cloudflare Pages at https://gocoder.io
# (no PocketBase server: the editor and Go runner only).
#
# Needs the patched Go toolchain in ./goroot (submodule, branch my-custom-goroot-branch,
# built with ./make.bash) and the home/src submodules checked out.
# Override the compiler with GO=/path/to/go if the toolchain lives elsewhere.
set -euo pipefail
cd "$(dirname "$0")"
GO=${GO:-goroot/bin/go}
# Use the patched toolchain's own standard library, not a system Go that GOROOT may point at.
export GOROOT="$(cd "$(dirname "$GO")/.." && pwd -P)"

# Example sources are embedded in the binary as src.zip (skip .git files, keep .github).
(cd home && rm -f ../src.zip && zip -D -x '*.git' -r -X -q src.zip src && mv src.zip ..)

GOFLAGS=-mod=vendor GOOS=js GOARCH=wasm "$GO" build -o gocoder.wasm -buildvcs=false -ldflags "-s -w"

rm -rf site && mkdir site
cp -R server/www/app site/app
cp -R server/www/js site/js
cp server/www/_headers site/_headers
rm -f site/app/wasm/gocoder.wasm
# Pages caps files at 25 MB and the binary is ~35 MB, so ship it gzipped;
# app/index.html unpacks it after download.
gzip -9 -n -c gocoder.wasm > site/app/wasm/gocoder.wasm.gz
printf '%s\n' '<!doctype html><meta charset="utf-8"><title>GoCoder</title><meta http-equiv="refresh" content="0; url=https://gocoder.io/app/"><a href="https://gocoder.io/app/">GoCoder</a>' > site/index.html

echo "Built ./site ($(du -sh site | cut -f1)). To publish:"
echo "  cd site && npx wrangler pages deploy . --project-name=gocoder-app --branch=main"
