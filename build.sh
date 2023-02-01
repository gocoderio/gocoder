#!/bin/bash
# add commit message as second argument if you want to commit
    
#-buildvcs=false is required for reproducible builds. otherwise the github release gets embedded in the binary
git submodule update --init --recursive
cd home && zip -D -x '*.git*' -r -X src.zip src 2>&1 >/dev/null && mv src.zip .. && cd ..
GOOS=js GOARCH=wasm go build -o gocoder.wasm -buildvcs=false -ldflags "-s -w" && gzip -nf gocoder.wasm && mv gocoder.wasm.gz app/static

if [ $# -gt 0 ]; then
    go test && git add -u && git commit -m "$1" && git push
fi

#now push app/static/gocoder.wasm.gz
