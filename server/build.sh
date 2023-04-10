#!/bin/bash
set -e #quit if anything fails

GOOS=linux GOARCH=amd64 go build -o server.linux

#ssh root@static.gocoder.io killall server.linux

#MUST SET IP ADDRESS IN /etc/hosts, this is so we keep the ip address hidden by cloudflare from hackers
#139.144.43.46	gocoder

ssh root@gocoder rm -f server.linux #remove the current running instance of gocoder
scp server.linux root@gocoder:/root

#ssh root@gocoder.io ./server.linux serve --https="gocoder.io:443"
ssh root@gocoder "nohup ./server.linux serve --https='139.144.43.46:443' > /root/nohup.out 2>&1 &"
ssh root@gocoder tail -f nohup.out
