#!/bin/bash
set -e #quit if anything fails

GOOS=linux GOARCH=amd64 go build -o server.linux

#ssh root@static.gocoder.io killall server.linux
ssh root@gocoder.io rm server.linux #remove the current running instance of gocoder
scp server.linux root@gocoder.io:/root

#ssh root@gocoder.io ./server.linux serve --https="gocoder.io:443"
ssh root@gocoder.io "nohup ./server.linux serve --https='gocoder.io:443' > /root/nohup.out 2>&1 &"
ssh root@gocoder.io tail -f nohup.out
