package main

import (
	"context"
	_ "embed"
	"log"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/updater"
	"github.com/wailsapp/wails/v3/pkg/updater/providers/github"

	"minilauncher/internal/native"
)

// 更新の窓。Wails の標準の窓を写して、文言を日本語にしたもの。
//
//go:embed assets/update-window.html
var updateWindowHTML string

// startUpdater は、リリースのビルドで自動アップデートを始め、メニューに「アップデートを確認…」を足す。
// 新しい版は GitHub Releases の zip（RELEASE=1 ./build.sh が作るもの）から取り、checksums.txt で確かめる。
// 手元のビルド（updateRepository が空）では何もしない。
func startUpdater(app *application.App, menu *application.Menu) {
	if updateRepository == "" {
		return
	}
	source, err := github.New(github.Config{
		Repository:    updateRepository,
		ChecksumAsset: "checksums.txt",
	})
	if err != nil {
		log.Printf("自動アップデートを始められませんでした: %v", err)
		return
	}
	if err := app.Updater.Init(updater.Config{
		CurrentVersion: version,
		Providers:      []updater.Provider{source},
		Window: &updater.BuiltinWindow{
			HTML:    updateWindowHTML,
			Options: updater.WindowOptions{Title: appName + " のアップデート"},
		},
	}); err != nil {
		log.Printf("自動アップデートを始められませんでした: %v", err)
		return
	}

	// このアプリは Dock に出ず、ふだんは別のアプリがアクティブなので、更新の窓は非アクティブのまま出る。
	// そのままでは、ボタンへの1回目のクリックは macOS がアプリをアクティブにするのに使ってしまい、
	// ボタンに届かない（「再起動して更新」が2回目でやっと効く）。窓が読み込みを終えたら、その WebView が
	// 最初のクリックも受けるようにする。アプリをアクティブにして手前を奪うことはしない。
	app.Event.On(updater.EventWindowReady, func(e *application.CustomEvent) {
		if window, ok := app.Window.GetByName(e.Sender); ok {
			application.InvokeSync(func() { native.AcceptFirstMouse(window.NativeWindow()) })
		}
	})

	// 手で確かめたときは、新しい版がなくても Wails の更新の窓を出して「最新です」と見せる。
	menu.Add("アップデートを確認…").OnClick(func(*application.Context) {
		go func() {
			if err := app.Updater.CheckAndInstall(context.Background()); err != nil {
				log.Printf("アップデートを確認できませんでした: %v", err)
			}
		}()
	})

	// 定期の確認は、新しい版が見つかったときだけ窓を出す（Wails の CheckInterval は、
	// 新しい版がなくても毎回「最新です」の窓を出してしまうので使わない）。
	go func() {
		time.Sleep(updateFirstCheck)
		for {
			checkForUpdate(app.Updater)
			time.Sleep(updateCheckInterval)
		}
	}()
}

// checkForUpdate は、新しい版があれば更新の窓を出して取ってくる。なければ何も出さない。
func checkForUpdate(u *updater.Updater) {
	switch u.State() {
	case updater.StateIdle, updater.StateUpToDate, updater.StateAvailable, updater.StateError:
	default:
		return // 取ってきている途中か、取ってきて再起動を待っている
	}
	ctx := context.Background()
	release, err := u.Check(ctx)
	if err != nil {
		log.Printf("アップデートを確認できませんでした: %v", err)
		return
	}
	if release == nil {
		return
	}
	if err := u.CheckAndInstall(ctx); err != nil {
		log.Printf("アップデートを取ってこられませんでした: %v", err)
	}
}
