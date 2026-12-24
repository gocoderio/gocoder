package main

// Wails apps (https://wails.io): a Go program whose window is a web page. GoCoder uses Wails itself,
// with a window for the browser added (overlays.go), which the page shows (web/app/js/wails.js). Two
// things are for each program. Wails finds the methods that the program binds, for its page to call,
// with package reflect, which does not see the methods of a program that yaegi runs: so GoCoder
// writes a file that calls them. And the program embeds its built page, frontend/dist, which GoCoder
// does not need, as it builds the page itself: so a file stands in for it when it is not there.

import (
	"fmt"
	"go/ast"
	"go/build"
	"go/parser"
	"go/printer"
	"go/token"
	pathpkg "path"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

const (
	wailsModule = "github.com/wailsapp/wails/v2"
	wailsFile   = "zz_gocoder_wails.go"
	embedFile   = "zz_gocoder_embed.txt" // in a folder that the program embeds and that is not there
)

// goPackage is the parsed files of a package that are for this system, without its tests.
type goPackage struct {
	name  string
	files []*ast.File
}

func parsePackage(bctx build.Context, dir string) goPackage {
	var pkg goPackage
	entries, _ := dfs.ReadDir(dir)
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") || strings.HasPrefix(name, "zz_gocoder_") {
			continue
		}
		if ok, err := bctx.MatchFile(dir, name); err != nil || !ok {
			continue
		}
		data, err := dfs.ReadFile(dir + "/" + name)
		if err != nil {
			continue
		}
		file, err := parser.ParseFile(token.NewFileSet(), name, data, parser.ParseComments|parser.SkipObjectResolution)
		if err != nil {
			continue // yaegi reports it
		}
		pkg.name = file.Name.Name
		pkg.files = append(pkg.files, file)
	}
	return pkg
}

func (p goPackage) imports(path string) bool {
	for _, file := range p.files {
		for _, spec := range file.Imports {
			if got, _ := strconv.Unquote(spec.Path.Value); got == path {
				return true
			}
		}
	}
	return false
}

// wailsSources returns the files that a Wails app needs while it loads, by their names, or nil when
// the program in the folder dir is not one.
func wailsSources(bctx build.Context, dir string) map[string]string {
	program := parsePackage(bctx, dir)
	if !program.imports(wailsModule) {
		return nil
	}
	w := &wailsBinder{names: map[string]string{}, taken: map[string]bool{}}
	w.add(program, "")
	// The packages of the app's own module, which can have the structs that it binds.
	if own := ownModule(dir); own != nil {
		seen := map[string]bool{}
		for _, file := range program.files {
			for _, spec := range file.Imports {
				path, _ := strconv.Unquote(spec.Path.Value)
				if path == own.Path || !within(path, own.Path) || seen[path] {
					continue
				}
				seen[path] = true
				w.add(parsePackage(bctx, srcDir+"/"+own.Folder+strings.TrimPrefix(path, own.Path)), path)
			}
		}
	}
	sources := map[string]string{dir + "/" + wailsFile: w.source()}
	for _, name := range missingEmbeds(program, dir) {
		sources[name] = "GoCoder builds the page of this app itself.\n"
	}
	return sources
}

// missingEmbeds returns a file for each folder that the program embeds and that is not there.
func missingEmbeds(program goPackage, dir string) []string {
	var names []string
	embed := regexp.MustCompile(`(?m)^//go:embed[ \t]+(.+)$`)
	for _, file := range program.files {
		for _, group := range file.Comments {
			for _, comment := range group.List {
				m := embed.FindStringSubmatch(comment.Text)
				if m == nil {
					continue
				}
				for _, pattern := range strings.Fields(m[1]) {
					pattern = strings.TrimPrefix(strings.Trim(pattern, "\"`"), "all:")
					if strings.ContainsAny(pattern, "*?[") {
						pattern = pathpkg.Dir(pattern)
					}
					name := dir + "/" + pathpkg.Clean(pattern)
					if _, err := dfs.Stat(name); err != nil && within(name, dir) {
						names = append(names, name+"/"+embedFile)
					}
				}
			}
		}
	}
	return names
}

// wailsBinder writes the file that calls the methods of the program's types.
type wailsBinder struct {
	names map[string]string // import path -> its name in the file
	taken map[string]bool   // import paths that the file uses
	cases []string
}

// use returns the name of the package path in the file.
func (w *wailsBinder) use(path string) string {
	if w.names[path] == "" {
		w.names[path] = fmt.Sprintf("p%d", len(w.names))
	}
	w.taken[path] = true
	return w.names[path]
}

// add writes what calls the exported methods of the types of a package. path is what the program
// imports it as, or "" for the program itself.
func (w *wailsBinder) add(pkg goPackage, path string) {
	methods := map[string][]string{} // type -> entries of its map of methods
	pointer := map[string]bool{}     // types with a method of *T: only *T has all of them
	for _, file := range pkg.files {
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Recv == nil || len(fn.Recv.List) != 1 || !fn.Name.IsExported() {
				continue
			}
			recv, star := fn.Recv.List[0].Type, false
			if s, ok := recv.(*ast.StarExpr); ok {
				recv, star = s.X, true
			}
			name, ok := recv.(*ast.Ident) // not a generic type
			if !ok || path != "" && !name.IsExported() {
				continue
			}
			entry, ok := w.method(fn, file, path)
			if !ok {
				continue
			}
			methods[name.Name] = append(methods[name.Name], entry)
			pointer[name.Name] = pointer[name.Name] || star
		}
	}
	names := make([]string, 0, len(methods))
	for name := range methods {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		text := name
		if path != "" {
			text = w.use(path) + "." + name
		}
		// Wails binds pointers to structs only.
		w.cases = append(w.cases, fmt.Sprintf("\tcase *%s:\n\t\treturn gocoder.Bound{Package: %q, Type: %q, Methods: map[string]gocoder.Method{\n%s\t\t}}, true\n",
			text, pkg.name, name, strings.Join(methods[name], "")))
	}
}

// method writes the entry of a method in the map of its type. It is false for a method with a type
// that the file cannot name, which the page then cannot call.
func (w *wailsBinder) method(fn *ast.FuncDecl, file *ast.File, path string) (string, bool) {
	var body strings.Builder
	var args []string
	for _, field := range fn.Type.Params.List {
		typ, dots := field.Type, ""
		if variadic, ok := typ.(*ast.Ellipsis); ok {
			typ, dots = &ast.ArrayType{Elt: variadic.Elt}, "..."
		}
		text, ok := w.typeText(typ, file, path)
		if !ok {
			return "", false
		}
		for range max(len(field.Names), 1) {
			name := fmt.Sprintf("a%d", len(args))
			fmt.Fprintf(&body, "\t\t\t\tvar %s %s\n\t\t\t\tif err := json.Unmarshal(args[%d], &%s); err != nil {\n\t\t\t\t\treturn nil, fmt.Errorf(\"error parsing arguments: %%w\", err)\n\t\t\t\t}\n", name, text, len(args), name)
			args = append(args, name+dots)
		}
	}
	call := "v." + fn.Name.Name + "(" + strings.Join(args, ", ") + ")"
	var results []ast.Expr
	if fn.Type.Results != nil {
		for _, field := range fn.Type.Results.List {
			for range max(len(field.Names), 1) {
				results = append(results, field.Type)
			}
		}
	}
	isError := func(e ast.Expr) bool { id, ok := e.(*ast.Ident); return ok && id.Name == "error" }
	switch {
	case len(results) == 0:
		body.WriteString("\t\t\t\t" + call + "\n\t\t\t\treturn nil, nil\n")
	case len(results) == 1 && isError(results[0]):
		body.WriteString("\t\t\t\treturn nil, " + call + "\n")
	case len(results) == 1:
		body.WriteString("\t\t\t\treturn " + call + ", nil\n")
	case len(results) == 2 && isError(results[1]):
		body.WriteString("\t\t\t\treturn " + call + "\n")
	default: // Wails gives the page nothing for these
		body.WriteString("\t\t\t\t" + call + "\n\t\t\t\treturn nil, nil\n")
	}
	check := fmt.Sprintf("\t\t\t\tif len(args) != %d {\n\t\t\t\t\treturn nil, fmt.Errorf(\"received %%d arguments, expected %d\", len(args))\n\t\t\t\t}\n", len(args), len(args))
	return fmt.Sprintf("\t\t\t%q: func(args []json.RawMessage) (any, error) {\n%s%s\t\t\t},\n", fn.Name.Name, check, body.String()), true
}

// typeText writes a type of a file of the package path as the binder's file names it.
func (w *wailsBinder) typeText(typ ast.Expr, file *ast.File, path string) (string, bool) {
	ok := true
	var name func(e ast.Expr) ast.Expr
	fields := func(list *ast.FieldList) *ast.FieldList {
		if list == nil {
			return nil
		}
		out := &ast.FieldList{}
		for _, f := range list.List {
			out.List = append(out.List, &ast.Field{Names: f.Names, Type: name(f.Type), Tag: f.Tag})
		}
		return out
	}
	name = func(e ast.Expr) ast.Expr {
		switch e := e.(type) {
		case *ast.Ident:
			if path == "" || basicTypes[e.Name] {
				return e
			}
			if !e.IsExported() {
				ok = false
				return e
			}
			return &ast.SelectorExpr{X: ast.NewIdent(w.use(path)), Sel: e}
		case *ast.SelectorExpr:
			from, isName := e.X.(*ast.Ident)
			if !isName {
				ok = false
				return e
			}
			for _, spec := range file.Imports {
				got, _ := strconv.Unquote(spec.Path.Value)
				if spec.Name != nil && spec.Name.Name == from.Name || spec.Name == nil && importName(got) == from.Name {
					return &ast.SelectorExpr{X: ast.NewIdent(w.use(got)), Sel: e.Sel}
				}
			}
			ok = false
			return e
		case *ast.StarExpr:
			return &ast.StarExpr{X: name(e.X)}
		case *ast.ArrayType:
			return &ast.ArrayType{Len: e.Len, Elt: name(e.Elt)}
		case *ast.MapType:
			return &ast.MapType{Key: name(e.Key), Value: name(e.Value)}
		case *ast.StructType:
			return &ast.StructType{Fields: fields(e.Fields)}
		case *ast.InterfaceType:
			if e.Methods == nil || len(e.Methods.List) == 0 {
				return e
			}
		case *ast.ParenExpr:
			return name(e.X)
		case *ast.IndexExpr:
			return &ast.IndexExpr{X: name(e.X), Index: name(e.Index)}
		}
		ok = false // such as a func or a chan, which JSON does not have
		return e
	}
	var text strings.Builder
	if err := printer.Fprint(&text, token.NewFileSet(), name(typ)); err != nil {
		return "", false
	}
	return text.String(), ok
}

// importName is the name of a package in a file that does not give it one: the last part of its
// path, without a version, as in github.com/user/repository/v2 or gopkg.in/yaml.v3.
func importName(path string) string {
	last := pathpkg.Base(path)
	if regexp.MustCompile(`^v\d+$`).MatchString(last) {
		last = pathpkg.Base(pathpkg.Dir(path))
	}
	return strings.TrimPrefix(regexp.MustCompile(`\.v\d+$`).ReplaceAllString(last, ""), "go-")
}

var basicTypes = map[string]bool{
	"any": true, "bool": true, "byte": true, "complex64": true, "complex128": true, "error": true, "float32": true,
	"float64": true, "int": true, "int8": true, "int16": true, "int32": true, "int64": true, "rune": true, "string": true,
	"uint": true, "uint8": true, "uint16": true, "uint32": true, "uint64": true, "uintptr": true,
}

// source returns the whole file.
func (w *wailsBinder) source() string {
	paths := make([]string, 0, len(w.taken))
	for path := range w.taken {
		paths = append(paths, path)
	}
	sort.Strings(paths)
	var imports strings.Builder
	for _, path := range paths {
		fmt.Fprintf(&imports, "\t%s %q\n", w.names[path], path)
	}
	return "// GoCoder writes this file while the app loads: see wails.go of GoCoder.\n\npackage main\n\nimport (\n\t\"encoding/json\"\n\t\"fmt\"\n\n" + imports.String() +
		"\t\"" + wailsModule + "/pkg/gocoder\"\n)\n\nvar _, _ = json.Marshal, fmt.Errorf\n\nfunc init() { gocoder.Find = zzGoCoderFind }\n\n" +
		"func zzGoCoderFind(value any) (gocoder.Bound, bool) {\n\tswitch v := value.(type) {\n" + strings.Join(w.cases, "") + "\tdefault:\n\t\t_ = v\n\t}\n\treturn gocoder.Bound{}, false\n}\n"
}
