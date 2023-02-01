#!/bin/bash
#
# install IPFS Desktop to get the ipfs command
# start it up from your Applications directory on the mac (or other location for linux)
# keep it running and set it to launch at startup
#
# requires installation of ipfs-upload-client in another directory (not in this project) 
# git clone https://github.com/INFURA/ipfs-upload-client.git
# cd ipfs-upload-client
# go install
#
# also make sure you add these 4 shell variables to your ~/.profile or ~/.zprofile
#
# export GOPATH=$HOME/go
# export GOBIN=$GOPATH/bin
# export PATH=$PATH:$GOBIN
# export IPFS_ID="your id"
# export IPFS_SECRET="your secret"
#
# then re-login to a new window or just run:
# source ~/.zprofile

GOOS=js GOARCH=wasm go build -o gocoder.wasm -ldflags "-s -w" && gzip -nf gocoder.wasm && mv gocoder.wasm.gz app/wasm

cid=`ipfs add --cid-version 1 -r app |tail -1|awk '{print $2}'`
ipfs files rm -r /app #this only deletes from your ipfs, not your local filesystem
ipfs files cp /ipfs/$cid /app
ipfs files ls /app
echo
echo Publishing:
ipfs name publish --key=gocoder-app /ipfs/$cid
#push to infura pin, weird that they don't seem to support cid v1 id's yet
ipfs-upload-client --id $IPFS_ID --secret $IPFS_SECRET app
