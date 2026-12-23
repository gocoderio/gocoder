package main

import (
	"fmt"
	"os"
	"strings"
	"testing"
)

// usesText writes what whoUses found, a line for each thing and each use.
func usesText(t *testing.T, name string) string {
	t.Helper()
	found, unsure, err := whoUses("home/src/usestest", name, buildContext())
	if err != nil {
		return err.Error()
	}
	var out strings.Builder
	for _, f := range found {
		fmt.Fprintf(&out, "%s %s %s:%d\n", f.Kind, f.Name, f.File, f.Line)
		for _, u := range f.Uses {
			fmt.Fprintf(&out, "  %s:%d in %q call %v\n", u.File, u.Line, u.In, u.Call)
		}
	}
	for _, u := range unsure {
		fmt.Fprintf(&out, "unsure %s:%d\n", u.File, u.Line)
	}
	return out.String()
}

func TestWhoUses(t *testing.T) {
	t.Cleanup(func() { os.RemoveAll("home/src/usestest") })
	for name, text := range map[string]string{
		"go.mod": "module app\n",
		"a.go": "package main\n\nimport (\n\t\"app/store\"\n\t\"example.com/other\"\n\t\"strings\"\n)\n\n// get is in this comment.\ntype box struct{ size int }\n\nfunc (b *box) get() int { return b.size }\n\n" +
			"func get() string { return \"get\" }\n\nfunc main() {\n\tb := &box{size: 1}\n\tb.get()\n\tf := b.get\n\t_ = f\n\tprintln(get(), strings.ToUpper(\"get\"))\n\tstore.Open().Get()\n\tother.New().Get()\n}\n",
		"b_plan9.go":        "package main\n\nfunc onPlan9() { get() }\n",
		"a_test.go":         "package main\n\nfunc helper() { get() }\n",
		"store/store.go":    "package store\n\ntype Store[T any] struct{ v T }\n\nfunc (s Store[T]) Get() T { return s.v }\n\nfunc Open() Store[int] { return Store[int]{} }\n",
		"vendor/x/x.go":     "package x\n\nfunc get() { get() }\n",
		"broken/broken.go":  "package broken\n\nfunc broken() { get( }\n",
		"zz_gocoder_x.go":   "package main\n\nfunc init() { get() }\n",
		"store/str_test.go": "package store_test\n\nimport \"app/store\"\n\nfunc use() { store.Open() }\n",
	} {
		if err := dfs.WriteFile("home/src/usestest/"+name, []byte(text), 0o666); err != nil {
			t.Fatal(err)
		}
	}
	for name, want := range map[string]string{
		"box.get": "method box.get a.go:12\n  a.go:18 in \"main\" call true\n  a.go:19 in \"main\" call false\n",
		"get": "method box.get a.go:12\n  a.go:18 in \"main\" call true\n  a.go:19 in \"main\" call false\n" +
			"func get a.go:14\n  a.go:21 in \"main\" call true\n  a_test.go:3 in \"helper\" call true\n  b_plan9.go:3 in \"onPlan9\" call true\n",
		"Get":        "method Store.Get store/store.go:5\n  a.go:22 in \"main\" call true\nunsure a.go:23\n",
		"store.Open": "func Open store/store.go:7\n  a.go:22 in \"main\" call true\n  store/str_test.go:5 in \"use\" call true\n",
		"size":       "field box.size a.go:10\n  a.go:12 in \"box.get\" call false\n  a.go:17 in \"main\" call false\n",
		"box":        "type box a.go:10\n  a.go:12 in \"box.get\" call false\n  a.go:17 in \"main\" call false\n",
		"nothing":    "",
	} {
		if got := usesText(t, name); got != want {
			t.Errorf("%s: got\n%s\nwant\n%s", name, got, want)
		}
	}
	if _, _, err := whoUses("home/src/usestest/none", "get", buildContext()); err == nil {
		t.Error("a folder that is not there has no error")
	}
}
