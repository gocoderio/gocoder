package main

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"go/parser"
	"go/token"
	"io"
	"io/fs"
	"net/http"
	"os"
	pathpkg "path"
	"slices"
	"strconv"
	"strings"

	"github.com/traefik/yaegi/v2/vm"
	"golang.org/x/mod/modfile"
	"golang.org/x/mod/module"
	"golang.org/x/mod/semver"
)

// Before a program runs, fetchImports downloads the packages it imports that are not in
// home/src yet, and the packages those import, as "go run" does with a filled go.mod.
// A go.mod in the program's folder, or above it, sets the versions. Without one it is the
// latest version, or the version that the packages themselves ask for.

const srcDir = goPath + "/src"

// modulesFile lists the version of each module that was downloaded into home/src, as lines
// of "path version". It is under home, so the browser saves it along with the modules.
const modulesFile = goPath + "/.modules"

var (
	moduleProxy  = "https://proxy.golang.org/" // allows requests from any web page
	showProgress = func(text string) {}        // set in gocoder_wasm.go: shows text on the page, until it is called with ""

	// showPreparing is set in gocoder_wasm.go: it shows that the program and this number of
	// downloaded packages are being compiled, until it is called with 0.
	showPreparing = func(packages int) {}
)

// errNoModule is the error for a module, or a version of one, that the proxy does not have.
var errNoModule = errors.New("not found")

// fetcher is the state of one fetchImports call.
type fetcher struct {
	ctx   context.Context
	dir   string            // the program's folder
	own   *vm.Module        // the module the program itself is in, or nil
	fixed map[string]string // module -> version, from the program's go.mod
	wants map[string]string // module -> the highest version that any go.mod asks for
	have  map[string]string // module -> version, from modulesFile
	keep  bool              // whether a module with the user's changes must not be replaced by another version
}

// importedPkg is a package that has to be in home/src.
type importedPkg struct {
	path string
	from string // the folder of the files that import it
	pos  string // the line of the program that it is needed for
	via  string // the package of the program's own import that needs it, or ""
}

// Local replacements belong to this invocation only. Yaegi searches vendor before
// GOPATH. Stage only imported packages, never overwrite an existing vendor tree.
type localImports struct {
	root string
	paths map[string]string
	staged bool
	created []string
}

func (l *localImports) clear() {
	if l.staged {
		for _, file := range l.created {
			os.Remove(rooted(file))
			for d := pathpkg.Dir(file); d != l.root && os.Remove(rooted(d)) == nil; d = pathpkg.Dir(d) {}
		}
		os.Remove(rooted(l.root + "/vendor"))
		l.staged = false
	}
}

func (l *localImports) resolve(pkg string) (string, error) {
	var best string
	for name := range l.paths {
		if len(name) > len(best) && within(pkg, name) {
			best = name
		}
	}
	if best == "" { return "", nil }
	base := pathpkg.Join(l.root, l.paths[best])
	dir := base + strings.TrimPrefix(pkg, best)
	if pathpkg.IsAbs(l.paths[best]) || strings.Contains(l.paths[best], "\\") || !within(base, l.root) || within(base, l.root+"/vendor") {
		return "", fmt.Errorf("local replacement for %s is missing or outside the module: %s", pkg, l.paths[best])
	}
	// Walk from the module root before reading anything through a replacement.
	for d := l.root; ; {
		info, err := os.Lstat(rooted(d))
		if err != nil || !info.IsDir() { return "", fmt.Errorf("local replacement for %s: missing or linked directory %s", pkg, d) }
		info, err = os.Lstat(rooted(d+"/go.mod"))
		if err == nil && !info.Mode().IsRegular() || err != nil && !errors.Is(err, fs.ErrNotExist) {
			return "", fmt.Errorf("local replacement for %s: invalid go.mod at %s", pkg, d)
		}
		if d == dir { break }
		part, _, _ := strings.Cut(strings.TrimPrefix(dir, d+"/"), "/")
		d += "/" + part
	}
	files, err := dfs.ReadDir(dir)
	if err != nil { return "", err }
	ctx := buildContext()
	var sources []string
	for _, file := range files {
		name := file.Name()
		if file.IsDir() || !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") { continue }
		if !file.Type().IsRegular() { return "", fmt.Errorf("local replacement for %s: invalid source %s", pkg, name) }
		ok, err := ctx.MatchFile(dir, name)
		if err != nil { return "", err }
		if ok { sources = append(sources, name) }
	}
	if len(sources) == 0 { return "", fmt.Errorf("local replacement for %s has no buildable Go sources", pkg) }
	if mod, root := nearestGoMod(dir); root != base || mod == nil || mod.Module == nil {
		return "", fmt.Errorf("local replacement for %s needs a valid go.mod at %s", pkg, base)
	}
	if !l.staged {
		if err := os.Mkdir(rooted(l.root+"/vendor"), 0700); err != nil { return "", fmt.Errorf("cannot stage local replacements: %w", err) }
		l.staged = true
	}
	for _, name := range sources {
		data, err := dfs.ReadFile(dir+"/"+name)
		if err != nil { return "", err }
		target := l.root+"/vendor/"+pkg+"/"+name
		if err := dfs.WriteFile(target, data, 0600); err != nil { return "", err }
		l.created = append(l.created, target)
	}
	return dir, nil
}

// fetchImports downloads what the program in the folder dir needs. The error is about a line
// of the program, like a compile error, or the error of ctx. packages is how many there are in
// home/src that the program uses. With tests, it is also for the test files in dir. With keep, it
// is an error to need another version of a module that the user has changed.
func fetchImports(ctx context.Context, dir string, tests, keep bool, local *localImports) (packages int, err error) {
	f := &fetcher{ctx: ctx, dir: dir, fixed: map[string]string{}, wants: map[string]string{}, have: readModulesFile(), keep: keep}
	f.own = ownModule(dir)
	if mod, root := nearestGoMod(dir); mod != nil {
		for _, r := range mod.Require {
			f.fixed[r.Mod.Path] = r.Mod.Version
		}
		f.want(mod)
		if mod.Module != nil {
			data, err := dfs.ReadFile(root+"/go.mod")
			if err != nil { return 0, err }
			main, err := modfile.Parse("go.mod", data, nil)
			if err != nil { return 0, err }
			local.root, local.paths = root, map[string]string{}
			for _, r := range main.Replace {
				if r.New.Version == "" && (r.Old.Version == "" && local.paths[r.Old.Path] == "" || r.Old.Version != "" && r.Old.Version == f.fixed[r.Old.Path]) {
					local.paths[r.Old.Path] = r.New.Path
				}
			}
		}
	}
	defer showProgress("")
	for mod := range f.have { // those that an earlier GoCoder downloaded do not have them
		if err := addParts(mod); err != nil {
			return 0, err
		}
	}
	seen := map[string]bool{dir: true} // folders
	// One level of imports at a time: so the go.mod files of all the program's own imports
	// have been read when the packages that those have in common are downloaded.
	for level := importsOf(dir, importedPkg{}, tests); len(level) > 0; {
		var next []importedPkg
		for _, pkg := range level {
			pkgDir, err := local.resolve(pkg.path)
			if err == nil && pkgDir == "" {
				pkgDir, err = f.fetch(pkg)
			}
			if ctx.Err() != nil {
				return 0, ctx.Err()
			}
			if err != nil {
				needed := ""
				if pkg.via != "" {
					needed = " (needed by " + pkg.via + ")"
				}
				return 0, fmt.Errorf("%s: %s%s: %w", pkg.pos, pkg.path, needed, err)
			}
			if pkgDir == "" || seen[pkgDir] {
				continue
			}
			seen[pkgDir] = true
			if mod, _ := nearestGoMod(pkgDir); mod != nil {
				f.want(mod)
			}
			next = append(next, importsOf(pkgDir, pkg, false)...)
		}
		level = next
	}
	return len(seen) - 1, nil
}

// want notes the versions that a go.mod asks for.
func (f *fetcher) want(mod *modfile.File) {
	for _, r := range mod.Require {
		if semver.Compare(r.Mod.Version, f.wants[r.Mod.Path]) > 0 {
			f.wants[r.Mod.Path] = r.Mod.Version
		}
	}
}

// fetch returns the folder of a package, after downloading its module when that is needed.
// The folder is "" for a package that is not downloaded: one of the standard library, or one
// that should be in the program's own module.
func (f *fetcher) fetch(pkg importedPkg) (string, error) {
	first, _, _ := strings.Cut(pkg.path, "/")
	if f.own != nil && within(pkg.path, f.own.Path) && within(pkg.from, srcDir+"/"+f.own.Folder) {
		pkgDir := srcDir + "/" + f.own.Folder + strings.TrimPrefix(pkg.path, f.own.Path)
		if hasGoFiles(pkgDir) {
			return pkgDir, nil
		}
	}
	if !strings.Contains(first, ".") {
		if pkgDir := srcDir + "/" + pkg.path; hasGoFiles(pkgDir) {
			return pkgDir, nil // it can import packages that have to be downloaded
		}
		return "", nil
	}
	// Where yaegi looks: in the vendor folders from the importing one up, then in home/src.
	for d := pkg.from; ; d = pathpkg.Dir(d) {
		if vendored := d + "/vendor/" + pkg.path; hasGoFiles(vendored) {
			return vendored, nil
		}
		if d == srcDir || d == "." || d == "/" {
			break
		}
	}
	pkgDir := srcDir + "/" + pkg.path
	if hasGoFiles(pkgDir) {
		mod, version := f.otherVersion(pkg.path)
		if mod == "" {
			return pkgDir, nil
		}
		return pkgDir, f.install(mod, version, pkg.path)
	}
	if f.own != nil && within(pkg.path, f.own.Path) {
		return "", nil
	}
	for _, mod := range modulePaths(pkg.path, f.wants) {
		err := f.install(mod, f.wants[mod], pkg.path)
		if !errors.Is(err, errNoModule) {
			return pkgDir, err
		}
	}
	return "", errors.New("no public Go module has this package. Check its name.")
}

// otherVersion returns the module of a package that is in home/src, and the version to replace
// it with, if a go.mod asks for another one than was downloaded. Otherwise mod is "".
func (f *fetcher) otherVersion(pkgPath string) (mod, version string) {
	for mod = pkgPath; mod != "." && f.have[mod] == ""; mod = pathpkg.Dir(mod) {
	}
	have, want := f.have[mod], f.wants[mod]
	if have == "" || want == "" || have == want || within(f.dir, srcDir+"/"+mod) {
		return "", "" // also when the user runs a program of the module itself
	}
	if f.fixed[mod] == "" && semver.Compare(have, want) > 0 {
		return "", "" // newer than what is asked for, which is fine
	}
	return mod, want
}

// install downloads a module into home/src: the given version, or the latest if that is "".
// The error is errNoModule if there is no such module, or if it does not have the package.
func (f *fetcher) install(mod, version, pkgPath string) error {
	escaped, err := module.EscapePath(mod)
	if err != nil {
		return errNoModule
	}
	if version == "" {
		showProgress("Looking for " + mod + "…")
		data, err := f.get(escaped + "/@latest")
		if err != nil {
			return err
		}
		var latest struct{ Version string }
		if err := json.Unmarshal(data, &latest); err != nil || latest.Version == "" {
			return errNoModule
		}
		version = latest.Version
	}
	showProgress("Downloading " + mod + " " + version + "…")
	archive, err := f.archive(mod, version)
	if err != nil {
		return err
	}
	prefix := mod + "@" + version + "/"
	inModule := strings.TrimPrefix(strings.TrimPrefix(pkgPath, mod), "/")
	if !slices.ContainsFunc(archive.File, func(file *zip.File) bool {
		name := strings.TrimPrefix(file.Name, prefix)
		return strings.HasSuffix(name, ".go") && strings.TrimPrefix(pathpkg.Dir("/"+name), "/") == inModule
	}) {
		return errNoModule
	}
	modDir := srcDir + "/" + mod
	if f.have[mod] != "" && f.have[mod] != version {
		if f.keep {
			changed, err := f.changedFile(modDir)
			if err != nil {
				return err
			}
			if changed != "" {
				return fmt.Errorf("version %s would replace %s, which the user has changed. Use %s %s in go.mod", version, changed, mod, f.have[mod])
			}
		}
		os.RemoveAll(rooted(modDir)) // a file that only the other version has would not compile
	}
	for _, file := range archive.File {
		name, ok := strings.CutPrefix(file.Name, prefix)
		// Tests are not needed to run a program, and can be most of a module.
		if !ok || !fs.ValidPath(name) || strings.HasSuffix(name, "_test.go") || strings.Contains("/"+name, "/testdata/") {
			continue
		}
		name = modDir + "/" + name
		if _, err := dfs.Stat(name); err == nil {
			continue // it may have the user's changes
		}
		if err := unpackFile(file, name); err != nil {
			return fmt.Errorf("could not unpack %s: %v", file.Name, err)
		}
	}
	f.have[mod] = version
	noteModule(mod, version)
	return addParts(mod)
}

// changedFile returns the first file in the folder of a downloaded module that is not as it was
// downloaded, or "" if there is none.
func (f *fetcher) changedFile(modDir string) (string, error) {
	archives := map[string]*zip.Reader{} // of this module, and of those in folders of it
	changed := ""
	err := fs.WalkDir(dfs, modDir, func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		mod := pathpkg.Dir(strings.TrimPrefix(name, srcDir+"/"))
		for f.have[mod] == "" { // it ends at the module of modDir
			mod = pathpkg.Dir(mod)
		}
		if archives[mod] == nil {
			if archives[mod], err = f.archive(mod, f.have[mod]); err != nil {
				return err
			}
		}
		now, err := dfs.ReadFile(name)
		if err != nil {
			return err
		}
		inMod := strings.TrimPrefix(name, srcDir+"/"+mod+"/")
		original, err := fileInArchive(archives[mod], mod+"@"+f.have[mod]+"/"+inMod)
		if isPart(mod, inMod) || err == nil && bytes.Equal(changedByGoCoder(mod, inMod, original), now) {
			return nil
		}
		changed = name
		return fs.SkipAll
	})
	return changed, err
}

// archive downloads a version of a module.
func (f *fetcher) archive(mod, version string) (*zip.Reader, error) {
	escaped, err := module.EscapePath(mod)
	if err != nil {
		return nil, errNoModule
	}
	escapedVersion, err := module.EscapeVersion(version)
	if err != nil {
		return nil, errNoModule
	}
	data, err := f.get(escaped + "/@v/" + escapedVersion + ".zip")
	if err != nil {
		return nil, err
	}
	archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, fmt.Errorf("could not unpack the download: %v", err)
	}
	return archive, nil
}

func unpackFile(file *zip.File, name string) error {
	data, err := readZipFile(file)
	if err != nil {
		return err
	}
	return dfs.WriteFile(name, data, 0o666)
}

func readZipFile(file *zip.File) ([]byte, error) {
	r, err := file.Open()
	if err != nil {
		return nil, err
	}
	defer r.Close()
	return io.ReadAll(r)
}

// originalFile returns a file under home/src as it is in the module that was downloaded, in the
// same version. The error is errNoModule if it is not from a downloaded module.
func originalFile(ctx context.Context, name string) ([]byte, error) {
	name = strings.TrimPrefix(strings.Trim(name, "/"), srcDir+"/")
	versions := readModulesFile()
	mod := pathpkg.Dir(name)
	for mod != "." && versions[mod] == "" { // the longest path, as a module can be inside another
		mod = pathpkg.Dir(mod)
	}
	if mod == "." {
		return nil, errNoModule
	}
	archive, err := (&fetcher{ctx: ctx}).archive(mod, versions[mod])
	if err != nil {
		return nil, err
	}
	return fileInArchive(archive, mod+"@"+versions[mod]+strings.TrimPrefix(name, mod))
}

// fileInArchive returns a file of a module. The error is errNoModule for one that the user has added.
func fileInArchive(archive *zip.Reader, name string) ([]byte, error) {
	for _, file := range archive.File {
		if file.Name == name {
			return readZipFile(file)
		}
	}
	return nil, errNoModule
}

// get reads a file of the module proxy.
func (f *fetcher) get(name string) ([]byte, error) {
	resp, err := f.request(moduleProxy + name)
	if err != nil && PROXY != "" && f.ctx.Err() == nil {
		// proxy.golang.org sends some files, such as large ones, from an address that does not
		// allow requests from a web page. GoCoder's proxy can get those.
		debugln("get", name, "error:", err.Error(), "so now with the proxy")
		resp, err = f.request(PROXY + moduleProxy + name)
	}
	if err != nil {
		debugln("get", name, "error:", err.Error())
		return nil, errors.New("could not download it. Are you online?")
	}
	defer resp.Body.Close()
	switch resp.StatusCode {
	case http.StatusOK:
	case http.StatusNotFound, http.StatusGone:
		return nil, errNoModule
	default:
		return nil, errors.New("could not download it: proxy.golang.org answered " + resp.Status)
	}
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, errors.New("the download was cut off. Are you online?")
	}
	return data, nil
}

// request asks for an address, until f.ctx ends.
func (f *fetcher) request(address string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(f.ctx, "GET", address, nil)
	if err != nil {
		return nil, err
	}
	return http.DefaultClient.Do(req)
}

// modulePaths returns the modules that may have a package, the most likely one first. An
// import path does not say where the path of its module ends. A go.mod may know it. Otherwise
// it is most often the repository, as in github.com/user/repository/package.
func modulePaths(pkgPath string, known map[string]string) []string {
	var paths []string
	add := func(mod string) {
		if !slices.Contains(paths, mod) {
			paths = append(paths, mod)
		}
	}
	elems := strings.Split(pkgPath, "/")
	for n := len(elems); n > 0; n-- {
		if mod := strings.Join(elems[:n], "/"); known[mod] != "" {
			add(mod)
		}
	}
	shortest := 2 // such as gopkg.in/yaml.v3
	switch elems[0] {
	case "github.com", "gitlab.com", "bitbucket.org", "golang.org":
		shortest = 3
	}
	// A major version ends the path of a module: github.com/user/repository/v2/package.
	for n := shortest; n < len(elems); n++ {
		if major, ok := strings.CutPrefix(elems[n], "v"); ok {
			if i, err := strconv.Atoi(major); err == nil && i > 1 {
				add(strings.Join(elems[:n+1], "/"))
			}
		}
	}
	for n := shortest; n <= len(elems); n++ {
		add(strings.Join(elems[:n], "/"))
	}
	if shortest == 2 {
		add(elems[0]) // such as gioui.org
	}
	return paths
}

// importsOf returns what the Go files in dir import: the files that yaegi loads, so not the
// files for another system, or the tests unless tests is true. by is the package in dir, or
// empty for the program.
func importsOf(dir string, by importedPkg, tests bool) []importedPkg {
	bctx := buildContext()
	files, _ := dfs.ReadDir(dir)
	var pkgs []importedPkg
	seen := map[string]bool{}
	for _, file := range files {
		name := file.Name()
		if file.IsDir() || !strings.HasSuffix(name, ".go") || !tests && strings.HasSuffix(name, "_test.go") {
			continue
		}
		if ok, err := bctx.MatchFile(dir, name); err != nil || !ok {
			continue
		}
		fset := token.NewFileSet()
		// A file with a syntax error is for yaegi to report. Its imports may still be there.
		parsed, _ := parser.ParseFile(fset, dir+"/"+name, nil, parser.ImportsOnly)
		if parsed == nil {
			continue
		}
		for _, spec := range parsed.Imports {
			importPath, err := strconv.Unquote(spec.Path.Value)
			if err != nil || seen[importPath] || module.CheckImportPath(importPath) != nil {
				continue
			}
			seen[importPath] = true
			pkg := importedPkg{path: importPath, from: dir, pos: by.pos, via: by.via}
			if by.path == "" {
				pkg.pos = fset.Position(spec.Pos()).String()
			} else if by.via == "" {
				pkg.via = by.path
			}
			pkgs = append(pkgs, pkg)
		}
	}
	return pkgs
}

func hasGoFiles(dir string) bool {
	files, err := dfs.ReadDir(dir)
	return err == nil && slices.ContainsFunc(files, func(file fs.DirEntry) bool {
		return !file.IsDir() && strings.HasSuffix(file.Name(), ".go")
	})
}

// ownModule returns the module that the folder dir is in, or nil if there is no go.mod.
func ownModule(dir string) *vm.Module {
	mod, modDir := nearestGoMod(dir)
	if mod == nil || mod.Module == nil {
		return nil
	}
	return &vm.Module{Path: mod.Module.Mod.Path, Folder: strings.TrimPrefix(modDir, srcDir+"/")}
}

// nearestGoMod reads the go.mod of dir, or of the nearest folder above it in home/src, and
// returns it with its folder.
func nearestGoMod(dir string) (*modfile.File, string) {
	for ; dir != srcDir && dir != "." && dir != "/"; dir = pathpkg.Dir(dir) {
		data, err := dfs.ReadFile(dir + "/go.mod")
		if err != nil {
			continue
		}
		mod, err := modfile.ParseLax("go.mod", data, nil)
		if err != nil {
			debugln("nearestGoMod", dir, "error:", err.Error())
			return nil, ""
		}
		return mod, dir
	}
	return nil, ""
}

// within reports whether the slash-separated path name is dir, or in it.
func within(name, dir string) bool {
	return name == dir || strings.HasPrefix(name, dir+"/")
}

func readModulesFile() map[string]string {
	versions := map[string]string{}
	data, _ := dfs.ReadFile(modulesFile) // there is none before the first download
	for _, line := range strings.Split(string(data), "\n") {
		if mod, version, ok := strings.Cut(line, " "); ok {
			versions[mod] = version
		}
	}
	return versions
}

// noteModule puts the version of a module that was downloaded in modulesFile.
func noteModule(mod, version string) {
	versions := readModulesFile()
	versions[mod] = version
	var lines []string
	for mod, version := range versions {
		lines = append(lines, mod+" "+version+"\n")
	}
	slices.Sort(lines)
	if err := dfs.WriteFile(modulesFile, []byte(strings.Join(lines, "")), 0o666); err != nil {
		debugln("noteModule error:", err.Error())
	}
}
