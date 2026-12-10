package main

import (
	"embed"
	"log"
	"os"
	"path/filepath"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"

	"minilauncher/internal/backend"
	"minilauncher/internal/hotkeys"
	"minilauncher/internal/native"
	"minilauncher/internal/settings"
	"minilauncher/plugins"
	"minilauncher/plugins/apps"
	"minilauncher/plugins/calc"
	"minilauncher/plugins/clipboard"
	"minilauncher/plugins/convert"
	"minilauncher/plugins/ids"
)

//go:embed all:frontend
var frontend embed.FS

//go:embed assets/tray.png
var trayIcon []byte

func main() {
	log.SetFlags(log.Ltime)
	log.SetPrefix("minilauncher: ")

	configDir, err := os.UserConfigDir()
	if err != nil {
		log.Fatal(err)
	}
	dataDir := filepath.Join(configDir, appName)
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		log.Fatal(err)
	}

	config := settings.Open(filepath.Join(dataDir, "settings.json"))

	history, err := clipboard.New(clipboard.Config{
		Dir:               filepath.Join(dataDir, "clipboard"),
		Settings:          config,
		Pasteboard:        clipboard.System(),
		AppName:           appName,
		DefaultMaxEntries: defaultHistoryMax,
		DefaultKeepDays:   defaultHistoryDays,
		Hotkey:            defaultHotkeyClipboard,
		PollInterval:      pollInterval,
		ExpireInterval:    expireInterval,
		MaxResults:        maxResults,
	})
	if err != nil {
		log.Fatal(err)
	}

	host, err := backend.New([]plugins.Plugin{
		calc.New(history.CopyText),
		apps.New(apps.Config{
			UsageFile:   filepath.Join(dataDir, "usage.json"),
			DisplayName: native.DisplayName,
			IconPNG:     native.IconPNG,
			MaxResults:  maxResults,
			IconPixels:  iconPixels,
		}),
		convert.New(history.ReadText, history.CopyText),
		ids.New(history.CopyText),
		history,
	})
	if err != nil {
		log.Fatal(err)
	}

	svc := &Service{Backend: host, mode: backend.LauncherID}
	host.DataDir = dataDir
	host.MaxResults = maxResults
	host.HideWindow = func() { svc.window.Hide() }
	host.OnMode = svc.setMode

	app := application.New(application.Options{
		Name:        appName,
		Description: "プラグインで機能を足せる小さなランチャー",
		Services:    []application.Service{application.NewService(svc)},
		Assets: application.AssetOptions{
			Handler:        application.AssetFileServerFS(frontend),
			Middleware:     backend.Routes(host),
			DisableLogging: true,
		},
		Mac: application.MacOptions{
			ActivationPolicy: application.ActivationPolicyAccessory,
		},
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: appID,
			OnSecondInstanceLaunch: func(application.SecondInstanceData) {
				svc.show(backend.LauncherID)
			},
		},
	})
	svc.app = app

	// アプリのメニューは「編集」だけにする。検索欄で ⌘C / ⌘V / ⌘A を効かせるのに必要。
	// 標準のメニューを残すと、ランチャー表示中の ⌘Q でこのアプリ自体が終了してしまう。
	appMenu := app.NewMenu()
	appMenu.AddRole(application.EditMenu)
	app.Menu.Set(appMenu)

	window := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:                       "launcher",
		Title:                      appName,
		Width:                      windowWidth,
		Height:                     windowHeight,
		URL:                        "/",
		Hidden:                     true,
		Frameless:                  true,
		DisableResize:              true,
		DefaultContextMenuDisabled: true,
		BackgroundColour:           application.NewRGB(31, 32, 35),
		Mac: application.MacWindow{
			WindowClass:      application.MacWindowClassPanel,
			PanelPreferences: application.MacPanelPreferences{NonActivating: true},
			WindowLevel:      application.MacWindowLevelFloating,
			CollectionBehavior: application.MacWindowCollectionBehaviorCanJoinAllSpaces |
				application.MacWindowCollectionBehaviorFullScreenAuxiliary,
			TitleBar: application.MacTitleBar{AppearsTransparent: true, Hide: true},
		},
	})
	svc.window = window

	window.OnWindowEvent(events.Common.WindowLostFocus, func(*application.WindowEvent) {
		svc.resumeHotkeys()
		svc.hideSoon(false)
	})

	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		window.Hide()
		e.Cancel()
		svc.resumeHotkeys()
	})

	// 起動前の登録は、Wails がアプリの開始時にまとめて行う。
	keys, err := hotkeys.New(config, app.GlobalShortcut, backend.Actions(host, defaultHotkeyLauncher, svc.toggle))
	if err != nil {
		log.Fatal(err)
	}
	keys.Logf = log.Printf
	host.Hotkeys = keys
	keys.Start()

	menu := app.NewMenu()
	var relabel []func()
	for _, view := range host.Views() {
		name := view.Name
		if view.ID == backend.LauncherID {
			name = "ランチャーを開く"
		}
		item := menu.Add(name).OnClick(func(*application.Context) { svc.show(view.ID) })
		relabel = append(relabel, func() {
			item.SetLabel(strings.TrimSpace(name + "　" + keys.Display(view.ID)))
		})
	}
	labelMenu := func() {
		for _, apply := range relabel {
			apply()
		}
	}
	labelMenu()
	keys.OnChange = labelMenu
	menu.Add("設定…").OnClick(func(*application.Context) {
		svc.show(backend.SettingsID)
	})
	menu.AddSeparator()
	autostart, _ := app.Autostart.IsEnabled()
	menu.AddCheckbox("ログイン時に起動", autostart).OnClick(func(ctx *application.Context) {
		var err error
		if ctx.ClickedMenuItem().Checked() {
			err = app.Autostart.Enable()
		} else {
			err = app.Autostart.Disable()
		}
		if err != nil {
			log.Printf("ログイン時の起動を切り替えられませんでした: %v", err)
		}
	})
	for _, item := range backend.ClearItems(host) {
		menu.Add(item.Label).OnClick(func(*application.Context) { item.Run() })
	}
	menu.AddSeparator()
	menu.Add(appName + " を終了").OnClick(func(*application.Context) {
		app.Quit()
	})
	tray := app.SystemTray.New()
	tray.SetTemplateIcon(trayIcon)
	tray.SetMenu(menu)

	native.DisableAppNap()
	backend.Start(app.Context(), host, func(pluginID string) {
		app.Event.Emit("changed", pluginID)
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
