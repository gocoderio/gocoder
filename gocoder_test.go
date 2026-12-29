//go:build !wasm

package main

import (
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"testing"
	"time"
)

// TestMain removes the temporary folder prepareFiles made for the tests.
func TestMain(m *testing.M) {
	code := m.Run()
	removeFiles()
	os.Exit(code)
}

// TestRunPath runs example programs from the embedded home/src folder
// and checks what they print.
func TestRunPath(t *testing.T) {
	tests := []struct {
		path, button, args, want string
	}{
		// xgoAES prints its first argument.
		{"home/src/github.com/dougwatson/xgoAES", "run", "Doug", "Doug\n"},
	}
	for _, tt := range tests {
		if got := runPath(tt.path, tt.button, tt.args); got != tt.want {
			t.Errorf("runPath(%q, %q, %q) = %q, want %q", tt.path, tt.button, tt.args, got, tt.want)
		}
	}
}

// TestGorun runs small programs and checks what gorun reports for each way a program can end.
func TestGorun(t *testing.T) {
	tests := []struct {
		name, source string
		args         []string
		timeout      time.Duration // runTimeout when not given
		out, errs    string
	}{
		{
			name:   "prints",
			source: "package main\n\nimport \"fmt\"\n\nfunc main() {\n\tfmt.Println(max(3, 7))\n}\n",
			out:    "7\n",
		},
		{
			name:   "stdout and stderr",
			source: "package main\n\nimport (\n\t\"fmt\"\n\t\"os\"\n)\n\nfunc main() {\n\tfmt.Fprintln(os.Stdout, \"out\")\n\tfmt.Fprintln(os.Stderr, \"err\")\n}\n",
			out:    "out\n",
			errs:   "err\n",
		},
		{
			name:   "arguments",
			source: "package main\n\nimport (\n\t\"flag\"\n\t\"fmt\"\n)\n\nfunc main() {\n\tn := flag.Int(\"n\", 1, \"\")\n\tflag.Parse()\n\tfmt.Println(*n, flag.Args())\n}\n",
			args:   []string{"-n", "7", "rest"},
			out:    "7 [rest]\n",
		},
		{
			name:   "panic shows the line",
			source: "package main\n\nfunc main() {\n\ts := []int{1}\n\ti := 3\n\tprintln(s[i])\n}\n",
			errs:   "panic: runtime error: index out of range [3] with length 1\n\ngoroutine 1 [running]:\nmain.main()\n\thome/src/gorun_test/panic_shows_the_line/main.go:6\nexit status 2\n",
		},
		{
			name:   "panic in a goroutine ends the program",
			source: "package main\n\nimport (\n\t\"fmt\"\n\t\"time\"\n)\n\nfunc main() {\n\tfmt.Println(\"start\")\n\tgo func() {\n\t\tpanic(\"boom\")\n\t}()\n\ttime.Sleep(time.Second)\n\tfmt.Println(\"not reached\")\n}\n",
			out:    "start\n",
			errs:   "panic: boom\n\n(in a goroutine the program started)\nexit status 2\n",
		},
		{
			name:   "recovered panic in a goroutine is not an error",
			source: "package main\n\nimport (\n\t\"fmt\"\n\t\"sync\"\n)\n\nfunc main() {\n\tvar wg sync.WaitGroup\n\twg.Add(1)\n\tgo func() {\n\t\tdefer wg.Done()\n\t\tdefer func() { fmt.Println(\"recovered\", recover()) }()\n\t\tpanic(\"boom\")\n\t}()\n\twg.Wait()\n\tfmt.Println(\"done\")\n}\n",
			out:    "recovered boom\ndone\n",
		},
		{
			name:   "busy main is stopped by a goroutine panic",
			source: "package main\n\nfunc main() {\n\tgo func() {\n\t\tpanic(\"boom\")\n\t}()\n\tfor {\n\t}\n}\n",
			errs:   "panic: boom\n\n(in a goroutine the program started)\nexit status 2\n",
		},
		{
			name:   "exit status",
			source: "package main\n\nimport (\n\t\"fmt\"\n\t\"os\"\n)\n\nfunc main() {\n\tfmt.Println(\"bye\")\n\tos.Exit(3)\n}\n",
			out:    "bye\n",
			errs:   "exit status 3\n",
		},
		{
			name:   "exit 0 is not an error",
			source: "package main\n\nimport \"os\"\n\nfunc main() {\n\tos.Exit(0)\n}\n",
		},
		{
			name:   "compile error shows the line",
			source: "package main\n\nfunc main() {\n\tx := \n}\n",
			errs:   "Program compile error=[home/src/gorun_test/compile_error_shows_the_line/main.go:5:1: expected operand, found '}']",
		},
		{
			name:   "no main",
			source: "package main\n\nfunc helper() {}\n",
			errs:   "Program compile error=[func main is required]",
		},
		{
			name:    "endless loop is stopped",
			source:  "package main\n\nfunc main() {\n\tfor {\n\t}\n}\n",
			timeout: 300 * time.Millisecond,
			errs:    "Program runtime error=[stopped after 300ms]",
		},
		{
			name:    "endless loop while loading is stopped",
			source:  "package main\n\nvar x = spin()\n\nfunc spin() int {\n\tfor {\n\t}\n}\n\nfunc main() { println(x) }\n",
			timeout: 300 * time.Millisecond,
			errs:    "Program runtime error=[stopped after 300ms]",
		},
		{
			name:   "changing folder does not lose the output",
			source: "package main\n\nimport (\n\t\"fmt\"\n\t\"os\"\n)\n\nfunc main() {\n\tfmt.Println(\"before\")\n\tos.Chdir(os.TempDir())\n\tfmt.Println(\"after\")\n}\n",
			out:    "before\nafter\n",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			dir := "home/src/gorun_test/" + strings.ReplaceAll(tt.name, " ", "_")
			if err := dfs.WriteFile(dir+"/main.go", []byte(tt.source), 0o666); err != nil {
				t.Fatal(err)
			}
			timeout := tt.timeout
			if timeout == 0 {
				timeout = runTimeout
			}
			out, errs := gorun(dir, "run", tt.args, timeout)
			if out != tt.out || errs != tt.errs {
				t.Errorf("gorun:\n got out=%q errs=%q\nwant out=%q errs=%q", out, errs, tt.out, tt.errs)
			}
			// gorun adds a file to the folder while the program loads: it must be gone again.
			if _, err := os.Stat(dir + "/" + entryFile); err == nil {
				t.Errorf("%s was left in the program's folder", entryFile)
			}
		})
	}
}

// A program runs in its own folder, as with go run. GoCoder's own paths do not move with it.
func TestProgramFolder(t *testing.T) {
	const folder = "home/src/foldertest"
	source := `package main

import (
	"fmt"
	"os"
	"time"
)

func main() {
	data, err := os.ReadFile("in.txt")
	fmt.Println(string(data), err, os.WriteFile("out.txt", data, 0o666))
	time.Sleep(time.Second)
}
`
	defer os.RemoveAll(folder)
	for name, text := range map[string]string{"main.go": source, "in.txt": "hello"} {
		if err := dfs.WriteFile(folder+"/"+name, []byte(text), 0o666); err != nil {
			t.Fatal(err)
		}
	}
	const out = folder + "/out.txt"
	ended := make(chan string)
	go func() {
		stdout, stderr := gorun(folder, "run", nil, runTimeout)
		ended <- stdout + stderr
	}()
	seen := false // while the program runs
	for {
		select {
		case got := <-ended:
			if got != "hello <nil> <nil>\n" {
				t.Errorf("the program printed %q", got)
			}
			if !seen {
				t.Error("GoCoder could not read the file while the program ran")
			}
			if _, err := os.Stat(out); err != nil {
				t.Error("the current folder was not put back:", err)
			}
			return
		case <-time.After(20 * time.Millisecond):
			if data, err := dfs.ReadFile(out); err == nil && string(data) == "hello" {
				seen = true
			}
		}
	}
}

// Package flag prints to the program's standard error, and not to GoCoder's.
func TestProgramFlags(t *testing.T) {
	const folder = "home/src/flagtest"
	source := `package main

import (
	"flag"
	"fmt"
	"os"
)

func main() {
	n := flag.Int("n", 1, "how ` + "`many`" + `")
	flag.Parse()
	if flag.NArg() == 0 {
		flag.PrintDefaults()
		os.Exit(2)
	}
	fs := flag.NewFlagSet("own", flag.ContinueOnError)
	fs.Parse([]string{"-x"})
	fmt.Println(*n)
}
`
	defer os.RemoveAll(folder)
	if err := dfs.WriteFile(folder+"/main.go", []byte(source), 0o666); err != nil {
		t.Fatal(err)
	}
	const list = "  -n many\n    \thow many (default 1)\n"
	const usage = "Usage of " + folder + "/main.go:\n" + list
	host := os.Stderr
	for _, tt := range []struct {
		args      []string
		out, errs string
	}{
		{nil, "", list + "exit status 2\n"},
		{[]string{"-h"}, "", usage},
		{[]string{"-bad"}, "", "flag provided but not defined: -bad\n" + usage + "exit status 2\n"},
		{[]string{"-n=3", "a"}, "3\n", "flag provided but not defined: -x\nUsage of own:\n"},
	} {
		if out, errs := gorun(folder, "run", tt.args, runTimeout); out != tt.out || errs != tt.errs {
			t.Errorf("%q:\n got out=%q errs=%q\nwant out=%q errs=%q", tt.args, out, errs, tt.out, tt.errs)
		}
		if os.Stderr != host {
			t.Fatal("os.Stderr was not put back")
		}
	}
}

// TestStopRun stops programs that would run for longer: one that computes, one that
// waits, and one that computes while it loads. The next program has to run as usual.
func TestProxyPrefix(t *testing.T) {
	for proxy, want := range map[string]string{
		"":                          "",
		"proxy.gocoder.io":          "https://proxy.gocoder.io/",
		"https://proxy.gocoder.io/": "https://proxy.gocoder.io/",
		"https://proxy.com/?url=":   "https://proxy.com/?url=",
		"http://localhost:8790":     "http://localhost:8790/",
	} {
		if got := proxyPrefix(proxy); got != want {
			t.Errorf("proxyPrefix(%q) = %q, want %q", proxy, got, want)
		}
	}
}

// Every program gets $PROXY, also after one that changed it.
func TestProgramGetsProxy(t *testing.T) {
	t.Setenv("PROXY", "")
	PROXY = "https://proxy.example/"
	defer func() { PROXY = "" }()
	const folder = "home/src/proxytest"
	if err := os.MkdirAll(folder, 0o755); err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(folder)
	source := "package main\n\nimport (\n\t\"fmt\"\n\t\"os\"\n)\n\nfunc main() {\n\tfmt.Print(os.Getenv(\"PROXY\"))\n\tos.Setenv(\"PROXY\", \"changed\")\n}\n"
	if err := os.WriteFile(folder+"/main.go", []byte(source), 0o644); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if stdout, stderr := gorun(folder, "run", []string{"proxytest"}, runTimeout); stdout != PROXY || stderr != "" {
			t.Errorf("stdout %q, stderr %q, want %q", stdout, stderr, PROXY)
		}
	}
}

type onStart struct {
	text   string
	action func()
}

func (s *onStart) Write(p []byte) (int, error) {
	s.text += string(p)
	if s.text == "start\n" {
		s.action()
	}
	return len(p), nil
}

func TestStopRun(t *testing.T) {
	sources := map[string]string{
		"computes": "package main\n\nfunc main() {\n\tprintln(\"start\")\n\tfor {\n\t}\n}\n",
		"waits":    "package main\n\nimport \"time\"\n\nfunc main() {\n\tprintln(\"start\")\n\ttime.Sleep(time.Hour)\n}\n",
		"loads":    "package main\n\nvar x = spin()\n\nfunc spin() int {\n\tprintln(\"start\")\n\tfor {\n\t}\n}\n\nfunc main() { println(x) }\n",
	}
	if stopRun() {
		t.Error("stopRun reports a program when none runs")
	}
	for name, source := range sources {
		t.Run(name, func(t *testing.T) {
			dir := "home/src/stop_test/" + name
			if err := dfs.WriteFile(dir+"/main.go", []byte(source), 0o666); err != nil {
				t.Fatal(err)
			}
			began := time.Now()
			_, errs := gorunObserved(dir, "run", nil, 5*time.Second, "", "", &onStart{action: func() { go stopRun() }})
			if want := "start\nProgram runtime error=[stopped]"; errs != want {
				t.Errorf("errs=%q, want %q", errs, want)
			}
			if d := time.Since(began); d > 5*time.Second {
				t.Errorf("stopped after %v", d)
			}
			if got := runPath("home/src/github.com/dougwatson/xgoAES", "run", "Doug"); got != "Doug\n" {
				t.Errorf("the next program printed %q", got)
			}
		})
	}
}

// TestTourAnswers exercises the shipped programs, including unfinished exercises.
func TestTourAnswers(t *testing.T) {
	const tour = "home/src/github.com/gocoderio/tour/"
	programs, err := filepath.Glob(tour + "*/*/main.go")
	if err != nil || len(programs) < 106 {
		t.Fatalf("found %d Tour programs, expected at least 106: %v", len(programs), err)
	}
	programs = append(programs, tour+"main.go")
	compileErrors := map[string]string{
		"_02_basics/_03_exported-names": "undefined: math.pi",
		"_03_flowcontrol/_08_exercise-loops-and-functions": "missing return",
		"_04_moretypes/_18_exercise-slices": "missing return",
		"_04_moretypes/_26_exercise-fibonacci-closure": "missing return",
		"_05_methods/_09_interfaces": "cannot use v",
		"_05_methods/_22_exercise-reader": "cannot use MyReader",
		"_05_methods/_23_exercise-rot-reader": "cannot use",
		"_05_methods/_25_exercise-images": "cannot use m",
	}
	switchOutput := runtime.GOOS + "."
	switch runtime.GOOS {
	case "linux":
		switchOutput = "Linux."
	case "darwin":
		switchOutput = "OS X."
	case "js":
		switchOutput = "js !!!"
	}
	expected := map[string]string{
		"main.go": "(?s)^Inception.*Level 3: Hello from inside Level 3",
		"_03_flowcontrol/_09_switch": "^Go runs on " + regexp.QuoteMeta(switchOutput) + "\n$",
		"_04_moretypes/_23_exercise-maps": "^FAIL\n f",
		"_05_methods/_18_exercise-stringer": "^loopback: \\[127 0 0 1\\]\ngoogleDNS: \\[8 8 8 8\\]",
		"_05_methods/_20_exercise-errors": "^0 <nil>\n0 <nil>\n$",
		"_07_concurrency/_07_exercise-equivalent-binary-trees": "^$",
		"_08_solutions/binarytrees": "(?s)^tree.New.*PASSED\n.*PASSED",
		"_08_solutions/binarytrees_quit": "(?s)^tree.New.*PASSED\n.*PASSED",
		"_08_solutions/errors": "^1\\.414.*\n0 Sqrt: negative number -2",
		"_08_solutions/fib": "^0\n1\n1\n2\n3\n5\n8\n13\n21\n34\n$",
		"_08_solutions/http": "^I'm a frayed knot.Hello: Gophers!$",
		"_08_solutions/image": "^IMAGE:iVBOR",
		"_08_solutions/loops": "^1\\.414.* 1\\.414.* 0\n$",
		"_08_solutions/maps": "^PASS\n",
		"_08_solutions/readers": "^OK!",
		"_08_solutions/rot13": "^You cracked the code!",
		"_08_solutions/slices": "^IMAGE:iVBOR",
		"_08_solutions/stringers": "^" + regexp.QuoteMeta("loopback: 127.0.0.1\ngoogleDNS: 8.8.8.8\n") + "$",
		"_08_solutions/webcrawler": "^Found: https://golang.org/",
	}
	for _, source := range programs {
		dir := filepath.Dir(source)
		lesson := strings.TrimSuffix(strings.TrimPrefix(source, tour), "/main.go")
		if !t.Run(lesson, func(t *testing.T) {
			pattern, special := expected[lesson]
			if !special && compileErrors[lesson] == "" {
				answer, err := os.ReadFile(filepath.Join(dir, ".answer"))
				if err != nil { t.Fatal(err) }
				pattern = string(answer)
			}
			if lesson == "_08_solutions/http" {
				// Exercise both lesson handlers without binding a port in the browser.
				b, err := os.ReadFile(source)
				if err != nil { t.Fatal(err) }
				dir = "home/src/tour-http-test"
				defer os.RemoveAll(dir)
				code := strings.Replace(string(b), "func main()", "func serve()", 1)
				writeFiles(t, map[string]string{"tour-http-test/main.go": code + "\ntype response struct{ http.ResponseWriter }\nfunc (response) Write(p []byte) (int,error) { return fmt.Print(string(p)) }\nfunc main(){ String(\"I'm a frayed knot.\").ServeHTTP(response{},nil); (&Struct{\"Hello\",\":\",\"Gophers!\"}).ServeHTTP(response{},nil) }"})
			}
			timeout := runTimeout
			if lesson == "_03_flowcontrol/_04_forever" {
				// The lesson intentionally never returns. Exercise cancellation without waiting for the interactive limit.
				timeout = 100 * time.Millisecond
			}
			out, errs := gorun(dir, "run", nil, timeout)
			if timeout != runTimeout && !strings.Contains(errs, "stopped after 100ms") {
				t.Fatalf("expected the endless lesson to time out, got %q", errs)
			}
			if want := compileErrors[lesson]; want != "" {
				if !strings.Contains(errs, "compile error") || !strings.Contains(errs, want) { t.Fatalf("expected %s, got %q", want, errs) }
				return
			}
			switch lesson {
			case "_05_methods/_13_nil-interface-values":
				if !strings.Contains(errs, "panic: runtime error: invalid memory address or nil pointer dereference") { t.Fatal("expected nil pointer panic", errs) }
			case "_05_methods/_15_type-assertions":
				if !strings.Contains(errs, "panic: interface conversion: interface {} is string, not float64") { t.Fatal("expected type assertion panic", errs) }
			default:
				if timeout == runTimeout && errs != "" { t.Fatal(errs) }
			}
			// The exercise prints two map entries in unspecified order.
			if lesson == "_05_methods/_18_exercise-stringer" && out == "googleDNS: [8 8 8 8]\nloopback: [127 0 0 1]\n" {
				out = "loopback: [127 0 0 1]\ngoogleDNS: [8 8 8 8]\n"
			}
			if lesson == "_08_solutions/stringers" && out == "googleDNS: 8.8.8.8\nloopback: 127.0.0.1\n" {
				out = "loopback: 127.0.0.1\ngoogleDNS: 8.8.8.8\n"
			}
			if !regexp.MustCompile(pattern).MatchString(out) {
				t.Errorf("output does not match %s\n out=%q\nerrs=%q\nwant=%q", lesson, out, errs, pattern)
			}
		}) { t.Errorf("Tour lesson failed: %s", lesson) }
	}
}

// TestModuleInOtherFolder runs a program of several files, in a module whose path is not its
// folder, which also reads its input.
func TestModuleInOtherFolder(t *testing.T) {
	t.Cleanup(func() { os.RemoveAll("home/src/otherfolder") })
	writeFiles(t, map[string]string{
		"otherfolder/go.mod":                         "module example.com/app\n",
		"otherfolder/main.go":                        "package main\n\nimport (\n\t\"fmt\"\n\t\"example.com/app/internal/calc\"\n)\n\nfunc main() {\n\tvar n int\n\t_, err := fmt.Scan(&n)\n\tfmt.Println(calc.Double(n), err)\n\thelp()\n}\n",
		"otherfolder/help.go":                        "package main\n\nimport \"fmt\"\n\nfunc help() { fmt.Println(\"helped\") }\n",
		"otherfolder/internal/calc/calc.go":          "package calc\n\nfunc Double(n int) int { return 2 * n }\n",
		"otherfolder/internal/calc/external_test.go": "package calc_test\n\nimport (\n\t\"testing\"\n\t\"example.com/app/internal/calc\"\n)\n\nfunc TestDouble(t *testing.T) { t.Log(calc.Double(4)) }\n",
	})
	out, errs := gorunInput("home/src/otherfolder", "run", nil, runTimeout, "21\n", "")
	if out != "42 <nil>\nhelped\n" || errs != "" {
		t.Errorf("with input it prints %q, %q", out, errs)
	}
	if out, errs = gorun("home/src/otherfolder", "run", nil, runTimeout); out != "0 EOF\nhelped\n" || errs != "" {
		t.Errorf("without input it prints %q, %q", out, errs)
	}
	if out, errs = gorun("home/src/otherfolder/internal/calc", "test", nil, runTimeout); !strings.Contains(out, "external_test.go:8: 8\n") || errs != "" {
		t.Errorf("the tests of its package print %q, %q", out, errs)
	}
}

// TestSyntaxErrors checks that all syntax errors of a file are there.
func TestSyntaxErrors(t *testing.T) {
	t.Cleanup(func() { os.RemoveAll("home/src/syntaxerrors") })
	writeFiles(t, map[string]string{"syntaxerrors/main.go": "package main\n\nfunc main() {\n\tx := 1 +\n\ty :=\n}\n}\nfunc ( {\n"})
	_, errs := gorun("home/src/syntaxerrors", "run", nil, runTimeout)
	if want := "Program compile error=[home/src/syntaxerrors/main.go:5:4: expected ';', found ':='\nhome/src/syntaxerrors/main.go:8:10: expected '}', found 'EOF']"; errs != want {
		t.Errorf("errors are\n%s\nwant\n%s", errs, want)
	}
}
