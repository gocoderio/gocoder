package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"debug/macho"
	"encoding/binary"
	"encoding/json"
	"image"
	"image/png"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func write(t *testing.T, dir string, files map[string]string) string {
	t.Helper()
	for name, text := range files {
		name = filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(name, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return dir
}

func moduleZip(t *testing.T, mod, version string, files map[string]string) string {
	t.Helper()
	var b bytes.Buffer
	w := zip.NewWriter(&b)
	for name, text := range files {
		f, err := w.Create(mod + "@" + version + "/" + name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.Write([]byte(text)); err != nil {
			t.Fatal(err)
		}
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	return b.String()
}

// app is a Wails app whose module example.com/Lib is not there yet.
func app(t *testing.T, more map[string]string) planSettings {
	files := map[string]string{
		"app/go.mod":                "module app\n\ngo 1.25.0\n\nrequire (\n\texample.com/Lib v1.2.0\n\tgithub.com/wailsapp/wails/v2 v2.12.0\n)\n",
		"app/main.go":               "package main\n\nimport (\n\t\"embed\"\n\n\t\"app/core\"\n\t\"example.com/Lib/sub\"\n\t\"github.com/wailsapp/wails/v2\"\n)\n\n//go:embed all:frontend/dist\nvar page embed.FS\n\n//go:embed notes\nvar notes embed.FS\n",
		"app/key_darwin.go":         "package main\n\nimport \"C\"\n",
		"app/key_nocgo.go":          "//go:build darwin && !cgo\n\npackage main\n",
		"app/key_windows.go":        "package main\n",
		"app/main_test.go":          "package main\n",
		"app/notes/a.txt":           "a",
		"app/notes/.hidden":         "h",
		"app/core/core.go":          "package core\n\nimport \"fmt\"\n",
		"app/frontend/dist/old.txt": "old",
		"page/index.html":           "<html>",
		"page/assets/_x.js":         "x",
		"bridge/go.mod":             "module github.com/wailsapp/wails/v2\n\ngo 1.25.0\n\nrequire github.com/wailsapp/wails/v3 v3.2.0\n",
	}
	for name, text := range more {
		files[name] = text
	}
	dir := write(t, t.TempDir(), files)
	return planSettings{App: dir + "/app", Bridge: dir + "/bridge", Frontend: "frontend", Page: dir + "/page", Modules: dir + "/modules", Out: dir + "/work",
		Arch: "arm64", Tags: []string{"purego", "production"}, Release: 26, Ready: []string{"embed", "fmt", "github.com/wailsapp/wails/v2"}}
}

const libZip = "modules/example.com_!lib_@v_v1.2.0.zip"

func lib(t *testing.T) string {
	return moduleZip(t, "example.com/Lib", "v1.2.0", map[string]string{
		"go.mod":              "module example.com/Lib\n\ngo 1.21\n",
		"sub/sub.go":          "package sub\n\nimport \"fmt\"\n",
		"sub/sub_arm64.s":     "// asm\n",
		"sub/sub_amd64.s":     "// asm\n",
		"sub/sub_linux.go":    "package sub\n",
		"sub/sub_purego.go":   "//go:build purego\n\npackage sub\n",
		"sub/sub_nopurego.go": "//go:build !purego\n\npackage sub\n",
	})
}

func TestPlan(t *testing.T) {
	s := app(t, nil)
	first, err := plan(s)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(first.Missing, []string{"example.com/Lib@v1.2.0"}) || first.Names[first.Missing[0]] != "example.com/!lib/@v/v1.2.0" || first.Steps != nil {
		t.Fatalf("got %+v", first)
	}
	write(t, filepath.Dir(s.App), map[string]string{libZip: lib(t)})
	made, err := plan(s)
	if err != nil {
		t.Fatal(err)
	}
	if len(made.Missing) > 0 || len(made.Steps) != 3 {
		t.Fatalf("got %+v", made)
	}
	if !slices.Equal(made.NeedsC, []string{"key_darwin.go"}) {
		t.Errorf("needsC is %q", made.NeedsC)
	}
	core, sub, main := made.Steps[0], made.Steps[1], made.Steps[2]
	if core.Path != "app/core" || core.Lang != "go1.25" {
		t.Errorf("got %+v", core)
	}
	if sub.Path != "example.com/Lib/sub" || sub.From != "example.com/Lib@v1.2.0/sub" || sub.Lang != "go1.21" ||
		!slices.Equal(sub.Go, []string{"sub.go", "sub_purego.go"}) || !slices.Equal(sub.Asm, []string{"sub_arm64.s"}) {
		t.Errorf("got %+v", sub)
	}
	if main.Path != "main" || !slices.Equal(main.Go, []string{"key_nocgo.go", "main.go"}) || !slices.Contains(main.Imports, "app/core") {
		t.Errorf("got %+v", main)
	}
	var embed struct{ Patterns map[string][]string }
	data, err := os.ReadFile(main.Embed)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, &embed); err != nil {
		t.Fatal(err)
	}
	page := embed.Patterns["all:frontend/dist"]
	slices.Sort(page)
	if !slices.Equal(page, []string{"frontend/dist/assets/_x.js", "frontend/dist/index.html"}) {
		t.Errorf("the page is %q", page)
	}
	if notes := embed.Patterns["notes"]; !slices.Equal(notes, []string{"notes/a.txt"}) {
		t.Errorf("the notes are %q", notes)
	}

	// The same files give the same keys, and a change only another key to what needs it.
	write(t, s.App, map[string]string{"core/core.go": "package core\n\nimport \"fmt\"\n\nvar x int\n"})
	again, err := plan(s)
	if err != nil {
		t.Fatal(err)
	}
	if again.Steps[0].Key == core.Key || again.Steps[1].Key != sub.Key || again.Steps[2].Key == main.Key {
		t.Error("the keys do not follow the changes")
	}
}

func TestPlanSaysWhatIsWrong(t *testing.T) {
	for _, test := range []struct{ name, file, text, want string }{
		{"old go.mod", "app/go.mod", "module app\n\ngo 1.16\n", "before 1.17"},
		{"new go.mod", "app/go.mod", "module app\n\ngo 1.99\n", "GoCoder has Go 1.26"},
		{"folder", "app/go.mod", "module app\n\ngo 1.25\n\nreplace example.com/Lib => ../lib\n", "cannot do yet"},
		{"not in go.mod", "app/core/core.go", "package core\n\nimport \"example.com/other\"\n", "go mod tidy adds it"},
		{"not of the library", "app/core/core.go", "package core\n\nimport \"nothing/here\"\n", "not in Go's library"},
		{"part of Wails 2", "app/core/core.go", "package core\n\nimport \"github.com/wailsapp/wails/v2/pkg/logger\"\n", "this part of Wails 2"},
		{"in a circle", "app/core/core.go", "package core\n\nimport \"app/core\"\n", "import each other"},
	} {
		s := app(t, map[string]string{test.file: test.text, libZip: lib(t)})
		if _, err := plan(s); err == nil || !strings.Contains(err.Error(), test.want) {
			t.Errorf("%s: got %v, want %q", test.name, err, test.want)
		}
	}
}

// program links a small program for a Mac.
func program(t *testing.T, arch string) string {
	t.Helper()
	dir := write(t, t.TempDir(), map[string]string{"go.mod": "module x\n\ngo 1.25\n", "main.go": "package main\n\nfunc main() { println(1) }\n"})
	cmd := exec.Command("go", "build", "-ldflags=-s -w", "-o", "out", ".")
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "GOOS=darwin", "GOARCH="+arch, "CGO_ENABLED=0", "GOFLAGS=")
	if text, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, text)
	}
	return dir + "/out"
}

func TestSign(t *testing.T) {
	for _, arch := range []string{"arm64", "amd64"} { // the linker signs only the first
		data, err := os.ReadFile(program(t, arch))
		if err != nil {
			t.Fatal(err)
		}
		signed, err := signProgram(data, "com.example.x", []byte("info"), []byte("resources"))
		if err != nil {
			t.Fatal(arch, err)
		}
		checkSignature(t, signed, []byte("info"), []byte("resources"))
		again, err := signProgram(signed, "com.example.x", []byte("info"), []byte("resources"))
		if err != nil || !bytes.Equal(again, signed) {
			t.Errorf("%s: signed again it is another program (%v)", arch, err)
		}
	}
	if _, err := signProgram([]byte("not a program"), "x", nil, nil); err == nil {
		t.Error("it signs what is not a program")
	}
}

// checkSignature reads the signature as a Mac does: the hash of each page has to be right.
func checkSignature(t *testing.T, program, info, resources []byte) {
	t.Helper()
	f, err := macho.NewFile(bytes.NewReader(program))
	if err != nil {
		t.Fatal(err)
	}
	var at, size int
	for _, l := range f.Loads {
		if raw := l.Raw(); binary.LittleEndian.Uint32(raw) == commandSignature {
			at, size = int(binary.LittleEndian.Uint32(raw[8:])), int(binary.LittleEndian.Uint32(raw[12:]))
		}
	}
	if s := f.Segment("__LINKEDIT"); at == 0 || at+size != len(program) || s.Offset+s.Filesz != uint64(len(program)) || s.Memsz < s.Filesz {
		t.Fatalf("the signature is at %d, with %d bytes, in a program of %d", at, size, len(program))
	}
	b := binary.BigEndian
	all := program[at:]
	if b.Uint32(all) != magicSignature || int(b.Uint32(all[4:])) != size {
		t.Fatal("it does not start as a signature")
	}
	d := all[b.Uint32(all[16:]):]
	if b.Uint32(d) != magicDirectory || int(b.Uint32(d[32:])) != at {
		t.Fatal("it has no code directory for all of the program")
	}
	hashes := int(b.Uint32(d[16:]))
	for i, want := range [][]byte{info, be(magicRequirements, 12, 0), resources} {
		sum := sha256.Sum256(want)
		if !bytes.Equal(d[hashes-(i+1)*32:hashes-i*32], sum[:]) {
			t.Errorf("the hash of special slot %d is wrong", i+1)
		}
	}
	pages := int(b.Uint32(d[28:]))
	if pages != (at+pageSize-1)/pageSize {
		t.Fatalf("it has %d pages", pages)
	}
	for i := range pages {
		sum := sha256.Sum256(program[i*pageSize : min((i+1)*pageSize, at)])
		if !bytes.Equal(d[hashes+i*32:hashes+(i+1)*32], sum[:]) {
			t.Fatalf("the hash of page %d is wrong", i)
		}
	}
}

func TestPack(t *testing.T) {
	var icon bytes.Buffer
	if err := png.Encode(&icon, image.NewRGBA(image.Rect(0, 0, 300, 300))); err != nil {
		t.Fatal(err)
	}
	dir := write(t, t.TempDir(), map[string]string{
		"wails.json":              `{"name":"my-app","outputfilename":"my app","info":{"productName":"Doug's App & more","productVersion":"1.4.0"}}`,
		"build/appicon.png":       icon.String(),
		"build/darwin/Info.plist": "<key>CFBundleIdentifier</key>\n        <string>com.example.app</string>",
	})
	got, err := pack(packSettings{App: dir, Program: program(t, "arm64"), Time: 1798077600, Zip: dir + "/out.zip"})
	if err != nil {
		t.Fatal(err)
	}
	if got.Name != "Dougs App & more" || got.Identifier != "com.example.app.gocoder" || got.Version != "1.4.0" || !got.Icon {
		t.Errorf("got %+v", got)
	}
	r, err := zip.OpenReader(dir + "/out.zip")
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	files := map[string][]byte{}
	for _, f := range r.File {
		name, ok := strings.CutPrefix(f.Name, "Dougs App & more.app/Contents/")
		if !ok {
			t.Errorf("%s is not in the app", f.Name)
		}
		if program := name == "MacOS/my-app"; program != (f.Mode() == 0o755) {
			t.Errorf("%s has mode %v", name, f.Mode())
		}
		files[name], err = readZip(f)
		if err != nil {
			t.Fatal(err)
		}
	}
	checkSignature(t, files["MacOS/my-app"], files["Info.plist"], files["_CodeSignature/CodeResources"])
	if !bytes.Contains(files["Info.plist"], []byte("<string>Doug's App &amp; more</string>")) {
		t.Errorf("Info.plist is %s", files["Info.plist"])
	}
	if data := files["Resources/iconfile.icns"]; len(data) < 8 || string(data[:4]) != "icns" || int(binary.BigEndian.Uint32(data[4:])) != len(data) {
		t.Error("the icon is not an .icns file")
	}

	// An app that says nothing of itself.
	got, err = pack(packSettings{App: t.TempDir(), Name: "aw", Program: program(t, "arm64"), Zip: dir + "/two.zip"})
	if err != nil || got.Name != "aw" || got.Identifier != "com.wails.aw.gocoder" || got.Version != "1.0.0" || got.Icon {
		t.Errorf("got %+v, %v", got, err)
	}
}
