# gocoder
Offline, web browser development environment for GO. IPFS support for unstoppable code on gocoder.x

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
