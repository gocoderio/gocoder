//go:build ignore

// Makes src.zip, the example sources that are embedded in GoCoder, from the folder home/src.
// It is in Go because not every computer that builds GoCoder has the zip command. The same
// files always give the same src.zip: it does not hold their times.
//
// scripts/build.sh runs this, in the folder of the repository.
package main

import (
	"archive/zip"
	"compress/flate"
	"io"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"strings"
)

func main() {
	out, err := os.Create("src.zip")
	check(err)
	w := zip.NewWriter(out)
	w.RegisterCompressor(zip.Deflate, func(w io.Writer) (io.WriteCloser, error) {
		return flate.NewWriter(w, flate.BestCompression)
	})
	check(filepath.WalkDir("home/src", func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if strings.HasSuffix(path, ".git") { // of a submodule
			if entry.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		if entry.IsDir() {
			return nil
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		file, err := w.Create(strings.TrimPrefix(filepath.ToSlash(path), "home/"))
		if err != nil {
			return err
		}
		_, err = file.Write(data)
		return err
	}))
	check(w.Close())
	check(out.Close())
}

func check(err error) {
	if err != nil {
		log.Fatal("srczip: ", err)
	}
}
