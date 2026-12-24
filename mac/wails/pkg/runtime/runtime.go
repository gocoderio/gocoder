// Package runtime has the calls of Wails 2's runtime, done by Wails 3.
package runtime

import (
	"context"

	"github.com/wailsapp/wails/v3/pkg/application"
)

type FileFilter struct{ DisplayName, Pattern string }

type OpenDialogOptions struct {
	DefaultDirectory, DefaultFilename, Title                                           string
	Filters                                                                            []FileFilter
	ShowHiddenFiles, CanCreateDirectories, ResolvesAliases, TreatPackagesAsDirectories bool
}

type SaveDialogOptions struct {
	DefaultDirectory, DefaultFilename, Title                          string
	Filters                                                           []FileFilter
	ShowHiddenFiles, CanCreateDirectories, TreatPackagesAsDirectories bool
}

func open(o OpenDialogOptions, folders bool) *application.OpenFileDialogStruct {
	d := application.Get().Dialog.OpenFile()
	d.SetTitle(o.Title).SetMessage(o.Title).SetDirectory(o.DefaultDirectory)
	d.CanChooseDirectories(folders).CanChooseFiles(!folders)
	d.CanCreateDirectories(o.CanCreateDirectories).ShowHiddenFiles(o.ShowHiddenFiles)
	d.ResolvesAliases(o.ResolvesAliases).TreatsFilePackagesAsDirectories(o.TreatPackagesAsDirectories)
	for _, f := range o.Filters {
		d.AddFilter(f.DisplayName, f.Pattern)
	}
	return d
}

func OpenDirectoryDialog(_ context.Context, o OpenDialogOptions) (string, error) {
	return open(o, true).PromptForSingleSelection()
}

func OpenFileDialog(_ context.Context, o OpenDialogOptions) (string, error) {
	return open(o, false).PromptForSingleSelection()
}

func OpenMultipleFilesDialog(_ context.Context, o OpenDialogOptions) ([]string, error) {
	return open(o, false).PromptForMultipleSelection()
}

func SaveFileDialog(_ context.Context, o SaveDialogOptions) (string, error) {
	d := application.Get().Dialog.SaveFile()
	so := &application.SaveFileDialogOptions{Title: o.Title, Message: o.Title, Directory: o.DefaultDirectory, Filename: o.DefaultFilename,
		CanCreateDirectories: o.CanCreateDirectories, ShowHiddenFiles: o.ShowHiddenFiles, TreatsFilePackagesAsDirectories: o.TreatPackagesAsDirectories}
	d.SetOptions(so)
	for _, f := range o.Filters {
		d.AddFilter(f.DisplayName, f.Pattern)
	}
	return d.PromptForSingleSelection()
}

func BrowserOpenURL(_ context.Context, url string) { _ = application.Get().Browser.OpenURL(url) }

func EventsEmit(_ context.Context, name string, data ...interface{}) {
	application.Get().Event.Emit("v2:"+name, data)
}

func Quit(_ context.Context) { application.Get().Quit() }
