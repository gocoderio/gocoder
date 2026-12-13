package main

import (
	"io/fs"
	"os"
	"path/filepath"
)

// fileSystem is where GoCoder keeps the example code and the user's files.
// It uses Go's os package, so it is whatever file system os has: in the
// browser that is easyfs.js (web/app/wasm/easyfs.js), which keeps the files
// in memory; when run natively it is a temporary folder (see gocoder_native.go).
// Paths are relative to filesRoot, like home/src/github.com/gocoderio/tour.
type fileSystem struct{}

// filesRoot is the folder that has home in it. GoCoder's paths do not depend on the current
// folder, which is the program's own while one runs.
var filesRoot = "/"

func rooted(name string) string {
	if filepath.IsAbs(name) {
		return name
	}
	return filepath.Join(filesRoot, name)
}

// dfs (Doug's file system) is GoCoder's file system. Programs reach the same files
// through Go's os package.
var dfs fileSystem

// ownWrite is set in gocoder_wasm.go. It is called before GoCoder itself writes a file, and what
// it returns after that: limitWrites is not for those.
var ownWrite = func() func() { return func() {} }

// Open makes fileSystem an fs.FS.
func (fileSystem) Open(name string) (fs.File, error)          { return os.Open(rooted(name)) }
func (fileSystem) ReadFile(name string) ([]byte, error)       { return os.ReadFile(rooted(name)) }
func (fileSystem) ReadDir(name string) ([]fs.DirEntry, error) { return os.ReadDir(rooted(name)) }
func (fileSystem) Stat(name string) (fs.FileInfo, error)      { return os.Stat(rooted(name)) }

// WriteFile writes a file, creating its folders first if needed.
func (fileSystem) WriteFile(name string, data []byte, perm fs.FileMode) error {
	defer ownWrite()()
	name = rooted(name)
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		return err
	}
	return os.WriteFile(name, data, perm)
}

// Mkdir creates a folder and any missing parents.
func (fileSystem) Mkdir(name string, perm fs.FileMode) error {
	defer ownWrite()()
	return os.MkdirAll(rooted(name), perm)
}
