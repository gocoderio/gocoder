//go:build !wasm

package main

import (
	"os"
	"testing"
)

// TestMain removes the temporary folder prepareFiles made for the tests.
func TestMain(m *testing.M) {
	code := m.Run()
	removeFiles()
	os.Exit(code)
}

// TestRunPath runs example programs from the embedded home/src folder
// and checks what they print.
func TestRunPath(t *testing.T) {
	tests := []struct {
		path, button, args, want string
	}{
		// xgoAES prints its first argument.
		{"home/src/github.com/dougwatson/xgoAES", "run", "Doug", "Doug\n"},
	}
	for _, tt := range tests {
		if got := runPath(tt.path, tt.button, tt.args); got != tt.want {
			t.Errorf("runPath(%q, %q, %q) = %q, want %q", tt.path, tt.button, tt.args, got, tt.want)
		}
	}
}
