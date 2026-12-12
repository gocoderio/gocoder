// Local serves GoCoder on your own computer, together with a proxy:
//
//	go run github.com/gocoderio/gocoder/local@latest
//
// Programs still run in the browser. What they fetch with $PROXY goes out through your own
// internet connection, and not through proxy.gocoder.io. See README.md in this folder.
//
// PRIVACY: this never logs headers, addresses or request contents. They can hold passwords
// and API keys. The errors that programs get do not hold them either.
package main

import (
	"bytes"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"
)

const (
	proxyPath    = "/proxy/"
	maxRedirects = 10
)

func main() {
	log.SetFlags(0)
	port := flag.Int("port", 7878, "the `port` on this computer")
	site := flag.String("site", "https://gocoder.io", "where GoCoder's page comes from: an `address`, or a folder with a build of it")
	private := flag.Bool("private", false, "let programs also fetch from this computer and its private network")
	flag.Usage = func() {
		fmt.Fprintln(flag.CommandLine.Output(), "Serves GoCoder on this computer, with a proxy for the programs that run in it.")
		flag.PrintDefaults()
	}
	flag.Parse()
	if flag.NArg() > 0 {
		flag.Usage()
		os.Exit(2)
	}

	handler, err := newServer(*site, *port, *private)
	if err != nil {
		log.Fatal(err)
	}
	// Only the addresses of this computer itself, so nobody else can reach it. A browser
	// tries either one for localhost.
	address := net.JoinHostPort("127.0.0.1", strconv.Itoa(*port))
	listener, err := net.Listen("tcp4", address)
	if errors.Is(err, syscall.EADDRINUSE) {
		log.Fatalf("Port %d is in use. Is GoCoder running already? Otherwise choose another port, such as -port %d.", *port, *port+1)
	} else if err != nil {
		log.Fatal(err)
	}
	server := &http.Server{
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		ErrorLog:          log.New(io.Discard, "", 0), // it could hold an address
	}
	if listener6, err := net.Listen("tcp6", net.JoinHostPort("::1", strconv.Itoa(*port))); err == nil {
		go server.Serve(listener6)
	}
	fmt.Printf("GoCoder is at http://localhost:%d/app/  (Ctrl+C stops it)\n", *port)
	if via := upstream("https://example.com/"); via != nil {
		fmt.Printf("Programs fetch through the proxy at %s, from HTTPS_PROXY.\n", via.Host) // not its password
	}
	log.Fatal(server.Serve(listener))
}

// server is GoCoder's page at /app/ and the proxy at /proxy/.
type server struct {
	hosts   map[string]bool // what a browser calls this server
	page    http.Handler
	client  *http.Client
	private bool
}

func newServer(site string, port int, private bool) (*server, error) {
	s := &server{hosts: map[string]bool{}, private: private}
	for _, host := range []string{"localhost", "127.0.0.1", "[::1]"} {
		s.hosts[fmt.Sprintf("%s:%d", host, port)] = true
	}

	from, transport := &url.URL{Scheme: "https", Host: "gocoder.io"}, http.DefaultTransport
	if strings.HasPrefix(site, "https://") || strings.HasPrefix(site, "http://") {
		u, err := url.Parse(strings.TrimSuffix(site, "/"))
		if err != nil || u.Host == "" {
			return nil, errors.New("-site is not a web address")
		}
		from = u
	} else {
		if _, err := os.Stat(site + "/app/index.html"); err != nil {
			return nil, fmt.Errorf("there is no GoCoder in %s: %w", site, err)
		}
		transport = folder{http.NewFileTransport(http.Dir(site))}
	}
	s.page = pageFrom(from, transport)
	s.client = &http.Client{Transport: newTransport(private), CheckRedirect: s.checkRedirect}
	return s, nil
}

// folder is a transport for files that fills in Response.Request, which http.NewFileTransport does not.
type folder struct{ files http.RoundTripper }

func (f folder) RoundTrip(r *http.Request) (*http.Response, error) {
	response, err := f.files.RoundTrip(r)
	if err == nil {
		response.Request = r
	}
	return response, err
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Another website can give its own name the address of this computer. The browser then
	// takes it for the same site, but this header still has the name.
	if !s.hosts[strings.ToLower(r.Host)] {
		http.Error(w, "GoCoder is at http://localhost here.", http.StatusForbidden)
		return
	}
	switch {
	// RequestURI, as r.URL.Path would make one slash of the two in https://
	case strings.HasPrefix(r.RequestURI, proxyPath):
		if err := s.proxy(w, r); err != nil {
			refuse(w, err)
		}
	case r.URL.Path == "/":
		http.Redirect(w, r, "/app/", http.StatusFound)
	case r.Method != http.MethodGet && r.Method != http.MethodHead:
		http.Error(w, "only GET and HEAD", http.StatusMethodNotAllowed)
	default:
		s.page.ServeHTTP(w, r)
	}
}

// pageSetting tells the page (web/app/js/options.js) to use the proxy here.
const pageSetting = `<script>var GOCODER_PROXY = location.origin + "` + proxyPath + `"</script>`

// pageFrom serves the files of GoCoder's page, with pageSetting in the page itself.
func pageFrom(site *url.URL, transport http.RoundTripper) http.Handler {
	return &httputil.ReverseProxy{
		Transport: transport,
		ErrorLog:  log.New(io.Discard, "", 0),
		Rewrite: func(r *httputil.ProxyRequest) {
			r.SetURL(site)
			for name := range r.Out.Header {
				switch name {
				case "Accept", "Accept-Encoding", "If-None-Match", "If-Modified-Since", "Range":
				default:
					r.Out.Header.Del(name)
				}
			}
			r.Out.Header.Set("User-Agent", "gocoder-local")
			if isPage(r.Out.URL.Path) {
				// All of it and not compressed, as it is changed below.
				for _, name := range []string{"If-None-Match", "If-Modified-Since", "Range"} {
					r.Out.Header.Del(name)
				}
				r.Out.Header.Set("Accept-Encoding", "identity")
			}
		},
		ModifyResponse: func(r *http.Response) error {
			for name := range r.Header {
				if dropResponse.MatchString(strings.ToLower(name)) {
					r.Header.Del(name)
				}
			}
			if r.StatusCode != http.StatusOK || !isPage(r.Request.URL.Path) || r.Request.Method == http.MethodHead {
				return nil
			}
			page, err := io.ReadAll(r.Body)
			r.Body.Close()
			if err != nil {
				return err
			}
			page = bytes.Replace(page, []byte("<head>"), []byte("<head>"+pageSetting), 1)
			r.Body = io.NopCloser(bytes.NewReader(page))
			r.ContentLength = int64(len(page))
			r.Header.Set("Content-Length", strconv.Itoa(len(page)))
			r.Header.Set("Cache-Control", "no-cache")
			r.Header.Del("Etag")
			r.Header.Del("Last-Modified")
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			http.Error(w, "Could not load GoCoder from "+site.Host+". Is this computer online?", http.StatusBadGateway)
		},
	}
}

func isPage(path string) bool {
	return strings.HasSuffix(path, "/") || strings.HasSuffix(path, ".html")
}

// ---- The proxy -----------------------------------------------------------------------

// The same as in proxy/worker.js. Request headers that are not passed on: cookies, what the
// browser adds about the page, and what belongs to the connection.
var dropRequest = regexp.MustCompile(`^(cookie2?|host|origin|referer|forwarded|via|connection|keep-alive|te|trailer|transfer-encoding|upgrade|expect|content-length|accept-encoding|true-client-ip|x-real-ip|cdn-loop|proxy-.*|x-forwarded-.*|cf-.*|sec-.*)$`)

// Response headers that are not passed on: cookies, what would change how the browser treats
// GoCoder itself, and what belongs to the connection.
var dropResponse = regexp.MustCompile(`^(set-cookie2?|clear-site-data|strict-transport-security|public-key-pins.*|alt-svc|nel|report-to|reporting-endpoints|service-worker-allowed|refresh|link|content-security-policy.*|cross-origin-.*|access-control-.*|connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade)$`)

// The request headers that are still sent when a site redirects to another one.
var redirectHeaders = map[string]bool{"Accept": true, "Accept-Language": true, "Range": true, "User-Agent": true}

// refused is an answer of the proxy itself, for the program to show.
type refused struct {
	status  int
	message string
}

func (r *refused) Error() string { return r.message }

func refuse(w http.ResponseWriter, err error) {
	var r *refused
	if !errors.As(err, &r) {
		r = &refused{http.StatusBadGateway, "could not reach that site"} // the text of err has the address in it
	}
	w.Header().Set("Content-Type", "text/plain; charset=utf-8")
	w.Header().Set("X-Proxy-Error", "1")
	w.WriteHeader(r.status)
	fmt.Fprintln(w, "GoCoder's proxy on this computer: "+r.message)
}

// proxy answers with what the address after proxyPath gives. It returns an error if it has
// not answered.
func (s *server) proxy(w http.ResponseWriter, r *http.Request) error {
	// Only for fetches by GoCoder's own page, and not for other websites, or to open another
	// site under this address. Browsers set these headers and a page cannot change them.
	if r.Header.Get("Sec-Fetch-Site") != "same-origin" || r.Header.Get("Sec-Fetch-Dest") != "empty" {
		return &refused{http.StatusForbidden, "only for programs that run in GoCoder, in a browser from 2023 or later"}
	}
	target, err := s.checkTarget(strings.TrimPrefix(r.RequestURI, proxyPath))
	if err != nil {
		return err
	}
	body := r.Body
	if r.ContentLength == 0 {
		body = http.NoBody
	}
	request, err := http.NewRequestWithContext(r.Context(), r.Method, target.String(), body)
	if err != nil {
		return &refused{http.StatusBadRequest, "that is not a web address"}
	}
	request.ContentLength = r.ContentLength
	request.Header.Set("User-Agent", "") // none, if the browser sent none
	for name, values := range r.Header {
		if !dropRequest.MatchString(strings.ToLower(name)) {
			request.Header[name] = values
		}
	}
	response, err := s.client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode >= 300 && response.StatusCode < 400 && response.Header.Get("Location") != "" {
		return &refused{http.StatusBadGateway, "that site redirects a request with contents: send it to the new address"}
	}
	for name, values := range response.Header {
		if !dropResponse.MatchString(strings.ToLower(name)) {
			w.Header()[name] = values
		}
	}
	// Should a browser show it as a page after all, then without scripts, forms or guessing its type.
	w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "no-store") // the browser would keep it as a file of GoCoder
	w.WriteHeader(response.StatusCode)
	if _, err := io.Copy(flushing{w, http.NewResponseController(w)}, response.Body); err != nil {
		panic(http.ErrAbortHandler) // so that the program does not take a part for the whole
	}
	return nil
}

// flushing sends each piece at once, for a site that answers bit by bit.
type flushing struct {
	io.Writer
	control *http.ResponseController
}

func (f flushing) Write(p []byte) (int, error) {
	n, err := f.Writer.Write(p)
	if err == nil {
		err = f.control.Flush()
	}
	return n, err
}

var (
	oneSlash  = regexp.MustCompile(`(?i)^(https?):/([^/])`)
	hasScheme = regexp.MustCompile(`(?i)^[a-z][a-z0-9+.-]*://`)
)

// checkTarget returns the address if the proxy may fetch it.
func (s *server) checkTarget(address string) (*url.URL, error) {
	if address == "" {
		return nil, &refused{http.StatusBadRequest, "put the address to fetch after the slash, as in " + proxyPath + "https://example.com/"}
	}
	address = oneSlash.ReplaceAllString(address, "$1://$2") // something on the way made one of the two
	if !hasScheme.MatchString(address) {
		address = "https://" + address
	}
	target, err := url.Parse(address)
	if err != nil || target.Hostname() == "" {
		return nil, &refused{http.StatusBadRequest, "that is not a web address"}
	}
	return target, s.allowed(target)
}

// allowed checks what can be seen from the address itself. newTransport checks where a name leads to.
func (s *server) allowed(target *url.URL) error {
	if target.Scheme != "https" && target.Scheme != "http" {
		return &refused{http.StatusBadRequest, "only http and https addresses"}
	}
	if target.User != nil {
		return &refused{http.StatusBadRequest, "put the password in an Authorization header, not in the address"}
	}
	host := strings.ToLower(strings.TrimSuffix(target.Hostname(), "."))
	ip, err := netip.ParseAddr(host)
	if !s.private && (host == "localhost" || strings.HasSuffix(host, ".localhost") || err == nil && !isPublic(ip)) {
		return errPrivate
	}
	return nil
}

func (s *server) checkRedirect(next *http.Request, via []*http.Request) error {
	if len(via) > maxRedirects {
		return &refused{http.StatusBadGateway, "too many redirects"}
	}
	if err := s.allowed(next.URL); err != nil {
		return err
	}
	next.Header.Del("Referer")
	// A key is for the site it was sent to, and it can be in a header of any name. Each time,
	// next has the headers of the first request, so one other site on the way is enough.
	first, moved := via[0].URL, false
	for _, r := range append(via[1:len(via):len(via)], next) {
		moved = moved || r.URL.Scheme != first.Scheme || r.URL.Host != first.Host
	}
	for name := range next.Header {
		if moved && !redirectHeaders[name] {
			next.Header.Del(name)
		}
	}
	return nil
}

// ---- The way out ---------------------------------------------------------------------

var errPrivate = &refused{http.StatusForbidden, "only public websites. To let programs reach this computer and its network, start GoCoder with -private"}

// Networks that are not on the internet, besides those that netip knows.
var notPublic = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"), // of an internet provider, or Tailscale
	netip.MustParsePrefix("192.0.0.0/24"),
	netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("240.0.0.0/4"),
	netip.MustParsePrefix("64:ff9b::/96"), // IPv4 addresses, written as IPv6
	netip.MustParsePrefix("64:ff9b:1::/48"),
	netip.MustParsePrefix("2002::/16"),
}

func isPublic(ip netip.Addr) bool {
	ip = ip.Unmap().WithZone("")
	if !ip.IsGlobalUnicast() || ip.IsPrivate() {
		return false
	}
	for _, network := range notPublic {
		if network.Contains(ip) {
			return false
		}
	}
	return true
}

// upstream returns the proxy that the environment variables HTTPS_PROXY, HTTP_PROXY and
// NO_PROXY set for an address, or nil.
func upstream(address string) *url.URL {
	request, err := http.NewRequest(http.MethodGet, address, nil)
	if err != nil {
		return nil
	}
	via, err := http.ProxyFromEnvironment(request)
	if err != nil {
		return nil
	}
	return via
}

// ways is the direct way to a site, and the one through the proxy of the environment.
type ways struct{ direct, via *http.Transport }

func (t ways) RoundTrip(r *http.Request) (*http.Response, error) {
	via, err := http.ProxyFromEnvironment(r)
	if err != nil {
		return nil, &refused{http.StatusBadGateway, "HTTPS_PROXY is not the address of a proxy"}
	}
	if via != nil {
		return t.via.RoundTrip(r)
	}
	return t.direct.RoundTrip(r)
}

func newTransport(private bool) http.RoundTripper {
	transport := func(dialer *net.Dialer) *http.Transport {
		return &http.Transport{
			DialContext:         dialer.DialContext,
			ForceAttemptHTTP2:   true,
			TLSHandshakeTimeout: 15 * time.Second,
			IdleConnTimeout:     90 * time.Second,
		}
	}
	guarded := &net.Dialer{Timeout: 15 * time.Second}
	if !private {
		// After the name has been looked up, so it does not matter what it is.
		guarded.ControlContext = func(_ context.Context, _, address string, _ syscall.RawConn) error {
			if to, err := netip.ParseAddrPort(address); err != nil || !isPublic(to.Addr()) {
				return errPrivate
			}
			return nil
		}
	}
	t := ways{transport(guarded), transport(&net.Dialer{Timeout: 15 * time.Second})}
	t.via.Proxy = http.ProxyFromEnvironment // this one may be on a private network
	return t
}
