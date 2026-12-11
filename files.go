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
// Paths are relative, like home/src/github.com/gocoderio/tour.
type fileSystem struct{}

// dfs (Doug's file system) is GoCoder's file system. Programs can also reach it as easyFS
// (import . "fs/fs"), the name it had when it was an easyfs.MapFS.
var dfs fileSystem

// Open makes fileSystem an fs.FS, so yaegi can load source code from it.
func (fileSystem) Open(name string) (fs.File, error)          { return os.Open(name) }
func (fileSystem) ReadFile(name string) ([]byte, error)       { return os.ReadFile(name) }
func (fileSystem) ReadDir(name string) ([]fs.DirEntry, error) { return os.ReadDir(name) }
func (fileSystem) Stat(name string) (fs.FileInfo, error)      { return os.Stat(name) }

// WriteFile writes a file, creating its folders first if needed.
func (fileSystem) WriteFile(name string, data []byte, perm fs.FileMode) error {
	if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
		return err
	}
	return os.WriteFile(name, data, perm)
}

// Mkdir creates a folder and any missing parents.
func (fileSystem) Mkdir(name string, perm fs.FileMode) error {
	return os.MkdirAll(name, perm)
}
