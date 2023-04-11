#!/bin/bash
set -e #quit if anything fails

GOOS=linux GOARCH=amd64 go build -o server.linux

#MUST SET IP ADDRESS IN /etc/hosts, this is so we keep the ip address hidden by cloudflare from hackers
#139.144.43.46	gocoder

ssh root@gocoder rm -f server.linux.new #remove the previous upload
scp server.linux root@gocoder:/root/server.linux.new #this takes about 30 seconds to upload

ssh root@gocoder killall -q server.linux || true #must kill current process before moving the new executable file into place
ssh root@gocoder mv server.linux.new server.linux 
ssh root@gocoder "nohup ./server.linux serve --https='139.144.43.46:443' > /root/nohup.out 2>&1 &"
ssh root@gocoder tail -f nohup.out
