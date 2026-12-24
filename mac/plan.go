package main

import (
	"archive/zip"
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"go/build"
	"io"
	"io/fs"
	"os"
	"path"
	"slices"
	"strconv"
	"strings"
	"time"

	"golang.org/x/mod/modfile"
	"golang.org/x/mod/module"
	"golang.org/x/mod/semver"
)

const wailsV2 = "github.com/wailsapp/wails/v2"

type planSettings struct {
	App      string   `json:"app"`      // the folder with the app
	Bridge   string   `json:"bridge"`   // the folder of mac/wails, which stands for Wails 2
	Frontend string   `json:"frontend"` // the folder of the app's page, in App
	Page     string   `json:"page"`     // the folder with the page as it was built
	Modules  string   `json:"modules"`  // the folder with the zips of modules: see zipName
	Out      string   `json:"out"`      // the folder for the files of the packages
	Arch     string   `json:"arch"`
	Tags     []string `json:"tags"`
	Tool     string   `json:"tool"` // which compiler it is, for the keys
	ToolTags []string `json:"toolTags"`
	Release  int      `json:"release"` // 26 for Go 1.26
	Ready    []string `json:"ready"`   // the packages that come compiled, with their import paths
}

// A step is a package to compile, after those that it imports.
type step struct {
	Path     string   `json:"path"`
	Key      string   `json:"key"` // the same key is the same result
	Dir      string   `json:"dir"`
	From     string   `json:"from"` // what the dir is called in the program
	Lang     string   `json:"lang"`
	Go       []string `json:"go"`
	Asm      []string `json:"asm,omitempty"`
	Embed    string   `json:"embed,omitempty"` // the file with the embed settings
	Imports  []string `json:"imports"`
	Warnings []string `json:"warnings,omitempty"`
}

type planAnswer struct {
	Missing []string          `json:"missing,omitempty"` // modules to get: path@version
	Names   map[string]string `json:"names,omitempty"`   // where to get and put each, without .zip
	Steps   []*step           `json:"steps,omitempty"`
	NeedsC  []string          `json:"needsC,omitempty"` // files of the app that have C, and are left out
}

type planner struct {
	planSettings
	ready    map[string]bool
	versions map[string]string // module -> version
	replaced map[string]module.Version
	paths    []string // the modules, the longest first
	appMod   *modfile.File
	archives map[string]*archive
	missing  map[string]bool
	steps    map[string]*step
	doing    map[string]bool
	order    []*step
	needsC   []string
}

func plan(s planSettings) (*planAnswer, error) {
	p := &planner{planSettings: s, ready: map[string]bool{}, versions: map[string]string{}, replaced: map[string]module.Version{},
		archives: map[string]*archive{}, missing: map[string]bool{}, steps: map[string]*step{}, doing: map[string]bool{}}
	for _, name := range s.Ready {
		p.ready[name] = true
	}
	if err := p.readModules(); err != nil {
		return nil, err
	}
	if _, err := p.add(p.appMod.Module.Mod.Path, nil); err != nil {
		return nil, err
	}
	answer := &planAnswer{Names: map[string]string{}, NeedsC: p.needsC}
	for name := range p.missing {
		mod, version, _ := strings.Cut(name, "@")
		file, err := zipName(mod, version)
		if err != nil {
			return nil, err
		}
		answer.Missing = append(answer.Missing, name)
		answer.Names[name] = file
	}
	slices.Sort(answer.Missing)
	if len(answer.Missing) == 0 {
		answer.Steps = p.order
	}
	return answer, nil
}

// readModules finds the version of each module: that of the app's go.mod, or of the bridge's when it is newer. A
// go.mod for Go 1.17 or later names all modules that the program needs, so there is nothing more to look up.
func (p *planner) readModules() error {
	data, err := os.ReadFile(p.App + "/go.mod")
	if err != nil {
		return errors.New("the app has no go.mod")
	}
	p.appMod, err = modfile.Parse("go.mod", data, nil)
	if err != nil {
		return err
	}
	if p.appMod.Module == nil {
		return errors.New("go.mod does not name the module")
	}
	if p.appMod.Go == nil || semver.Compare("v"+p.appMod.Go.Version, "v1.17") < 0 {
		return errors.New("go.mod is for a Go before 1.17, and does not name all modules: change its go line, and run go mod tidy")
	}
	if p.langNumber(p.appMod) > p.Release {
		return fmt.Errorf("go.mod asks for Go %s, and GoCoder has Go 1.%d", p.appMod.Go.Version, p.Release)
	}
	data, err = os.ReadFile(p.Bridge + "/go.mod")
	if err != nil {
		return err
	}
	bridge, err := modfile.Parse("go.mod", data, nil)
	if err != nil {
		return err
	}
	for _, r := range p.appMod.Replace {
		if r.Old.Path == wailsV2 {
			continue
		}
		if r.New.Version == "" {
			return fmt.Errorf("go.mod replaces %s with the folder %s, which GoCoder cannot do yet", r.Old.Path, r.New.Path)
		}
		p.replaced[r.Old.Path] = r.New
	}
	own := map[string]string{}
	for _, r := range bridge.Require {
		own[r.Mod.Path] = r.Mod.Version
		p.versions[r.Mod.Path] = r.Mod.Version
	}
	for _, r := range p.appMod.Require {
		mod, version := r.Mod.Path, r.Mod.Version
		if mod == wailsV2 || semver.Compare(version, p.versions[mod]) <= 0 {
			continue
		}
		p.versions[mod] = version
		if own[mod] != "" {
			// The compiled packages are of the older version. They are used for all that they have, as two
			// versions of a package cannot be in one program: that is what the app is tested with here.
			p.versions[mod] = own[mod]
		}
	}
	for mod := range p.versions {
		p.paths = append(p.paths, mod)
	}
	slices.SortFunc(p.paths, func(a, b string) int { return len(b) - len(a) })
	return nil
}

func (p *planner) langNumber(mod *modfile.File) int {
	if mod == nil || mod.Go == nil {
		return 16 // as the go command does
	}
	parts := strings.Split(mod.Go.Version, ".")
	if len(parts) < 2 {
		return 16
	}
	digits := strings.TrimRightFunc(parts[1], func(r rune) bool { return r < '0' || r > '9' })
	n, _ := strconv.Atoi(strings.FieldsFunc(digits, func(r rune) bool { return r < '0' || r > '9' })[0])
	return n
}

func isStandard(name string) bool {
	first, _, _ := strings.Cut(name, "/")
	return !strings.Contains(first, ".")
}

// add adds the package with that import path, and before it those that it imports. by are the packages on the way
// to it. It returns nil for a package that comes compiled, or whose module is missing.
func (p *planner) add(name string, by []string) (*step, error) {
	if p.ready[name] {
		return nil, nil
	}
	if s := p.steps[name]; s != nil {
		return s, nil
	}
	if p.doing[name] {
		return nil, fmt.Errorf("the packages import each other: %s", strings.Join(append(by, name), ", "))
	}
	p.doing[name] = true
	defer delete(p.doing, name)
	files, from, mod, err := p.find(name)
	if err != nil {
		if len(by) > 0 {
			err = fmt.Errorf("%s, which %s imports: %w", name, by[len(by)-1], err)
		}
		return nil, err
	}
	if files == nil {
		return nil, nil // missing
	}
	isMain := len(by) == 0
	ctx := p.context(files, false)
	pkg, err := ctx.ImportDir("/", 0)
	if err != nil {
		var no *build.NoGoError
		if !errors.As(err, &no) || len(pkg.GoFiles) == 0 {
			return nil, fmt.Errorf("%s: %w", name, err)
		}
	}
	if len(pkg.SFiles) == 0 {
		pkg.SFiles = nil
	}
	if p.inApp(name) {
		if withC, _ := p.context(files, true).ImportDir("/", 0); withC != nil {
			for _, file := range withC.CgoFiles {
				p.needsC = append(p.needsC, path.Join(strings.TrimPrefix(strings.TrimPrefix(name, p.appMod.Module.Mod.Path), "/"), file))
			}
		}
	}
	if isMain && pkg.Name != "main" {
		return nil, errors.New("the folder of the app has no package main")
	}
	s := &step{Path: name, From: from, Lang: "go1." + strconv.Itoa(min(p.langNumber(mod), p.Release)), Go: pkg.GoFiles, Asm: pkg.SFiles, Imports: []string{}}
	if isMain {
		s.Path = "main"
	}
	hash := sha256.New()
	fmt.Fprintln(hash, "1", p.Tool, p.Arch, p.Tags, s.Path, s.From, s.Lang)
	complete := true
	for _, imported := range pkg.Imports {
		if imported == "C" || imported == "unsafe" {
			continue
		}
		if !p.ready[imported] && isStandard(imported) && !p.inApp(imported) {
			return nil, fmt.Errorf("%s imports %s, which is not in Go's library for the Mac", name, imported)
		}
		dep, err := p.add(imported, append(by, name))
		if err != nil {
			return nil, err
		}
		s.Imports = append(s.Imports, imported)
		if dep != nil {
			fmt.Fprintln(hash, imported, dep.Key)
		} else if !p.ready[imported] {
			complete = false
		}
	}
	if !complete || len(p.missing) > 0 {
		p.steps[name] = s // what it needs is not all there: the next plan has it
		return s, nil
	}
	s.Dir = fmt.Sprintf("%s/%d", p.Out, len(p.order))
	if err := os.MkdirAll(s.Dir, 0o755); err != nil {
		return nil, err
	}
	for _, list := range [][]string{pkg.GoFiles, pkg.HFiles, pkg.SFiles} {
		for _, file := range list {
			data, err := files.read(file)
			if err != nil {
				return nil, err
			}
			fmt.Fprintf(hash, "%s %x\n", file, sha256.Sum256(data))
			if err := os.WriteFile(s.Dir+"/"+file, data, 0o644); err != nil {
				return nil, err
			}
		}
	}
	if len(pkg.EmbedPatterns) > 0 {
		if err := p.embed(s, pkg.EmbedPatterns, files, isMain, hash); err != nil {
			return nil, fmt.Errorf("%s: %w", name, err)
		}
	}
	s.Key = fmt.Sprintf("%x", hash.Sum(nil))[:32]
	p.steps[name] = s
	p.order = append(p.order, s)
	return s, nil
}

func (p *planner) inApp(name string) bool {
	mod := p.appMod.Module.Mod.Path
	return name == mod || strings.HasPrefix(name, mod+"/")
}

// find gives the files of a package, how its folder is called in the program, and the go.mod of its module. The
// files are nil when its module is not here yet.
func (p *planner) find(name string) (*tree, string, *modfile.File, error) {
	if p.inApp(name) {
		dir := strings.TrimPrefix(strings.TrimPrefix(name, p.appMod.Module.Mod.Path), "/")
		files := &tree{disk: path.Join(p.App, dir)}
		if !files.isDir("") {
			return nil, "", nil, errors.New("the app has no such folder")
		}
		return files, name, p.appMod, nil
	}
	if name == wailsV2 || strings.HasPrefix(name, wailsV2+"/") {
		return nil, "", nil, errors.New("GoCoder cannot make a Mac app with this part of Wails 2 yet")
	}
	for _, mod := range p.paths {
		if name != mod && !strings.HasPrefix(name, mod+"/") {
			continue
		}
		real := module.Version{Path: mod, Version: p.versions[mod]}
		if r, ok := p.replaced[mod]; ok {
			real = r
		}
		a, err := p.open(real)
		if err != nil {
			return nil, "", nil, err
		}
		if a == nil {
			return nil, "", nil, nil
		}
		files := &tree{zip: a, dir: strings.TrimPrefix(strings.TrimPrefix(name, mod), "/")}
		if files.isDir("") && files.hasGo() {
			return files, mod + "@" + real.Version + strings.TrimPrefix(name, mod), a.mod, nil
		}
	}
	return nil, "", nil, errors.New("no module of go.mod has it: go mod tidy adds it")
}

type archive struct {
	files map[string]*zip.File
	dirs  map[string][]string // folder -> names in it, a folder with / at the end
	mod   *modfile.File
}

// zipName is the address of a module's zip at a module proxy, without .zip.
func zipName(mod, version string) (string, error) {
	escaped, err := module.EscapePath(mod)
	if err != nil {
		return "", err
	}
	v, err := module.EscapeVersion(version)
	return escaped + "/@v/" + v, err
}

func (p *planner) open(m module.Version) (*archive, error) {
	key := m.Path + "@" + m.Version
	if a := p.archives[key]; a != nil {
		return a, nil
	}
	name, err := zipName(m.Path, m.Version)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(p.Modules + "/" + strings.ReplaceAll(name, "/", "_") + ".zip")
	if err != nil {
		p.missing[key] = true
		return nil, nil
	}
	r, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, fmt.Errorf("the zip of %s: %w", key, err)
	}
	a := &archive{files: map[string]*zip.File{}, dirs: map[string][]string{}}
	seen := map[string]bool{}
	for _, f := range r.File {
		name, ok := strings.CutPrefix(f.Name, key+"/")
		if !ok || strings.HasSuffix(name, "/") {
			continue
		}
		a.files[name] = f
		for child := name; ; {
			dir, base := path.Split(child)
			dir = strings.TrimSuffix(dir, "/")
			if child != name {
				base += "/"
			}
			if seen[dir+"|"+base] {
				break
			}
			seen[dir+"|"+base] = true
			a.dirs[dir] = append(a.dirs[dir], base)
			if dir == "" {
				break
			}
			child = dir
		}
	}
	if f := a.files["go.mod"]; f != nil {
		data, err := readZip(f)
		if err != nil {
			return nil, err
		}
		a.mod, _ = modfile.ParseLax("go.mod", data, nil)
	}
	p.archives[key] = a
	return a, nil
}

func readZip(f *zip.File) ([]byte, error) {
	r, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer r.Close()
	return io.ReadAll(r)
}

// A tree is the folder of a package: on the disk, or in the zip of a module.
type tree struct {
	disk string
	zip  *archive
	dir  string
}

func (t *tree) in(name string) string { return strings.Trim(path.Join(t.dir, name), "/") }

func (t *tree) isDir(name string) bool {
	if t.zip != nil {
		return t.in(name) == "" || len(t.zip.dirs[t.in(name)]) > 0
	}
	info, err := os.Stat(path.Join(t.disk, name))
	return err == nil && info.IsDir()
}

func (t *tree) hasGo() bool {
	names, _ := t.list("")
	return slices.ContainsFunc(names, func(name string) bool { return strings.HasSuffix(name, ".go") })
}

// list gives the names in a folder, those of folders with / at the end.
func (t *tree) list(name string) ([]string, error) {
	if t.zip != nil {
		list := slices.Clone(t.zip.dirs[t.in(name)])
		slices.Sort(list)
		return list, nil
	}
	entries, err := os.ReadDir(path.Join(t.disk, name))
	var list []string
	for _, e := range entries {
		if e.IsDir() {
			list = append(list, e.Name()+"/")
		} else {
			list = append(list, e.Name())
		}
	}
	return list, err
}

func (t *tree) read(name string) ([]byte, error) {
	if t.zip != nil {
		f := t.zip.files[t.in(name)]
		if f == nil {
			return nil, &fs.PathError{Op: "open", Path: name, Err: fs.ErrNotExist}
		}
		return readZip(f)
	}
	return os.ReadFile(path.Join(t.disk, name))
}

type entry struct{ name string }

func (e entry) Name() string       { return strings.TrimSuffix(e.name, "/") }
func (e entry) Size() int64        { return 0 }
func (e entry) ModTime() time.Time { return time.Time{} }
func (e entry) IsDir() bool        { return strings.HasSuffix(e.name, "/") }
func (e entry) Sys() any           { return nil }
func (e entry) Mode() fs.FileMode {
	if e.IsDir() {
		return fs.ModeDir | 0o755
	}
	return 0o644
}

// context is how the go command chooses the files of a package, for the folder of files, which is / to it.
func (p *planner) context(files *tree, withC bool) *build.Context {
	ctx := build.Default
	ctx.GOOS, ctx.GOARCH, ctx.Compiler, ctx.CgoEnabled = "darwin", p.Arch, "gc", withC
	ctx.GOROOT, ctx.GOPATH, ctx.Dir = "", "", ""
	ctx.BuildTags, ctx.ToolTags, ctx.ReleaseTags = p.Tags, p.ToolTags, nil
	for i := 1; i <= p.Release; i++ {
		ctx.ReleaseTags = append(ctx.ReleaseTags, "go1."+strconv.Itoa(i))
	}
	ctx.JoinPath = path.Join
	ctx.IsAbsPath = path.IsAbs
	ctx.HasSubdir = func(root, dir string) (string, bool) { return "", false }
	ctx.IsDir = files.isDir
	ctx.ReadDir = func(dir string) ([]fs.FileInfo, error) {
		names, err := files.list(dir)
		var list []fs.FileInfo
		for _, name := range names {
			list = append(list, entry{name})
		}
		return list, err
	}
	ctx.OpenFile = func(name string) (io.ReadCloser, error) {
		data, err := files.read(name)
		return io.NopCloser(bytes.NewReader(data)), err
	}
	return &ctx
}

// embed finds the files of the patterns of //go:embed, as the go command does, and writes them and the settings
// for the compiler. The page of the app takes the place of the folder that it embeds for it, such as frontend/dist.
func (p *planner) embed(s *step, patterns []string, files *tree, isMain bool, hash io.Writer) error {
	page := &tree{disk: p.Page}
	settings := struct {
		Patterns map[string][]string
		Files    map[string]string
	}{map[string][]string{}, map[string]string{}}
	for _, pattern := range patterns {
		glob, all := strings.CutPrefix(pattern, "all:")
		glob = path.Clean(glob)
		from, at := files, ""
		if isMain && p.Frontend != "" && strings.HasPrefix(glob, p.Frontend+"/") {
			at = glob
			if i := strings.IndexAny(at, "*?["); i >= 0 {
				at = strings.TrimSuffix(at[:strings.LastIndex(at[:i], "/")+1], "/")
			}
			if len(at) > len(p.Frontend) {
				from = page
			} else {
				at = ""
			}
		}
		var found []string
		var walk func(dir string, matched bool) error
		walk = func(dir string, matched bool) error {
			names, err := from.list(strings.TrimPrefix(strings.TrimPrefix(dir, at), "/"))
			if err != nil {
				return err
			}
			for _, name := range names {
				isDir := strings.HasSuffix(name, "/")
				name = strings.TrimSuffix(name, "/")
				full := path.Join(dir, name)
				hit, err := path.Match(glob, full)
				if err != nil {
					return err
				}
				if matched && !hit && !all && (strings.HasPrefix(name, ".") || strings.HasPrefix(name, "_")) {
					continue
				}
				if isDir {
					if matched || hit || strings.Count(full, "/") < strings.Count(glob, "/") {
						if err := walk(full, matched || hit); err != nil {
							return err
						}
					}
				} else if matched || hit {
					found = append(found, full)
				}
			}
			return nil
		}
		if err := walk(at, at != "" && at == glob || glob == "."); err != nil {
			return err
		}
		if len(found) == 0 {
			return fmt.Errorf("//go:embed %s finds no files", pattern)
		}
		settings.Patterns[pattern] = found
		for _, name := range found {
			data, err := from.read(strings.TrimPrefix(strings.TrimPrefix(name, at), "/"))
			if err != nil {
				return err
			}
			to := s.Dir + "/embed/" + name
			if err := os.MkdirAll(path.Dir(to), 0o755); err != nil {
				return err
			}
			if err := os.WriteFile(to, data, 0o644); err != nil {
				return err
			}
			settings.Files[name] = to
			fmt.Fprintf(hash, "embed %s %s %x\n", pattern, name, sha256.Sum256(data))
		}
	}
	data, err := json.Marshal(settings)
	if err != nil {
		return err
	}
	s.Embed = s.Dir + "/embed.json"
	return os.WriteFile(s.Embed, data, 0o644)
}
