// Command mac has the parts of making a Mac app in the browser that are not Go's own compiler and linker. The
// worker web/app/wasm/macbuild.js runs it, as WebAssembly, on files in memory:
//
//	mac plan   says which modules are missing, or which packages to compile, and writes their files
//	mac pack   makes the app of the linked program: icon, Info.plist, signature and zip
//
// Each reads its settings from a file with JSON, and answers in another.
package main

import (
	"encoding/json"
	"fmt"
	"os"
)

func main() {
	if len(os.Args) != 4 {
		fmt.Fprintln(os.Stderr, "usage: mac plan|pack settings.json answer.json")
		os.Exit(2)
	}
	if err := run(os.Args[1], os.Args[2], os.Args[3]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func run(what, settings, answer string) error {
	data, err := os.ReadFile(settings)
	if err != nil {
		return err
	}
	var result any
	switch what {
	case "plan":
		var s planSettings
		if err := json.Unmarshal(data, &s); err != nil {
			return err
		}
		result, err = plan(s)
	case "pack":
		var s packSettings
		if err := json.Unmarshal(data, &s); err != nil {
			return err
		}
		result, err = pack(s)
	default:
		return fmt.Errorf("there is no mac %s", what)
	}
	if err != nil {
		return err
	}
	data, err = json.Marshal(result)
	if err != nil {
		return err
	}
	return os.WriteFile(answer, data, 0o644)
}
