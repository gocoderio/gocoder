//go:build !wasm

package main

import (
	"flag"
	"fmt"
	"os"
	"strings"
)

var url = flag.String("url", "", "url to get in the format github.com/username/repo (uses /@latest) or github.com/dougwatson/hello/@v/v0.0.3.zip")
var button = flag.String("button", "run", "button to run or test")
var path = flag.String("path", "", "local directory path holding the golang repo you wan to run or test")
var argString = flag.String("args", "", "space separated list of arguments with program name first(like -args \"gocoder Doug\")")

// setup runs GoCoder from the command line (outside the browser).
// It needs either -url or -path, loads the code at that location,
// and then runs or tests it depending on the -button flag.
func setup() {
	flag.Parse()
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

func runUrl(url, button, argString string) string {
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

	// Without a version, proxy.golang.org serves @latest, which can take 30 minutes to
	// pick up a new tag. A version can be given instead: github.com/dougwatson/hello/@v/v0.0.2.zip
	repoUrl := ""
	if (url)[len(url)-4:] == ".zip" {
		repoUrl = "https://proxy.golang.org/" + url
	} else {
		repoUrl = "https://proxy.golang.org/" + baseUrl + "/@latest"
	}
	debugln("runUrl repoUrl=", repoUrl)
	getMods := true
	goGetter(repoUrl, "home/src", getMods) // gets the code and its dependencies (from vendor/modules.txt) into home/src

	file := baseUrl
	debugln("runUrl gorun", file, button, argString)
	args := argParser(argString)
	myStdout, myStderr := gorun(file, button, args)
	debugln("runUrl stdout=", myStdout, "stderr=", myStderr)
	return myStdout
}

// debugAlert has no popup to show outside the browser, so it just logs.
func debugAlert(data string) {
	debugln("alert", data)
}

// domEdit does nothing outside the browser, where there is no DOM to edit.
func domEdit(args []string) {
}
