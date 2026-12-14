//go:build ignore

// Makes ./site/self, with which GoCoder builds itself in the browser (web/app/js/self.js):
//
//	source.json       GoCoder's own source, by the names that the files have here
//	build.json        what the compiler and the linker need to be told
//	packages-N.gz     the compiled packages that GoCoder uses, one after the other
//	src.zip           the example sources that are embedded in GoCoder
//
// compile.gz and link.gz, Go's compiler and linker, are made by scripts/build.sh. It runs this
// after it has compiled GoCoder, with the same environment. The arguments are the go command and
// the flags that GoCoder was compiled with.
package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
)

const out = "site/self/"

// The files of the page that are GoCoder's own, and not a library's.
var pageFiles = []string{"web/llms.txt", "web/app/index.html", "web/app/css/*.css", "web/app/js/*.js",
	"web/app/js/wasmin/cc.js", "web/app/js/wasmin/playground.js", "web/app/wasm/*.js", "scripts/check-projects.js",
	"*_test.go"} // the tests too, which gocoder.self.goTest runs in the browser

var libraries = regexp.MustCompile(`/(confetti\.browser\.min|d3\.v4|dagre-d3|graphlib-dot|jquery\.min|lz-string\.min|mermaid\.min|pako_inflate)\.js$`)

const parts = 4 // Cloudflare Pages takes files of at most 25 MB

type part struct {
	File     string            `json:"file"`
	Hash     string            `json:"hash"`
	Bytes    int               `json:"bytes"`
	Packages map[string][2]int `json:"packages"` // where each is in the file: offset and length
	data     bytes.Buffer
}

func main() {
	goCommand, flags := os.Args[1], os.Args[2:]
	run := func(args ...string) string {
		cmd := exec.Command(goCommand, args...)
		cmd.Stderr = os.Stderr
		text, err := cmd.Output()
		if err != nil {
			log.Fatalf("selfbuild: go %s: %v", args[0], err)
		}
		return string(text)
	}
	list := func(args ...string) []string {
		args = append(append([]string{"list"}, flags...), args...)
		return strings.Split(strings.TrimSpace(run(args...)), "\n")
	}

	source := map[string]string{}
	goFiles := list("-f", `{{join .GoFiles "\n"}}`, ".")
	for _, name := range goFiles {
		source[name] = string(read(name))
	}
	for _, pattern := range pageFiles {
		names, err := filepath.Glob(pattern)
		check(err)
		if len(names) == 0 {
			log.Fatal("selfbuild: there is no ", pattern)
		}
		for _, name := range names {
			if !libraries.MatchString(filepath.ToSlash(name)) {
				source[filepath.ToSlash(name)] = string(read(name))
			}
		}
	}
	writeJSON("source.json", source)

	// The largest first, each in the part that has least, so that the parts get about the same size.
	type pkg struct {
		path string
		data []byte
	}
	var pkgs []pkg
	for _, line := range list("-export", "-deps", "-f", "{{if and .Export .DepOnly}}{{.ImportPath}}\t{{.Export}}{{end}}", ".") {
		if path, file, ok := strings.Cut(line, "\t"); ok {
			pkgs = append(pkgs, pkg{path, read(file)})
		}
	}
	slices.SortStableFunc(pkgs, func(a, b pkg) int { return len(b.data) - len(a.data) })
	all := make([]*part, parts)
	for i := range all {
		all[i] = &part{File: fmt.Sprintf("packages-%d.gz", i+1), Packages: map[string][2]int{}}
	}
	for _, p := range pkgs {
		least := slices.MinFunc(all, func(a, b *part) int { return a.data.Len() - b.data.Len() })
		least.Packages[p.path] = [2]int{least.data.Len(), len(p.data)}
		least.data.Write(p.data)
	}
	var wait sync.WaitGroup
	for _, p := range all {
		wait.Go(func() {
			var packed bytes.Buffer
			w, err := gzip.NewWriterLevel(&packed, 7)
			check(err)
			_, err = w.Write(p.data.Bytes())
			check(err)
			check(w.Close())
			p.Bytes, p.Hash = packed.Len(), hash(packed.Bytes())
			check(os.WriteFile(out+p.File, packed.Bytes(), 0o644))
		})
	}
	wait.Wait()

	// What the go command tells the linker about the modules, for debug.ReadBuildInfo.
	steps, err := exec.Command(goCommand, append(append([]string{"build", "-a", "-n"}, flags...), ".")...).CombinedOutput()
	check(err)
	modinfo := regexp.MustCompile(`(?m)^modinfo (.*)$`).FindSubmatch(steps)
	if modinfo == nil {
		log.Fatal("selfbuild: go build does not say the modinfo")
	}

	zip := read("src.zip")
	check(os.WriteFile(out+"src.zip", zip, 0o644))
	tools := map[string]any{}
	for _, name := range []string{"compile", "link"} {
		data := read(out + name + ".gz")
		tools[name] = map[string]any{"file": name + ".gz", "hash": hash(data), "bytes": len(data)}
	}
	version := list("-f", "{{context.ReleaseTags}}", ".")[0] // [go1.1 ... go1.26]
	writeJSON("build.json", map[string]any{
		"module":    list("-f", "{{.Module.Path}}", ".")[0],
		"lang":      strings.TrimSuffix(version[strings.LastIndex(version, " ")+1:], "]"),
		"goVersion": strings.TrimSpace(run("env", "GOVERSION")),
		"modinfo":   string(modinfo[1]),
		"goFiles":   goFiles,
		"files":     pageFiles, // with libraries, for gocoder.self.sync to know which new files to take
		"libraries": libraries.String(),
		"zip":       map[string]any{"file": "src.zip", "hash": hash(zip), "bytes": len(zip)},
		"tools":     tools,
		"parts":     all,
	})
}

func read(name string) []byte {
	data, err := os.ReadFile(name)
	check(err)
	return data
}

func writeJSON(name string, value any) {
	data, err := json.Marshal(value)
	check(err)
	check(os.WriteFile(out+name, data, 0o644))
}

func hash(data []byte) string {
	return fmt.Sprintf("%x", sha256.Sum256(data))[:12]
}

func check(err error) {
	if err != nil {
		log.Fatal("selfbuild: ", err)
	}
}
