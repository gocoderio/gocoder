package main

import (
	"fmt"
	"go/parser"
	"go/token"
	"os"
	"reflect"
	"runtime"
	"strings"
	"syscall/js"
	"unsafe"
)

var verboseVal = true
var verbose = &verboseVal

// This function works differently than goRead
// It returns the number of bytes written to the gBuffer javascript Uint8Array
func goReadBinary(this js.Value, args []js.Value) interface{} {
	if len(args) != 1 {
		return "Invalid no of arguments passed"
	}
	fmt.Printf("goReadWrapper: starting goRead(%v)\n", args[0].String())
	path := args[0].String()
	if path[0] == '/' {
		path = path[1:] // remove leading / because FS filesystem in go cannot start with /
	}
	_, err := dfs.Stat(path)
	if err != nil {
		println("ERROR=", err.Error())
	}

	data, err := dfs.ReadFile(path)
	if err != nil {
		fmt.Printf("err=%v\n", err.Error())
	}
	//fmt.Printf("goREAD m=%+v\n", string(data[:35]))
	//fmt.Printf("goREAD m=%+v\n", data[25:35])
	//fmt.Printf("inside goRead=%o\n", data[25:35])
	//fmt.Printf("inside goRead=%c\n", data[25:35])

	arr := js.Global().Get("Uint8Array").New(len(data))
	js.Global().Set("gBuffer", arr)  //this is a global variable that can be accessed from javascript
	n := js.CopyBytesToJS(arr, data) //this can only ever work single threaded but that's javascript

	return n //number of bytes copied to Uint8Array
}

// prettyPrint is a function that receives a pointer to a js.Global() object and uses reflection to print the values out to the screen
func prettyPrint(jsGlobalPointer uintptr) {
	/*
		// Convert the pointer to a reflect.Value
		jsGlobalValue := reflect.ValueOf(jsGlobalPointer)
		// Get the type of the js.Global() object
		jsGlobalType := jsGlobalValue.Type()
	*/
	// Convert the pointer to a reflect.Value
	jsGlobalValue := reflect.ValueOf(unsafe.Pointer(jsGlobalPointer))

	// Get the type of the js.Global() object
	jsGlobalType := jsGlobalValue.Type()

	// Iterate over the fields of the js.Global() object
	for i := 0; i < jsGlobalValue.NumField(); i++ {
		// Get the field value
		fieldValue := jsGlobalValue.Field(i)

		// Get the field type
		fieldType := jsGlobalType.Field(i)

		// Print the field name and value
		fmt.Printf("prettyPrint %s: %v\n", fieldType.Name, fieldValue)
	}
}
func debugAlert(data string) {
	println("alert!!!!!!!!!!!!!!!!!!!!", data)
	println("currentPath=", js.Global().Get("currentPath").String())
	//js.Global().Get("document").Call("console.log", data)
	//js.Global().Get("document").Call("alert", data)
	done := make(chan struct{})
	js.Global().Call("debugAlert", data)
	//js.Global().Set("alertDone", js.NewCallback(func([]js.Value) {
	//	close(done)
	//}))
	js.Global().Set("alertDone", js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		close(done)
		return nil
	}))
	<-done
	fmt.Println("User closed the popup")
}

var counter = 0

func logMemoryUsage() {
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	js.Global().Get("console").Call("log", fmt.Sprintf("%d Alloc: %v kB, TotalAlloc: %v kB, Sys: %v kB, NumGC: %v", counter, m.Alloc/1024, m.TotalAlloc/1024, m.Sys/1024, m.NumGC))
	counter++
}

func setup() {
	//	*verbose = false
	println("FUNC setup() wasm here")
	//_ = stat("/")
	//_ = stat("main.go")

	// Create a ticker that triggers every 5 seconds
	/*
		ticker := time.NewTicker(1 * time.Second)
		done := make(chan bool)
		go func() {
			for {
				select {
				case <-done:
					return
				case <-ticker.C:
					logMemoryUsage()
				}
			}
		}()
	*/

	println("MAIN DONE with stat")

	js.Global().Set("goReadBinary", js.FuncOf(goReadBinary))

	//	fmt.Println("Go Web Assembly")
	//js.Global().Set("goMap", goMapWrapper())
	//js.Global().Set("verbose", verbose)
	js.Global().Set("goRun", goRunWrapper())
	js.Global().Set("goLs", goLsWrapper())
	js.Global().Set("goMkdir", goMkdirWrapper())
	js.Global().Set("goIsdir", goIsdirWrapper())
	js.Global().Set("goAddFile", goAddFileWrapper())
	js.Global().Set("goGetter", goGetterWrapper())
	js.Global().Set("goImport", goImportWrapper())
	//js.Global().Set("clearCache", clearCacheWrapper())
	js.Global().Set("goRead", goReadWrapper())
	js.Global().Set("goDom", goDomWrapper())
	js.Global().Set("goCheckSyntax", goCheckSyntaxWrapper())

	//js.Global().Set("goOpen", goOpenWrapper())

	// Get the js.Value of js.Global()
	jsGlobalValue := js.Global()

	// Get the reflect.Value of the js.Value
	jsGlobalReflectValue := reflect.ValueOf(jsGlobalValue)
	fmt.Printf("jsGlobalReflectValue=%#v\n\n", jsGlobalReflectValue)
	//jsGlobalAddress := jsGlobalReflectValue.Addr() //Get address of the js.Value
	//jsGlobalPointer := jsGlobalAddress.Pointer()	//Get uintptr representing the address of the js.Value

	//prettyPrint(jsGlobalPointer)//Pass uintptr to the prettyPrint function

	//js.Global().Set("saveToZip", saveToZipWrapper()) //save a folder and its contents to a zip file
	//js.Global().Set("unzip", unzipWrapper())         //save a folder and its contents to a zip file

	println("runetime.Version()", runtime.Version()) // + " test " + buildTime + " " + sha1ver + " " + mainCksum + " " + gocoderCksum + " " + yaegiCksum)
	println("wasm: start waiting...")

	fmt.Printf("js.Global() T=%T\n", js.Global())        //js.Value
	fmt.Printf("js.Global() T=%v\n", js.Global().Type()) //js.Value
	document := js.Global().Get("document")

	fileInput := document.Call("getElementById", "fileInput")
	if fileInput.IsNull() {
		println("error: missing fileInput dom element in index.html")
	}
	println("fileInput=", fileInput.String())

	//

	if !fileInput.IsNull() {
		/*
					<input type="file" id="fileInput2">
			  		<script>
			  		fileInput2.addEventListener('input', function(){
			    		fileInput2.files[0].arrayBuffer().then(function(x){
			        		const data = new Uint8Array(x[0]);
			        		// send the data to Go (it only accepts bytes as Uint8Array's
			        		console.log("name=",fileInput2.files[0].name)
			        		console.log("type=",fileInput2.files[0].type)
			        		console.log("size=",fileInput2.files[0].size)
			    		})
					});
		*/
		//inline fileUpload()
		//Do the file upload in GO instead of JS (and write it to browser FS)
		fileInput.Set("oninput", js.FuncOf(func(v js.Value, x []js.Value) any {
			fileInput.Get("files").Call("item", 0).Call("arrayBuffer").Call("then", js.FuncOf(func(v js.Value, x []js.Value) any {
				data := js.Global().Get("Uint8Array").New(x[0])
				filename := fileInput.Get("files").Call("item", 0).Get("name").String()
				dst := make([]byte, data.Get("length").Int())
				js.CopyBytesToGo(dst, data)
				fmt.Printf("fileInput size=%+v\n", data.Get("length").Int())
				fmt.Printf("fileInput name=%+v\n", filename)
				currentPath := js.Global().Get("currentPath").String() //read a javascript global variable
				println("----------------------")
				println("fileInput currentPath=", currentPath)

				//file, err := os.Create(currentPath + "/" + filename) //write back into the file the pretty go code
				//if err != nil {
				//	println("upload file create error=", err.Error())
				//}
				//_, err = file.Write(dst)
				//if err != nil {
				//	println("upload file write error=", err.Error())
				//}
				//file.Close()

				if currentPath[0] == '/' {
					println("len(currentPath)=", len(currentPath))
					currentPath = currentPath[1:] // remove leading / because FS filesystem in go cannot start with /
				}
				//unzip the file

				ext := getExt(filename)
				println("ext=", ext, "currentPath=", currentPath, "filename=", filename)
				if ext == "zip" {

					getMods := false //don't download dependancies found inside zip file go.mod (because we require vendor folder)
					println("unziping...", len(dst))
					err := unzip(dst, currentPath, getMods) //this unzips the file and puts them in subfolders if needed
					if err != nil {
						fmt.Println("ERROR unzipping:[", err.Error(), "]")
					}

				} else {
					println("writing file... len=", len(dst))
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
		file, err := os.Create(fname) //write back into the file the pretty go code
		if err != nil {
			println("pretty create error=", err.Error())
		}
		_, err = file.Write([]byte(str))
		if err != nil {
			println("pretty write errorA=", err.Error())
		}
		file.Close()
		userArgs := []string{}
		out, errString := gorun(fname, "main", userArgs)
		if errString != "" {
			println("Error=", err)
		}
		println("out, err", out, err)
	}
	println("start waiting...")
	select {} //wait forever
	println("wasm done waiting.")

}

/*
	func goOpenWrapper() js.Func {
		goOpenFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
			if len(args) != 1 {
				return "Invalid no of arguments passed"
			}
			println("============================")
			filename := args[0].String()
			fd, err := dfs.Open(filename)
			if err != nil {
				println("error opening file=", err.Error())
				return 0
			}

			return js.ValueOf(fd)
		})
		return goOpenFunc
	}
*/
func goCheckSyntaxWrapper() js.Func {
	goCheckSyntaxFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) != 1 {
			return "Invalid no of arguments passed"
		}
		println("============================")
		codeString := args[0].String()
		result := checkSyntax(codeString)
		return js.ValueOf(result) //return 0 if no error
	})
	return goCheckSyntaxFunc
}

func checkSyntax(code string) int {
	//check syntax of go code
	//return 0 if no error
	//return -1 and false if error parsing go code

	//NICE TO HAVES :)
	//return -2 and false if error compiling go code
	//return -3 and false if error running go code
	//return -4 and false if error parsing json

	fset := token.NewFileSet()
	_, err := parser.ParseExprFrom(fset, "", code, 0)
	if err != nil {
		println("checkSyntax error=", err.Error())
		return -1
	}
	return 0
}
func goLsWrapper() js.Func {
	goLsFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) != 1 {
			return "Invalid no of arguments passed"
		}
		println("============================")
		path := args[0].String()
		println("PRINTLN goLsWrapper: starting stat call ls path=", path)

		if path[0] == '/' {
			path = path[1:] // remove leading / because FS filesystem in go cannot start with /
		}
		m := ls(path, false) //don't send dot files to javascript world, it doesn't need them
		fmt.Printf("ls path=%v m=%+v\n", path, m)
		return m
	})
	return goLsFunc
}
func goReadWrapper() js.Func {
	goReadFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) != 1 {
			return "Invalid no of arguments passed"
		}
		fmt.Println("goReadWrapper: starting goRead", args[0].String())
		path := args[0].String()
		if path[0] == '/' {
			path = path[1:] // remove leading / because FS filesystem in go cannot start with /
		}

		m, err := dfs.ReadFile(path)
		if err != nil {
			fmt.Printf("err=%v\n", err.Error())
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
		for key, _ := range answerMap {
			fmt.Printf("goDom calling domEdit %#v\n\n", []string{key, "class", "check"})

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

		fmt.Printf("input [%s]\n", inputURL)
		go func() {
			getMods := true
			goGetter(inputURL, "home/src", getMods) //fetching from the begining on url bar #
			println("REALLY DONE goImport!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!")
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
		fmt.Printf("input [%s]\n", inputURL)
		//fmt.Printf("fileToOpen %s\n", fileToOpen)
		go func() {
			getMods := true
			goGetter(inputURL, "home/src", getMods) //fetching from the begining on url bar #
			js.Global().Call("showNavigation")      //show the leftColumn file list
			js.Global().Call("pathOpen", fileToOpen)
			//js.Global().Call("gotoReadme")
			println("REALLY DONE goGetter!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!")
			//go goPathOpen(fileToOpen)
		}()
		//return fileBytes //n=203
		return "done (not really)"
	})
	return goGetterFunc
}

// unused function
/*
func goPathOpen(fileToOpen string) {
	time.Sleep(15 * time.Second)
	println("TIMEOUT DONE!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!!")
	js.Global().Call("pathOpen", fileToOpen)
	js.Global().Call("gotoReadme")
}
*/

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
func goRunWrapper() js.Func {
	return js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) != 3 {
			println("Invalid no of arguments passed ", len(args))
			return "Invalid no of arguments passed"
		}
		fileName := args[0].String()
		buttonName := args[1].String()
		argString := args[2].String()

		handler := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
			resolve := args[0] //don't understand this
			//reject :=args[1]
			go func() {
				PROXY = js.Global().Get("PROXY").String() //read a javascript global variable
				f := domEdit
				domPointer = fmt.Sprintf("%d", &f) //convert the function pointer to a string so yaegi can use it

				if PROXY != "" {
					//it's OK to have an empty proxy, just means no proxy
					if PROXY[:len("https://")-1] != "https://" {
						PROXY = "https://" + PROXY
					}
					lastChar := rune(PROXY[len(PROXY)-1])
					fmt.Printf("lastChar=[%c] [%v] [%c] len(PROXY)=%v\n", lastChar, lastChar, '=', len(PROXY))
					if lastChar != '/' && lastChar != '=' {
						fmt.Printf("adding / to proxy because lastChar=%c %v\n", lastChar, lastChar)
						PROXY = PROXY + "/" //we expect a proxy url like https://proxy.com/ or https://proxy.com/?url=
					}
				}
				dotGraph := "digraph ast {"
				dotGraphLast := "}"
				userArgs := argParser(argString)

				myStdout, myStderr := gorun(fileName, buttonName, userArgs)
				//doug temporarily removing dot graph
				//dot := make([]byte, 20000) //10k hardcoded buffer here doug
				//n := 0
				//f, err := os.Open("/foo_1") //72
				//n, err = f.Read(dot)
				//if err != nil {
				//	println("error:", err.Error())
				//}
				//dotGraph, dotGraphLast = string(dot[:n-2]), string(dot[n-1])
				fmt.Printf("myStdout=%v\n", myStdout)
				fmt.Printf("myStderr=%v\n", myStderr)
				//hack to send the last character separarate so the graph will update
				println("gorun done.")
				//return []interface{}{myStdout, myStderr, "pretty", dotGraph, dotGraphLast} //n=203

				//responseConstructor := js.Global().Get("Response")
				//response := responseConstructor.New([]interface{}{myStdout, myStderr, "pretty", dotGraph, dotGraphLast}, js.Value{})
				//resolve.Invoke(response)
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
			return false //"isdir err=" + err.Error()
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
		fmt.Printf("goAddFileWrapper: finished addFile (really WriteFile)=\n", args[0].String())
		return "Done"
	})
	return goAddFileFunc
}

/*
func clearCacheWrapper() js.Func {
	clearCacheFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) != 1 {
			return "Invalid no of arguments passed"
		}
		fmt.Printf("clearCacheWrapper: starting stat call readdir(%v)\n", args[0].String())
		str := readdir(args[0].String())
		fmt.Printf("clearCacheWrapper: finished stat call readdir(%v)\n", args[0].String())
		//end test area
		return str
	})
	return clearCacheFunc
}
*/
/*
func unzipWrapper() js.Func {
	goZipFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) != 2 {
			println("Invalid no of arguments passed need data bytes and destPath string", len(args))
			return "Invalid no of arguments passed, need data bytes and destPath string"
		}
		fileName := args[0].String()
		dstPath := args[1].String()

		//jsBytes := js.Global().Call("readFromGoFilesystem", fileName)
		//goBytes := make([]byte, jsBytes.Get("length").Int())
		//js.CopyBytesToGo(goBytes, jsBytes)

		goBytes, err := dfs.ReadFile(fileName) //read compressed bytes

		println("dstPath=", dstPath)
		recursive := false //don't look for dependancies found inside zip file
		err = unzip(goBytes, dstPath, recursive)
		if err != nil {
			println("unzip error=", err.Error())
		}
		println("unzip done.")
		return "done unzipWrapper"
	})
	return goZipFunc
}
*/
// from gopherjs
// Keys returns the keys of the given JavaScript object.
/*
func Keys(o *Object) []string {
	if o == nil || o == Undefined {
		return nil
	}
	a := Global.Get("Object").Call("keys", o)
	s := make([]string, a.Length())
	for i := 0; i < a.Length(); i++ {
		s[i] = a.Index(i).String()
	}
	return s
}
*/
/*
func saveToZipWrapper() js.Func {
	goZipFunc := js.FuncOf(func(this js.Value, args []js.Value) interface{} {
		if len(args) != 1 {
			println("Invalid no of arguments passed need sourcePath string", len(args))
			return "Invalid no of arguments passed, need sourcePath string"
		}
		sourcePath := args[0]

		err := saveToZip(sourcePath.String())
		if err != nil {
			println("runZip error=", err.Error())
		}
		println("runZip done.")
		return "done goZipWrapper"
	})
	return goZipFunc
}
func saveToZip(rootPath string) error {
	// Create a buffer to write our archive to.
	fmt.Println("we are in the zipData function path=", rootPath)
	buf := new(bytes.Buffer)
	zipWriter := zip.NewWriter(buf)

	var files []string

	pathDepth := strings.Count(rootPath, "/") + 1
	fileList := js.Global().Call("ls", rootPath) //FIXME: this is a hack to get the files in the directory
	for i := 0; i < fileList.Get("length").Int(); i++ {
		fileName := fileList.Index(i).String()
		depth := strings.Count(fileName, "/")
		fmt.Printf("saveToZip continue fileName=%v depth=%v pathDepth=%v\n", fileName, depth, pathDepth)
		files = append(files, fileName)
	}
	fmt.Println("333333")
	for _, file := range files {
		fmt.Println("444444=", file)

		zipFile, err := zipWriter.Create(file)
		fmt.Println("555555")

		if err != nil {
			fmt.Println("zipWriter.Create", err)
			return err
		}

		rc, err := os.Open(file)
		if err != nil {
			println("Zip read error:", err)
		}
		body, err := ioutil.ReadAll(rc)
		if err != nil {
			println("err=", (err))
		}
		rc.Close()
		_, err = zipFile.Write(body)
		if err != nil {
			fmt.Println("zipFile.Write", err)
			return err
		}
		//localStorage.setItem
	}

	// Make sure to check the error on Close.

	fmt.Println("666666")

	err := zipWriter.Close()
	fmt.Println("777777")

	if err != nil {
		fmt.Println("zipWriter.Close", err)
		return err
	}
	//write the zipped file to the disk
	fmt.Println("888888")
	file, err := os.Create("/Hello.zip")
	if err != nil {
		println("error=", err.Error())
	}
	_, err = file.Write(buf.Bytes())
	if err != nil {
		println("error:", err.Error())
	}
	file.Close()

	fmt.Println("999999")

	return err
}
*/
