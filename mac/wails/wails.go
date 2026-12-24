// Package wails lets an app written for Wails 2 run on Wails 3, unchanged: with a replace line in its go.mod.
// Wails 3 can make a Mac app without C (-tags purego, CGO_ENABLED=0), which Wails 2 cannot.
// It has what most apps use. Something else of Wails 2 does not compile, so nothing is left out silently.
package wails

import (
	"bytes"
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"io/fs"
	"net/http"
	"path"
	"reflect"
	"strconv"
	"unsafe"

	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v3/pkg/application"
)

//go:embed bridge.js
var bridge string

// Run opens the window of an app, and returns when it ends.
func Run(o *options.App) error {
	if o.AssetServer == nil || o.AssetServer.Assets == nil {
		return errors.New("the app has no AssetServer.Assets")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	page, err := pageOf(o)
	if err != nil {
		return err
	}
	var services []application.Service
	for _, b := range o.Bind {
		services = append(services, service(b))
	}
	app := application.New(application.Options{
		Name:     o.Title,
		Services: services,
		Assets:   application.AssetOptions{Handler: page, DisableLogging: true},
		Mac:      application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: !o.HideWindowOnClose},
		OnShutdown: func() {
			if o.OnShutdown != nil {
				o.OnShutdown(ctx)
			}
		},
	})
	if o.Menu != nil {
		m := app.NewMenu()
		fill(m, o.Menu)
		app.Menu.Set(m)
	}
	w := application.WebviewWindowOptions{Title: o.Title, Width: o.Width, Height: o.Height, MinWidth: o.MinWidth, MinHeight: o.MinHeight,
		MaxWidth: o.MaxWidth, MaxHeight: o.MaxHeight, DisableResize: o.DisableResize, Frameless: o.Frameless, URL: "/"}
	if c := o.BackgroundColour; c != nil {
		w.BackgroundColour = application.NewRGBA(c.R, c.G, c.B, 255) // Wails 2 has 1 for a window that is not see-through
	}
	if o.OnStartup != nil {
		o.OnStartup(ctx)
	}
	app.Window.NewWithOptions(w)
	return app.Run()
}

// service gives Wails 3 what an app binds. NewService takes a type parameter, and here the type is known only when
// the app runs: the pointer is put in its place, the first field. TestService says when Wails changes that.
func service(b interface{}) application.Service {
	s := application.NewService(new(struct{}))
	*(*any)(unsafe.Pointer(&s)) = b
	return s
}

func fill(to *application.Menu, from *menu.Menu) {
	for _, item := range from.Items {
		switch {
		case item.Role == menu.AppMenuRole:
			to.AddRole(application.AppMenu)
		case item.Role == menu.EditMenuRole:
			to.AddRole(application.EditMenu)
		case item.Role == menu.WindowMenuRole:
			to.AddRole(application.WindowMenu)
		case item.Separator:
			to.AddSeparator()
		case item.SubMenu != nil:
			fill(to.AddSubmenu(item.Label), item.SubMenu)
		default:
			item := item
			to.Add(item.Label).SetEnabled(!item.Disabled).OnClick(func(*application.Context) {
				if item.Click != nil {
					item.Click(&menu.CallbackData{MenuItem: item})
				}
			})
		}
	}
}

// pageOf serves the page of the app, with the calls of Wails 2 added to it.
func pageOf(o *options.App) (http.Handler, error) {
	assets := o.AssetServer.Assets
	root := ""
	err := fs.WalkDir(assets, ".", func(name string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() && path.Base(name) == "index.html" {
			root = path.Dir(name)
			return fs.SkipAll
		}
		return err
	})
	if err != nil {
		return nil, err
	}
	if root == "" {
		return nil, errors.New("the assets of the app have no index.html")
	}
	files, err := fs.Sub(assets, root)
	if err != nil {
		return nil, err
	}
	html, err := fs.ReadFile(files, "index.html")
	if err != nil {
		return nil, err
	}
	bound := map[string]string{} // main.App, as Wails 2 names it, to the name in Wails 3
	for _, b := range o.Bind {
		t := reflect.TypeOf(b)
		if t.Kind() != reflect.Pointer {
			return nil, errors.New("Bind takes pointers to structs")
		}
		bound[t.Elem().String()] = t.Elem().PkgPath() + "." + t.Elem().Name()
	}
	names, _ := json.Marshal(bound)
	script := []byte("<script type=\"module\">\nconst bound = " + string(names) + "\n" + bridge + "</script>\n")
	at := bytes.Index(html, []byte("<head>"))
	if at >= 0 {
		at += len("<head>")
	} else {
		at = 0
	}
	html = append(append(append([]byte{}, html[:at]...), script...), html[at:]...)
	server := application.AssetFileServerFS(files)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/" || r.URL.Path == "/index.html" {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			w.Header().Set("Content-Length", strconv.Itoa(len(html)))
			_, _ = w.Write(html)
			return
		}
		server.ServeHTTP(w, r)
	}), nil
}
