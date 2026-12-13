//go:build !wasm

package main

import (
	"os"
	"regexp"
	"strings"
	"testing"
	"time"
)

// times are the ones that go test prints.
var times = regexp.MustCompile(`\(\d+\.\d\ds\)|\d+\.\d{3}s\n`)

// runTests writes files into home/src/testruns, and returns what the tests in its folder dir print,
// without the times.
func runTests(t *testing.T, files map[string]string, dir string, timeout time.Duration, args ...string) (out, errs string) {
	t.Helper()
	os.RemoveAll("home/src/testruns")
	t.Cleanup(func() { os.RemoveAll("home/src/testruns") })
	inSrc := map[string]string{}
	for name, source := range files {
		inSrc["testruns/"+name] = source
	}
	writeFiles(t, inSrc)
	out, errs = gorun("home/src/testruns"+dir, "test", args, timeout)
	left, _ := dfs.ReadDir("home/src/testruns" + dir)
	for _, file := range left {
		if strings.HasPrefix(file.Name(), "zz_gocoder") {
			t.Errorf("GoCoder left %s behind", file.Name())
		}
	}
	return strings.ReplaceAll(strings.ReplaceAll(times.ReplaceAllString(out, "TIME"), " TIME", ""), "\tTIME", "\n"), errs
}

const helperTests = `package x

import "testing"

func run(t *testing.T, name string) {
	t.Helper()
	t.Run(name, func(t *testing.T) {
		t.Helper()
		t.Log("in", name)
	})
}

func clean(t *testing.T) { t.Helper(); t.Cleanup(func() { t.Helper(); t.Log("cleaned up") }) }

// The lines below are the ones that go test prints.
func TestRun(t *testing.T) {
	run(t, "a")
}

func TestCleanup(t *testing.T) {
	clean(t)
}

func TestOutput(t *testing.T) {
	t.Output().Write([]byte("no end of line"))
	t.Log("next")
}
`

const addSource = "package main\n\nimport \"fmt\"\n\nfunc add(a, b int) int { return a + b }\n\nfunc main() { fmt.Println(add(1, 2)) }\n"

func TestRunTests(t *testing.T) {
	tests := []struct {
		name      string
		files     map[string]string
		args      []string
		timeout   time.Duration
		out, errs string
	}{
		{
			name: "pass",
			files: map[string]string{"main.go": addSource, "main_test.go": `package main

import "testing"

func TestAdd(t *testing.T) {
	t.Log("adding")
	if got := add(1, 2); got != 3 {
		t.Errorf("got %d", got)
	}
}
`},
			out: "=== RUN   TestAdd\n    main_test.go:6: adding\n--- PASS: TestAdd\nPASS\nok  \ttestruns\n",
		},
		{
			name: "fail, with subtests and helpers",
			files: map[string]string{"main.go": addSource, "main_test.go": `package main

import "testing"

func check(t testing.TB, got, want int) {
	t.Helper()
	if got != want {
		t.Errorf("got %d,\nwant %d", got, want)
	}
}

func TestAdd(t *testing.T) {
	for _, tt := range []struct {
		name string
		a, b, want int
	}{{"good", 1, 2, 3}, {"bad", 1, 2, 4}} {
		t.Run(tt.name, func(t *testing.T) {
			check(t, add(tt.a, tt.b), tt.want)
		})
	}
}

func TestFatal(t *testing.T) {
	defer t.Log("deferred")
	t.Fatal("stop", 1)
	t.Log("not reached")
}

func TestSkip(t *testing.T) { t.Skip("later") }

func TestParallel(t *testing.T) { t.Parallel() }
`},
			out: "=== RUN   TestAdd\n=== RUN   TestAdd/good\n=== RUN   TestAdd/bad\n    main_test.go:18: got 3,\n        want 4\n" +
				"--- FAIL: TestAdd\n    --- PASS: TestAdd/good\n    --- FAIL: TestAdd/bad\n" +
				"=== RUN   TestFatal\n    main_test.go:25: stop 1\n    main_test.go:25: deferred\n--- FAIL: TestFatal\n" +
				"=== RUN   TestSkip\n    main_test.go:29: later\n--- SKIP: TestSkip\n" +
				"=== RUN   TestParallel\n=== PAUSE TestParallel\n=== CONT  TestParallel\n--- PASS: TestParallel\n" +
				"FAIL\nFAIL\ttestruns\n",
			errs: "exit status 1\n",
		},
		{
			name:  "helpers through subtests, cleanup and output",
			files: map[string]string{"x_test.go": helperTests},
			out: "=== RUN   TestRun\n=== RUN   TestRun/a\n    x_test.go:17: in a\n--- PASS: TestRun\n    --- PASS: TestRun/a\n" +
				"=== RUN   TestCleanup\n    x_test.go:21: cleaned up\n--- PASS: TestCleanup\n" +
				"=== RUN   TestOutput\n    no end of line\n    x_test.go:26: next\n--- PASS: TestOutput\n" +
				"PASS\nok  \ttestruns\n",
		},
		{
			name: "panic",
			files: map[string]string{"main.go": addSource, "main_test.go": `package main

import "testing"

func TestPanic(t *testing.T) {
	var list []int
	t.Run("sub", func(t *testing.T) {
		list[add(1, 2)] = 1
	})
}

func TestAfter(t *testing.T) {}
`},
			out: "=== RUN   TestPanic\n=== RUN   TestPanic/sub\n--- FAIL: TestPanic\n    --- FAIL: TestPanic/sub\nFAIL\nFAIL\ttestruns\n",
			errs: "panic: runtime error: index out of range [3] with length 0\n\ngoroutine 1 [running]:\n" +
				"main.TestPanic.func1(...)\n\thome/src/testruns/main_test.go:8\nexit status 2\n",
		},
		{
			name: "package x_test, with an export_test.go and examples",
			files: map[string]string{
				"calc/calc.go":        "package calc\n\nfunc double(n int) int { return 2 * n }\n",
				"calc/export_test.go": "package calc\n\nvar Double = double\n",
				"calc/in_test.go":     "package calc\n\nimport \"testing\"\n\nfunc TestInside(t *testing.T) { t.Log(double(1)) }\n",
				"calc/calc_test.go": `package calc_test

import (
	"fmt"
	"os"
	"testing"
	"testruns/calc"
)

func TestDouble(t *testing.T) { t.Log(calc.Double(2)) }

func ExampleDouble() {
	fmt.Println(calc.Double(4))
	fmt.Fprintln(os.Stdout, calc.Double(5))
	// Output:
	// 8
	// 10
}

func Example_wrong() {
	fmt.Println("this")
	// Output: that
}

func Example_notRun() { fmt.Println("no output comment") }
`},
			out: "=== RUN   TestInside\n    in_test.go:5: 2\n--- PASS: TestInside\n=== RUN   TestDouble\n    calc_test.go:10: 4\n--- PASS: TestDouble\n" +
				"=== RUN   ExampleDouble\n--- PASS: ExampleDouble\n=== RUN   Example_wrong\n--- FAIL: Example_wrong\ngot:\nthis\nwant:\nthat\n" +
				"FAIL\nFAIL\ttestruns/calc\n",
			errs: "exit status 1\n",
		},
		{
			name: "TestMain, files and fuzz seeds",
			files: map[string]string{"testdata/in.txt": "hello", "x_test.go": `package x

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestMain(m *testing.M) {
	fmt.Println("before")
	code := m.Run()
	fmt.Println("after", code)
	os.Exit(code)
}

func TestFiles(t *testing.T) {
	data, err := os.ReadFile("testdata/in.txt")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { t.Log("cleaned up") })
	if err := os.WriteFile(filepath.Join(t.TempDir(), "out"), data, 0o666); err != nil {
		t.Fatal(err)
	}
}

func FuzzLen(f *testing.F) {
	f.Add("a", 1)
	f.Fuzz(func(t *testing.T, s string, n int) {
		if len(s) != n {
			t.Error("wrong")
		}
	})
}
`},
			out: "before\n=== RUN   TestFiles\n    x_test.go:22: cleaned up\n--- PASS: TestFiles\n=== RUN   FuzzLen\n=== RUN   FuzzLen/seed#0\n" +
				"--- PASS: FuzzLen\n    --- PASS: FuzzLen/seed#0\nPASS\nafter 0\nok  \ttestruns\n",
		},
		{
			name: "flags",
			files: map[string]string{"main.go": addSource, "main_test.go": "package main\n\nimport \"testing\"\n\n" +
				"func TestA(t *testing.T) { t.Log(testing.Short()) }\nfunc TestB(t *testing.T) {}\n"},
			args: []string{"-run", "A", "--short"},
			out:  "=== RUN   TestA\n    main_test.go:5: true\n--- PASS: TestA\nPASS\nok  \ttestruns\n",
		},
		{
			name:  "flag that does not work",
			files: map[string]string{"x_test.go": "package x\n"},
			args:  []string{"-race"},
			errs:  "The flag -race of go test does not work in GoCoder.\nexit status 2\n",
		},
		{
			name:    "too slow",
			files:   map[string]string{"x_test.go": "package x\n\nimport \"testing\"\n\nfunc TestSlow(t *testing.T) {\n\tfor {\n\t}\n}\n\nfunc TestNext(t *testing.T) {}\n"},
			timeout: 300 * time.Millisecond,
			out:     "=== RUN   TestSlow\n--- FAIL: TestSlow\nFAIL\nFAIL\ttestruns\n",
			errs:    "Program runtime error=[stopped after 300ms]",
		},
		{
			name:  "compile error",
			files: map[string]string{"main.go": addSource, "main_test.go": "package main\n\nimport \"testing\"\n\nfunc TestA(t *testing.T) { add(1) }\n"},
			errs:  "Program compile error=[home/src/testruns/main_test.go:5:33: not enough arguments in call to add\n\thave (number)\n\twant (int, int)]",
		},
		{
			name:  "compile error in package x_test",
			files: map[string]string{"x.go": "package x\n", "x_test.go": "package x_test\n\nimport \"testing\"\n\nfunc TestA(t *testing.T) { missing() }\n"},
			errs:  "Program compile error=[home/src/testruns/x_test.go:5:28: undefined: missing]",
		},
		{
			name:  "wrong signature",
			files: map[string]string{"x_test.go": "package x\n\nfunc TestA() {}\n"},
			errs:  "Program compile error=[home/src/testruns/x_test.go:3:1: wrong signature for TestA, must be: func TestA(t *testing.T)]",
		},
		{
			name:  "no tests",
			files: map[string]string{"main.go": addSource},
			out:   "?   \ttestruns\t[no test files]\n",
		},
		{
			name:  "panic in a goroutine",
			files: map[string]string{"x_test.go": "package x\n\nimport \"testing\"\n\nfunc TestA(t *testing.T) {\n\tgo func() { panic(\"boom\") }()\n\tselect {}\n}\n"},
			out:   "=== RUN   TestA\n--- FAIL: TestA\nFAIL\nFAIL\ttestruns\n",
			errs:  "panic: boom\n\n(in a goroutine the program started)\nexit status 2\n",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			timeout := tt.timeout
			if timeout == 0 {
				timeout = runTimeout
			}
			dir := ""
			if tt.files["calc/calc.go"] != "" {
				dir = "/calc"
			}
			out, errs := runTests(t, tt.files, dir, timeout, tt.args...)
			if out != tt.out {
				t.Errorf("output is\n%s\nwant\n%s", out, tt.out)
			}
			if errs != tt.errs {
				t.Errorf("errors are\n%s\nwant\n%s", errs, tt.errs)
			}
		})
	}
}

// TestStopTests checks that tests can be stopped, and that the next run starts afresh.
func TestStopTests(t *testing.T) {
	files := map[string]string{"x_test.go": "package x\n\nimport \"testing\"\n\nfunc TestSlow(t *testing.T) {\n\tfor {\n\t}\n}\n\nfunc TestNext(t *testing.T) {}\n"}
	go func() {
		for !stopRun() {
			time.Sleep(10 * time.Millisecond)
		}
	}()
	if out, errs := runTests(t, files, "", time.Minute); errs != "Program runtime error=[stopped]" {
		t.Errorf("stopped tests print\n%s\nand the errors\n%s", out, errs)
	}
	out, errs := runTests(t, files, "", time.Minute, "-run=Next")
	if want := "=== RUN   TestNext\n--- PASS: TestNext\nPASS\nok  \ttestruns\n"; out != want || errs != "" {
		t.Errorf("the next run prints\n%s\nand the errors\n%s", out, errs)
	}
}
