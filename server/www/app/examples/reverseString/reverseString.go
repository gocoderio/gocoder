package main

import (
	"fmt"
	"testing"
)

func main() {
	str := "hello"
	println(doIt(str))
}
func doIt(str string) string {
	rev := make([]byte, len(str))
	for i := 0; i < len(str); i++ {
		rev[i] = str[len(str)-1-i]
	}
	return string(rev)
}

func Test(t *testing.T) {
	var tests = []struct {
		str, want string
	}{
		{"maga", "agam"},
		{"", ""},
		{"a", "a"},
		{"stressed", "desserts"},
		{"zzz", "zzz"},
	}

	for _, tt := range tests {
		testname := fmt.Sprintf("%v", tt.str)
		t.Run(testname, func(t *testing.T) {
			ans := doIt(tt.str)
			if ans != tt.want {
				t.Errorf("got %v, want %v", ans, tt.want)
			}
		})
	}
}
