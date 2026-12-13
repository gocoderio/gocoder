package main

import (
	"errors"
	"flag"
	"fmt"
	"go/ast"
	"go/build"
	"go/doc"
	"go/parser"
	"go/scanner"
	"go/token"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/traefik/yaegi/v2/vm"
)

// The Test button runs the tests of a folder, as "go test -v" does. A Go file is added to the
// package that lists its tests, like the one that go test makes, and Go's own testing package
// runs them. What yaegi needs for this is in yaegi_js/testing.go.txt.

// externalDir is a folder that GoCoder adds to the folder of a package while its tests run, for
// the ones in package x_test: yaegi loads one package from a folder.
const externalDir = "zz_gocoder_test"

// testFiles are the tests of a folder.
type testFiles struct {
	dir      string
	tested   string // the import path of the package
	pkgName  string
	internal *testList // in the package itself
	external *testList // in package x_test
}

// testList is what a package has to run.
type testList struct {
	tests, benchmarks, fuzz []string
	examples                []*doc.Example
	main                    bool // has TestMain
}

func (l *testList) empty() bool {
	return len(l.tests)+len(l.benchmarks)+len(l.fuzz)+len(l.examples) == 0 && !l.main
}

// buildContext chooses files as yaegi does.
func buildContext() build.Context {
	bctx := build.Default
	bctx.GOOS, bctx.GOARCH = runtime.GOOS, runtime.GOARCH
	bctx.CgoEnabled = false
	return bctx
}

// findTests returns the tests of the package in dir, or nil if it has no test files.
func findTests(dir string) (*testFiles, error) {
	bctx := buildContext()
	pkg, err := bctx.ImportDir(rooted(dir), 0)
	if noGo := (*build.NoGoError)(nil); errors.As(err, &noGo) {
		return nil, nil
	}
	if err != nil {
		return nil, parseError(err, dir)
	}
	if len(pkg.TestGoFiles)+len(pkg.XTestGoFiles) == 0 {
		return nil, nil
	}
	t := &testFiles{dir: dir, tested: strings.TrimPrefix(dir, srcDir+"/"), pkgName: pkg.Name}
	if t.internal, err = listTests(dir, pkg.TestGoFiles); err != nil {
		return nil, err
	}
	if len(pkg.XTestGoFiles) > 0 {
		t.external, err = listTests(dir, pkg.XTestGoFiles)
	}
	return t, err
}

// parseError is err with each syntax error on a line of its own, and paths as GoCoder shows them.
func parseError(err error, dir string) error {
	text := err.Error()
	if list := (scanner.ErrorList)(nil); errors.As(err, &list) {
		lines := make([]string, len(list))
		for i, e := range list {
			lines[i] = e.Error()
		}
		text = strings.Join(lines, "\n")
	}
	return errors.New(strings.ReplaceAll(text, rooted(dir), dir))
}

func listTests(dir string, names []string) (*testList, error) {
	list := &testList{}
	fset := token.NewFileSet()
	var files []*ast.File
	for _, name := range names {
		file, err := parser.ParseFile(fset, rooted(dir+"/"+name), nil, parser.ParseComments|parser.SkipObjectResolution)
		if err != nil {
			return nil, parseError(err, dir)
		}
		files = append(files, file)
		for _, decl := range file.Decls {
			f, ok := decl.(*ast.FuncDecl)
			if !ok || f.Recv != nil {
				continue
			}
			name := f.Name.Name
			var to *[]string
			param := "T"
			switch {
			case name == "TestMain" && takesTesting(f, "M"):
				list.main = true
				continue
			case isTestName(name, "Test"):
				to = &list.tests
			case isTestName(name, "Benchmark"):
				to, param = &list.benchmarks, "B"
			case isTestName(name, "Fuzz"):
				to, param = &list.fuzz, "F"
			default:
				continue
			}
			if !takesTesting(f, param) {
				at := fset.Position(f.Pos())
				return nil, fmt.Errorf("%s/%s:%d:%d: wrong signature for %s, must be: func %s(%s *testing.%s)",
					dir, filepath.Base(at.Filename), at.Line, at.Column, name, name, strings.ToLower(param), param)
			}
			*to = append(*to, name)
		}
	}
	for _, example := range doc.Examples(files...) {
		if example.Output != "" || example.EmptyOutput { // the others are only compiled
			list.examples = append(list.examples, example)
		}
	}
	slices.SortStableFunc(list.examples, func(a, b *doc.Example) int { return a.Order - b.Order })
	return list, nil
}

// isTestName reports whether name is prefix, or prefix and something that does not start with a
// lowercase letter: TestX and Test_x, but not Testing.
func isTestName(name, prefix string) bool {
	rest, ok := strings.CutPrefix(name, prefix)
	first, _ := utf8.DecodeRuneInString(rest)
	return ok && (rest == "" || !unicode.IsLower(first))
}

// takesTesting reports whether f is a func(*testing.<name>).
func takesTesting(f *ast.FuncDecl, name string) bool {
	params := f.Type.Params.List
	if f.Type.Results != nil || f.Type.TypeParams != nil || len(params) != 1 || len(params[0].Names) > 1 {
		return false
	}
	star, ok := params[0].Type.(*ast.StarExpr)
	if !ok {
		return false
	}
	switch x := star.X.(type) {
	case *ast.SelectorExpr:
		return x.Sel.Name == name
	case *ast.Ident: // import . "testing"
		return x.Name == name
	}
	return false
}

// loadPath is the import path of the package to load: it has GoCoderMain.
func (t *testFiles) loadPath() string {
	if t.external != nil {
		return t.tested + "/" + externalDir
	}
	return t.tested
}

// sources returns the files to add, by their names.
func (t *testFiles) sources() map[string]string {
	files := map[string]string{}
	inside := ""
	if !t.internal.empty() {
		inside = t.tested
	}
	if t.external == nil {
		files[t.dir+"/"+entryFile] = testSource(t.pkgName, t.internal, "", true)
		return files
	}
	if inside != "" {
		files[t.dir+"/"+entryFile] = testSource(t.pkgName, t.internal, "", false)
	}
	files[t.dir+"/"+externalDir+"/"+entryFile] = testSource(t.pkgName+"_test", t.external, inside, true)
	return files
}

// testSource is a Go file for the package pkgName, with a list of its tests. With main, it also
// has the function that GoCoder calls, which runs these tests and the ones that the package
// inside lists, if that is not "".
func testSource(pkgName string, list *testList, inside string, main bool) string {
	var b strings.Builder
	printf := func(format string, args ...any) { fmt.Fprintf(&b, format, args...) }
	printf("package %s\n\nimport (\n\tgocoderOS \"os\"\n\tgocoderDebug \"runtime/debug\"\n\tgocoderTesting \"testing\"\n", pkgName)
	if inside != "" {
		printf("\n\tgocoderInside %q\n", inside)
	}
	printf(")\n\nvar GoCoderTests = []gocoderTesting.InternalTest{\n")
	for _, name := range list.tests {
		printf("\t{Name: %q, F: %s},\n", name, name)
	}
	printf("}\n\nvar GoCoderBenchmarks = []gocoderTesting.InternalBenchmark{\n")
	for _, name := range list.benchmarks {
		printf("\t{Name: %q, F: %s},\n", name, name)
	}
	printf("}\n\nvar GoCoderFuzz = []gocoderTesting.InternalFuzzTarget{\n")
	for _, name := range list.fuzz {
		printf("\t{Name: %q, Fn: %s},\n", name, name)
	}
	printf("}\n\nvar GoCoderExamples = []gocoderTesting.InternalExample{\n")
	for _, e := range list.examples {
		printf("\t{Name: %q, F: gocoderExample(Example%s), Output: %q, Unordered: %v},\n", "Example"+e.Name, e.Name, e.Output, e.Unordered)
	}
	testMain := "nil"
	if list.main {
		testMain = "TestMain"
	}
	printf("}\n\nvar GoCoderTestMain func(*gocoderTesting.M) = %s\n", testMain)
	// While an example runs, testing puts another file in Go's os.Stdout. The program has its own.
	printf(`
var GoCoderStdout = func() *gocoderOS.File { return gocoderOS.Stdout }

func gocoderExample(f func()) func() {
	return func() {
		stdout := gocoderOS.Stdout
		gocoderOS.Stdout = GoCoderStdout()
		defer func() { gocoderOS.Stdout = stdout }()
		f()
	}
}
`)
	if !main {
		printf("\nvar _ = gocoderDebug.Stack\n")
		return b.String()
	}
	printf(`
var gocoderStack string

func GoCoderStack() string { return gocoderStack }

func GoCoderMain(stdout func() *gocoderOS.File, run func([]gocoderTesting.InternalTest, []gocoderTesting.InternalBenchmark, []gocoderTesting.InternalFuzzTarget, []gocoderTesting.InternalExample, func(*gocoderTesting.M))) {
	defer func() {
		if r := recover(); r != nil {
			gocoderStack = string(gocoderDebug.Stack())
			panic(r)
		}
	}()
	GoCoderStdout = stdout
`)
	if inside == "" {
		printf("\trun(GoCoderTests, GoCoderBenchmarks, GoCoderFuzz, GoCoderExamples, GoCoderTestMain)\n}\n")
	} else {
		printf(`	gocoderInside.GoCoderStdout = stdout
	testMain := GoCoderTestMain
	if testMain == nil {
		testMain = gocoderInside.GoCoderTestMain
	}
	run(append(gocoderInside.GoCoderTests, GoCoderTests...), append(gocoderInside.GoCoderBenchmarks, GoCoderBenchmarks...),
		append(gocoderInside.GoCoderFuzz, GoCoderFuzz...), append(gocoderInside.GoCoderExamples, GoCoderExamples...), testMain)
}
`)
	}
	return b.String()
}

// hostFlags is where testing.Init puts its flags. Each program gets a flag.CommandLine of its own.
var hostFlags = flag.CommandLine

// goTestFlags are the flags of go test that work here, for those with a value true.
// They may be given as -run or as -test.run.
var goTestFlags = map[string]bool{
	"v": true, "run": true, "skip": true, "short": true, "count": true, "bench": true, "benchtime": true, "benchmem": true,
	"list": true, "parallel": true, "shuffle": true, "cpu": true, "failfast": true,

	"fuzz": false, "fuzztime": false, "timeout": false, "race": false, "msan": false, "asan": false, "cover": false,
	"covermode": false, "coverpkg": false, "coverprofile": false, "cpuprofile": false, "memprofile": false,
	"blockprofile": false, "mutexprofile": false, "trace": false, "json": false, "exec": false, "c": false, "o": false,
	"tags": false, "mod": false, "vet": false, "fullpath": false, "outputdir": false, "artifacts": false,
}

// testArgs returns the arguments for the tests, from those of go test, and the test files to skip,
// which -gocoder.skip=a_test.go,b_test.go names: GoCoder's own flag.
func testArgs(args []string) ([]string, []string, error) {
	out := []string{"-test.v=true"}
	var skip []string
	for i, arg := range args {
		if arg == "-args" || arg == "--args" {
			return append(out, args[i+1:]...), skip, nil
		}
		name, value, hasValue := strings.Cut(strings.TrimPrefix(strings.TrimPrefix(arg, "-"), "-"), "=")
		if strings.HasPrefix(arg, "-") && name == "gocoder.skip" {
			for _, file := range strings.Split(value, ",") {
				if !hasValue || !strings.HasSuffix(file, "_test.go") || strings.ContainsAny(file, "/\\") {
					return nil, nil, fmt.Errorf("-gocoder.skip is a list of test files of the folder, such as -gocoder.skip=json_test.go,x_test.go")
				}
				skip = append(skip, file)
			}
			continue
		}
		name = strings.TrimPrefix(name, "test.")
		supported, known := goTestFlags[name]
		if !strings.HasPrefix(arg, "-") || !known {
			out = append(out, arg)
			continue
		}
		if !supported {
			return nil, nil, fmt.Errorf("The flag -%s of go test does not work in GoCoder.", name)
		}
		arg = "-test." + name
		if hasValue {
			arg += "=" + value
		}
		out = append(out, arg)
	}
	return out, skip, nil
}

// testRun is one run of tests.
type testRun struct {
	files *testFiles
	began time.Time

	mu     sync.Mutex
	ended  bool
	code   int               // the exit status
	panic  any               // what the first test that panicked did so with, or nil
	stack  string            // where
	before map[string]string // the values of testing's flags before the run
}

// newTestRun prepares the flags of package testing for a run. flag.CommandLine is the program's.
func newTestRun(files *testFiles) *testRun {
	r := &testRun{files: files, before: map[string]string{}}
	if hostFlags.Lookup("test.v") == nil {
		programFlags := flag.CommandLine
		flag.CommandLine = hostFlags
		testing.Init()
		flag.CommandLine = programFlags
	}
	hostFlags.VisitAll(func(f *flag.Flag) {
		if !strings.HasPrefix(f.Name, "test.") {
			return
		}
		r.before[f.Name] = f.Value.String()
		f.Value.Set(f.DefValue)
		flag.CommandLine.Var(f.Value, f.Name, f.Usage)
	})
	vm.Testing = &vm.TestRun{Dir: rooted(files.dir), OnPanic: r.onPanic}
	if files.external != nil {
		vm.Testing.External = rooted(files.dir + "/" + externalDir)
	}
	return r
}

// end puts the flags back, for a test of GoCoder itself.
func (r *testRun) end() {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.ended = true
	vm.Testing = nil
	for name, value := range r.before {
		hostFlags.Lookup(name).Value.Set(value)
	}
}

// onPanic ends the run when a test has panicked, or has been stopped. In Go the whole process
// ends then. Here the test fails, and no other one starts.
func (r *testRun) onPanic(t testing.TB, value any, stack string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.ended {
		return // a test that was left behind
	}
	err, _ := value.(error)
	if r.panic == nil && (err == nil || stoppedText(err, false, 0) == "") {
		r.panic, r.stack = value, "\npanic(\n\n"+stack
	}
	hostFlags.Lookup("test.failfast").Value.Set("true")
	t.Fail()
}

// run is what the program calls, with its tests.
func (r *testRun) run(tests []testing.InternalTest, benchmarks []testing.InternalBenchmark, fuzz []testing.InternalFuzzTarget, examples []testing.InternalExample, testMain func(*testing.M)) {
	guarded := make([]testing.InternalTest, len(tests))
	for i, test := range tests {
		guarded[i] = testing.InternalTest{Name: test.Name, F: vm.GuardTest(vm.Testing, test.F)}
	}
	code := func() int {
		m := testing.MainStart(testDeps{r.files.tested}, guarded, benchmarks, fuzz, examples)
		if testMain != nil {
			testMain(m) // it may call os.Exit, which ends the program here
			return int(reflect.ValueOf(m).Elem().FieldByName("exitCode").Int())
		}
		if err := flag.CommandLine.Parse(os.Args[1:]); err != nil {
			return 2
		}
		return m.Run()
	}()
	r.mu.Lock()
	r.code = code
	r.mu.Unlock()
}

// failure is why the tests failed, or nil. The arguments are what gorun knows of it.
func (r *testRun) failure(failure any, stack string, inGoroutine bool) (any, string, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if err, ok := failure.(error); ok && !inGoroutine && stoppedText(err, false, 0) != "" {
		return failure, stack, inGoroutine
	}
	if r.panic != nil {
		return r.panic, r.stack, false
	}
	if failure == nil && r.code != 0 {
		return fmt.Sprintf("os.Exit(%d)", r.code), "", false
	}
	return failure, stack, inGoroutine
}

// summary is the last line of go test: whether the package passed, and how long it took.
func (r *testRun) summary(failed bool) string {
	result := "ok  "
	if failed {
		result = "FAIL"
	}
	return fmt.Sprintf("%s\t%s\t%.3fs\n", result, r.files.tested, time.Since(r.began).Seconds())
}

// testDeps is what package testing needs from go test.
type testDeps struct{ importPath string }

func (d testDeps) ImportPath() string                        { return d.importPath }
func (testDeps) ModulePath() string                          { return "" }
func (testDeps) MatchString(pat, str string) (bool, error)   { return regexp.MatchString(pat, str) }
func (testDeps) SetPanicOnExit0(bool)                        {}
func (testDeps) StartCPUProfile(io.Writer) error             { return errNoProfile }
func (testDeps) StopCPUProfile()                             {}
func (testDeps) StartTestLog(io.Writer)                      {}
func (testDeps) StopTestLog() error                          { return nil }
func (testDeps) WriteProfileTo(string, io.Writer, int) error { return errNoProfile }
func (testDeps) ResetCoverage()                              {}
func (testDeps) SnapshotCoverage()                           {}
func (testDeps) InitRuntimeCoverage() (string, func(string, string) (string, error), func() float64) {
	return "", nil, nil
}

// A fuzz test runs with the values that it adds itself (f.Add), as without the flag -fuzz.
func (testDeps) CoordinateFuzzing(time.Duration, int64, time.Duration, int64, int, []corpusEntry, []reflect.Type, string, string) error {
	return errNoFuzzing
}
func (testDeps) RunFuzzWorker(func(corpusEntry) error) error              { return errNoFuzzing }
func (testDeps) ReadCorpus(string, []reflect.Type) ([]corpusEntry, error) { return nil, nil }
func (testDeps) CheckCorpus(values []any, types []reflect.Type) error {
	if len(values) != len(types) {
		return fmt.Errorf("wrong number of values in corpus entry: %d, want %d", len(values), len(types))
	}
	for i, value := range values {
		if reflect.TypeOf(value) != types[i] {
			return fmt.Errorf("mismatched types in corpus entry: %T, want %v", value, types[i])
		}
	}
	return nil
}

type corpusEntry = struct {
	Parent     string
	Path       string
	Data       []byte
	Values     []any
	Generation int
	IsSeed     bool
}

var (
	errNoProfile = errors.New("profiles do not work in GoCoder")
	errNoFuzzing = errors.New("the flag -fuzz does not work in GoCoder")
)
