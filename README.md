# gocoder
Offline, web browser development environment for GO. IPFS support for unstoppable code on gocoder.x

##To build go from source (best use the same binary version to bootstap source install https://go.dev/dl/ ):

VERY IMPORTANT: set GOROOT to the 'go' symbolic link. That way when the symlink changes GOROOT changes with it
go env -w GOROOT=/usr/local/go

ALSO: I THINK GOROOT_BOOTSTRAP must = go version or else you will get a build error
doug@18:4e:16:b2:43:a7 src % ./all.bash                          
Building Go cmd/dist using /usr/local/go1.20.1. (go1.20.1 darwin/arm64)
Building Go toolchain1 using /usr/local/go1.20.1.
Building Go bootstrap cmd/go (go_bootstrap) using Go toolchain1.
Building Go toolchain2 using go_bootstrap and Go toolchain1.
Building Go toolchain3 using go_bootstrap and Go toolchain2.
Building packages and commands for darwin/arm64.
# time/tzdata
/usr/local/goroot/src/time/tzdata/zzipdata.go:5:7: zipdata redeclared in this block
	/usr/local/goroot/src/time/tzdata/zipdata.go:19:7: other declaration of zipdata
go tool dist: FAILED: /usr/local/goroot/pkg/tool/darwin_arm64/go_bootstrap install std cmd: exit status 1


FIX IT LIKE THIS:

doug@18:4e:16:b2:43:a7 src % git status
HEAD detached at go1.20.1
Untracked files:
  (use "git add <file>..." to include in what will be committed)
	time/tzdata/zzipdata.go

nothing added to commit but untracked files present (use "git add" to track)
doug@18:4e:16:b2:43:a7 src % rm time/tzdata/zzipdata.go

go version go1.20.1 darwin/arm64
doug@18:4e:16:b2:43:a7 src % GOROOT_BOOTSTRAP=/usr/local/go1.20.1

GOROOT_BOOTSTRAP=/usr/local/go1.19.4
doug@18:4e:16:b2:43:a7 src % which go
/usr/local/go/bin/go

go version go1.20.1 darwin/arm64

% cd /usr/local/
POINT go symbolic link to binary version for go that you want to compile for source

doug@18:4e:16:b2:43:a7 local % sudo ln -s go1.19.4 go

% sudo git clone https://go.googlesource.com/go goroot

doug@18:4e:16:b2:43:a7 local % ls -l 
total 0
drwxr-xr-x   6 root  wheel  192 Jan  9 18:36 bin
lrwxr-xr-x   1 root  wheel    8 Feb 20 16:43 go -> go1.19.4
drwxr-xr-x  17 doug  wheel  544 Feb 20 10:32 go1.19.4
drwxr-xr-x  17 doug  wheel  544 Feb 13 14:20 go1.20.1
drwxr-xr-x  21 doug  wheel  672 Feb 20 16:34 goroot




SET SYMLINK to binary go location (sudo ln go1.20.1 go)

% cd goroot
% git checkout master
or git checkout go1.20.1
% cd src
% ./all.bash

THEN WHEN YOU ARE DONE BULDING SET symlink to source compiled (first sudo rm go):
sudo ln -s goroot go

If you don't do this you will see an error next time you build!
doug@18:4e:16:b2:43:a7 gocoder-app % GOOS=js GOARCH=wasm go bui./build -o gocoder.wasm
go: no such tool "compile"
go: no such tool "compile"
go: no such tool "compile"

% echo $PATH | awk -v RS=: -v ORS=: '!($0 in a) {a[$0]; print}' | sed 's/:$//'
/usr/local/bin:/System/Cryptexes/App/usr/bin:/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/go/bin:/System/Volumes/Data/opt/homebrew/bin:/opt/homebrew/bin/ffmpeg:/opt/homebrew/bin:/opt/homebrew/bin

MY SETTINGS:
GOARCH="arm64"
GOCACHE="/Users/doug/Library/Caches/go-build"
GOENV="/Users/doug/Library/Application Support/go/env"
GOHOSTARCH="arm64"
GOHOSTOS="darwin"
GOMODCACHE="/Users/doug/go/pkg/mod"
GOOS="darwin"
GOPATH="/Users/doug/go"
GOROOT="/usr/local/go1.19.4"
GOTOOLDIR="/usr/local/go1.19.4/pkg/tool/darwin_arm64"
GOVERSION="devel go1.21-99bc53f5e8 Mon Feb 20 02:28:50 2023 +0000"
GCCGO="gccgo"
AR="ar"
CC="clang"
CXX="clang++"
CGO_ENABLED="1"
GOMOD="/dev/null"
CGO_CFLAGS="-O2 -g"
CGO_CXXFLAGS="-O2 -g"
CGO_FFLAGS="-O2 -g"
CGO_LDFLAGS="-O2 -g"
PKG_CONFIG="pkg-config"
GOGCCFLAGS="-fPIC -arch arm64 -pthread -fno-caret-diagnostics -Qunused-arguments -fmessage-length=0 -fdebug-prefix-map=/var/folders/gg/b18z__wx1hq5x5cthnjlt8b80000gp/T/go-build1831031411=/tmp/go-build -gno-record-gcc-switches -fno-common"


FINALLY: to verify that everything worked in the build.
doug@18:4e:16:b2:43:a7 src % ../bin/go version
go version go1.20.1 darwin/arm64
doug@18:4e:16:b2:43:a7 src % ../bin/go tool   
addr2line
asm
buildid
cgo
compile
covdata
cover
dist
doc
fix
link
nm
objdump
pack
pprof
test2json
trace
vet


wget https://go.dev/dl/go1.19.4.linux-arm64.tar.gz

doug@gocoder1:~$ cat ~/.bash_profile
PATH=$PATH:~/code/kubo:~/code/go/bin

#here is how to copy IPFS keys from one UDM server to another
doug@Dream-Machine-Special-Edition:~/code/gocoder$ scp cp ~/.ipfs/keystore/key_m5xwg33emvzc2 doug@192.168.2.119:.ipfs/keystore


TOKENS:
https://web3.storage/tokens/
YOUR_WEB3_STORAGE_TOKEN

https://console.filebase.com/keys
gPDgZokwt5aPbEkFn6qMMCGm0Z5Lwyw3FNxDYezz

To disable web security in the browser. Useful for youtube.com downloads http://localhost/app/#github.com/dougwatson/ytd/@v/v0.0.11.zip
/Applications/Brave\ Browser.app/Contents/MacOS/Brave\ Browser --disable-web-security --user-data-dir=/tmp/foo
Check to see what files will get compiled for a build:
go list -f '{{.GoFiles}}' .

Adding git submodules for the test cases
cd src


To add a subrepository (also called a "submodule") in Git, you can use the command git submodule add <repository URL> <path/to/submodule>. This will add the specified repository as a submodule at the specified path in your main repository.

After adding the submodule, you'll need to commit the changes to your main repository, and then push the changes to your remote repository (if you're using one).

You can also use git clone --recursive when you clone the main repository, this will automatically clone all submodules in the main repository.

Once you have submodule in your repository, you should run git submodule init followed by git submodule update to initialise and fetch all the data from the submodule.

You can also use git submodule update --remote to update the submodule to the latest version in the remote repository.



To add a Go submodule that includes the full package path starting with "github.com", you can use the git submodule command.

git submodule add git@github.com:dougwatson/hello.git vendor/github.com/example/myrepo
It will add the submodule to your project, and you will be able to use the package with the full path "github.com/example/myrepo" in your Go code.

HERE IS HOW TO ADD A git submodule for testing gocoder:
git submodule add git@github.com:dougwatson/hello.git github.com/dougwatson/hello
run this in the home/src directory
doug@Dylans-MacBook-Pro gocoder % git submodule update --init --recursive
Submodule path 'home/src/github.com/dougwatson/hello': checked out 'f9baf689953feca0c766e4178578e388cdeccdb6'

git submodule add git@github.com:dougwatson/ytd.git home/src/github.com/dougwatson/ytd

1. cd to root of main repo
2. git submodule add git@github.com:dougwatson/go-bip39.git home/src/github.com/dougwatson/go-bip39
3. git submodule update --init --recursive



If you get the error:
If you run 'git push' in a submodule and get this error: Username for 'https://github.com'
You need to switch the remote origin url in the config file to use the .git ssh connection instead of https:

doug@Dylans-MacBook-Pro gocoder % cat emacs .git/modules/home/src/github.com/dougwatson/hello/config
cat: emacs: No such file or directory
[core]
	repositoryformatversion = 0
	filemode = true
	bare = false
	logallrefupdates = true
	ignorecase = true
	precomposeunicode = true
	worktree = ../../../../../../../home/src/github.com/dougwatson/hello
[remote "origin"]
	url = git@github.com:dougwatson/hello.git
	fetch = +refs/heads/*:refs/remotes/origin/*
[branch "main"]
	remote = origin


If you get something like a "HEAD detached at 0734c7f" or "disconnected from master" error in your submodule, you can run
git checkout main

git submodule add git@github.com:dougwatson/goAES.git home/src/github.com/dougwatson/goAES

TAGS:
doug@Dylans-MacBook-Pro goAES % git tag                                                      
1
v1.0
v1.0.0
v1.3.0
v1.3.1
v1.3.2
v1.3.3

git tag v1.3.4
git push --tags
doug@Dylans-MacBook-Pro goAES % curl 'proxy.golang.org/github.com/dougwatson/go!a!e!s/@v/v1.3.3.info'
{"Version":"v1.3.3","Time":"2023-01-18T17:43:50Z","Origin":{"VCS":"git","URL":"https://github.com/dougwatson/goAES","Ref":"refs/tags/v1.3.3","Hash":"5f8a9c904942da518095736e5e8b8d4cfc341277"}}% 

Then test (-args not needed here):
./gocoder -url github.com/dougwatson/goAES/@v/v1.3.3.tar  -args "-text DOUG"

zip -x '*.git*' -r home home
git lfs track "*.zip"

doug@Dylans-MacBook-Pro gocoder % cat .gitattributes   
*.gz filter=lfs diff=lfs merge=lfs -text
*.zip filter=lfs diff=lfs merge=lfs -text

setup tour folders:
for k in *go;do echo ${k%.go};mkdir ${k%.go}; mv $k ${k%.go}/main.go; done;

tour move go files into folders:
for k in *;do  mv $k/*go $k/main.go;done
brew install gnu-tar
Then run gtar --exclude-vcs to skip git folders when making a tar ball

time wget -v https://gocoder-static.pages.dev/gocoder.wasm.gz

git submodule add git@github.com:gocoderpro/tour.git home/src/github.com/gocoderpro/tour

go work use -r .
doug@Dylans-MBP gocoder-app % git submodule add git@github.com:gocoderpro/easyfs.git home/src/github.com/gocoderpro/easyfs
fatal: 'home/src/github.com/gocoderpro/easyfs' already exists in the index
doug@Dylans-MBP gocoder-app % git ls-files --stage |grep 1600                                                            
160000 bb4774241291caafdda431c06433b4e4235fd92b 0	home/src/github.com/dougwatson/easyfs
160000 dfc536f862e51b018334a32736f33f5f1ffb890a 0	home/src/github.com/dougwatson/xdfs
160000 49d62aa8926830bd29c090df79cab7dd7f2f6eb0 0	home/src/github.com/dougwatson/xgoAES
160000 feeb5610b556ac18e998ecc373f342a406df8010 0	home/src/github.com/dougwatson/xhello
160000 bb4774241291caafdda431c06433b4e4235fd92b 0	home/src/github.com/gocoderpro/easyfs
160000 382bac053533af5ddc24a376f084b094c25ce14e 0	home/src/github.com/gocoderpro/tour
doug@Dylans-MBP gocoder-app % git rm --cached home/src/github.com/dougwatson/easyfs                            
rm 'home/src/github.com/dougwatson/easyfs'
doug@Dylans-MBP gocoder-app % git rm --cached home/src/github.com/gocoderpro/easyfs
rm 'home/src/github.com/gocoderpro/easyfs'

doug@Dylans-MBP gocoder-app % git submodule add git@github.com:gocoderpro/easyfs.git home/src/github.com/gocoderpro/easyfs
Cloning into '/Users/doug/go/src/github.com/dougwatson/gocoder-app/home/src/github.com/gocoderpro/easyfs'...
remote: Enumerating objects: 38, done.
remote: Counting objects: 100% (38/38), done.
remote: Compressing objects: 100% (22/22), done.
remote: Total 38 (delta 14), reused 32 (delta 11), pack-reused 0
Receiving objects: 100% (38/38), 5.11 KiB | 2.56 MiB/s, done.
Resolving deltas: 100% (14/14), done.


TODO: gocoder
3 user tiers
1. no login, but can run and interact with the opensource lessons like "tour of go" (limited AI support), publish & share your solutions
2. $10 basic leetcoder - Full AI support (explain, bug check, code completion and flowchart builder),  new lessons every month
3. $18 pro - everything in basic, plus import projects from git repos, CORS proxy, develop and deploy professional webassembly applications in Go

Login support for email, it sends you a code and you login with it

Make HR lines easily clickable and draggable
Make scrollbars appear when there is scrollable content
Make scrollbars bigger
set a cookie to save progress in the tour of go (save the checkmark hashmap)
if the user is logged-in, save their progress to the KV store (the checkmark hashmap)
revert code to original (put a button next to the file to revert code to main.go.bk)
fix up the regular expression .answer files so they are easier to pass if someone changed the code to print things
if the .answer file fails to pass the code, give the user an AI generated reason for what they need to fix

mode to gocoderio github account name
make youtube video for "tour of go"


First leetcode lesson: linked list git
   gitGraph
       commit
       commit
       branch develop
       commit
       commit
       commit
       checkout main
       commit
       commit
cd /Users/doug/go/src/github.com/dougwatson/gocoder-app/home/src/github.com/vikyd/go-checksum/hello ; /usr/bin/env GOPATH=/Users/doug/go /Users/doug/go/bin/dlv dap --log=true --log-output=debugger --client-addr=:55402
