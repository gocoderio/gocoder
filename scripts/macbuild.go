//go:build ignore

// Makes ./site/mac, with which GoCoder makes apps for Macs with an Apple chip in the browser
// (web/app/wasm/macbuild.js):
//
//	build.json        which compiled packages are in which file, and what the tools need to be told
//	core-N.gz         the compiled packages of Wails for the Mac (mac/wails), and those of Go that it uses
//	rest.gz           the other packages of Go's library, which the browser gets when an app uses one of them
//
// asm.gz and mac.gz, Go's assembler and the command in mac/, are made by scripts/build.sh, which runs this. The
// compiler and the linker are those in site/self. The argument is the go command.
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
	"strings"
	"sync"
)

const (
	out       = "site/mac/"
	coreParts = 2 // Cloudflare Pages takes files of at most 25 MB
	tags      = "purego,production"
)

type part struct {
	File     string            `json:"file"`
	Hash     string            `json:"hash"`
	Bytes    int               `json:"bytes"`
	Rest     bool              `json:"rest,omitempty"`
	Packages map[string][2]int `json:"packages"` // where each is in the file: offset and length
	data     bytes.Buffer
}

func main() {
	goCommand := os.Args[1]
	run := func(dir string, forMac bool, args ...string) string {
		cmd := exec.Command(goCommand, args...)
		cmd.Dir = dir
		cmd.Stderr = os.Stderr
		if forMac {
			cmd.Env = append(os.Environ(), "GOOS=darwin", "GOARCH=arm64", "CGO_ENABLED=0", "GOFLAGS=-mod=readonly")
		}
		text, err := cmd.Output()
		if err != nil {
			log.Fatalf("macbuild: go %s: %v", args[0], err)
		}
		return strings.TrimSpace(string(text))
	}
	const wails = "mac/wails"
	var wait sync.WaitGroup
	format := "{{if .Export}}{{.ImportPath}}\t{{.Export}}{{end}}"
	core := lines(run(wails, true, "list", "-export", "-trimpath", "-deps", "-tags", tags, "-f", format, "./..."))
	all := lines(run(wails, true, "list", "-export", "-trimpath", "-f", format, "std"))
	var parts []*part
	for i := range coreParts {
		parts = append(parts, &part{File: fmt.Sprintf("core-%d.gz", i+1), Packages: map[string][2]int{}})
	}
	rest := &part{File: "rest.gz", Rest: true, Packages: map[string][2]int{}}
	seen := map[string]bool{}
	for _, line := range core {
		least := parts[0]
		for _, p := range parts {
			if p.data.Len() < least.data.Len() {
				least = p
			}
		}
		add(least, line, seen)
	}
	for _, line := range all {
		add(rest, line, seen)
	}
	parts = append(parts, rest)
	for _, p := range parts {
		wait.Go(func() {
			var packed bytes.Buffer
			w, err := gzip.NewWriterLevel(&packed, 7)
			check(err)
			_, err = w.Write(p.data.Bytes())
			check(err)
			check(w.Close())
			p.Bytes, p.Hash = packed.Len(), hash(packed.Bytes())
			if p.Bytes > 25<<20 {
				log.Fatalf("macbuild: %s has %d bytes, and Cloudflare Pages takes at most 25 MB", p.File, p.Bytes)
			}
			check(os.WriteFile(out+p.File, packed.Bytes(), 0o644))
		})
	}
	wait.Wait()

	// What assembly files include.
	include := map[string]string{}
	names, err := filepath.Glob(filepath.Join(run("", false, "env", "GOROOT"), "pkg/include/*.h"))
	check(err)
	for _, name := range names {
		data, err := os.ReadFile(name)
		check(err)
		include[filepath.Base(name)] = string(data)
	}
	if include["textflag.h"] == "" {
		log.Fatal("macbuild: Go has no pkg/include/textflag.h")
	}
	bridge, err := os.ReadFile(wails + "/go.mod")
	check(err)
	tools := map[string]any{}
	for name, file := range map[string]string{"compile": "self/compile.gz", "link": "self/link.gz", "asm": "mac/asm.gz", "mac": "mac/mac.gz"} {
		data, err := os.ReadFile("site/" + file)
		check(err)
		tools[name] = map[string]any{"file": file, "hash": hash(data), "bytes": len(data)}
	}
	release := lines(run(wails, true, "list", "-f", `{{range context.ReleaseTags}}{{.}}{{"\n"}}{{end}}`, "errors"))
	data, err := json.Marshal(map[string]any{
		"goVersion": run("", false, "env", "GOVERSION"),
		"release":   len(release),
		"toolTags":  lines(run(wails, true, "list", "-f", `{{range context.ToolTags}}{{.}}{{"\n"}}{{end}}`, "errors")),
		"tags":      strings.Split(tags, ","),
		"bridge":    string(bridge),
		"wails":     run(wails, false, "list", "-m", "-f", "{{.Version}}", "github.com/wailsapp/wails/v3"),
		"include":   include,
		"tools":     tools,
		"parts":     parts,
	})
	check(err)
	check(os.WriteFile(out+"build.json", data, 0o644))
}

func lines(text string) []string { return strings.Split(strings.TrimSpace(text), "\n") }

func add(p *part, line string, seen map[string]bool) {
	path, file, ok := strings.Cut(line, "\t")
	if !ok || seen[path] {
		return
	}
	seen[path] = true
	data, err := os.ReadFile(file)
	check(err)
	p.Packages[path] = [2]int{p.data.Len(), len(data)}
	p.data.Write(data)
}

func hash(data []byte) string {
	return fmt.Sprintf("%x", sha256.Sum256(data))[:12]
}

func check(err error) {
	if err != nil {
		log.Fatal("macbuild: ", err)
	}
}
