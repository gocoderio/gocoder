package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"hash/crc32"
	"io/ioutil"
	"os"
	"path/filepath"
	"strings"
)

var url = flag.String("url", "", "url to get in the format github.com/username/repo (uses /@latest) or github.com/dougwatson/hello/@v/v0.0.3.zip")
var button = flag.String("button", "run", "button to run or test")
var path = flag.String("path", "", "local directory path holding the golang repo you wan to run or test")
var argString = flag.String("args", "", "space separated list of arguments with program name first(like -args \"gocoder Doug\")")

// var mainFile = flag.String("main", "", "the go file to run or test, could be a file like main.go or use a directory path to combine all go files")
var verbose = flag.Bool("verbose3", false, "set verbose to show the file listing in the virtual dfs filesystem")

// the setup function is called when the program starts
// on GOARCH=amd64 (my laptop) it requres a command line argument:
// Either -url or -path
// It will load in the code at that location, and then run or test it depending on the -button flag setting

func setup() {
	flag.Parse()
	//flagset := flag.NewFlagSet("myFlagSet", flag.ExitOnError)
	//flagset.String("flagname", "defaultvalue", "help")
	//flagset.Parse(os.Args[1:])
	//flagset.VisitAll(func(f *flag.Flag) {
	//	f.Value.Set("")
	//})
	if !strings.HasPrefix(*argString, "gocoder ") {
		*argString = "gocoder " + *argString //first argument needs to be the name of the program
	}
	if *path == "" && *url == "" {
		println("either url or path need to be set: run with -url <url> or -path <path> (can be relative path like ../hello)")
		println()
		println("for -path it reads from teh local filesystem instead of fetching over the network")
		println("You must have all dependancies saved in the vendor folder for this to work")
		println()
		println("url should be in the format github.com/username/repo (or github.com/username/repo/@v/v0.0.2.zip)")
		println()
		println("./gocoder -url github.com/dougwatson/hello/@v/v0.0.3.zip")
		println()
		println("you can also add the full url path to the main.go file you want to run")
		println()
		println("examples: ")
		println("gocoder -url github.com/dougwatson/hello")
		println("or")
		println("gocoder -url github.com/dougwatson/hello/pkg")
		println()
		println("localimports are not supported yet")
		println("so instead of:")
		println("import \"github.com/dougwatson/hello/morestrings\"")
		println()
		println("use relative instead like this:")
		println()
		println("import \"./morestrings\"")
		os.Exit(1)
	} else {
		output := ""
		if *path != "" {
			output = runPath(*path, *button, *argString)
		} else {
			output = runUrl(*url, *button, *argString)
		}
		println("output=", output)
	}
}
func runPath(path, button, argString string) string {
	//if !strings.HasPrefix(path, "home/src/") {
	//	path = "home/src/" + path
	//}
	//dfs = getDFS(path) //set filesystem to use, its a copy of the local directory
	//jsonData, _ := json.Marshal(dfs.MapFS)
	//fmt.Printf("jsonData=%v\n", string(jsonData))
	//checksum := crc32.ChecksumIEEE(jsonData)
	//fmt.Printf("dfs=%v\n", dfs)
	//println("//////////////////////////////////// checksum dfs=", checksum)
	//fmt.Println("//////////////////////////////////// checksum dfs=", checksum)
	//file := strings.Replace(path, "home/src/", "", 1)
	println("STEP 00: gocoder_amd64 gorun(file,button)=", path, button, argString)
	println("gorun(file,button)=", path, button, argString)
	myStdout, myStderr := gorun(path, button, argString)
	println("myStdout=", myStdout)
	println("myStderr=", myStderr)
	println("------------------")
	println("------------------")
	println("------------------")
	return myStdout
}

// this gets called when the -path flag is set
// must have a vendor folder in the root of the repo with the dependencies
// it makes a copy of the local directory and uses that as the filesystem
// this reads from a real filesystem and writes to a virtual filesystem
func getDFS(localDir string) *myMapFS {
	println("getDFS localDir=", localDir)
	// The path to the local directory that contains the files.
	//localDir := "/home/dougwatson/go/src/github.com/dougwatson/hello"

	var fs = &myMapFS{baseFilesystem} // Create an in-memory filesystem using fstest.
	// Walk the local directory to read the files.
	filepath.Walk(localDir, func(path string, info os.FileInfo, err error) error {
		if err != nil {
			return err
		}
		// if it's a file
		if !info.IsDir() {
			// read the file content
			fileBytes, err := ioutil.ReadFile(path)
			if err != nil {
				return err
			}

			// Create the same file on the in-memory filesystem.
			// to create a file relative to the root directory of the filesystem
			// we need to remove the localDir prefix from the path
			if strings.HasPrefix(path, localDir+"/vendor/") && !strings.HasSuffix(path, "modules.txt") {
				//println("FOUND A VENDOR FILE", localDir+"/vendor/", path)
				path = strings.Replace(path, localDir+"/vendor/", "home/src/", 1) //write the files to the root of the virtual filesystem
			}
			if info.Name() != ".git" {
				err = fs.AddFile(path, string(fileBytes))
				if err != nil {
					return err
				}
			}
		}
		return nil
	})
	return fs
}

func runUrl(url, button, argString string) string {
	println("runUrl", url)
	if strings.HasPrefix(url, "home/src/") {
		fmt.Println("Error: url must start with a domain name like github.com,", url)
		os.Exit(1)
	}
	arr := strings.Split(url, "/")
	if len(arr) < 3 {
		println("Error: url should be in the format github.com/username or github.com/username/morefolders")
		os.Exit(1)
	}
	baseUrl := arr[0] + "/" + arr[1] + "/" + arr[2]
	println("baseUrl================================", baseUrl)
	//force new version of code to be downloaded by proxy.golang.org. May take 30 minutes to update
	//curl -v https://proxy.golang.org/github.com/dougwatson/hello/@v/v0.0.2.info

	//otherwise you can provide the version number to get the code from
	//github.com/dougwatson/hello/@v/v0.0.2.zip
	repoUrl := ""
	println("len(url)=====================", len(url)-4)
	println("BASE4=====================", (url)[len(url)-4:])
	if (url)[len(url)-4:] == ".zip" {
		repoUrl = "https://proxy.golang.org/" + url
	} else {
		repoUrl = "https://proxy.golang.org/" + baseUrl + "/@latest"
	}
	println("repoUrl==================", repoUrl)
	getMods := true
	goGetter(repoUrl, "home/src", getMods) // this is the function that gets the code from github and puts it into home directory
	//it recursively gets all the code from github that it finds in the vendor/modules.txt file and puts it into home/src directory
	jsonData, _ := json.Marshal(dfs.MapFS)
	checksum := crc32.ChecksumIEEE(jsonData)
	//fmt.Printf("jsonData=%v\n", string(jsonData))

	//fmt.Printf("dfs=%v\n", dfs)
	println("//////////////////////////////////// checksum dfs=", checksum)
	fmt.Println("//////////////////////////////////// checksum dfs=", checksum)

	//TODO: add ability to have the main.go file deeper in the folder structure
	println("repoUrl=", repoUrl)
	println("================================================")
	println("=====================X===========================")
	println("================================================")
	file := baseUrl //+ "/" + mainFile
	println("STEP 00: gocoder_amd64 gorun(baseUrl,button, argString)=", file, button, argString)
	myStdout, myStderr := gorun(file, button, argString)
	println("myStdout=", myStdout)
	println("myStderr=", myStderr)
	println("--------------")
	println("--------------")
	println("--------------")
	//myStdout, myStderr = gorun(file, button, argString)
	//println("myStdout=", myStdout)
	//println("myStderr=", myStderr)
	return myStdout
}

/*
*****I don't know how to fix this warning message that pops up on second run, but it works anyway

flag provided but not defined: -url
Usage of ./gocoder:

	-cipher string
	  	cipher text
	-pass string
	  	32 char password phrase- can be set to anything but keep it private (default "Password111111111111111111111111")
	-text string
	  	plain text to encode (default "HelloWorld")
	-verbose
	  	verbose flag
*/
func domEdit(args []string) {
	//noop, because amd64 does not have a dom to edit, only wasm has that
}
