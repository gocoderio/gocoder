package main

// Where a name of a Go project is defined, and what uses it: gocoder.code.uses, in web/app/js/gocode.js.
// Go's own parser and type checker tell two things with the same name apart, and leave out comments and
// strings, which a search for the text cannot. The types of the standard library come with yaegi. Those
// of other modules are not read, so a use that depends on one is in unsure when it has the same name.

import (
	"errors"
	"fmt"
	"go/ast"
	"go/build"
	"go/parser"
	"go/token"
	"go/types"
	"io/fs"
	pathpkg "path"
	"sort"
	"strings"

	"github.com/traefik/yaegi/v2/stdtypes"
)

// codeUse is a place that uses a name. In is the function that it is in, or "" outside one.
type codeUse struct {
	File string
	Line int
	In   string
	Call bool
	Text string
}

// codeFound is a thing with the name that was asked for.
type codeFound struct {
	Name, Kind, File, Text string
	Line                   int
	Uses                   []codeUse
}

// codeReader reads the packages of a project, each once.
type codeReader struct {
	root    string // the folder of the project, as home/src/projects/name
	module  string // its path in go.mod, or ""
	fset    *token.FileSet
	bctx    build.Context
	folders map[string][]*codeFile
	checked map[string]*types.Package // the packages of the project that others import, by their paths
	std     *stdtypes.Universe
}

type codeFile struct {
	name  string // from the root
	file  *ast.File
	lines []string
	match bool // whether it is for this system
}

// whoUses finds what a Go project has with a name, such as get, or fetcher.get for one of a type or a
// package. unsure are places with the name whose type is not known.
func whoUses(root, name string, bctx build.Context) (found []codeFound, unsure []codeUse, err error) {
	defer func() {
		if r := recover(); r != nil { // go/types on code that does not compile
			err = fmt.Errorf("could not read the project: %v", r)
		}
	}()
	r := &codeReader{root: root, fset: token.NewFileSet(), bctx: bctx, folders: map[string][]*codeFile{}, checked: map[string]*types.Package{}}
	if own := ownModule(root); own != nil && srcDir+"/"+own.Folder == root {
		r.module = own.Path
	}
	r.std, _ = stdtypes.Load() // without it, less is known
	if err := r.read(); err != nil {
		return nil, nil, err
	}
	if len(r.folders) == 0 {
		return nil, nil, errors.New("the project has no Go files")
	}
	qualifier, last := "", name
	if i := strings.LastIndex(name, "."); i >= 0 {
		qualifier, last = name[:i], name[i+1:]
	}

	things := map[token.Pos]*codeFound{}
	uses := map[token.Pos]map[token.Pos]codeUse{} // of a definition, by where they are
	maybe := map[token.Pos]codeUse{}
	known := map[token.Pos]bool{}
	folders := make([]string, 0, len(r.folders))
	for folder := range r.folders {
		folders = append(folders, folder)
	}
	sort.Strings(folders)
	for _, folder := range folders {
		for _, files := range r.groups(folder) {
			info := &types.Info{Defs: map[*ast.Ident]types.Object{}, Uses: map[*ast.Ident]types.Object{}}
			pkg := r.check(folder, files, info)
			for id, obj := range info.Defs {
				if obj == nil || id.Name != last {
					continue
				}
				full, kind := codeName(obj, pkg, files)
				if kind == "" || qualifier != "" && full != name && !strings.HasSuffix(full, "."+name) && pkg.Name()+"."+full != name {
					continue
				}
				if things[id.Pos()] == nil {
					file, line, text := r.place(id.Pos())
					things[id.Pos()] = &codeFound{Name: full, Kind: kind, File: file, Line: line, Text: text}
				}
			}
			calls := map[*ast.Ident]bool{}
			for _, f := range files {
				ast.Inspect(f.file, func(n ast.Node) bool {
					if call, ok := n.(*ast.CallExpr); ok {
						if id := calledName(call.Fun); id != nil {
							calls[id] = true
						}
					}
					return true
				})
			}
			use := func(id *ast.Ident) codeUse {
				file, line, text := r.place(id.Pos())
				return codeUse{File: file, Line: line, In: enclosing(files, id.Pos()), Call: calls[id], Text: text}
			}
			for id, obj := range info.Uses {
				if id.Name != last {
					continue
				}
				known[id.Pos()] = true
				at := origin(obj).Pos()
				if uses[at] == nil {
					uses[at] = map[token.Pos]codeUse{}
				}
				uses[at][id.Pos()] = use(id)
			}
			for _, f := range files {
				ast.Inspect(f.file, func(n ast.Node) bool {
					if sel, ok := n.(*ast.SelectorExpr); ok && sel.Sel.Name == last && info.Uses[sel.Sel] == nil {
						maybe[sel.Sel.Pos()] = use(sel.Sel)
					}
					return true
				})
			}
		}
	}
	for at, thing := range things {
		thing.Uses = sortedUses(uses[at])
		found = append(found, *thing)
	}
	sort.Slice(found, func(i, j int) bool {
		if found[i].File != found[j].File {
			return found[i].File < found[j].File
		}
		return found[i].Line < found[j].Line
	})
	for at := range maybe {
		if known[at] {
			delete(maybe, at)
		}
	}
	if len(found) > 0 {
		unsure = sortedUses(maybe)
	}
	return found, unsure, nil
}

func sortedUses(places map[token.Pos]codeUse) []codeUse {
	list := make([]codeUse, 0, len(places))
	for _, place := range places {
		list = append(list, place)
	}
	sort.Slice(list, func(i, j int) bool {
		if list[i].File != list[j].File {
			return list[i].File < list[j].File
		}
		return list[i].Line < list[j].Line
	})
	return list
}

// read parses the Go files of the project, but those of packages that are only copied into it.
func (r *codeReader) read() error {
	return fs.WalkDir(dfs, r.root, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		base := entry.Name()
		if entry.IsDir() {
			if name != r.root && (base == "vendor" || base == "testdata" || base == "node_modules" || strings.HasPrefix(base, ".") || strings.HasPrefix(base, "_")) {
				return fs.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(base, ".go") || strings.HasPrefix(base, "zz_gocoder_") {
			return nil
		}
		data, err := dfs.ReadFile(name)
		if err != nil {
			return err
		}
		inProject := strings.TrimPrefix(name, r.root+"/")
		file, _ := parser.ParseFile(r.fset, inProject, data, parser.SkipObjectResolution) // what it has of one with a mistake
		if file == nil || file.Name == nil {
			return nil
		}
		match, err := r.bctx.MatchFile(pathpkg.Dir(name), base)
		folder := pathpkg.Dir(inProject)
		r.folders[folder] = append(r.folders[folder], &codeFile{name: inProject, file: file, lines: strings.Split(string(data), "\n"), match: err == nil && match})
		return nil
	})
}

// groups returns the packages of a folder: the package with its tests, the tests outside it, and, when
// there are files for other systems, each of these once more with those, as they may define a name twice.
func (r *codeReader) groups(folder string) [][]*codeFile {
	byName := map[string][]*codeFile{}
	var names []string
	for _, f := range r.folders[folder] {
		name := f.file.Name.Name
		if byName[name] == nil {
			names = append(names, name)
		}
		byName[name] = append(byName[name], f)
	}
	var groups [][]*codeFile
	for _, name := range names {
		var here []*codeFile
		for _, f := range byName[name] {
			if f.match {
				here = append(here, f)
			}
		}
		if len(here) > 0 {
			groups = append(groups, here)
		}
		if len(here) < len(byName[name]) {
			groups = append(groups, append(here[:len(here):len(here)], others(byName[name])...))
		}
	}
	return groups
}

func others(files []*codeFile) []*codeFile {
	var list []*codeFile
	for _, f := range files {
		if !f.match {
			list = append(list, f)
		}
	}
	return list
}

// check finds the types of a package. Mistakes in it are for the compiler to report.
func (r *codeReader) check(folder string, files []*codeFile, info *types.Info) *types.Package {
	list := make([]*ast.File, len(files))
	for i, f := range files {
		list[i] = f.file
	}
	config := types.Config{Importer: r, Error: func(error) {}, FakeImportC: true, DisableUnusedImportCheck: true}
	pkg, _ := config.Check(pathpkg.Join(r.module, folder), r.fset, list, info)
	if pkg == nil {
		pkg = types.NewPackage(folder, files[0].file.Name.Name)
	}
	return pkg
}

// Import gives the types of a package that another imports: of the project, or of the standard library.
// Of any other package it knows only the name.
func (r *codeReader) Import(path string) (*types.Package, error) {
	if pkg := r.checked[path]; pkg != nil {
		return pkg, nil
	}
	if r.module != "" && within(path, r.module) {
		folder := pathpkg.Clean("./" + strings.TrimPrefix(strings.TrimPrefix(path, r.module), "/"))
		var files []*codeFile
		for _, f := range r.folders[folder] {
			if f.match && !strings.HasSuffix(f.name, "_test.go") {
				files = append(files, f)
			}
		}
		if len(files) > 0 {
			r.checked[path] = types.NewPackage(path, files[0].file.Name.Name) // for packages that import each other
			r.checked[path] = r.check(folder, files, nil)
			return r.checked[path], nil
		}
	}
	if r.std != nil && r.std.Has(path) {
		return r.std.Import(path)
	}
	pkg := types.NewPackage(path, importName(path))
	pkg.MarkComplete()
	r.checked[path] = pkg
	return pkg, nil
}

// place returns the file, the line and its text of a position.
func (r *codeReader) place(pos token.Pos) (string, int, string) {
	at := r.fset.PositionFor(pos, false)
	for _, f := range r.folders[pathpkg.Dir(at.Filename)] {
		if f.name == at.Filename && at.Line >= 1 && at.Line <= len(f.lines) {
			return at.Filename, at.Line, strings.TrimSpace(f.lines[at.Line-1])
		}
	}
	return at.Filename, at.Line, ""
}

// origin is the thing itself for one of a generic type or function with its types filled in.
func origin(obj types.Object) types.Object {
	switch obj := obj.(type) {
	case *types.Func:
		return obj.Origin()
	case *types.Var:
		return obj.Origin()
	}
	return obj
}

// codeName returns the name of a definition, with its type when it is a method or a field, and what it
// is. Of a variable in a function there is no kind: only the function can use it.
func codeName(obj types.Object, pkg *types.Package, files []*codeFile) (name, kind string) {
	switch obj := obj.(type) {
	case *types.Func:
		if recv := obj.Signature().Recv(); recv != nil {
			t := recv.Type()
			if p, ok := t.(*types.Pointer); ok {
				t = p.Elem()
			}
			if named, ok := t.(*types.Named); ok {
				return named.Obj().Name() + "." + obj.Name(), "method"
			}
			return obj.Name(), "method"
		}
		return obj.Name(), "func"
	case *types.TypeName:
		if obj.Parent() == pkg.Scope() {
			return obj.Name(), "type"
		}
	case *types.Const:
		if obj.Parent() == pkg.Scope() {
			return obj.Name(), "const"
		}
	case *types.Var:
		if obj.IsField() {
			if owner := enclosingType(files, obj.Pos()); owner != "" {
				return owner + "." + obj.Name(), "field"
			}
			return obj.Name(), "field"
		}
		if obj.Parent() == pkg.Scope() {
			return obj.Name(), "var"
		}
	}
	return "", ""
}

// enclosing returns the function that a position is in, as get or fetcher.get.
func enclosing(files []*codeFile, pos token.Pos) string {
	for _, f := range files {
		if pos < f.file.FileStart || pos > f.file.FileEnd {
			continue
		}
		for _, decl := range f.file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || pos < fn.Pos() || pos > fn.End() {
				continue
			}
			if fn.Recv != nil && len(fn.Recv.List) == 1 {
				t := fn.Recv.List[0].Type
				if star, ok := t.(*ast.StarExpr); ok {
					t = star.X
				}
				if id := calledName(t); id != nil {
					return id.Name + "." + fn.Name.Name
				}
			}
			return fn.Name.Name
		}
	}
	return ""
}

// enclosingType returns the type whose declaration a position is in.
func enclosingType(files []*codeFile, pos token.Pos) string {
	for _, f := range files {
		if pos < f.file.FileStart || pos > f.file.FileEnd {
			continue
		}
		name := ""
		ast.Inspect(f.file, func(n ast.Node) bool {
			if spec, ok := n.(*ast.TypeSpec); ok && spec.Pos() <= pos && pos <= spec.End() {
				name = spec.Name.Name
			}
			return true
		})
		return name
	}
	return ""
}

// calledName is the last name of a function that is called, or of a type, also one with types filled in.
func calledName(e ast.Expr) *ast.Ident {
	switch e := e.(type) {
	case *ast.Ident:
		return e
	case *ast.SelectorExpr:
		return e.Sel
	case *ast.ParenExpr:
		return calledName(e.X)
	case *ast.IndexExpr:
		return calledName(e.X)
	case *ast.IndexListExpr:
		return calledName(e.X)
	}
	return nil
}
