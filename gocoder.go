package main

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	_ "embed"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/ioutil"
	"net/http"
	"os"
	"reflect"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/traefik/yaegi/interp"
	"github.com/traefik/yaegi/stdlib"
	"github.com/traefik/yaegi/stdlib/unsafe"
	"golang.org/x/mod/modfile"
)

var (
	// src.zip is generated from the home folder by scripts/build.sh, so it is never checked in.
	//go:embed src.zip
	srcZip []byte
)
var (
	PROXY      = "proxy.gocoder.io" // set in gocoder_wasm.go; a trailing / or = is added if missing
	domPointer = ""                 // set in gocoder_wasm.go: a pointer to the function that edits the DOM
)

// from https://go.dev/src/internal/fuzz/fuzz.go
// including here to get around this error
// "use of internal package internal/fuzz not allowed"
//
// CorpusEntry represents an individual input for fuzzing.
//
// We must use an equivalent type in the testing and testing/internal/testdeps
// packages, but testing can't import this package directly, and we don't want
// to export this type from testing. Instead, we use the same struct type and
// use a type alias (not a defined type) for convenience.
type corpusEntry = struct {
	Parent string

	// Path is the path of the corpus file, if the entry was loaded from disk.
	// For other entries, including seed values provided by f.Add, Path is the
	// name of the test, e.g. seed#0 or its hash.
	Path string

	// Data is the raw input data. Data should only be populated for seed
	// values. For on-disk corpus files, Data will be nil, as it will be loaded
	// from disk using Path.
	Data []byte

	// Values is the unmarshaled values from a corpus file.
	Values []any

	Generation int

	// IsSeed indicates whether this entry is part of the seed corpus.
	IsSeed bool
}
type matchStringOnly struct{}

func (f matchStringOnly) MatchString(pat, str string) (bool, error)   { return true, nil }
func (f matchStringOnly) StartCPUProfile(w io.Writer) error           { return nil }
func (f matchStringOnly) StopCPUProfile()                             {}
func (f matchStringOnly) WriteProfileTo(string, io.Writer, int) error { return nil }
func (f matchStringOnly) ImportPath() string                          { return "" }
func (f matchStringOnly) StartTestLog(io.Writer)                      {}
func (f matchStringOnly) StopTestLog() error                          { return nil }
func (f matchStringOnly) SetPanicOnExit0(bool)                        {}
func (f matchStringOnly) CoordinateFuzzing(time.Duration, int64, time.Duration, int64, int, []corpusEntry, []reflect.Type, string, string) error {
	return nil
}
func (f matchStringOnly) RunFuzzWorker(func(corpusEntry) error) error { return nil }
func (f matchStringOnly) ReadCorpus(string, []reflect.Type) ([]corpusEntry, error) {
	return nil, nil
}
func (f matchStringOnly) CheckCorpus([]any, []reflect.Type) error { return nil }
func (f matchStringOnly) ResetCoverage()                          {}
func (f matchStringOnly) SnapshotCoverage()                       {}

// InitRuntimeCoverage (Go 1.21+) returns an empty mode: no coverage.
func (f matchStringOnly) InitRuntimeCoverage() (string, func(string, string) (string, error), func() float64) {
	return "", nil, nil
}

var downloadURLMap = make(map[string]bool) //url and content hash value

// like regular unix ls command, it does not return "." dot files by default
func ls(path string, dotFlag bool) map[string]interface{} {
	printCaller()
	if path[0] == '/' {
		path = path[1:] // remove leading / because FS filesystem in go cannot start with /
	}
	if path[len(path)-1] == '/' {
		path = path[:len(path)-1] // remove trailing / because FS filesystem in go cannot end with /
	}

	m := make(map[string]interface{})
	fs, err := dfs.Stat(path)
	if err != nil {
		debugln("ls error:", err.Error())
		return m
	}
	if fs.IsDir() {
		files, err := dfs.ReadDir(path)
		if err != nil {
			debugln("ls error:", err)
			return nil
		}
		for _, file := range files {
			m[file.Name()] = file.Type().String()
		}
	} else {
		debugln("ls(", path, ") is a file, not a dir")
	}
	// return a map so javascript can build the file menu
	return m
}

func main() {
	debugln("----------------", runtime.GOARCH, "--------------------")

	setup() //which setup to use is determined by the GOARCH
}

func init() {
	prepareFiles()                    // where the files go: easyfs.js in the browser, a temporary folder natively
	getModules := false               //because we are using vendor folder inside the zip
	unzip(srcZip, "home", getModules) //load initial filesystem
}

// fileName should include the path without trailing /, like home/src/github.com/udhos/xrun
func gorun(pathName, buttonName string, userArgs []string) (myStdout, myStderr string) {
	printCaller()
	args := []string{}
	args = append(args, pathName+"/main.go")
	args = append(args, userArgs...)

	debugf("gorun pathName=%v buttonName=%v args[0]=%v\n", pathName, buttonName, args[0])
	if pathName[0] == '/' {
		pathName = pathName[1:] // remove leading / because FS filesystem in go cannot start with /
	}
	if pathName[len(pathName)-1] == '/' {
		pathName = pathName[:len(pathName)-1] //remove trailing / because FS filesystem in go cannot end with /
	}
	goPath := "home"
	defer func() {
		if e := recover(); e != nil {
			//this prevents breaking the whole program if there is a panic
			myStderr = fmt.Sprintf("%v", e)
			debugln("recovered from panic:", myStderr)
		}
	}()
	os.Setenv("YAEGI_AST_DOT", "0") //set to 1 to see the AST and build the graph
	var myStdoutBuf, myStderrBuf bytes.Buffer

	s, err := os.Getwd()
	if err != nil {
		debugln("os.Getwd error:", err.Error())
	}
	debugln("PROXY=", PROXY, "os.Getwd=", s)

	options := interp.Options{
		GoPath:               goPath, //home/src for GOPATH
		Stdout:               &myStdoutBuf,
		Stderr:               &myStderrBuf,
		SourcecodeFilesystem: dfs,
		Args:                 args, //weird but, args[0] will be the command name in the script and args[1] is the argument
		Env:                  []string{"PROXY=" + PROXY, "DOM=" + domPointer, "PWD=" + pathName},
	}
	debugOptions := interp.DebugOptions{
		GoRoutineStartAt1: true, //home/src for GOPATH
	}

	iGo := interp.New(options)
	if err := iGo.Use(stdlib.Symbols); err != nil {
		fmt.Println(err)
	}
	if err := iGo.Use(interp.Symbols); err != nil {
		fmt.Println(err)
	}
	if err := iGo.Use(unsafe.Symbols); err != nil {
		fmt.Println(err)
	}

	err = iGo.Use(interp.Exports{
		"fs/fs": map[string]reflect.Value{
			"easyFS": reflect.ValueOf(dfs), //was val but now we are giving access to the whole filesystem
		},
	})
	if err != nil {
		fmt.Println("ERROR: iGo.Use", err)
	}

	var v reflect.Value
	if buttonName == "run" {
		fileName, err := findMainProgram(pathName)
		if err != nil {
			debugln("findMainProgram error:", err.Error())
			return "", err.Error()
		}
		GoModBytes, err := dfs.ReadFile(pathName + "/go.mod")
		if err != nil {
			debugln("no go.mod in", pathName)
		}
		if len(GoModBytes) > 0 {
			debugf("go.mod=[%v]\n", string(GoModBytes))
			fetchURLsInModFile(string(GoModBytes))
		}

		// Set a timeout of 5 seconds
		timeoutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()

		// Set a value on the context
		type favContextKey string
		key := favContextKey("language")
		ctx := context.WithValue(timeoutCtx, key, "go")
		r := regexp.MustCompile(`(.*)undefined selector: `)

		program, err := iGo.CompilePath(fileName) //should be full path like home/src/hello
		if err != nil {
			if r.MatchString(err.Error()) {
				return "", "Error: compile 'func main' is required.\n" + err.Error()
			}
			return "", "Program compile error=[" + err.Error() + "]"
		}

		events := func(event *interp.DebugEvent) {
			// Handle debug events here
			if event.Reason() == interp.DebugPause || event.Reason() == interp.DebugBreak {
				f := event.Frames(0, 0)
				popup := "Program file " + f[0].Name() + " " + f[0].Position().Filename + ":" + strconv.Itoa(f[0].Position().Line) + "\n" //"Program file " needed for debugAlert

				debugln("debug", event.Reason(), f[0].Name(), f[0].Position().Filename, f[0].Position().Line, f[0].Position().Column)
				scopeArr := f[0].Scopes()
				for i := 0; i < len(scopeArr); i++ {
					varArr := scopeArr[i].Variables()
					for j := 0; j < len(varArr); j++ {
						debugf("%v,%v %v=%v\n", i, j, scopeArr[i].Variables()[j].Name, scopeArr[i].Variables()[j].Value)
						popup += scopeArr[i].Variables()[j].Name + fmt.Sprintf("=%v", scopeArr[i].Variables()[j].Value) + "\n"
					}
				}
				debugAlert(popup) //this prints the variables in the scope we are debugging and waits until the user closes the dialog to continue
			} else {
				debugln("debug", event.Reason(), "fff is nil")
			}
		}

		debugger := iGo.Debug(ctx, program, events, &debugOptions)
		if debugger == nil {
			panic("Failed to start debugger")
		}
		debugf("goroutines=%d\n", len(debugger.GoRoutines()))
		bt := interp.AllBreakpointTarget()
		bp := interp.FunctionBreakpoint("showVersion")
		breakArr := debugger.SetBreakpoints(bt, bp)
		debugf("breakpoint=%v %v %v\n", breakArr[0].Position.Filename, breakArr[0].Position.Line, breakArr[0].Valid)

		err = debugger.Continue(1) //is it 0 or 1 ?
		if err != nil {
			if r.MatchString(err.Error()) {
				return "", "Error1: execute 'func main' is required.\n" + err.Error()
			}
			return "", "Program1 runtime error=[" + err.Error() + "]"
		}
		if breakArr[0].Valid {
			err = debugger.Continue(1) //if a breakpoint is set then we need this to continue
		}

		if err != nil {
			if r.MatchString(err.Error()) {
				return "", "Error: execute 'func main' is required.\n" + err.Error()
			}
			return "", "Program runtime error=[" + err.Error() + "]"
		}

		_, err = debugger.Wait()
		if err != nil {
			debugln("debugger.Wait:", err.Error())
		}
		//make sure flags have been reset before each run to avoid flag redefined errors
		flag.CommandLine = flag.NewFlagSet(os.Args[0], flag.ExitOnError)
		flag.CommandLine.Init(os.Args[0], flag.ContinueOnError)
	} else {
		//run the tests
		testName := pathName + "/main_test.go"
		b, err := dfs.ReadFile(testName)
		if err != nil {
			logError("couldn't read the tests", testName+":", err.Error())
		}
		debugln("test source:", string(b))
		packageName := strings.TrimPrefix(testName, "home/src/")
		err = iGo.EvalTest(packageName) //should be full path like home/src/hello
		if err != nil {
			return "Please select a folder with GO code.", "GOCODER Test error=[" + err.Error() + "] buttonName=" + testName + "file=" + pathName
		}

		bar := v.Interface().(func(*testing.T)) //type assert value

		m := testing.MainStart(
			matchStringOnly{},
			[]testing.InternalTest{
				{testName, bar},
			},
			nil, nil, nil,
		)
		resultCode := m.Run()
		debugln("test result:", resultCode)
		return "nothing here", "exit " + strconv.Itoa(resultCode)
	}
	checkAnswer(pathName, myStdoutBuf.String())
	return myStdoutBuf.String(), myStderrBuf.String()
}

var answerMap = make(map[string]string) //key is pathName, value is hash of the main.go source file submitted

func checkAnswer(pathName, answer string) {
	printCaller()
	rans, err := dfs.ReadFile(pathName + "/.answer") //this is where the expected output is written
	if err != nil {
		debugln("no answer file:", err.Error())
		return
	}
	debugf("expected =[%v]\n", string(rans))
	debugf("  answer =[%v]\n", answer)

	reg, err := regexp.Compile(string(rans))
	if err != nil {
		logError("the answer pattern in", pathName+"/.answer", "is not a valid regular expression:", err.Error())
		return
	}
	if reg.MatchString(answer) {
		debugln("answer is correct")
		src, err := dfs.ReadFile(pathName + "/main.go")
		if err != nil {
			debugln("couldn't read main.go:", err.Error())
			return
		}
		hash := sha256.Sum256([]byte(src))

		answerMap[pathName] = fmt.Sprintf("%x", hash)
		// arg[0] is the id of the element to be edited
		// arg[1] is the attribute to be edited
		// arg[2] is the value to be set
		domEdit([]string{pathName, "class", "check"})
	} else {
		debugln("answer is incorrect. user answer=", answer, "regex to match=", string(rans))
	}
}

// look for eithr main.go, otherwise look for a go file with a main function
func findMainProgram(pathName string) (string, error) {
	printCaller()
	arr, err := dfs.ReadDir(pathName)
	if err != nil {
		return "", err
	}
	gofilename := ""
	for _, f := range arr {
		if !f.IsDir() {
			if f.Name() == "main.go" {
				//This is the shortcut name for the main program, otherwise we have to search for a .go file with a func main
				return pathName + "/main.go", nil //pathName should alread have trailing slash
			} else {
				if strings.HasSuffix(f.Name(), ".go") {
					//read the file and see if it has a func main
					b, err := dfs.ReadFile(pathName + "/" + f.Name())
					if err != nil {
						debugln("couldn't read file:", err.Error())
						return "", err
					}
					gofilename = pathName + "/" + f.Name()
					if strings.Contains(string(b), "func main() {") {
						return gofilename, nil //found a .go file with a func main to run
					}
				}
			}
		}
	}
	if gofilename != "" {
		pathArr := strings.Split(pathName, "/")
		if len(pathArr) < 3 {
			return "", errors.New("no .go file found with a main function")
		}
		//if main.go not found, but a .go file was found, check the parent directory
		return findMainProgram(strings.Join(pathArr[:len(pathArr)-1], "/"))
	}
	return "", errors.New("no main.go file found")
}

// will always fetch the latest version of the code from the server unless version is included in the path

func getVersion(latestVersion string) (error, string) {
	vp := regexp.MustCompile(`(?m)^{"Version":"([^"]*)`)
	matchArr := vp.FindStringSubmatch(latestVersion) //nil if no match
	if matchArr == nil {
		return errors.New("error: Version not found in go get" + latestVersion), ""
	}
	version := matchArr[1]
	debugln("getVersion=", version)
	return nil, version
}
func getExt(path string) string {
	array := regexp.MustCompile(`[\.]+`).Split(path, -1) //split on .
	return array[len(array)-1]                           //not including the delimiter
}
func getAt(path string) string {
	array := regexp.MustCompile(`[\@]+`).Split(path, -1) //split on @
	return array[len(array)-1]                           //not including the delimiter
}

// fetch zip files from the go.mod input string, for example:
//
//	module github.com/stretchr/testify
//
//	require (
//		github.com/davecgh/go-spew v1.1.0
//		github.com/pmezard/go-difflib v1.0.0
//	)
func fetchURLsInModFile(str string) {
	printCaller()
	f, err := modfile.Parse("go.mod", []byte(str), nil)
	if err != nil {
		debugln("fetchURLsInModFile error:", err.Error())
		return
	}
	debugf("fetchURLsInModFile module=%v\n", f.Module.Mod.Path)
	for _, val := range f.Require {
		//https://proxy.golang.org/github.com/stretchr/testify/@v/v1.5.1.zip
		nextURL := "https://proxy.golang.org/" + val.Mod.Path + "/@v/" + val.Mod.Version + ".zip"
		isRecursive := false
		goGetter(nextURL, "/home/src", isRecursive) //if isRecursive==false, you need to set //indirect imports also in the go.mod file
	}
}

// replaceUpperCase escapes capital letters the way the Go module proxy expects:
// github.com/dougwatson/Go becomes github.com/dougwatson/!go
func replaceUpperCase(input string) string {
	runes := []rune(input)
	output := make([]rune, 0, len(runes))
	for _, r := range runes {
		if r >= 'A' && r <= 'Z' {
			output = append(output, '!', r+32)
		} else {
			output = append(output, r)
		}
	}
	return string(output)
}

// Examples of URLs that can be opened after the # in the address bar:
//
//	gocoder.io#https://github.com/austingebauer/go-leetcode
//	gocoder.io#https://proxy.golang.org/github.com/austingebauer/go-leetcode/@latest
//	gocoder.io#proxy.golang.org/github.com/dougwatson/youtube/v2/@v/v2.7.20.zip
//
// proxy.golang.org can return an older release for @latest for up to 30 minutes after a
// new tag. Requesting the exact version (for example .../@v/v0.0.2.info) refreshes it.

// goGetter downloads the zip for a module URL, unzips it and loads it into the filesystem.
// It also recursively downloads any dependencies found in each module's go.mod file.
//
// example inputURL=github.com/dougwatson/hello
func goGetter(inputURL, path string, getMods bool) {
	printCaller()
	if inputURL[:10] == "github.com" || inputURL[:10] == "gitlab.com" || inputURL[:10] == "bitbucket." || inputURL[:10] == "golang.org" {
		// detect a version number like github.com/gin-gonic/gin@v1.4.0
		// if there is no version number, then add @latest
		regex, _ := regexp.Compile(`@v\d+\.\d+\.\d+`)
		if !regex.MatchString(inputURL) || inputURL[len(inputURL)-7:] == "@latest" {
			inputURL = inputURL + "/@latest"
		}
		inputURL = "https://proxy.golang.org/" + inputURL
	}

	inputURL = replaceUpperCase(inputURL)

	ext := getExt(inputURL)
	at := getAt(inputURL)
	if downloadURLMap[inputURL] {
		debugln("goGetter: already downloaded", inputURL)
		return //no need to download again
	}
	func() {
		resp, err := http.Get(inputURL)
		if err != nil {
			// No response to read (offline, or the request was blocked): give up on this module.
			fmt.Println("web error=", err.Error())
			return
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			// The proxy does not have this module or version: there is nothing to unzip.
			fmt.Println("web error=", resp.Status, inputURL)
			return
		}
		body, err := ioutil.ReadAll(resp.Body)
		if err != nil {
			fmt.Println("err=", (err))
		}

		debugln("goGetter: ext=", ext, "inputURL=", inputURL)
		if ext == "zip" {
			err := unzip(body, path, getMods) //this unzips the file and puts them in subfolders if needed
			if err != nil {
				fmt.Println("error unzipping:[", err.Error(), "]")
			} else {
				downloadURLMap[inputURL] = true
			}
		} else if at == "latest" {
			//@latest
			err, version := getVersion(string(body))
			if err != nil {
				fmt.Println("error getting version:[", err.Error(), "]")
			}
			nextURL := inputURL[:len(inputURL)-8] + "/@v/" + version + ".zip"
			goGetter(nextURL, path, getMods)

		} else if len(at) > 0 && at[0] == 'v' {
			//@v1.4.0
			nextURL := inputURL[:len(inputURL)-8] + "/@v/" + at + ".zip"
			goGetter(nextURL, path, getMods)
		}
	}()
}

// Unzip will decompress a zip archive, moving all files and folders
// within the zip file (parameter 1) to an output directory (parameter 2).
// needs to know the path it should write to
// /home for direct downloads (like fetching #github.com/...)
//
// otherwise - https://go.dev/ref/mod#module-cache
// /pkg/mod/$module@$version/ #Directory containing extracted contents of a module .zip file
// /pkg/mod/cache/download/$module #for modules that satisfy imports
func unzip(content_zipped []byte, dest string, getMods bool) error {
	printCaller()
	debugln("unzip dest=", dest, "recursive=", getMods)
	r, err := zip.NewReader(bytes.NewReader(content_zipped), int64(len(content_zipped)))
	if err != nil {
		fmt.Println("error unzipping=", err)
		return err
	}
	for _, f := range r.File {
		rc, err := f.Open() //reading from zip file
		if err != nil {
			fmt.Println("Zip read error:", err)
		}
		body, err := ioutil.ReadAll(rc)
		if err != nil {
			fmt.Println("err=", (err))
		}
		rc.Close()
		fname := strings.ReplaceAll(f.Name, " ", "_") //spaces in filenames are not allowed
		arrSlash := strings.Split(fname, "/")
		if len(arrSlash) == 0 {
			return fmt.Errorf("error unzipping: no path in file name %v", fname)
		}
		justName := arrSlash[len(arrSlash)-1]
		if getMods && justName == "go.mod" {
			fetchURLsInModFile(string(body)) //go get dependencies
			getMods = false                  //we only ever want to download modules for the first package
		}
		fname = "" //start fresh with the pathname
		sep := ""

		//search the current path to replace @version numbers in the path to canonical names
		for _, path := range arrSlash {
			if len(path) == 0 {
				continue //skip empty strings
			}
			if len(path) == 4 && path[:4] == ".git" {
				//important to only skip .git files (need to keep things like .gitignore for accurate go package checksums)
				goto outer //skip to the next file if any part of the path is .git because we don't need those files
			}
			arr := strings.Split(path, "@")
			fname = fname + sep + arr[0] //drop the second half of the directory name if there is an @ sign

			if sep == "" {
				sep = "/" //only want to print a slash separator after the first directory
			}
			if path == "modules.txt" {
				goto outer //skip to the next file if this is a modules.txt file (don't need it in the zip)
			}
		}

		dfs.WriteFile(dest+"/"+fname, body, 0666)
	outer:
	}
	return nil
}

// printCaller logs which function called the current one, when debug is on.
func printCaller() {
	if !debug {
		return
	}
	_, file, line, _ := runtime.Caller(2)
	pc, _, _, _ := runtime.Caller(1)
	funcInfo := runtime.FuncForPC(pc)
	fmt.Printf("TRACE! %v Called from %s:%d\n", funcInfo.Name(), file, line)
}

// parse argString into an array of strings, if parts are quoted, then keep them together
// for example: argString = "a b c \"d e\" f g \"h i\"" should result in
// argArray = ["a", "b", "c", "d e", "f", "g", "h i"]
func argParser(argString string) []string {
	var result []string
	var quoted bool
	var current string
	for _, char := range argString {
		if char == '"' {
			quoted = !quoted
		} else if !quoted && char == ' ' {
			if current != "" {
				result = append(result, current)
			}
			current = ""
		} else {
			current += string(char)
		}
	}
	if current != "" {
		result = append(result, current)
	}
	return result
}

// runPath runs (or tests, depending on button) the Go program in the folder at path
// and returns what it printed to stdout.
func runPath(path, button, argString string) string {
	args := argParser(argString)
	myStdout, myStderr := gorun(path, button, args)
	debugln("runPath stdout=", myStdout, "stderr=", myStderr)
	return myStdout
}
