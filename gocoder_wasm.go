package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"go/format"
	"go/parser"
	"go/scanner"
	"go/token"
	"os"
	"runtime"
	"strings"
	"syscall/js"
	"time"
	_ "time/tzdata" // a browser has no time zone files for time.LoadLocation

	"github.com/traefik/yaegi/v2/stdtypes"
	"github.com/traefik/yaegi/v2/vm"
)

// This function works differently than goRead
// It returns the number of bytes written to the gBuffer javascript Uint8Array
func goReadBinary(this js.Value, args []js.Value) interface{} {
	if len(args) != 1 {
		return "Invalid no of arguments passed"
	}
	debugf("goReadBinary(%v)\n", args[0].String())
	path := args[0].String()
	if path[0] == '/' {
		path = path[1:] // remove leading / because FS filesystem in go cannot start with /
	}
	_, err := dfs.Stat(path)
	if err != nil {
		debugln("goReadBinary stat error:", err.Error())
	}

	data, err := dfs.ReadFile(path)
	if err != nil {
		debugln("goReadBinary read error:", err.Error())
	}

	arr := js.Global().Get("Uint8Array").New(len(data))
	js.Global().Set("gBuffer", arr)  //this is a global variable that can be accessed from javascript
	n := js.CopyBytesToJS(arr, data) //this can only ever work single threaded but that's javascript

	return n //number of bytes copied to Uint8Array
}

// prepareFiles has nothing to do in the browser: easyfs.js, loaded by the page,
// is the file system, and Go's working directory there is /.
func prepareFiles() {}

// debugAlert shows data in the page's debug popup and waits until the user closes it.
func debugAlert(data string) {
	debugln("debugAlert:", data, "currentPath=", js.Global().Get("currentPath").String())
	done := make(chan struct{})
	js.Global().Call("debugAlert", data)
	js.Global().Set("alertDone", js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		close(done)
		return nil
	}))
	<-done
}

// pageInterval is how long a program computes before the page gets a turn.
const pageInterval = 50 * time.Millisecond

// shareThread makes a program that computes give the page a turn every pageInterval, to
// draw and to handle events such as a click on Stop: Go and the page share one thread,
// and JavaScript only runs when every goroutine waits.
func shareThread() {
	var (
		turn chan struct{} // closed when the page has had its turn; nil when it is not due
		last time.Time     // when the last turn ended
	)
	// A message comes back after the events that are waiting. Unlike a timer, the browser
	// does not slow it down in a tab that is not in front.
	channel := js.Global().Get("MessageChannel").New()
	channel.Get("port1").Set("onmessage", js.FuncOf(func(this js.Value, args []js.Value) any {
		close(turn)
		turn, last = nil, time.Now()
		return nil
	}))
	port := channel.Get("port2")
	// No lock: nothing interrupts a goroutine here.
	vm.OnYield = func() {
		if callbacks > 0 {
			return // JavaScript waits for the program, so the page cannot have a turn
		}
		if turn == nil {
			if time.Since(last) < pageInterval {
				return
			}
			turn = make(chan struct{})
			port.Call("postMessage", js.Null())
		}
		<-turn // every busy goroutine has to wait, or the page gets no turn
	}
}

func setup() {
	shareThread()
	showProgress = func(text string) { js.Global().Call("goProgress", text) }
	showPreparing = func(packages int) {
		js.Global().Call("goPreparing", packages)
		if packages > 0 && !js.Global().Get("document").Get("hidden").Bool() {
			time.Sleep(30 * time.Millisecond) // the page cannot draw while Go compiles: let it do so now
		}
	}
	// See web/app/wasm/fileguard.js.
	limited := false
	limitWrites = func(own string) {
		limited = own != ""
		js.Global().Call("goLimitWrites", own)
	}
	reportTiming = func(steps []string, ms []int64) {
		timing := map[string]any{}
		for i, step := range steps {
			timing[step] = int(ms[i])
		}
		js.Global().Set("goLastTiming", timing)
	}
	hideFiles = func(paths []string) func() {
		list := make([]any, len(paths))
		for i, path := range paths {
			list[i] = rooted(path)
		}
		easyfs := js.Global().Get("easyfs")
		easyfs.Call("hide", list)
		return func() { easyfs.Call("hide", []any{}) }
	}
	ownWrite = func() func() {
		if !limited {
			return func() {}
		}
		js.Global().Call("goOwnWrite", true)
		return func() { js.Global().Call("goOwnWrite", false) }
	}
	js.Global().Set("goReadBinary", js.FuncOf(goReadBinary))
	js.Global().Set("goRun", goRunWrapper())
	js.Global().Set("goFormat", js.FuncOf(goFormat))
	js.Global().Set("goInfo", js.ValueOf(map[string]any{"go": runtime.Version(), "os": runtime.GOOS, "arch": runtime.GOARCH}))
	js.Global().Set("goOriginal", js.FuncOf(goOriginal))
	js.Global().Set("goStop", js.FuncOf(func(this js.Value, args []js.Value) any { return stopRun() }))
	// See web/app/js/wails.js.
	js.Global().Set("goNoTimeLimit", js.FuncOf(func(this js.Value, args []js.Value) any { return liftTimeLimit() }))
	js.Global().Set("goWhoUses", js.FuncOf(goWhoUses))
	js.Global().Set("goLs", goLsWrapper())
	js.Global().Set("goMkdir", goMkdirWrapper())
	js.Global().Set("goIsdir", goIsdirWrapper())
	js.Global().Set("goAddFile", goAddFileWrapper())
	js.Global().Set("goGetter", goGetterWrapper())
	js.Global().Set("goImport", goImportWrapper())
	js.Global().Set("goRead", goReadWrapper())
	js.Global().Set("goDom", goDomWrapper())
	js.Global().Set("goCheckSyntax", goCheckSyntaxWrapper())

	// yaegi reads the types of Go's standard library the first time it loads a program,
	// which takes a moment. Do it now, once the page has had time to show itself,
	// so the first Run is as quick as the rest.
	go func() {
		time.Sleep(300 * time.Millisecond)
		start := time.Now()
		if _, err := stdtypes.Load(); err != nil {
			logError("could not read the standard library types:", err.Error())
		}
		debugln("standard library types read in", time.Since(start))
	}()

	debugln("runtime.Version()", runtime.Version())
	document := js.Global().Get("document")

	fileInput := document.Call("getElementById", "fileInput")
	if fileInput.IsNull() {
		debugln("no fileInput element in index.html")
	}

	if !fileInput.IsNull() {
		// Do the file upload in Go instead of JS, and write it to the browser file system
		fileInput.Set("oninput", js.FuncOf(func(v js.Value, x []js.Value) any {
			fileInput.Get("files").Call("item", 0).Call("arrayBuffer").Call("then", js.FuncOf(func(v js.Value, x []js.Value) any {
				data := js.Global().Get("Uint8Array").New(x[0])
				filename := fileInput.Get("files").Call("item", 0).Get("name").String()
				dst := make([]byte, data.Get("length").Int())
				js.CopyBytesToGo(dst, data)
				currentPath := js.Global().Get("currentPath").String() //read a javascript global variable
				debugf("fileInput name=%v size=%v currentPath=%v\n", filename, data.Get("length").Int(), currentPath)

				if currentPath[0] == '/' {
					currentPath = currentPath[1:] // remove leading / because FS filesystem in go cannot start with /
				}

				ext := getExt(filename)
				if ext == "zip" {
					getMods := false                        //don't download dependancies found inside zip file go.mod (because we require vendor folder)
					err := unzip(dst, currentPath, getMods) //this unzips the file and puts them in subfolders if needed
					if err != nil {
						fmt.Println("ERROR unzipping:[", err.Error(), "]")
					}
				} else {
					dfs.WriteFile(currentPath+filename, dst, 0777)
				}
				js.Global().Call("makeFileNavigation", currentPath) //refresh the leftColumn file list
				return nil
			}))
			return nil
		}))
	} else {
		//not in a browser with the fileInput DOM element. maybe running on command line with
		//./go_js_wasm_exec gorunner.wasm
		str := `package main

		import (
			"fmt"
			"runtime/debug"
		)

		func main() {
			i, ok := debug.ReadBuildInfo()
			fmt.Printf("%+v, %v\n", i, ok)
		}
		`

		fname := "tempFile"
		file, err := os.Create(fname)
		if err != nil {
			fmt.Println("create error=", err.Error())
		}
		_, err = file.Write([]byte(str))
		if err != nil {
			fmt.Println("write error=", err.Error())
		}
		file.Close()
		userArgs := []string{}
		out, errString := gorun(fname, "main", userArgs, runTimeout)
		fmt.Println(out, errString)
	}
	select {} //wait forever
}

func goCheckSyntaxWrapper() js.Func {
	goCheckSyntaxFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) != 1 {
			return "Invalid no of arguments passed"
		}
		codeString := args[0].String()
		result := checkSyntax(codeString)
		return js.ValueOf(result) //return 0 if no error
	})
	return goCheckSyntaxFunc
}

// checkSyntax returns 0 if code parses as a Go expression and -1 if it does not.
func checkSyntax(code string) int {
	fset := token.NewFileSet()
	_, err := parser.ParseExprFrom(fset, "", code, 0)
	if err != nil {
		debugln("checkSyntax error=", err.Error())
		return -1
	}
	return 0
}
func goLsWrapper() js.Func {
	goLsFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) != 1 {
			return "Invalid no of arguments passed"
		}
		path := args[0].String()

		if path[0] == '/' {
			path = path[1:] // remove leading / because FS filesystem in go cannot start with /
		}
		m := ls(path, false) //don't send dot files to javascript world, it doesn't need them
		debugf("ls path=%v m=%+v\n", path, m)
		return m
	})
	return goLsFunc
}
func goReadWrapper() js.Func {
	goReadFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) != 1 {
			return "Invalid no of arguments passed"
		}
		debugln("goRead", args[0].String())
		path := args[0].String()
		if path[0] == '/' {
			path = path[1:] // remove leading / because FS filesystem in go cannot start with /
		}

		m, err := dfs.ReadFile(path)
		if err != nil {
			debugln("goRead error:", err.Error())
		}
		return string(m)
	})
	return goReadFunc
}

// update the Dom with data from the go side, like checkmarks for completed tasks in the README.md
func goDomWrapper() js.Func {
	goDomFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) < 1 {
			return "Invalid no of arguments passed"
		}
		filename := args[0].String()
		lastSlash := strings.LastIndex(filename, "/")
		if lastSlash > 0 && lastSlash < len(filename) {
			pathname := filename[:lastSlash-1]
			domEdit([]string{pathname, "class", "check"})
		}
		for key := range answerMap {
			domEdit([]string{key, "class", "check"})
		}
		return nil
	})
	return goDomFunc
}
func goImportWrapper() js.Func {
	goImportFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) < 1 {
			return "Invalid no of arguments passed"
		}
		inputURL := args[0].String()

		debugf("goImport [%s]\n", inputURL)
		go func() {
			getMods := true
			goGetter(inputURL, "home/src", getMods) //fetching from the begining on url bar #
		}()
		return "done (not really)"
	})
	return goImportFunc
}
func goGetterWrapper() js.Func {
	goGetterFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) < 1 {
			return "Invalid no of arguments passed"
		}
		inputURL := args[0].String()
		fileToOpen := "home" //default to home
		if len(args) == 2 {
			fileToOpen = args[1].String() //open the full path provided (usually to the readme)
		}
		debugf("goGetter [%s]\n", inputURL)
		go func() {
			getMods := true
			goGetter(inputURL, "home/src", getMods) //fetching from the begining on url bar #
			js.Global().Call("showNavigation")      //show the leftColumn file list
			js.Global().Call("pathOpen", fileToOpen)
			// Tell the page the download has finished, so it can report a module that did not load.
			if done := js.Global().Get("importDone"); done.Type() == js.TypeFunction {
				done.Invoke(fileToOpen)
			}
		}()
		return "done (not really)"
	})
	return goGetterFunc
}

// arg[0] is the id of the element to be edited
// arg[1] is the attribute to be edited
// arg[2] is the value to be set
func domEdit(args []string) {
	id := args[0]   //ex: "videoPlayer"
	attr := args[1] //ex: "url"
	val := args[2]  //ex: "https://www.youtube.com/watch?v=QH2-TGUlwu4"
	doc := js.Global().Get("document")
	element := doc.Call("getElementById", id)
	if !element.IsNull() {
		if attr == "class" {
			element.Get("classList").Call("add", val)
		} else {
			element.Set(attr, val)
		}
	}
}

// goOriginal(path) returns a promise of the text of a file as it was downloaded, or of null if
// there is no original, or if it cannot be downloaded now.
func goOriginal(this js.Value, args []js.Value) any {
	path := args[0].String()
	var handler js.Func
	handler = js.FuncOf(func(this js.Value, args []js.Value) any {
		resolve := args[0]
		go func() {
			defer handler.Release()
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			data, err := originalFile(ctx, path)
			if err != nil {
				debugln("goOriginal", path, err.Error())
				resolve.Invoke(nil)
				return
			}
			resolve.Invoke(string(data))
		}()
		return nil
	})
	return js.Global().Get("Promise").New(handler)
}

// goWhoUses(folder, name) returns a promise of what whoUses finds, as JSON: { found, unsure } or { error }.
func goWhoUses(this js.Value, args []js.Value) any {
	dir, name := strings.Trim(args[0].String(), "/"), args[1].String()
	var handler js.Func
	handler = js.FuncOf(func(this js.Value, args []js.Value) any {
		resolve := args[0]
		go func() {
			defer handler.Release()
			places := func(uses []codeUse) []map[string]any {
				list := make([]map[string]any, len(uses))
				for i, u := range uses {
					list[i] = map[string]any{"file": u.File, "line": u.Line, "in": u.In, "call": u.Call, "text": u.Text}
				}
				return list
			}
			found, unsure, err := whoUses(dir, name, buildContext())
			things := make([]map[string]any, len(found))
			for i, f := range found {
				things[i] = map[string]any{"name": f.Name, "kind": f.Kind, "file": f.File, "line": f.Line, "text": f.Text, "uses": places(f.Uses)}
			}
			answer := map[string]any{"found": things, "unsure": places(unsure)}
			if err != nil {
				answer = map[string]any{"error": err.Error()}
			}
			data, _ := json.Marshal(answer)
			resolve.Invoke(string(data))
		}()
		return nil
	})
	return js.Global().Get("Promise").New(handler)
}

// goFormat(source) returns [source as gofmt writes it, "", []], or ["", error, list of the errors].
func goFormat(this js.Value, args []js.Value) any {
	formatted, err := format.Source([]byte(args[0].String()))
	if list := (scanner.ErrorList)(nil); errors.As(err, &list) {
		var lines []any
		for _, e := range list {
			lines = append(lines, map[string]any{"line": e.Pos.Line, "column": e.Pos.Column, "message": e.Msg})
		}
		return []any{"", err.Error(), lines}
	}
	if err != nil {
		return []any{"", err.Error(), []any{}}
	}
	return []any{string(formatted), "", []any{}}
}

// goRunWrapper makes goRun(folder, button, args, timeoutMs, stdin, own). The last three may be left
// out. own is the folder that the program may write in, or "" for anywhere: see gorunInput.
func goRunWrapper() js.Func {
	return js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) < 3 || len(args) > 6 {
			return "Invalid no of arguments passed"
		}
		fileName := args[0].String()
		buttonName := args[1].String()
		argString := args[2].String()
		timeout := runTimeout
		if len(args) > 3 && args[3].Type() == js.TypeNumber {
			timeout = time.Duration(args[3].Float() * float64(time.Millisecond))
		}
		input := ""
		if len(args) > 4 && args[4].Type() == js.TypeString {
			input = args[4].String()
		}
		own := ""
		if len(args) > 5 && args[5].Type() == js.TypeString {
			own = args[5].String()
		}

		handler := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
			resolve := args[0] // the promise's resolve function
			go func() {
				PROXY = proxyPrefix(js.Global().Get("PROXY").String()) // the page's global variable
				f := domEdit
				domPointer = fmt.Sprintf("%d", &f) //convert the function pointer to a string so yaegi can use it

				dotGraph := "digraph ast {"
				dotGraphLast := "}"
				userArgs := argParser(argString)

				myStdout, myStderr := gorunInput(fileName, buttonName, userArgs, timeout, input, own)
				debugf("myStdout=%v\nmyStderr=%v\n", myStdout, myStderr)
				resolve.Invoke([]interface{}{myStdout, myStderr, "pretty", dotGraph, dotGraphLast})
			}()
			//the handler of a promise doesn't return any value
			return nil
		})
		//create and return the promise object
		promiseConstructor := js.Global().Get("Promise")
		return promiseConstructor.New(handler)
	})
}

func goMkdirWrapper() js.Func {
	goMkdirFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) != 1 {
			return "Invalid no of arguments passed"
		}
		path := args[0].String()
		if path[0] == '/' {
			path = path[1:] // remove leading / because FS filesystem in go cannot start with /
		}
		err := dfs.Mkdir(path, 0777)
		if err != nil {
			return "mkdir err=" + err.Error()
		}
		return "goMkdirWrapper: finished stat call mkdirdir" + args[0].String()
	})
	return goMkdirFunc
}
func goIsdirWrapper() js.Func {
	goIsdirFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) != 1 {
			return "Invalid no of arguments passed"
		}
		path := args[0].String()
		if path[0] == '/' {
			path = path[1:] // remove leading / because FS filesystem in go cannot start with /
		}
		fi, err := dfs.Stat(path)
		if err != nil {
			return false
		}
		return fi.IsDir()
	})
	return goIsdirFunc
}
func goAddFileWrapper() js.Func {
	goAddFileFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) != 2 {
			return "Invalid no of arguments passed"
		}
		dfs.WriteFile(args[0].String(), []byte(args[1].String()), 0777)
		debugf("goAddFile: wrote %v\n", args[0].String())
		return "Done"
	})
	return goAddFileFunc
}
