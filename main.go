package main

import (
	"embed"
	"errors"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/updater"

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
	"minilauncher/plugins/screenshot"
	"minilauncher/plugins/system"
)

// 画面は frontend/（Solid + Panda CSS）を npm run build したもの。./build.sh が先に作る。
//
//go:embed all:frontend/dist
var frontend embed.FS

//go:embed assets/tray.png
var trayIcon []byte

func main() {
	// 自動アップデートで .app を入れ替えるとき、Wails はこのアプリ自体を入れ替え役として起動し直す。
	// そのときは設定や履歴を開く前に、入れ替えだけをして終わる（application.New より先に呼ぶ）。
	updater.HandleHelperMode()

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
		Dir:                 filepath.Join(dataDir, "clipboard"),
		Settings:            config,
		Pasteboard:          clipboard.System(),
		AppName:             appName,
		DefaultMaxEntries:   defaultHistoryMax,
		DefaultKeepDays:     defaultHistoryDays,
		DefaultMaxMegabytes: defaultHistoryMB,
		Hotkey:              defaultHotkeyClipboard,
		PollInterval:        pollInterval,
		ExpireInterval:      expireInterval,
		MaxResults:          maxResults,
	})
	if err != nil {
		log.Fatal(err)
	}

	svc := &Service{editor: &editor{}}
	shots := screenshot.New(screenshot.Config{
		HasImage:  history.HasImage,
		ReadImage: history.ReadImage,
		CopyImage: history.CopyImage,
		Hide:      svc.hideForCapture,
		Open:      svc.editor.show,
		Hotkey:    defaultHotkeyShot,
	})
	svc.editor.discard = shots.Discard

	host, err := backend.New([]plugins.Plugin{
		calc.New(history.CopyText),
		apps.New(apps.Config{
			UsageFile:   filepath.Join(dataDir, "usage.json"),
			DisplayName: native.DisplayName,
			IconPNG:     native.IconPNG,
			MaxResults:  maxResults,
			IconPixels:  iconPixels,
		}),
		system.New(system.Config{
			Sleep: func() error {
				if exec.Command("/usr/bin/pmset", "sleepnow").Run() != nil {
					return errors.New("スリープできませんでした。")
				}
				return nil
			},
			Lock: native.LockScreen,
		}),
		convert.New(history.ReadText, history.CopyText),
		ids.New(history.CopyText),
		shots,
		history,
	}, backend.Config{DataDir: dataDir, MaxResults: maxResults})
	if err != nil {
		log.Fatal(err)
	}

	svc.Backend = host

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
	svc.app, svc.editor.app = app, app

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
		svc.hideUnlessRefocused()
	})

	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		window.Hide()
		e.Cancel()
		svc.resumeHotkeys()
	})

	// スクリーンショットに注釈を入れる画面。フォーカスが外れても閉じない（esc かコピーで閉じる）。
	// ランチャーと同じく、元のアプリをアクティブにしたまま手前に出す。大きさは、出すたびに画像に合わせる。
	// 撮るたびに作り、閉じたら捨てる（editor を参照）。
	svc.editor.newWindow = func() *application.WebviewWindow {
		editorWindow := app.Window.NewWithOptions(application.WebviewWindowOptions{
			Name:                       "editor",
			Title:                      appName,
			Width:                      editorMinWidth,
			Height:                     editorMinHeight,
			URL:                        "/?window=editor",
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
		editorWindow.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
			if !svc.editor.owns(editorWindow) {
				return // 捨てるために閉じている
			}
			e.Cancel()
			app.Event.Emit("editor-close")
		})
		return editorWindow
	}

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
	for _, trigger := range backend.Triggers(host) {
		item := menu.Add(trigger.Label).OnClick(func(*application.Context) { trigger.Run() })
		relabel = append(relabel, func() {
			item.SetLabel(strings.TrimSpace(trigger.Label + "　" + keys.Display(trigger.ID)))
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
	startUpdater(app, menu)
	menu.AddSeparator()
	menu.Add(appName + " を終了").OnClick(func(*application.Context) {
		app.Quit()
	})
	tray := app.SystemTray.New()
	tray.SetTemplateIcon(trayIcon)
	tray.SetMenu(menu)

	native.DisableAppNap()
	backend.Start(app.Context(), host, func(view string) {
		app.Event.Emit("changed", view)
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
