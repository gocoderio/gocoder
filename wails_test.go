//go:build !wasm

package main

import (
	"os"
	"strings"
	"testing"
	"time"
)

// A Wails app with a small module in place of Wails, which has the part that GoCoder adds.
func TestWailsBindings(t *testing.T) {
	fakeProxy(t, nil, map[string]map[string]string{
		wailsModule + "@v2.0.0": {
			"go.mod": "module " + wailsModule + "\n",
			"wails.go": `package wails

import (
	"encoding/json"
	"fmt"

	"github.com/wailsapp/wails/v2/pkg/gocoder"
)

func Run(values ...any) {
	for _, value := range values {
		b, ok := gocoder.Find(value)
		fmt.Println(b.Package, b.Type, len(b.Methods), ok)
		for _, call := range [][]string{{"Add", "2", "3"}, {"Greet", "{\"name\":\"Ann\"}"}, {"Fail"}, {"Join", "[\"a\",\"b\"]"}, {"Nothing"}, {"Add", "2"}, {"Add", "2", "\"x\""}, {"Where"}} {
			method := b.Methods[call[0]]
			if method == nil {
				continue
			}
			var args []json.RawMessage
			for _, arg := range call[1:] {
				args = append(args, json.RawMessage(arg))
			}
			result, err := method(args)
			data, _ := json.Marshal(result)
			fmt.Println(call[0], string(data), err)
		}
	}
}
`,
		},
	})
	t.Cleanup(func() { os.RemoveAll("home/src/github.com/wailsapp") })
	writeFiles(t, map[string]string{
		"fetchtest/go.mod": "module app\n\nrequire " + wailsModule + " v2.0.0\n",
		"fetchtest/main.go": `package main

import (
	"embed"
	"errors"

	"app/places"
	"github.com/wailsapp/wails/v2"
)

//go:embed all:frontend/dist
var assets embed.FS

type Person struct{ Name string ` + "`json:\"name\"`" + ` }

type App struct{ hello string }

func (a *App) Add(x, y int) int                { return x + y }
func (a *App) Greet(p *Person) (string, error) { return a.hello + p.Name, nil }
func (a *App) Fail() error                     { return errors.New("no luck") }
func (a *App) Join(parts []string) Person      { return Person{Name: parts[0] + parts[1]} }
func (a *App) Nothing()                        {}
func (a *App) Listen(f func())                 {}
func (a *App) hidden()                         {}

func main() { wails.Run(&App{hello: "hi "}, &places.Map{}, 7) }
`,
		"fetchtest/places/places.go": "package places\n\ntype Point struct{ X, Y int }\n\ntype Map struct{}\n\nfunc (*Map) Where() Point { return Point{1, 2} }\n",
	})
	out, errOut := gorun("home/src/fetchtest", "main", nil, runTimeout)
	want := `main App 5 true
Add 5 <nil>
Greet "hi Ann" <nil>
Fail null no luck
Join {"name":"ab"} <nil>
Nothing null <nil>
Add null received 1 arguments, expected 2
Add null error parsing arguments: json: cannot unmarshal string into Go value of type int
places Map 1 true
Where {"X":1,"Y":2} <nil>
  0 false
`
	if out != want || errOut != "" {
		t.Errorf("got %s%s\nwant %s", out, errOut, want)
	}
	for _, name := range []string{wailsFile, entryFile, "frontend"} {
		if _, err := dfs.Stat("home/src/fetchtest/" + name); err == nil {
			t.Errorf("%s is still there", name)
		}
	}
}

func TestAddParts(t *testing.T) {
	fakeProxy(t, nil, nil)
	t.Cleanup(func() { os.RemoveAll("home/src/github.com/go-git") })
	file := "home/src/" + billyModule + "/" + billyFile
	writeFiles(t, map[string]string{billyModule + "/" + billyFile: "package osfs\n\n" + billyDefault + "\n"})
	for range 2 { // the second time there is nothing left to do
		if err := addParts(billyModule); err != nil {
			t.Fatal(err)
		}
		if data, _ := dfs.ReadFile(file); string(data) != "package osfs\n\n"+billyDisk+"\n" {
			t.Errorf("got %s", data)
		}
	}
	if !isPart(billyModule, "osfs/gocoder_js.go") || isPart(billyModule, billyFile) || isPart("example.com/a", "a.go") {
		t.Error("isPart is wrong")
	}
}

// A program with a window has no time limit.
func TestLiftTimeLimit(t *testing.T) {
	if liftTimeLimit() {
		t.Error("no program runs")
	}
	t.Cleanup(func() { os.RemoveAll("home/src/fetchtest") })
	writeFiles(t, map[string]string{"fetchtest/main.go": `package main
import ("fmt"; "os"; "runtime")
func main() {
	println("start")
	for {
		if _, err := os.Stat("ready"); err == nil {
			fmt.Println("done")
			return
		}
		runtime.Gosched()
	}
}
`})
	cwd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	ready := cwd + "/home/src/fetchtest/ready"
	guard := time.AfterFunc(5*time.Second, func() { stopRun() })
	out, errOut := gorunObserved("home/src/fetchtest", "main", nil, time.Second, "", "", &onStart{action: func() {
		if !liftTimeLimit() {
			t.Error("could not lift deadline")
			return
		}
		stopMu.Lock()
		active := currentLimit != nil && currentLimit.timer.Stop()
		stopMu.Unlock()
		if active {
			t.Error("deadline still active after lift")
		}
		if err := os.WriteFile(ready, nil, 0o600); err != nil {
			t.Error(err)
		}
	}})
	guard.Stop()
	if out != "done\n" || errOut != "start\n" {
		t.Errorf("got %q %q", out, errOut)
	}
	if err := os.Remove(ready); err != nil {
		t.Fatal(err)
	}
	if _, errOut := gorun("home/src/fetchtest", "main", nil, 50*time.Millisecond); !strings.Contains(errOut, "stopped after 50ms") {
		t.Errorf("without it: %q", errOut)
	}
}
