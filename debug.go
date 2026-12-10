package main

import (
	"fmt"
	"os"
)

// debug turns on diagnostic logging. In the browser the output goes to the
// developer console, so it stays off for normal use.
const debug = false

// debugln logs its arguments like fmt.Println when debug is on.
func debugln(a ...any) {
	if debug {
		fmt.Println(a...)
	}
}

// debugf logs like fmt.Printf when debug is on.
func debugf(format string, a ...any) {
	if debug {
		fmt.Printf(format, a...)
	}
}

// logError reports a real failure. Unlike debugln it always prints, to stderr
// (the browser console when running in the page).
func logError(a ...any) {
	fmt.Fprintln(os.Stderr, append([]any{"gocoder:"}, a...)...)
}
