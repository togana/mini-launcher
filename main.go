// MiniLauncher: グローバルショートカットで呼び出す、小さな macOS 用ランチャー。
//
// 機能はプラグインとして足していく作りで、この main.go がその「組み立て」をする。
// 機能を足す・外すときは、下の main の中にあるプラグインの一覧を書き換える。
//
//	main.go     アプリの組み立て（プラグインの一覧、ウィンドウ、メニューバー）
//	service.go  ウィンドウの出し入れ
//	config.go   既定値など
//	plugins/           プラグインの決まりごと（plugin.go）と、各プラグイン
//	  apps/            アプリ検索
//	  calc/            計算
//	  convert/         文字の変換（エンコード・デコード、CSV → TSV）
//	  ids/             ID の発行（UUID、ULID など）
//	  clipboard/       クリップボード履歴
//	internal/backend   プラグインを束ねて、画面(JS)から呼ばれる処理にする
//	internal/hotkeys   グローバルショートカットの設定
//	internal/settings  設定ファイルの読み書き
//	internal/native    macOS の API 呼び出し（Objective-C）
//	frontend/          画面（HTML / CSS / JS）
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

	// データ置き場: ~/Library/Application Support/MiniLauncher
	configDir, err := os.UserConfigDir()
	if err != nil {
		log.Fatal(err)
	}
	dataDir := filepath.Join(configDir, appName)
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		log.Fatal(err)
	}

	// 設定画面で変えた内容（ショートカットと、プラグインごとの設定）。
	config := settings.Open(filepath.Join(dataDir, "settings.json"))

	// クリップボード履歴。開いた時点で、止まっている間に期限が切れた履歴は消える。
	history, err := clipboard.New(clipboard.Config{
		Dir:               filepath.Join(dataDir, "clipboard"),
		Settings:          config,
		Pasteboard:        macPasteboard{},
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

	// ---- プラグインの一覧 ----
	// 機能を足すときは、plugins/ の下にパッケージを作って、ここに1行足す。
	// ランチャーの候補はこの順に並ぶ（専用のタブを持つプラグインは、タブがこの順に並ぶ）。
	//
	// history.CopyText は「文字をクリップボードに入れる」、history.ReadText は
	// 「いまクリップボードにある文字を読む」関数。結果をコピーするプラグインに渡している。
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
			// Dock にアイコンを出さない常駐アプリにする。
			ActivationPolicy: application.ActivationPolicyAccessory,
		},
		// 二重起動したら、起動済みのほうのランチャーを開くだけにする。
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

	// Spotlight 風のウィンドウ。NSPanel（NonActivating）にすると、表示しても
	// 元のアプリがアクティブなままなので、閉じたあとすぐ元の作業に戻れる。
	window := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Name:                       "launcher",
		Title:                      appName,
		Width:                      windowWidth,
		Height:                     windowHeight,
		URL:                        "/",
		Hidden:                     true, // ホットキーが押されるまで出さない
		Frameless:                  true,
		DisableResize:              true,
		DefaultContextMenuDisabled: true,
		BackgroundColour:           application.NewRGB(31, 32, 35), // style.css の --surface（ダーク）と同じ色
		Mac: application.MacWindow{
			WindowClass:      application.MacWindowClassPanel,
			PanelPreferences: application.MacPanelPreferences{NonActivating: true},
			WindowLevel:      application.MacWindowLevelFloating,
			// すべての操作スペースと、フルスクリーンアプリの上にも出す。
			CollectionBehavior: application.MacWindowCollectionBehaviorCanJoinAllSpaces |
				application.MacWindowCollectionBehaviorFullScreenAuxiliary,
			TitleBar: application.MacTitleBar{AppearsTransparent: true, Hide: true},
		},
	})
	svc.window = window

	// 他のウィンドウをクリックするなどしてフォーカスを失ったら閉じる。
	window.OnWindowEvent(events.Common.WindowLostFocus, func(*application.WindowEvent) {
		svc.resumeHotkeys()
		svc.hideSoon(false)
	})

	// ⌘W などで閉じられても破棄せず、隠すだけにする。
	window.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		window.Hide()
		e.Cancel()
		svc.resumeHotkeys()
	})

	// グローバルショートカット（ランチャーと、専用のタブを持つプラグイン）。
	// どのキーにするかは設定画面で変えられる。起動前の登録は、Wails がアプリの開始時にまとめて行う。
	keys, err := hotkeys.New(config, app.GlobalShortcut, backend.Actions(host, defaultHotkeyLauncher, svc.toggle))
	if err != nil {
		log.Fatal(err)
	}
	keys.Logf = log.Printf
	host.Hotkeys = keys
	keys.Start()

	// メニューバーのアイコン（Dock に出ないので、設定や終了はここから）。
	// 上から、ランチャーと各タブを開く項目。名前にはいまのショートカットを添える。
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
	// 設定でショートカットを変えたら、その場で書き換える。
	labelMenu := func() {
		for _, apply := range relabel {
			apply()
		}
	}
	labelMenu()
	keys.OnChange = labelMenu
	menu.Add("設定…").OnClick(func(*application.Context) {
		svc.show(modeSettings)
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
	menu.Add("クリップボード履歴をすべて消去").OnClick(func(*application.Context) {
		history.Clear()
	})
	menu.AddSeparator()
	menu.Add(appName + " を終了").OnClick(func(*application.Context) {
		app.Quit()
	})
	tray := app.SystemTray.New()
	tray.SetTemplateIcon(trayIcon)
	tray.SetMenu(menu)

	// 裏で動く処理を持つプラグイン（アプリ一覧づくり、クリップボードの監視など）を始める。
	// プラグインが「候補が変わった」と知らせてきたら、画面にも伝える。
	native.DisableAppNap() // 裏にいる間も一定間隔で確認を続ける
	backend.Start(app.Context(), host, func(pluginID string) {
		app.Event.Emit("changed", pluginID)
	})

	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
