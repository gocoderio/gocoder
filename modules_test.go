//go:build !wasm

package main

import (
	"archive/zip"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"
	"time"
)

// fakeProxy serves modules as proxy.golang.org does. The keys are module@version, the last
// version of a module being the latest, and the values its files. It returns the paths it was asked for.
func fakeProxy(t *testing.T, latest map[string]string, modules map[string]map[string]string) *[]string {
	var asked []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/")
		asked = append(asked, name)
		if mod, ok := strings.CutSuffix(name, "/@latest"); ok && latest[mod] != "" {
			w.Write([]byte(`{"Version":"` + latest[mod] + `"}`))
			return
		}
		mod := strings.Replace(strings.TrimSuffix(name, ".zip"), "/@v/", "@", 1)
		files, ok := modules[mod]
		if !ok {
			http.NotFound(w, r)
			return
		}
		archive := zip.NewWriter(w)
		for name, text := range files {
			file, _ := archive.Create(mod + "/" + name)
			file.Write([]byte(text))
		}
		archive.Close()
	}))
	old := moduleProxy
	moduleProxy = server.URL + "/"
	t.Cleanup(func() {
		server.Close()
		moduleProxy = old
		os.RemoveAll("home/src/example.com")
		os.RemoveAll("home/src/fetchtest")
		os.Remove(modulesFile)
	})
	return &asked
}

func writeFiles(t *testing.T, files map[string]string) {
	t.Helper()
	for name, text := range files {
		if err := dfs.WriteFile("home/src/"+name, []byte(text), 0o666); err != nil {
			t.Fatal(err)
		}
	}
}

func version(pkg, v string) string {
	return "package " + pkg + "\n\nconst Version = \"" + v + "\"\n"
}

func TestOriginalFile(t *testing.T) {
	fakeProxy(t, nil, map[string]map[string]string{
		"example.com/a@v1.0.0":       {"main.go": "first", "sub/x.go": "x"},
		"example.com/a/inner@v0.2.0": {"i.go": "inner"},
	})
	noteModule("example.com/a", "v1.0.0")
	noteModule("example.com/a/inner", "v0.2.0")
	noteModule("example.com/gone", "v1.0.0")
	writeFiles(t, map[string]string{"example.com/a/main.go": "changed"})
	for name, want := range map[string]string{
		"/home/src/example.com/a/main.go":     "first",
		"home/src/example.com/a/sub/x.go":     "x",
		"home/src/example.com/a/inner/i.go":   "inner",
		"home/src/example.com/a/added.go":     "",
		"home/src/example.com/gone/main.go":   "",
		"home/src/example.com/ab/main.go":     "",
		"home/src/examples/uuid/main.go":      "",
		"home/src/example.com/a/../../x/a.go": "",
		"main.go":                             "",
	} {
		data, err := originalFile(context.Background(), name)
		if string(data) != want || (err == nil) != (want != "") {
			t.Errorf("%s: got %q, %v, want %q", name, data, err, want)
		}
	}
	if data, _ := dfs.ReadFile("home/src/example.com/a/main.go"); string(data) != "changed" {
		t.Error("the user's file was changed")
	}
}

func TestLocalReplacementIsolation(t *testing.T) {
	writeFiles(t, map[string]string{
		"isolated/go.mod": "module example.com/app\nrequire example.com/lib v1.0.0\nreplace example.com/lib => ./dep\n",
		"isolated/dep/go.mod": "module example.com/lib\n",
		"isolated/dep/only_test.go": "package lib\n",
		"example.com/lib/cached.go": "package lib\nconst Value = 99\n",
		"isolated/main.go": "package main\nimport \"example.com/lib\"\nfunc main() { println(lib.Value) }\n",
		"isolated/main_test.go": "package main\nimport \"testing\"\nfunc TestMainRun(t *testing.T) { main() }\n",
	})
	check := func(reason string) {
		t.Helper()
		for _, action := range []string{"run", "test"} {
			out, errs := gorun("home/src/isolated", action, nil, runTimeout)
			if !strings.Contains(errs, reason) { t.Fatalf("%s: %q %q", action, out, errs) }
		}
	}
	check("no buildable Go sources")
	link := rooted("home/src/isolated/dep/link.go")
	if err := os.Symlink("../../example.com/lib/cached.go", link); err == nil {
		defer os.Remove(link)
		check("invalid source")
	}
}

func TestLocalReplacement(t *testing.T) {
	for _, target := range []string{"../other", "./missing", "/outside"} {
		local := localImports{root: "home/src/localcheck", paths: map[string]string{"example.com/lib": target}}
		if _, err := local.resolve("example.com/lib/sub"); err == nil { t.Fatal(target) }
	}
	writeFiles(t, map[string]string{
		"localcheck/go.mod": "module example.com/app\nrequire example.com/lib v1.0.0\nreplace (\nexample.com/lib v1.0.0 => ./dep\nexample.com/lib => ./missing\n)\n",
		"localcheck/dep/go.mod": "module example.com/lib\n",
		"localcheck/dep/sub/value.go": "package sub\nconst Value = 42\n",
		"localcheck/main.go": "package main\nimport \"example.com/lib/sub\"\nfunc main() { println(sub.Value) }\n",
		"localcheck/main_test.go": "package main\nimport (\"testing\"; \"example.com/lib/sub\")\nfunc TestLocal(t *testing.T) { if sub.Value != 42 { t.Fatal(sub.Value) } }\n",
	})
	for _, action := range []string{"run", "test"} {
		out, errs := gorun("home/src/localcheck", action, nil, runTimeout)
		if action == "run" && errs != "42\n" || action == "test" && !strings.Contains(out, "PASS") { t.Fatalf("%s: %q %q", action, out, errs) }
		if _, err := dfs.Stat("home/src/localcheck/vendor"); err == nil { t.Fatal("left vendor behind") }
	}
}

func TestFetchImports(t *testing.T) {
	asked := fakeProxy(t, map[string]string{
		"example.com/a":          "v1.0.0",
		"example.com/b":          "v1.3.0",
		"example.com/repo":       "v1.0.0",
		"example.com/repo/inner": "v0.2.0",
		"example.com/major":      "v1.9.0",
		"example.com/major/v2":   "v2.0.1",
	}, map[string]map[string]string{
		"example.com/a@v1.0.0": {
			"go.mod":          "module example.com/a\n\nrequire example.com/b v1.2.0\n",
			"a.go":            "package a\n\nimport \"example.com/b\"\n\nconst B = b.Version\n",
			"a_test.go":       "package a\n\nimport _ \"example.com/nosuchmodule\"\n",
			"a_plan9.go":      "package a\n\nimport _ \"example.com/nosuchmodule\"\n",
			"testdata/big.go": "package big\n",
		},
		"example.com/b@v1.1.0":          {"b.go": version("b", "1.1.0"), "old.go": "package b\n"},
		"example.com/b@v1.2.0":          {"b.go": version("b", "1.2.0")},
		"example.com/b@v1.3.0":          {"b.go": version("b", "1.3.0")},
		"example.com/repo@v1.0.0":       {"repo.go": version("repo", "1.0.0")},
		"example.com/repo/inner@v0.2.0": {"pkg/pkg.go": version("pkg", "inner 0.2.0")},
		"example.com/major/v2@v2.0.1":   {"sub/sub.go": version("sub", "2.0.1")},
	})
	run := func(files map[string]string) (string, string) {
		t.Helper()
		writeFiles(t, files)
		return gorun("home/src/fetchtest/prog", "run", nil, runTimeout)
	}
	prog := func(pkg, expr string) string {
		return "package main\n\nimport \"" + pkg + "\"\n\nfunc main() { println(" + expr + ") }\n"
	}
	check := func(name string, files map[string]string, want string) {
		t.Helper()
		if out, errs := run(files); out != "" || errs != want {
			t.Errorf("%s: got %q, %q, want %q", name, out, errs, want)
		}
	}

	check("the version that the package asks for", map[string]string{"fetchtest/prog/main.go": prog("example.com/a", "a.B")}, "1.2.0\n")
	for _, name := range []string{"a_test.go", "testdata/big.go"} {
		if _, err := dfs.Stat("home/src/example.com/a/" + name); err == nil {
			t.Errorf("%s was unpacked", name)
		}
	}

	*asked = nil
	writeFiles(t, map[string]string{"example.com/b/b.go": version("b", "changed")})
	check("nothing to download", nil, "changed\n")
	if len(*asked) > 0 {
		t.Errorf("the second run asked for %v", *asked)
	}

	check("an older version in go.mod", map[string]string{
		"fetchtest/prog/main.go": prog("example.com/b", "b.Version"),
		"fetchtest/prog/go.mod":  "module prog\n\nrequire example.com/b v1.1.0\n",
	}, "1.1.0\n")
	check("a newer version in go.mod", map[string]string{
		"fetchtest/prog/go.mod": "module prog\n\nrequire example.com/b v1.3.0\n",
	}, "1.3.0\n")
	if _, err := dfs.Stat("home/src/example.com/b/old.go"); err == nil {
		t.Error("a file of the older version is still there")
	}
	os.Remove("home/src/fetchtest/prog/go.mod")

	check("a module inside a repository", map[string]string{
		"fetchtest/prog/main.go": prog("example.com/repo/inner/pkg", "pkg.Version")}, "inner 0.2.0\n")
	check("a major version", map[string]string{
		"fetchtest/prog/main.go": prog("example.com/major/v2/sub", "sub.Version")}, "2.0.1\n")

	check("no such module", map[string]string{"fetchtest/prog/main.go": prog("example.com/nosuchmodule", "1")},
		"Program compile error=[home/src/fetchtest/prog/main.go:3:8: example.com/nosuchmodule: no public Go module has this package. Check its name.]")
	check("a package that needs one that is not there", map[string]string{
		"example.com/c/c.go":     "package c\n\nimport _ \"example.com/nosuchmodule\"\n",
		"fetchtest/prog/main.go": prog("example.com/c", "1"),
	}, "Program compile error=[home/src/fetchtest/prog/main.go:3:8: example.com/nosuchmodule (needed by example.com/c): no public Go module has this package. Check its name.]")
}

// TestFetchImportsStop checks that a download can be stopped, and that it does not count as
// running time.
func TestFetchImportsStop(t *testing.T) {
	fakeProxy(t, nil, nil)
	release := make(chan struct{})
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	defer slow.Close()
	defer close(release)
	moduleProxy = slow.URL + "/"
	writeFiles(t, map[string]string{"fetchtest/prog/main.go": "package main\n\nimport _ \"example.com/slow\"\n\nfunc main() {}\n"})
	done := make(chan string)
	go func() {
		_, errs := gorun("home/src/fetchtest/prog", "run", nil, 50*time.Millisecond)
		done <- errs
	}()
	select {
	case errs := <-done:
		t.Fatalf("ended during the download: %q", errs)
	case <-time.After(300 * time.Millisecond):
	}
	if !stopRun() {
		t.Error("stopRun found nothing to stop")
	}
	if errs := <-done; errs != "Program runtime error=[stopped]" {
		t.Errorf("got %q", errs)
	}
}

// TestUnzipNotesModule checks that a downloaded module gets into modulesFile, and that the
// built-in examples do not, although one of their folders has a version in its name.
func TestUnzipNotesModule(t *testing.T) {
	fakeProxy(t, nil, map[string]map[string]string{"example.com/a@v1.0.0": {"a.go": version("a", "1.0.0")}})
	os.Remove(modulesFile)
	if err := unzip(srcZip, "home", false); err != nil {
		t.Fatal(err)
	}
	if got := readModulesFile(); len(got) > 0 {
		t.Errorf("the built-in examples were noted: %v", got)
	}
	goGetter(moduleProxy+"example.com/a/@v/v1.0.0.zip", "home/src", true)
	if got, want := readModulesFile(), map[string]string{"example.com/a": "v1.0.0"}; !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
}

func TestModulePaths(t *testing.T) {
	tests := []struct {
		pkg   string
		known map[string]string
		want  []string
	}{
		{"github.com/google/uuid", nil, []string{"github.com/google/uuid"}},
		{"github.com/go-chi/chi/v5/middleware", nil, []string{
			"github.com/go-chi/chi/v5", "github.com/go-chi/chi", "github.com/go-chi/chi/v5/middleware"}},
		{"gopkg.in/yaml.v3", nil, []string{"gopkg.in/yaml.v3", "gopkg.in"}},
		{"github.com/a/b/c/d", map[string]string{"github.com/a/b/c": "v1.0.0"}, []string{
			"github.com/a/b/c", "github.com/a/b", "github.com/a/b/c/d"}},
	}
	for _, tt := range tests {
		if got := modulePaths(tt.pkg, tt.known); !reflect.DeepEqual(got, tt.want) {
			t.Errorf("modulePaths(%q) = %q, want %q", tt.pkg, got, tt.want)
		}
	}
}

// A program that a script runs must not replace a module that the user has changed.
func TestKeepChangedModule(t *testing.T) {
	modules := map[string]map[string]string{
		"example.com/b@v1.1.0":       {"b.go": version("b", "1.1.0")},
		"example.com/b@v1.2.0":       {"b.go": version("b", "1.2.0")},
		"example.com/b/inner@v0.1.0": {"i.go": "package inner\n"},
	}
	fakeProxy(t, nil, modules)
	run := func(v, own string) string {
		t.Helper()
		writeFiles(t, map[string]string{
			"fetchtest/prog/go.mod":  "module fetchtest/prog\n\nrequire example.com/b " + v + "\n",
			"fetchtest/prog/main.go": "package main\n\nimport \"example.com/b\"\n\nfunc main() { print(b.Version) }\n",
		})
		_, errs := gorunInput("home/src/fetchtest/prog", "run", nil, runTimeout, "", own)
		return errs
	}
	const own = "home/src/fetchtest"
	if got := run("v1.1.0", own); got != "1.1.0" {
		t.Fatalf("first version: %q", got)
	}
	// Another module in its folder is not a change.
	noteModule("example.com/b/inner", "v0.1.0")
	writeFiles(t, map[string]string{"example.com/b/inner/i.go": "package inner\n"})
	if got := run("v1.2.0", own); got != "1.2.0" {
		t.Errorf("a module without changes: %q", got)
	}
	for name, files := range map[string]map[string]string{
		"changed": {"example.com/b/b.go": "package b\n\nconst Version = \"mine\"\n"},
		"added":   {"example.com/b/b.go": version("b", "1.2.0"), "example.com/b/notes.txt": "mine"},
	} {
		writeFiles(t, files)
		if got := run("v1.1.0", own); !strings.Contains(got, "which the user has changed. Use example.com/b v1.2.0 in go.mod") {
			t.Errorf("%s: %q", name, got)
		}
		for file, want := range files {
			if data, _ := dfs.ReadFile("home/src/" + file); string(data) != want {
				t.Errorf("%s: %s is now %q", name, file, data)
			}
		}
	}
	if got := run("v1.1.0", ""); got != "1.1.0" {
		t.Errorf("the user's own run: %q", got)
	}
}

// While a program that a script runs is loaded and runs, and only then, its writes are limited.
func TestLimitWrites(t *testing.T) {
	var calls []string
	old := limitWrites
	limitWrites = func(own string) { calls = append(calls, own) }
	defer func() { limitWrites = old }()
	defer os.RemoveAll("home/src/fetchtest")
	writeFiles(t, map[string]string{"fetchtest/prog/main.go": "package main\n\nfunc main() { panic(1) }\n"})
	gorun("home/src/fetchtest/prog", "run", nil, runTimeout)
	if len(calls) != 0 {
		t.Errorf("the user's own run: %q", calls)
	}
	gorunInput("home/src/fetchtest/prog", "run", nil, runTimeout, "", "home/src/fetchtest")
	writeFiles(t, map[string]string{"fetchtest/prog/main.go": "package main\n\nfunc main() { x }\n"})
	gorunInput("home/src/fetchtest/prog", "run", nil, runTimeout, "", "home/src/fetchtest")
	if want := []string{"home/src/fetchtest", "", "home/src/fetchtest", ""}; !reflect.DeepEqual(calls, want) {
		t.Errorf("got %q, want %q", calls, want)
	}
}
