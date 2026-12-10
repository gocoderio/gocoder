package main

import (
	"os"
	"testing"
)

// TestRunPath runs example programs from the embedded home/src folder
// and checks what they print.
func TestRunPath(t *testing.T) {
	os.Setenv("FS", "easyfs")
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
