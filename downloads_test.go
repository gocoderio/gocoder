//go:build !wasm

package main

import (
	"archive/zip"
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

// A zip from GitHub lists its folders too, each before what is in it.
func TestUnzipFolders(t *testing.T) {
	t.Cleanup(func() { os.RemoveAll("home/src/zipfolders") })
	var data bytes.Buffer
	archive := zip.NewWriter(&data)
	for _, name := range []string{"app-main/", "app-main/go.mod", "app-main/core/", "app-main/core/a.go", "app-main/empty/"} {
		file, err := archive.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.HasSuffix(name, "/") {
			file.Write([]byte(name))
		}
	}
	archive.Close()
	if err := unzip(data.Bytes(), "home/src/zipfolders", false); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"app-main/go.mod", "app-main/core/a.go"} {
		if text, err := dfs.ReadFile("home/src/zipfolders/" + name); string(text) != name {
			t.Errorf("%s: got %q, %v", name, text, err)
		}
	}
	for _, name := range []string{"app-main", "app-main/core", "app-main/empty"} {
		if info, err := dfs.Stat("home/src/zipfolders/" + name); err != nil || !info.IsDir() {
			t.Errorf("%s is not a folder: %v", name, err)
		}
	}
}

// When the browser refuses a download, it goes through GoCoder's proxy.
func TestFetchThroughProxy(t *testing.T) {
	fakeProxy(t, nil, map[string]map[string]string{"example.com/big@v1.0.0": {"big.go": version("big", "1")}})
	real, refusing := moduleProxy, "http://127.0.0.1:1/"
	var through []string
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		address := strings.TrimPrefix(r.URL.String(), "/")
		through = append(through, address)
		resp, err := http.Get(strings.Replace(address, refusing, real, 1))
		if err != nil {
			t.Error(err)
			return
		}
		defer resp.Body.Close()
		w.WriteHeader(resp.StatusCode)
		io.Copy(w, resp.Body)
	}))
	defer proxy.Close()
	old := PROXY
	defer func() { PROXY = old }()
	f := &fetcher{ctx: context.Background()}

	PROXY = proxy.URL + "/"
	if _, err := f.archive("example.com/big", "v1.0.0"); err != nil || len(through) != 0 {
		t.Errorf("a download that works: %v, through the proxy: %q", err, through)
	}
	moduleProxy = refusing
	if _, err := f.archive("example.com/big", "v1.0.0"); err != nil || len(through) != 1 {
		t.Errorf("a refused download: %v, through the proxy: %q", err, through)
	}
	if _, err := f.archive("example.com/none", "v1.0.0"); err != errNoModule {
		t.Errorf("a module that is not there: %v", err)
	}
	PROXY = ""
	if _, err := f.archive("example.com/big", "v1.0.0"); err == nil || !strings.Contains(err.Error(), "could not download it") {
		t.Errorf("without a proxy: %v", err)
	}
}
