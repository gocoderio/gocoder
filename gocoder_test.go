package main

import (
	"os"
	"testing"
)

type addTest struct {
	path, button, argString, expected string
}

var addTests = []addTest{
	//argString is not working for tests, so leave it blank for now
	////{"home/src/github.com/dougwatson/xgoAES", "run", "Doug", "Doug\n"}, //program_name first_arg
	//{"home/src/github.com/dougwatson/xdfs", "run", "", "INSIDE README.md= # dfs\n"},
	//{"home/src/github.com/dougwatson/xhello", "run", "Hello,World", "dlroW,olleH\nimport pkg: HELO from bar.go\n"},
}

func TestPath(t *testing.T) {
	os.Setenv("FS", "easyfs")
	for _, test := range addTests {
		if output := runPath(test.path, test.button, test.argString); output != test.expected {
			t.Errorf("Output %q not equal to expected %q", output, test.expected)
		}
	}
}
