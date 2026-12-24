package options

import (
	"context"

	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
)

type RGBA struct{ R, G, B, A uint8 }

type App struct {
	Title                                                   string
	Width, Height, MinWidth, MinHeight, MaxWidth, MaxHeight int
	DisableResize, Frameless, HideWindowOnClose             bool
	AssetServer                                             *assetserver.Options
	BackgroundColour                                        *RGBA
	Menu                                                    *menu.Menu
	OnStartup, OnDomReady, OnShutdown                       func(ctx context.Context)
	Bind                                                    []interface{}
	Mac                                                     *mac.Options
}
