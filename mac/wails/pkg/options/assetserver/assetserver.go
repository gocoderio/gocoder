package assetserver

import (
	"io/fs"
	"net/http"
)

type Middleware func(next http.Handler) http.Handler

type Options struct {
	Assets     fs.FS
	Handler    http.Handler
	Middleware Middleware
}
