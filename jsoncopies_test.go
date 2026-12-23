//go:build !wasm

package main

import "testing"

// methodsProgram has types whose methods encoding/json and fmt call.
const methodsProgram = `package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

type Focus struct {
	Lines int  ` + "`" + `json:"lines"` + "`" + `
	Dim   bool ` + "`" + `json:"dim"` + "`" + `
}

func (f *Focus) UnmarshalJSON(data []byte) error {
	type alias Focus
	tmp := alias{Lines: 3, Dim: true}
	if err := json.Unmarshal(data, &tmp); err != nil {
		return err
	}
	*f = Focus(tmp)
	return nil
}

type Color int

func (c Color) String() string               { return "color" + strings.Repeat("!", int(c)) }
func (c Color) MarshalText() ([]byte, error) { return []byte(c.String()), nil }

type Meta struct {
	Name  string           ` + "`" + `json:"name"` + "`" + `
	Focus *Focus           ` + "`" + `json:"focus"` + "`" + `
	By    map[string]Focus ` + "`" + `json:"by,omitempty"` + "`" + `
	Color Color            ` + "`" + `json:"color"` + "`" + `
}

type Bad struct{}

func (Bad) MarshalJSON() ([]byte, error) { return nil, errors.New("no") }

func main() {
	var m Meta
	err := json.Unmarshal([]byte(` + "`" + `{"name":"a","focus":{"lines":9},"by":{"x":{"dim":false}}}` + "`" + `), &m)
	fmt.Println(err, m.Name, *m.Focus, m.By["x"])
	var n Meta
	fmt.Println(json.NewDecoder(strings.NewReader(` + "`" + `{"focus":{}}` + "`" + `)).Decode(&n), *n.Focus)
	n.Color = 2
	out, err := json.Marshal(n)
	fmt.Println(string(out), err)
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetIndent("", " ")
	fmt.Println(enc.Encode(map[string]any{"c": Color(1)}), b.String())
	fmt.Printf("%v %s %d\n", n.Color, n.Color, n.Color)
	_, err = json.Marshal(Bad{})
	fmt.Println(err)
}
`

// TestMethodsForJSON checks that Go's packages call the methods of a program's types, as in compiled
// Go, whose output this is: see jsoncopies.go.
func TestMethodsForJSON(t *testing.T) {
	want := "<nil> a {9 true} {3 false}\n<nil> {3 true}\n{\"name\":\"\",\"focus\":{\"lines\":3,\"dim\":true},\"color\":\"color!!\"} <nil>\n<nil> {\n \"c\": \"color!\"\n}\n\ncolor!! color!! 2\njson: error calling MarshalJSON for type main.Bad: no\n"
	const dir = "home/src/gorun_test/methods"
	if err := dfs.WriteFile(dir+"/main.go", []byte(methodsProgram), 0o666); err != nil {
		t.Fatal(err)
	}
	out, errs := gorun(dir, "run", nil, runTimeout)
	if out != want || errs != "" {
		t.Errorf("got:\n%s%s\nwant:\n%s", out, errs, want)
	}
}
