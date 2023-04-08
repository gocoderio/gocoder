#!/bin/bash
# add commit message as second argument if you want to commit

# to build in changes to easyfs, you need to go to /usr/local/go/goroot/src and run:
# go mod vendor
# ./make.bash

#-buildvcs=false is required for reproducible builds. otherwise the github release gets embedded in the binary
go clean -cache -i
# Important for Go checksums, we need to skip .git files but not .github files
#cd home && zip -D -x '*.git' -x 'src/github.com/vikyd/*' -x 'src/github.com/dougwatson/*' -r -X src.zip src 2>&1 >/dev/null && mv src.zip .. && cd ..
cd home && zip -D -x '*.git' -r -X src.zip src 2>&1 >/dev/null && mv src.zip .. && cd ..
#gzip -k to keep original 
#GOOS=js GOARCH=wasm go build -o gocoder.wasm -buildvcs=false -ldflags "-s -w" && gzip -nf gocoder.wasm && cp gocoder.wasm.gz server/www/app/wasm
GOOS=js GOARCH=wasm goroot/bin/go build -o gocoder.wasm -buildvcs=false -ldflags "-s -w" && cp gocoder.wasm server/www/app/wasm

#if [ $# -gt 0 ]; then
#    go test && git add -u && git commit -m "$1" && git push && npx wrangler pages publish app --project-name=gocoder-app
##    go test && git add -u && git commit -m "$1" && git push && CLOUDFLARE_ACCOUNT_ID=a014707c1efbe160ed5a8b932d4abdbc npx wrangler pages publish app --project-name=gocoder-app
#fi
##&& git submodule update --init --recursive


