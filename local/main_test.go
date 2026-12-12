package main

import (
	"bufio"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
)

// start serves GoCoder for a test and returns its address.
func start(t *testing.T, private bool) string {
	t.Helper()
	site := t.TempDir()
	os.MkdirAll(site+"/app/js", 0o755)
	os.WriteFile(filepath.Join(site, "app/index.html"), []byte("<html><head><title>x</title></head></html>"), 0o644)
	os.WriteFile(filepath.Join(site, "app/js/a.js"), []byte("1"), 0o644)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	handler, err := newServer(site, listener.Addr().(*net.TCPAddr).Port, private)
	if err != nil {
		t.Fatal(err)
	}
	ts := &httptest.Server{Listener: listener, Config: &http.Server{Handler: handler}}
	ts.Start()
	t.Cleanup(ts.Close)
	return ts.URL
}

// do sends a request as GoCoder's page does. Headers replace or add to what it sends; "" removes one.
func do(t *testing.T, method, address, body string, headers map[string]string) (*http.Response, string) {
	t.Helper()
	r, err := http.NewRequest(method, address, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	r.Header.Set("Sec-Fetch-Dest", "empty")
	for name, value := range headers {
		if r.Header.Set(name, value); value == "" {
			r.Header.Del(name)
		}
		if name == "Host" {
			r.Host = value
		}
	}
	response, err := http.DefaultTransport.RoundTrip(r)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	data, _ := io.ReadAll(response.Body)
	return response, string(data)
}

func TestPage(t *testing.T) {
	at := start(t, false)
	if r, _ := do(t, "GET", at+"/", "", nil); r.Header.Get("Location") != "/app/" {
		t.Error("/ does not lead to /app/")
	}
	r, page := do(t, "GET", at+"/app/", "", nil)
	if r.StatusCode != 200 || !strings.Contains(page, "<head>"+pageSetting+"<title>") || r.Header.Get("Content-Length") != strconv.Itoa(len(page)) {
		t.Errorf("status %d, page %q", r.StatusCode, page)
	}
	if _, script := do(t, "GET", at+"/app/js/a.js", "", nil); script != "1" {
		t.Errorf("a script was changed: %q", script)
	}
}

func TestProxyPassesOn(t *testing.T) {
	var got *http.Request
	var gotBody string
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r
		data, _ := io.ReadAll(r.Body)
		gotBody = string(data)
		w.Header().Set("Set-Cookie", "a=b")
		w.Header().Set("Access-Control-Allow-Origin", "https://other.example")
		w.Header().Set("X-Own", "yes")
		w.WriteHeader(http.StatusTeapot)
		io.WriteString(w, "hello")
	}))
	defer site.Close()
	at := start(t, true)
	r, body := do(t, "POST", at+"/proxy/"+site.URL+"/a%2Fb//c?x=1&y=https://z/", "data", map[string]string{
		"Authorization": "key", "Cookie": "secret", "Origin": at, "Referer": at, "Range": "bytes=0-9"})
	if r.StatusCode != http.StatusTeapot || body != "hello" || r.Header.Get("X-Own") != "yes" {
		t.Errorf("got %d %q %v", r.StatusCode, body, r.Header)
	}
	if r.Header.Get("Set-Cookie") != "" || r.Header.Get("Access-Control-Allow-Origin") != "" || !strings.HasPrefix(r.Header.Get("Content-Security-Policy"), "sandbox") {
		t.Errorf("headers of the answer: %v", r.Header)
	}
	if got.Method != "POST" || got.RequestURI != "/a%2Fb//c?x=1&y=https://z/" || gotBody != "data" || got.ContentLength != 4 {
		t.Errorf("the site got %s %s %q", got.Method, got.RequestURI, gotBody)
	}
	if got.Header.Get("Authorization") != "key" || got.Header.Get("Range") != "bytes=0-9" {
		t.Errorf("a header is missing: %v", got.Header)
	}
	for _, name := range []string{"Cookie", "Origin", "Referer", "Sec-Fetch-Site"} {
		if got.Header.Get(name) != "" {
			t.Errorf("%s was passed on", name)
		}
	}
}

func TestProxyRefuses(t *testing.T) {
	at := start(t, false)
	for _, tt := range []struct {
		address string
		headers map[string]string
		status  int
	}{
		{"/proxy/https://example.com/", map[string]string{"Sec-Fetch-Site": "cross-site"}, 403},
		{"/proxy/https://example.com/", map[string]string{"Sec-Fetch-Site": "same-site"}, 403}, // another port
		{"/proxy/https://example.com/", map[string]string{"Sec-Fetch-Site": "none"}, 403},      // opened by the user
		{"/proxy/https://example.com/", map[string]string{"Sec-Fetch-Site": ""}, 403},
		{"/proxy/https://example.com/", map[string]string{"Sec-Fetch-Dest": "document"}, 403},
		{"/proxy/https://example.com/", map[string]string{"Host": "evil.example"}, 403},
		{"/app/", map[string]string{"Host": "evil.example"}, 403},
		{"/proxy/", nil, 400},
		{"/proxy/file:///etc/passwd", nil, 400},
		{"/proxy/ftp://example.com/", nil, 400},
		{"/proxy/https://user:pass@example.com/", nil, 400},
		{"/proxy/http://localhost:8332/", nil, 403},
		{"/proxy/http://127.0.0.1:8332/", nil, 403},
		{"/proxy/http:/127.0.0.1/", nil, 403},
		{"/proxy/http://127.1/", nil, 0},
		{"/proxy/http://2130706433/", nil, 0},
		{"/proxy/http://[::1]/", nil, 403},
		{"/proxy/http://[::ffff:127.0.0.1]/", nil, 403},
		{"/proxy/http://169.254.169.254/latest/meta-data/", nil, 403},
		{"/proxy/192.168.1.1/", nil, 403},
	} {
		r, body := do(t, "GET", at+tt.address, "", tt.headers)
		if tt.status == 0 { // how such a number is read depends on the system: it may not work
			if r.StatusCode != 403 && r.StatusCode != 502 {
				t.Errorf("%s: %d %q", tt.address, r.StatusCode, body)
			}
		} else if r.StatusCode != tt.status {
			t.Errorf("%s %v: got %d %q, want %d", tt.address, tt.headers, r.StatusCode, body, tt.status)
		}
	}
}

// A public name that leads to this computer is refused when it connects.
func TestDialIsGuarded(t *testing.T) {
	site := httptest.NewServer(http.NotFoundHandler())
	defer site.Close()
	for private, want := range map[bool]bool{false: false, true: true} {
		r, _ := http.NewRequest("GET", site.URL, nil)
		response, err := newTransport(private).(ways).direct.RoundTrip(r)
		if (err == nil) != want {
			t.Errorf("private %v: %v", private, err)
		}
		if err == nil {
			response.Body.Close()
		}
	}
}

func TestRedirects(t *testing.T) {
	var got http.Header
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got = r.Header.Clone()
		io.WriteString(w, "there")
	}))
	defer other.Close()
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/same":
			http.Redirect(w, r, "/here", http.StatusFound)
		case "/here":
			got = r.Header.Clone()
			io.WriteString(w, "here")
		case "/away":
			http.Redirect(w, r, other.URL, http.StatusFound)
		case "/post":
			http.Redirect(w, r, "/here", http.StatusTemporaryRedirect)
		case "/loop":
			http.Redirect(w, r, "/loop", http.StatusFound)
		case "/file":
			w.Header().Set("Location", "file:///etc/passwd")
			w.WriteHeader(http.StatusFound)
		}
	}))
	defer site.Close()
	at := start(t, true) + "/proxy/" + site.URL
	key := map[string]string{"X-Api-Key": "key", "Accept": "text/x"}
	if _, body := do(t, "GET", at+"/same", "", key); body != "here" || got.Get("X-Api-Key") != "key" || got.Get("Referer") != "" {
		t.Errorf("same site: %q %v", body, got)
	}
	if _, body := do(t, "GET", at+"/away", "", key); body != "there" || got.Get("X-Api-Key") != "" || got.Get("Accept") != "text/x" {
		t.Errorf("another site: %q %v", body, got)
	}
	for _, path := range []string{"/loop", "/file"} {
		if r, body := do(t, "GET", at+path, "", nil); r.StatusCode < 400 {
			t.Errorf("%s: %d %q", path, r.StatusCode, body)
		}
	}
	if r, body := do(t, "POST", at+"/post", "data", nil); r.StatusCode != 502 || r.Header.Get("Location") != "" {
		t.Errorf("post: %d %q", r.StatusCode, body)
	}
}

// What a site sends bit by bit arrives bit by bit.
func TestStreams(t *testing.T) {
	next := make(chan bool)
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "one\n")
		w.(http.Flusher).Flush()
		<-next
		io.WriteString(w, "two\n")
	}))
	defer site.Close()
	r, _ := http.NewRequest("GET", start(t, true)+"/proxy/"+site.URL, nil)
	r.Header.Set("Sec-Fetch-Site", "same-origin")
	r.Header.Set("Sec-Fetch-Dest", "empty")
	response, err := http.DefaultTransport.RoundTrip(r)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	lines := bufio.NewReader(response.Body)
	if line, _ := lines.ReadString('\n'); line != "one\n" { // waits for ever if it is kept back
		t.Errorf("got %q", line)
	}
	next <- true
	if line, _ := lines.ReadString('\n'); line != "two\n" {
		t.Errorf("got %q", line)
	}
}

func TestIsPublic(t *testing.T) {
	for address, want := range map[string]bool{
		"93.184.216.34": true, "2606:4700::1111": true,
		"10.0.0.1": false, "172.16.0.1": false, "192.168.0.1": false, "100.64.0.1": false, "0.0.0.0": false,
		"169.254.1.1": false, "224.0.0.1": false, "255.255.255.255": false, "::": false, "::1": false, "fe80::1": false,
		"fd00::1": false, "::ffff:10.0.0.1": false, "64:ff9b::a00:1": false, "2002:a00:1::": false,
	} {
		if got := isPublic(netip.MustParseAddr(address)); got != want {
			t.Errorf("isPublic(%s) = %v", address, got)
		}
	}
}

// PRIVACY: nothing about a request is logged, and errors for programs do not have the address.
func TestLogsNothing(t *testing.T) {
	var logged strings.Builder
	log.SetOutput(&logged)
	defer log.SetOutput(os.Stderr)
	closed := httptest.NewServer(nil)
	address := closed.URL
	closed.Close()
	r, body := do(t, "GET", start(t, true)+"/proxy/"+address+"/?key=secret", "", nil)
	if r.StatusCode != 502 || strings.Contains(body, "secret") || strings.Contains(body, "127.0.0.1") {
		t.Errorf("got %d %q", r.StatusCode, body)
	}
	if logged.Len() > 0 {
		t.Errorf("logged %q", logged.String())
	}
	source, err := os.ReadFile("main.go")
	if err != nil {
		t.Fatal(err)
	}
	_, server, _ := strings.Cut(string(source), "// server is GoCoder's page")
	for _, call := range []string{"log.Print", "log.Fatal", "fmt.Print", "\tprintln(", "os.Stdout", "os.Stderr"} {
		if strings.Contains(server, call) {
			t.Errorf("main.go uses %s where it handles requests", call)
		}
	}
}
