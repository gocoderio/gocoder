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
	"go/parser"
	"go/token"
	"io"
	"io/ioutil"
	"net/http"
	"os"
	pathpkg "path"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/traefik/yaegi/v2/vm"
	"golang.org/x/mod/modfile"
)

var (
	// src.zip is generated from the home folder by scripts/build.sh, so it is never checked in.
	//go:embed src.zip
	srcZip []byte
)
var (
	PROXY      = "" // what programs get as $PROXY, see proxyPrefix; set in gocoder_wasm.go, as only a browser needs a proxy
	domPointer = "" // set in gocoder_wasm.go: a pointer to the function that edits the DOM
)

const (
	goPath = "home"    // GOPATH: packages are in home/src/<import path>
	runDir = "tmp/run" // where a running program's output is collected
)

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

// entryFile is a file GoCoder adds to a program's folder while it loads. yaegi can only
// call exported functions, so this file exports a call to the program's main.
const entryFile = "zz_gocoder_main.go"

// entrySource is the contents of entryFile. When the program panics it keeps the stack,
// which is the only place the line number of the panic can be read from.
const entrySource = `package main

import gocoderDebug "runtime/debug"

var gocoderStack string

func GoCoderMain() {
	defer func() {
		if r := recover(); r != nil {
			gocoderStack = string(gocoderDebug.Stack())
			panic(r)
		}
	}()
	main()
}

func GoCoderStack() string { return gocoderStack }
`

// runTimeout is how long a program may run before it is stopped, unless the caller
// asks for another time.
const runTimeout = 5 * time.Second

// loadTimeout is how long a program may take to compile, or the time it may run if that is
// longer. It ends when the program's own code starts.
const loadTimeout = 30 * time.Second

// errStopped is why a program ended that stopRun stopped.
var errStopped = errors.New("stopped")

var (
	runMu  sync.Mutex // held while a program runs: they share os.Args and the output files
	stopMu sync.Mutex // guards stop
	stop   func()     // stops the program that runs now, or nil
)

// stopRun stops the program that runs now, and reports whether there was one.
func stopRun() bool {
	stopMu.Lock()
	defer stopMu.Unlock()
	if stop == nil {
		return false
	}
	stop()
	return true
}

func setStop(f func()) {
	stopMu.Lock()
	stop = f
	stopMu.Unlock()
}

// proxyPrefix returns the address of a proxy in the form that goes in front of the address
// to fetch: https://proxy.com/ or https://proxy.com/?url=. No proxy stays empty.
func proxyPrefix(proxy string) string {
	if proxy == "" {
		return ""
	}
	if !strings.HasPrefix(proxy, "https://") && !strings.HasPrefix(proxy, "http://") {
		proxy = "https://" + proxy
	}
	if !strings.HasSuffix(proxy, "/") && !strings.HasSuffix(proxy, "=") {
		proxy += "/"
	}
	return proxy
}

// gorun runs the Go program in the folder pathName (like home/src/github.com/udhos/xrun),
// for at most timeout, and returns what it wrote to standard output and standard error.
// When buttonName is "test" it runs the tests of the folder instead (testrun.go).
// The time does not include downloading packages and compiling.
// Programs run one at a time: a call waits for the ones before it.
func gorun(pathName, buttonName string, userArgs []string, timeout time.Duration) (myStdout, myStderr string) {
	return gorunInput(pathName, buttonName, userArgs, timeout, "", "")
}

// limitWrites is set in gocoder_wasm.go: until it is called with "", a program can write only in
// the folder own, such as home/src/gocoder-run, and in /tmp.
var limitWrites = func(own string) {}

// hideFiles is set in gocoder_wasm.go: until the function that it returns is called, Go does not see
// those files in their folders. A test run leaves out this way the test files that it is told to skip.
var hideFiles = func(paths []string) func() { return func() {} }

// reportTiming is set in gocoder_wasm.go: it gives the page how long the parts of a run took.
var reportTiming = func(steps []string, ms []int64) {}

// runSteps are the parts of a run: finding its files and tests, downloading the modules it imports,
// loading (compiling) it, and running it.
var runSteps = []string{"prepare", "download", "load", "run"}

// runTiming measures the parts of a run, in milliseconds.
type runTiming struct {
	last  time.Time
	steps []string
	ms    []int64
}

// end ends the part that is going on now.
func (t *runTiming) end() {
	now := time.Now()
	if len(t.steps) < len(runSteps) {
		t.steps = append(t.steps, runSteps[len(t.steps)])
		t.ms = append(t.ms, now.Sub(t.last).Milliseconds())
	}
	t.last = now
}

// report ends the part that is going on, which is the last one, and gives them all to the page.
func (t *runTiming) report() {
	t.end()
	reportTiming(t.steps, t.ms)
}

// gorunInput is gorun for a program that reads input from its standard input. own is for a program
// that a script runs, not the user: the folder that limitWrites is called with. The modules that
// the user has changed are then left as they are too. With "" the program can write anywhere.
func gorunInput(pathName, buttonName string, userArgs []string, timeout time.Duration, input, own string) (myStdout, myStderr string) {
	return gorunObserved(pathName, buttonName, userArgs, timeout, input, own, nil)
}

func gorunObserved(pathName, buttonName string, userArgs []string, timeout time.Duration, input, own string, observe io.Writer) (myStdout, myStderr string) {
	printCaller()
	runMu.Lock()
	defer runMu.Unlock()
	timing := &runTiming{last: time.Now()}
	defer timing.report()
	stopCtx, stopNow := context.WithCancel(context.Background())
	defer stopNow()
	setStop(stopNow)
	defer setStop(nil)
	pathName = strings.Trim(pathName, "/")
	debugf("gorun pathName=%v buttonName=%v\n", pathName, buttonName)
	defer func() {
		if e := recover(); e != nil {
			// A panic here must not take the whole page down with it.
			myStderr = fmt.Sprintf("%v", e)
			debugln("recovered from panic:", myStderr)
		}
	}()
	isTest := buttonName == "test"

	dir := pathName
	fileName := dir + "/" + pathpkg.Base(dir) + ".test" // what go test makes
	if !isTest {
		var err error
		if fileName, err = findMainProgram(pathName); err != nil {
			debugln("findMainProgram error:", err.Error())
			return "", err.Error()
		}
		dir = filepath.Dir(fileName)
	}
	if !strings.HasPrefix(dir, goPath+"/src/") {
		return "", "A program has to be in a folder under /" + goPath + "/src to run."
	}
	pkgPath := strings.TrimPrefix(dir, goPath+"/src/") // its import path
	sources := map[string]string{dir + "/" + entryFile: entrySource}
	var tests *testFiles
	unhide := func() {}
	defer func() { unhide() }()
	if isTest {
		args, skip, err := testArgs(userArgs)
		if err != nil {
			return "", err.Error() + "\nexit status 2\n"
		}
		userArgs = args
		hide := make([]string, len(skip))
		for i, name := range skip {
			hide[i] = dir + "/" + name
		}
		unhide = hideFiles(hide)
		if tests, err = findTests(dir); err != nil {
			return "", "Program compile error=[" + err.Error() + "]"
		}
		if tests == nil {
			return "?   \t" + pkgPath + "\t[no test files]\n", ""
		}
		pkgPath, sources = tests.loadPath(), tests.sources()
	} else {
		for name, source := range wailsSources(buildContext(), dir) {
			sources[name] = source
		}
	}
	timing.end() // prepare
	// The files of GoCoder's own that import a module are there for fetchImports to see.
	removeSources := func() {
		for name := range sources {
			os.Remove(rooted(name))
			for d := pathpkg.Dir(name); d != dir && within(d, dir) && os.Remove(rooted(d)) == nil; d = pathpkg.Dir(d) {
			} // the folders that it made: another one is not empty
		}
	}
	defer removeSources()
	for name, source := range sources {
		if err := dfs.WriteFile(name, []byte(source), 0o666); err != nil {
			return "", err.Error()
		}
	}
	var local localImports
	defer local.clear()
	packages, err := fetchImports(stopCtx, dir, isTest, own != "", &local) // before the clock of timeout starts
	timing.end() // download
	if err != nil {
		if text := stoppedText(err, stopCtx.Err() != nil, timeout); text != "" {
			return "", text
		}
		return "", "Program compile error=[" + err.Error() + "]"
	}

	// Output goes to a file, not a buffer: a program that uses os.Stdout itself needs
	// a real file, and the browser has no pipes to connect one to a buffer.
	outName, errName, inName := runDir+"/stdout", runDir+"/stderr", runDir+"/stdin"
	if err := dfs.WriteFile(inName, []byte(input), 0o600); err != nil {
		return "", err.Error()
	}
	defer os.Remove(rooted(inName))
	stdin, err := os.Open(inName)
	if err != nil {
		return "", err.Error()
	}
	defer stdin.Close()
	hostStdin := os.Stdin
	os.Stdin = stdin // a program gets its own variable, which starts as this one
	defer func() { os.Stdin = hostStdin }()
	stdout, err := os.Create(outName)
	if err != nil {
		return "", err.Error()
	}
	stderr, err := os.Create(errName)
	if err != nil {
		stdout.Close()
		return "", err.Error()
	}
	// Go's own code that a program calls writes to this os.Stderr, not to the program's: package
	// flag does, for a wrong option and for the list of options.
	hostStderr := os.Stderr
	os.Stderr = stderr
	defer func() { os.Stderr = hostStderr }()
	cwd, _ := os.Getwd()
	output := func() (string, string) {
		os.Stderr = hostStderr
		// The program may have changed the current folder, which these paths are relative to.
		if cwd != "" {
			os.Chdir(cwd)
		}
		stdout.Close()
		stderr.Close()
		o, _ := os.ReadFile(outName)
		e, _ := os.ReadFile(errName)
		os.Remove(outName)
		os.Remove(errName)
		return string(o), string(e)
	}

	if PROXY != "" {
		os.Setenv("PROXY", PROXY) // for each run, as an earlier program may have changed it
	}
	// The program sees its own path and arguments as os.Args, read when it loads.
	hostArgs := os.Args
	os.Args = append([]string{fileName}, userArgs...)
	// flag.CommandLine is created from os.Args[0] when the program starts, so make a new one.
	flag.CommandLine = flag.NewFlagSet(os.Args[0], flag.ContinueOnError)
	defer func() { os.Args = hostArgs }()
	var programStdout io.Writer = stdout
	var run *testRun
	if isTest {
		run = newTestRun(tests)
		defer run.end()
		// Package testing writes to this os.Stdout. A nil Options.Stdout means the same one: it is
		// another file while an example runs, to compare what that prints.
		programStdout = nil
		hostStdout := os.Stdout
		os.Stdout = stdout
		defer func() { os.Stdout = hostStdout }()
	}

	programCtx, cancel := context.WithCancel(stopCtx) // ends the program, also while it loads
	defer cancel()
	loadCtx, stopLoad := context.WithCancel(programCtx)
	defer stopLoad()
	var (
		limitMu sync.Mutex
		limit   = max(timeout, loadTimeout) // what loadTimer is set to
		began   time.Time                   // when the program's own code started
	)
	loadTimer := time.AfterFunc(limit, stopLoad)
	defer loadTimer.Stop()
	vm.OnInit = func() { // its package variables and init functions, which run while it loads
		showPreparing(0)
		limitMu.Lock()
		defer limitMu.Unlock()
		if began.IsZero() && loadTimer.Stop() {
			limit, began = timeout, time.Now()
			loadTimer.Reset(limit)
		}
	}
	goPanic := make(chan any, 1) // what a goroutine of the program panicked with
	onGoPanic := func(r any) {
		select {
		case goPanic <- r:
			cancel()
		default: // another goroutine panicked first
		}
	}
	defer startCallbacks(onGoPanic)()

	if own != "" {
		limitWrites(own) // from here, as its init functions run while it loads
		defer limitWrites("")
	}
	showPreparing(packages)
	defer showPreparing(0)
	vm.OwnModule = ownModule(dir)
	var programStderr io.Writer = stderr
	if observe != nil {
		programStderr = io.MultiWriter(stderr, observe)
	}
	program, err := vm.LoadContext(loadCtx, vm.Options{
		// Loading from the top of GOPATH, not from the program's folder, makes yaegi find every
		// package under home/src by its import path, whether or not a folder has a go.mod.
		Dir:       goPath + "/src",
		GoPath:    goPath,
		Stdout:    programStdout,
		Stderr:    programStderr,
		UseUnsafe: true,
		Modes:     packageModes,
		Exec:      vm.ExecMock, // packages that import os/exec load; nothing is run
		// The program is the user's own code, not a plugin to be kept in a box: let it
		// use everything Go has (os.Chdir, the real environment). os.Exit still only ends the program.
		Unrestricted: true,
		// Stop the program when its context ends. In the browser this needs GoCoder's change to
		// yaegi (yaegi_js/yield.go.txt): without it no timer runs while a program computes.
		Cancel: true,
		// A panic in a goroutine the program started ends the whole program, as in Go.
		GoPanic: onGoPanic,
		// Programs written for the earlier yaegi were never checked by the Go compiler.
		IgnoreSoftErrors:  true,
		IgnoreUnusedExprs: true,
		IgnoreTestFiles:   true,
	}, pkgPath)
	timing.end() // load
	local.clear()
	unhide()
	unhide = func() {}
	removeSources()
	os.Remove(rooted(dir + "/" + externalDir))
	showPreparing(0)
	if err != nil {
		if stopCtx.Err() != nil {
			err = errStopped // the error of a load that was stopped does not always say so
		}
		out, errOut := output()
		limitMu.Lock()
		defer limitMu.Unlock()
		if text := stoppedText(err, stopCtx.Err() != nil, limit); text != "" {
			return out, errOut + text
		}
		return out, errOut + "Program compile error=[" + loadErrorText(err, pkgPath, dir) + "]"
	}
	defer program.Close()

	// Run in another goroutine: a program that is waiting inside Go's own code (a web
	// server listening, a read from the keyboard) cannot be stopped, only left behind.
	loadTimer.Stop()
	limitMu.Lock()
	if began.IsZero() {
		began = time.Now()
	}
	if isTest {
		run.began = began
	}
	ctx, ended := newTimeLimit(programCtx, time.Until(began.Add(timeout)))
	limitMu.Unlock()
	defer ended()
	defer setTimeLimit(nil)
	if !isTest {
		setTimeLimit(ctx)
	}
	// The program runs in its own folder, as with go run: there the user sees the files it
	// makes, and the browser saves them. Not earlier, as loading uses relative paths.
	if err := os.Chdir(rooted(dir)); err != nil {
		debugln("could not go to the program's folder:", err.Error())
	}
	done := make(chan any, 1) // nil, or what the program panicked with
	go func() {
		defer func() { done <- recover() }()
		var args []any
		if isTest {
			args = []any{func() *os.File { return os.Stdout }, run.run}
		}
		if _, err := program.Call(ctx, "GoCoderMain", args...); err != nil {
			panic(err)
		}
	}()
	var failure any
	inGoroutine := false
	// A program that has been told to stop gets a moment, so it is not still printing when its
	// output is read. One that waits inside Go's own code is left behind.
	var testsOver <-chan struct{}
	if isTest {
		testsOver = ctx.Done()
	}
	waitForEnd := func() {
		if isTest {
			program.Close() // tests run in goroutines of package testing, which ctx does not stop
		}
		select {
		case <-done:
		case <-time.After(time.Second):
		}
	}
	select {
	case failure = <-done:
		// A goroutine may have panicked first: then that is why main ended.
		select {
		case failure = <-goPanic:
			inGoroutine = true
		default:
		}
	case failure = <-goPanic:
		inGoroutine = true
		waitForEnd()
	case <-stopCtx.Done():
		failure = errStopped
		waitForEnd()
	case <-testsOver:
		failure = ctx.Err()
		select {
		case failure = <-goPanic: // which is why ctx ended
			inGoroutine = true
		default:
		}
		waitForEnd()
	case <-ctx.late():
		failure = context.DeadlineExceeded
	}
	stack := ""
	if failure != nil && failure != context.DeadlineExceeded && failure != errStopped && !inGoroutine {
		if res, err := program.Call(context.Background(), "GoCoderStack"); err == nil && len(res) == 1 {
			if v, err := res[0].Interface(); err == nil {
				stack, _ = v.(string)
			}
		}
	}
	program.Close() // stop the goroutines it left running, before its output is read
	out, errOut := output()
	if isTest {
		failure, stack, inGoroutine = run.failure(failure, stack, inGoroutine)
	}
	text := ""
	if failure != nil {
		text = failureText(failure, stack, inGoroutine, stopCtx.Err() != nil, timeout)
	}
	if isTest {
		return out + run.summary(text != ""), errOut + text
	}
	if text == "" {
		checkAnswer(pathName, out)
	}
	return out, errOut + text
}

// timeLimit is a context that ends after a time, as that of context.WithTimeout, unless lift is
// called first: a program with a window runs until the user closes it.
type timeLimit struct {
	context.Context
	cancel context.CancelFunc
	timer  *time.Timer
	mu     sync.Mutex
	over   bool          // whether the time was up
	gone   chan struct{} // closed a second after that, for a program that does not end by itself
}

func newTimeLimit(parent context.Context, d time.Duration) (*timeLimit, context.CancelFunc) {
	t := &timeLimit{gone: make(chan struct{})}
	t.Context, t.cancel = context.WithCancel(parent)
	t.timer = time.AfterFunc(d, func() {
		t.mu.Lock()
		t.over = true
		t.mu.Unlock()
		t.cancel()
		time.AfterFunc(time.Second, func() { close(t.gone) })
	})
	return t, func() { t.timer.Stop(); t.cancel() }
}

func (t *timeLimit) Err() error {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.over {
		return context.DeadlineExceeded
	}
	return t.Context.Err()
}

func (t *timeLimit) late() <-chan struct{} { return t.gone }
func (t *timeLimit) lift()                 { t.timer.Stop() }

// currentLimit is that of the program that runs now, or nil. stopMu guards it.
var currentLimit *timeLimit

func setTimeLimit(t *timeLimit) {
	stopMu.Lock()
	currentLimit = t
	stopMu.Unlock()
}

// liftTimeLimit lets the program that runs now go on for as long as it wants.
func liftTimeLimit() bool {
	stopMu.Lock()
	defer stopMu.Unlock()
	if currentLimit == nil {
		return false
	}
	currentLimit.lift()
	return true
}

// startCallbacks is called when a program starts, and returns what to call when it has ended.
// The browser sets it (syscall_js_wasm.go), for the functions that JavaScript calls: onPanic
// is for a panic in one of them.
var startCallbacks = func(onPanic func(any)) (end func()) { return func() {} }

// loadErrorText is the message of an error from loading a program, with paths as GoCoder
// shows them (home/src/...) and without GoCoder's own file in it. dir is the program's folder.
func loadErrorText(err error, pkgPath, dir string) string {
	text := err.Error()
	if pkgPath == strings.TrimPrefix(dir, srcDir+"/") && (strings.Contains(text, "GoCoderMain") || strings.Contains(text, entryFile)) {
		return "func main is required"
	}
	text = strings.TrimPrefix(text, pkgPath+": ")
	text = regexp.MustCompile(`(?m)^(\s*)\./`).ReplaceAllString(text, "${1}"+goPath+"/src/")
	// yaegi gives the first syntax error of a file and the number of the others. Show them all.
	if m := regexp.MustCompile(`^([^:\n]+\.go):\d+:\d+: .* \(and \d+ more errors?\)$`).FindStringSubmatch(text); m != nil {
		name := m[1]
		if _, err := parser.ParseFile(token.NewFileSet(), rooted(name), nil, parser.SkipObjectResolution); err != nil {
			return parseError(err, filepath.Dir(name)).Error()
		}
	}
	return text
}

// stoppedText says why a program was stopped, when err is the error of a stopped program:
// by stopRun (byCaller), or because its time was up. It is empty for another error.
func stoppedText(err error, byCaller bool, timeout time.Duration) string {
	if !errors.Is(err, errStopped) && !errors.Is(err, vm.ErrCanceled) && !errors.Is(err, vm.ErrClosed) &&
		!errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded) {
		return ""
	}
	if byCaller {
		return "Program runtime error=[" + errStopped.Error() + "]"
	}
	return fmt.Sprintf("Program runtime error=[stopped after %v]", timeout)
}

// failureText describes why a program stopped, the way Go does: "panic: ..." followed
// by where it happened and "exit status 2", or "exit status 3" for os.Exit(3). It is
// empty for os.Exit(0), which is not a failure.
// stack is the program's stack at the panic, from entrySource. There is none for a
// panic in a goroutine (inGoroutine): yaegi does not say where that happened.
func failureText(failure any, stack string, inGoroutine, byCaller bool, timeout time.Duration) string {
	if err, ok := failure.(error); ok && !inGoroutine {
		if text := stoppedText(err, byCaller, timeout); text != "" {
			return text
		}
	}
	text := strings.TrimPrefix(fmt.Sprint(failure), "vm: ")
	text = strings.TrimPrefix(text, "panic: ")
	if m := regexp.MustCompile(`^os\.Exit\((-?\d+)\)$`).FindStringSubmatch(text); m != nil {
		if m[1] == "0" {
			return ""
		}
		return "exit status " + m[1] + "\n"
	}
	text = "panic: " + text + "\n"
	if where := panicFrames(stack); where != "" {
		text += "\ngoroutine 1 [running]:\n" + where
	} else if inGoroutine {
		text += "\n(in a goroutine the program started)\n"
	}
	return text + "exit status 2\n"
}

// panicFrames returns the program's own frames from a stack that entrySource took in a
// deferred call: the ones after "panic(...)", without GoCoder's file, and with file
// names as GoCoder shows them (home/src/...).
func panicFrames(stack string) string {
	_, after, found := strings.Cut(stack, "\npanic(")
	if !found {
		return ""
	}
	lines := strings.Split(after, "\n")
	var frames strings.Builder
	// lines[0] and lines[1] are the rest of the panic frame; then come pairs of function and file:line.
	for i := 2; i+1 < len(lines); i += 2 {
		file := strings.TrimSpace(lines[i+1])
		if strings.Contains(file, entryFile) {
			continue
		}
		if at := strings.Index(file, goPath+"/src/"); at >= 0 {
			file = file[at:]
		}
		file, _, _ = strings.Cut(file, " +0x")
		frames.WriteString(lines[i] + "\n\t" + file + "\n")
	}
	return frames.String()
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
	if len(r.File) > 0 && strings.Trim(dest, "/") == srcDir { // not the built-in examples, or an upload elsewhere
		// The files of a module are in a folder like github.com/google/uuid@v1.6.0
		if mod, rest, ok := strings.Cut(r.File[0].Name, "@"); ok && strings.HasPrefix(rest, "v") {
			version, _, _ := strings.Cut(rest, "/")
			noteModule(mod, version)
		}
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

		if f.FileInfo().IsDir() {
			dfs.Mkdir(dest+"/"+fname, 0777) // as a file it would be in the way of the files in it
		} else {
			dfs.WriteFile(dest+"/"+fname, body, 0666)
		}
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
	myStdout, myStderr := gorun(path, button, args, runTimeout)
	debugln("runPath stdout=", myStdout, "stderr=", myStderr)
	return myStdout
}
