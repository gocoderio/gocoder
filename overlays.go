package main

// Parts that GoCoder adds to modules that it downloads, because they have none for a browser.

import (
	"bytes"
	"strings"
)

// addedFiles returns the files that GoCoder adds to a module, by their names in it.
func addedFiles(mod string) map[string]string {
	switch mod {
	case wailsModule:
		return map[string]string{"pkg/gocoder/bind.go": wailsBindSource, "internal/app/app_js.go": wailsAppSource}
	case billyModule:
		return map[string]string{"osfs/gocoder_js.go": billyDiskSource}
	}
	return nil
}

// billyModule is the file system of go-git. In a browser it keeps its files in memory, where the
// program and the user do not see them, and which is gone when the program ends. GoCoder has files.
const (
	billyModule  = "github.com/go-git/go-billy/v5"
	billyFile    = "osfs/os_js.go"
	billyDefault = "var Default = memfs.New()"
	billyDisk    = "var Default billy.Filesystem = gocoderDisk{} // of GoCoder: see gocoder_js.go"
)

// Wails waits for the signals that end a program, which a browser does not have, with a channel that
// yaegi cannot give to Go's own code.
const (
	wailsSignals = "internal/signal/signal.go"
	wailsNotify  = "gosignal.Notify(signalChannel, os.Interrupt, syscall.SIGTERM, syscall.SIGINT)"
	wailsQuiet   = "_, _ = gosignal.Notify, syscall.SIGINT // GoCoder has no signals: see overlays.go there"
)

// changedFiles are the files of modules that GoCoder changes.
var changedFiles = map[string]string{billyModule: billyFile, wailsModule: wailsSignals}

// changedByGoCoder returns a file of a module as GoCoder changes it.
func changedByGoCoder(mod, name string, data []byte) []byte {
	if changedFiles[mod] != name {
		return data
	}
	if mod == billyModule {
		return bytes.Replace(data, []byte(billyDefault), []byte(billyDisk), 1)
	}
	return bytes.Replace(data, []byte(wailsNotify), []byte(wailsQuiet), 1)
}

// addParts puts GoCoder's parts in a module that is in home/src.
func addParts(mod string) error {
	added := addedFiles(mod)
	if added == nil {
		return nil
	}
	put := func(name string, data []byte) error {
		name = srcDir + "/" + mod + "/" + name
		if now, err := dfs.ReadFile(name); err == nil && bytes.Equal(now, data) {
			return nil
		}
		return dfs.WriteFile(name, data, 0o666)
	}
	for name, text := range added {
		if err := put(name, []byte(text)); err != nil {
			return err
		}
	}
	if name := changedFiles[mod]; name != "" {
		if data, err := dfs.ReadFile(srcDir + "/" + mod + "/" + name); err == nil {
			return put(name, changedByGoCoder(mod, name, data))
		}
	}
	return nil
}

// isPart is whether a file of a module, by its name in it, is one that GoCoder added.
func isPart(mod, name string) bool {
	_, ok := addedFiles(mod)[strings.TrimPrefix(name, "/")]
	return ok
}

const billyDiskSource = `// GoCoder adds this file to its copy of go-billy: see overlays.go in github.com/gocoderio/gocoder.

package osfs

import (
	"io/fs"
	"os"
	"path/filepath"

	"github.com/go-git/go-billy/v5"
)

// gocoderDisk is GoCoder's file system, which package os has.
type gocoderDisk struct{}

type gocoderFile struct{ *os.File }

func (gocoderFile) Lock() error   { return nil }
func (gocoderFile) Unlock() error { return nil }

func (d gocoderDisk) Create(name string) (billy.File, error) {
	return d.OpenFile(name, os.O_RDWR|os.O_CREATE|os.O_TRUNC, 0o666)
}

func (d gocoderDisk) Open(name string) (billy.File, error) { return d.OpenFile(name, os.O_RDONLY, 0) }

func (gocoderDisk) OpenFile(name string, flag int, perm fs.FileMode) (billy.File, error) {
	if flag&os.O_CREATE != 0 {
		if err := os.MkdirAll(filepath.Dir(name), 0o755); err != nil {
			return nil, err
		}
	}
	f, err := os.OpenFile(name, flag, perm)
	if err != nil {
		return nil, err
	}
	return gocoderFile{f}, nil
}

func (gocoderDisk) TempFile(dir, prefix string) (billy.File, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	f, err := os.CreateTemp(dir, prefix)
	if err != nil {
		return nil, err
	}
	return gocoderFile{f}, nil
}

func (gocoderDisk) Rename(from, to string) error {
	if err := os.MkdirAll(filepath.Dir(to), 0o755); err != nil {
		return err
	}
	return os.Rename(from, to)
}

func (gocoderDisk) ReadDir(dir string) ([]fs.FileInfo, error) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	infos := make([]fs.FileInfo, 0, len(entries))
	for _, entry := range entries {
		if info, err := entry.Info(); err == nil {
			infos = append(infos, info)
		}
	}
	return infos, nil
}

func (gocoderDisk) Stat(name string) (fs.FileInfo, error)       { return os.Stat(name) }
func (gocoderDisk) Lstat(name string) (fs.FileInfo, error)      { return os.Lstat(name) }
func (gocoderDisk) Remove(name string) error                    { return os.Remove(name) }
func (gocoderDisk) MkdirAll(name string, perm fs.FileMode) error { return os.MkdirAll(name, 0o755) }
func (gocoderDisk) Join(elem ...string) string                  { return filepath.Join(elem...) }
func (gocoderDisk) Symlink(target, link string) error           { return os.Symlink(target, link) }
func (gocoderDisk) Readlink(link string) (string, error)        { return os.Readlink(link) }
func (gocoderDisk) Root() string                                { return "/" }
func (gocoderDisk) Chroot(path string) (billy.Filesystem, error) { return New(path), nil }
`

const wailsBindSource = `// GoCoder adds this file to its copy of Wails: see overlays.go in github.com/gocoderio/gocoder.

// Package gocoder tells Wails, in GoCoder, how to call the methods that a program binds: Wails
// finds them with package reflect, which does not see the methods of a program that yaegi runs.
package gocoder

import "encoding/json"

// Method is a bound method: it reads its arguments from JSON.
type Method func(args []json.RawMessage) (any, error)

// Bound is what a program binds: the names of the package and the type, and the methods.
type Bound struct {
	Package, Type string
	Methods       map[string]Method
}

// Find gives the methods of a value of the program. GoCoder writes it for each program.
var Find func(value any) (Bound, bool)
`

const wailsAppSource = `// GoCoder adds this file to its copy of Wails: see overlays.go in github.com/gocoderio/gocoder.

package app

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall/js"

	"github.com/wailsapp/wails/v2/internal/binding"
	"github.com/wailsapp/wails/v2/internal/frontend"
	"github.com/wailsapp/wails/v2/internal/frontend/dispatcher"
	"github.com/wailsapp/wails/v2/internal/frontend/runtime"
	"github.com/wailsapp/wails/v2/internal/logger"
	"github.com/wailsapp/wails/v2/internal/menumanager"
	"github.com/wailsapp/wails/v2/pkg/gocoder"
	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/options"
)

// CreateApp makes an app whose window is a page in GoCoder.
func CreateApp(appoptions *options.App) (*App, error) {
	options.MergeDefaults(appoptions)
	log := logger.New(appoptions.Logger)
	log.SetLogLevel(appoptions.LogLevel)
	ctx := context.WithValue(context.Background(), "debug", true)
	ctx = context.WithValue(ctx, "devtoolsEnabled", false)
	ctx = context.WithValue(ctx, "logger", log)
	ctx = context.WithValue(ctx, "obfuscated", false)
	ctx = context.WithValue(ctx, "buildtype", "dev")
	events := runtime.NewEvents(log)
	ctx = context.WithValue(ctx, "events", events)

	w := &window{options: appoptions, log: log, methods: map[string]gocoder.Method{}, quit: make(chan struct{})}
	names := map[string]map[string]map[string]struct{}{}
	for _, value := range appoptions.Bind {
		var bound gocoder.Bound
		ok := false
		if gocoder.Find != nil {
			bound, ok = gocoder.Find(value)
		}
		if !ok {
			return nil, fmt.Errorf("GoCoder did not find the methods of %T, which the app binds", value)
		}
		if names[bound.Package] == nil {
			names[bound.Package] = map[string]map[string]struct{}{}
		}
		methods := map[string]struct{}{}
		for name, method := range bound.Methods {
			methods[name] = struct{}{}
			w.methods[bound.Package+"."+bound.Type+"."+name] = method
		}
		names[bound.Package][bound.Type] = methods
	}
	bindings, err := json.Marshal(names)
	if err != nil {
		return nil, err
	}
	w.bindings = string(bindings)
	// The dispatcher does all that the page asks, but for the calls of bound methods.
	none := binding.NewBindings(log, nil, nil, false, nil)
	w.dispatcher = dispatcher.NewDispatcher(ctx, log, none, events, appoptions.ErrorFormatter, appoptions.DisablePanicRecovery)
	events.AddFrontend(w)
	ctx = context.WithValue(ctx, "frontend", w)
	w.ctx = ctx
	return &App{ctx: ctx, frontend: w, logger: log, menuManager: menumanager.NewManager(), debug: true,
		startupCallback: appoptions.OnStartup, shutdownCallback: appoptions.OnShutdown, options: appoptions}, nil
}

func (a *App) Run() error {
	if a.startupCallback != nil {
		a.startupCallback(a.ctx)
	}
	err := a.frontend.Run(a.ctx)
	if err == nil {
		a.frontend.RunMainLoop()
		a.frontend.WindowClose()
	}
	if a.shutdownCallback != nil {
		a.shutdownCallback(a.ctx)
	}
	return err
}

// window is the window of the app: a page that GoCoder shows (web/app/js/wails.js, goWails).
type window struct {
	frontend.Frontend // nil
	ctx               context.Context
	options           *options.App
	log               *logger.Logger
	dispatcher        *dispatcher.Dispatcher
	methods           map[string]gocoder.Method
	bindings          string
	quit              chan struct{}
	over              bool
	saves             []string // files that the user chose to save, until they are there
}

func host() js.Value { return js.Global().Get("goWails") }

// wait gives what a promise of the page resolves to, which is a string.
func wait(promise js.Value) (string, error) {
	type answer struct{ text, problem string }
	answers := make(chan answer, 1)
	done := js.FuncOf(func(this js.Value, args []js.Value) any {
		answers <- answer{text: args[0].String()}
		return nil
	})
	failed := js.FuncOf(func(this js.Value, args []js.Value) any {
		answers <- answer{problem: args[0].Get("message").String()}
		return nil
	})
	promise.Call("then", done, failed)
	a := <-answers
	done.Release()
	failed.Release()
	if a.problem != "" {
		return "", errors.New(a.problem)
	}
	return a.text, nil
}

func (w *window) Run(ctx context.Context) error {
	if !host().Truthy() {
		return errors.New("this GoCoder has no windows for Wails apps")
	}
	dir, err := os.Getwd()
	if err != nil {
		return err
	}
	// As pkg/assetserver does for /wails/ipc.js and /wails/runtime.js.
	quoted, _ := json.Marshal(w.bindings)
	script := string(runtime.RuntimeAssetsBundle.DesktopIPC()) + "\nwindow.wailsbindings=" + string(quoted) + ";\n" +
		string(runtime.RuntimeAssetsBundle.RuntimeDesktopJS())
	settings, err := json.Marshal(map[string]any{"dir": dir, "title": w.options.Title, "script": script})
	if err != nil {
		return err
	}
	_, err = wait(host().Call("open", string(settings), js.FuncOf(func(this js.Value, args []js.Value) any {
		message := args[0].String()
		go w.receive(message)
		return nil
	})))
	return err
}

func (w *window) receive(message string) {
	switch {
	case message == "DomReady":
		if w.options.OnDomReady != nil {
			w.options.OnDomReady(w.ctx)
		}
	case message == "Close": // the user closes the page
		w.Quit()
	case message == "runtime:ready" || message == "drag" || strings.HasPrefix(message, "resize:") || strings.HasPrefix(message, "wails:"):
	case strings.HasPrefix(message, "C") && !strings.Contains(message[:min(len(message), 40)], "\":wails:"):
		w.callback(w.call(message[1:]))
	default:
		result, err := w.dispatcher.ProcessMessage(message, w)
		if err != nil {
			w.log.Error(err.Error())
			w.callback(result)
		} else if result != "" && result[0] == 'c' {
			w.callback(result[1:])
		}
	}
}

// call calls a bound method for a message of the page, and gives the message to answer with.
func (w *window) call(message string) string {
	var payload struct {
		Name       string            "json:\"name\""
		Args       []json.RawMessage "json:\"args\""
		CallbackID string            "json:\"callbackID\""
	}
	answer := dispatcher.CallbackMessage{}
	if err := json.Unmarshal([]byte(message), &payload); err != nil {
		w.log.Error(err.Error())
		return ""
	}
	answer.CallbackID = payload.CallbackID
	var err error
	if method := w.methods[payload.Name]; method == nil {
		err = fmt.Errorf("method '%s' not registered", payload.Name)
	} else {
		answer.Result, err = w.try(method, payload.Args)
	}
	if err != nil {
		answer.Result, answer.Err = nil, err.Error()
		if w.options.ErrorFormatter != nil {
			answer.Err = w.options.ErrorFormatter(err)
		}
	}
	w.download()
	data, err := json.Marshal(answer)
	if err != nil {
		data, _ = json.Marshal(dispatcher.CallbackMessage{Err: err.Error(), CallbackID: payload.CallbackID})
	}
	return string(data)
}

func (w *window) try(method gocoder.Method, args []json.RawMessage) (result any, err error) {
	if !w.options.DisablePanicRecovery {
		defer func() {
			if e := recover(); e != nil {
				err = fmt.Errorf("%v", e)
				w.log.Error("panic in a bound method: " + err.Error())
			}
		}()
	}
	return method(args)
}

func (w *window) callback(message string) {
	if message != "" {
		w.ExecJS("window.wails.Callback(" + quote(message) + ");")
	}
}

func quote(text string) string {
	data, _ := json.Marshal(text)
	return string(data)
}

// download gives the browser the files that the user chose to save, once they are written.
func (w *window) download() {
	var later []string
	for _, name := range w.saves {
		data, err := os.ReadFile(name)
		if err != nil {
			later = append(later, name)
			continue
		}
		host().Call("download", filepath.Base(name), base64.StdEncoding.EncodeToString(data))
	}
	w.saves = later
}

func (w *window) RunMainLoop() { <-w.quit }

func (w *window) Quit() {
	if w.over {
		return
	}
	if w.options.OnBeforeClose != nil && w.options.OnBeforeClose(w.ctx) {
		return
	}
	w.over = true
	close(w.quit)
}

func (w *window) WindowClose()         { host().Call("close") }
func (w *window) ExecJS(script string) { host().Call("exec", script) }

func (w *window) Notify(name string, data ...interface{}) {
	payload, err := json.Marshal(struct {
		Name string        "json:\"name\""
		Data []interface{} "json:\"data\""
	}{name, data})
	if err != nil {
		w.log.Error(err.Error())
		return
	}
	w.ExecJS("window.wails.EventsNotify(" + quote(string(payload)) + ");")
}

// ask shows a dialog. The answer is "" when the user cancels it.
func (w *window) ask(kind string, settings map[string]any) (string, error) {
	data, err := json.Marshal(settings)
	if err != nil {
		return "", err
	}
	return wait(host().Call("ask", kind, string(data)))
}

func patterns(filters []frontend.FileFilter) string {
	var list []string
	for _, f := range filters {
		list = append(list, f.Pattern)
	}
	return strings.Join(list, ";")
}

func openSettings(o frontend.OpenDialogOptions) map[string]any {
	return map[string]any{"title": o.Title, "folder": o.DefaultDirectory, "name": o.DefaultFilename, "patterns": patterns(o.Filters), "canCreate": o.CanCreateDirectories}
}

func (w *window) OpenFileDialog(o frontend.OpenDialogOptions) (string, error) {
	return w.ask("file", openSettings(o))
}

func (w *window) OpenMultipleFilesDialog(o frontend.OpenDialogOptions) ([]string, error) {
	name, err := w.ask("file", openSettings(o))
	if name == "" || err != nil {
		return nil, err
	}
	return []string{name}, nil
}

func (w *window) OpenDirectoryDialog(o frontend.OpenDialogOptions) (string, error) {
	return w.ask("folder", openSettings(o))
}

func (w *window) SaveFileDialog(o frontend.SaveDialogOptions) (string, error) {
	name, err := w.ask("save", map[string]any{"title": o.Title, "folder": o.DefaultDirectory, "name": o.DefaultFilename, "patterns": patterns(o.Filters), "canCreate": o.CanCreateDirectories})
	if name != "" && err == nil {
		w.saves = append(w.saves, name)
	}
	return name, err
}

func (w *window) MessageDialog(o frontend.MessageDialogOptions) (string, error) {
	return w.ask("message", map[string]any{"title": o.Title, "message": o.Message, "type": string(o.Type), "buttons": o.Buttons, "default": o.DefaultButton, "cancel": o.CancelButton})
}

func (w *window) BrowserOpenURL(url string) {
	go w.ask("link", map[string]any{"title": "The app opens an address", "message": url})
}

func (w *window) ClipboardGetText() (string, error) { return wait(host().Call("paste")) }

func (w *window) ClipboardSetText(text string) error {
	w.ExecJS("{const t=document.createElement('textarea');t.value=" + quote(text) + ";document.body.append(t);t.select();document.execCommand('copy');t.remove()}")
	return nil
}

func (w *window) WindowSetTitle(title string) { host().Call("title", title) }
func (w *window) WindowReload()               { host().Call("reload") }
func (w *window) WindowReloadApp()            { host().Call("reload") }
func (w *window) WindowPrint()                { w.ExecJS("window.print()") }

func (w *window) WindowGetSize() (int, int) {
	size := host().Call("size")
	return size.Index(0).Int(), size.Index(1).Int()
}

func (w *window) ScreenGetAll() ([]frontend.Screen, error) {
	width, height := w.WindowGetSize()
	size := frontend.ScreenSize{Width: width, Height: height}
	return []frontend.Screen{{IsCurrent: true, IsPrimary: true, Width: width, Height: height, Size: size, PhysicalSize: size}}, nil
}

// What a page does not have does nothing. The methods of frontend.Frontend that are not here, such
// as those of notifications, are those of the nil one in window: the dispatcher reports the panic.

func (w *window) Hide()                                   {}
func (w *window) Show()                                   {}
func (w *window) WindowShow()                             {}
func (w *window) WindowHide()                             {}
func (w *window) WindowCenter()                           {}
func (w *window) WindowToggleMaximise()                   {}
func (w *window) WindowMaximise()                         {}
func (w *window) WindowUnmaximise()                       {}
func (w *window) WindowMinimise()                         {}
func (w *window) WindowUnminimise()                       {}
func (w *window) WindowSetAlwaysOnTop(bool)               {}
func (w *window) WindowSetPosition(int, int)              {}
func (w *window) WindowGetPosition() (int, int)           { return 0, 0 }
func (w *window) WindowSetSize(int, int)                  {}
func (w *window) WindowSetMinSize(int, int)               {}
func (w *window) WindowSetMaxSize(int, int)               {}
func (w *window) WindowFullscreen()                       {}
func (w *window) WindowUnfullscreen()                     {}
func (w *window) WindowSetBackgroundColour(*options.RGBA) {}
func (w *window) WindowSetSystemDefaultTheme()            {}
func (w *window) WindowSetLightTheme()                    {}
func (w *window) WindowSetDarkTheme()                     {}
func (w *window) WindowIsMaximised() bool                 { return false }
func (w *window) WindowIsMinimised() bool                 { return false }
func (w *window) WindowIsNormal() bool                    { return true }
func (w *window) WindowIsFullscreen() bool                { return false }
func (w *window) MenuSetApplicationMenu(*menu.Menu)       {}
func (w *window) MenuUpdateApplicationMenu()              {}
func (w *window) IsNotificationAvailable() bool           { return false }
func (w *window) InitializeNotifications() error {
	return errors.New("notifications do not work in GoCoder")
}
`
