package main

import (
	"context"
	"errors"
	"reflect"
	"syscall/js"

	"github.com/traefik/yaegi/v2/vm"
)

// Let programs use syscall/js: with it a program can run JavaScript in the browser and
// work with the page. yaegi has no table of it, as it does not support the browser.
func init() {
	startCallbacks = func(onPanic func(any)) func() {
		programFuncs, programPanic = nil, onPanic
		return func() {
			for _, f := range programFuncs {
				f.Release() // JavaScript may still call it, which then does nothing
			}
			programFuncs = nil
		}
	}
	vm.RegisterNativePackage(&vm.Package{
		Path: "syscall/js",
		Funcs: map[string]reflect.Value{
			"CopyBytesToGo": reflect.ValueOf(js.CopyBytesToGo),
			"CopyBytesToJS": reflect.ValueOf(js.CopyBytesToJS),
			"FuncOf":        reflect.ValueOf(funcOf),
			"Global":        reflect.ValueOf(js.Global),
			"Null":          reflect.ValueOf(js.Null),
			"Undefined":     reflect.ValueOf(js.Undefined),
			"ValueOf":       reflect.ValueOf(js.ValueOf),
		},
		Types: map[string]reflect.Type{
			"Error":      reflect.TypeFor[js.Error](),
			"Func":       reflect.TypeFor[js.Func](),
			"Type":       reflect.TypeFor[js.Type](),
			"Value":      reflect.TypeFor[js.Value](),
			"ValueError": reflect.TypeFor[js.ValueError](),
		},
	})
}

// No locks: one program runs at a time, and nothing interrupts a goroutine here.
var (
	programFuncs []js.Func // what the program made with js.FuncOf
	programPanic func(any) // ends the program because one of them panicked
	callbacks    int       // how many of them are running
)

// funcOf is js.FuncOf for programs. A panic in the function ends the program, and not all
// of GoCoder, and the function does nothing when the program has ended.
func funcOf(fn func(this js.Value, args []js.Value) any) js.Func {
	onPanic := programPanic
	f := js.FuncOf(func(this js.Value, args []js.Value) any {
		callbacks++
		result := make(chan js.Value, 1)
		// In its own goroutine, because yaegi ends the goroutine when the program is stopped
		// or panics, and this one is Go's own, for all calls from JavaScript.
		go func() {
			value := js.Undefined()
			defer func() {
				if r := recover(); r != nil {
					err, _ := r.(error)
					if !errors.Is(err, vm.ErrCanceled) && !errors.Is(err, context.Canceled) && !errors.Is(err, context.DeadlineExceeded) {
						onPanic(r)
					} // otherwise the program has been stopped
				}
				callbacks--
				result <- value
			}()
			value = js.ValueOf(fn(this, args)) // panics for a value that JavaScript does not have
		}()
		return <-result
	})
	programFuncs = append(programFuncs, f)
	return f
}
