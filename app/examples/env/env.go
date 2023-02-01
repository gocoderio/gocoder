package main

import "runtime"
import "runtime/debug"
import "fmt"
import "os"

func main() {
	arr := os.Environ()
	fmt.Printf("Environ= %+v\n", arr)
	fmt.Printf("Getpagesize= %+v\n", os.Getpagesize())
	println("Version=", runtime.Version())
	i, ok := debug.ReadBuildInfo()
        fmt.Printf("%+v, %v\n", i, ok)
	println("NumCPU=", runtime.NumCPU())
}
