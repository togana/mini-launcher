package main

import "time"

// ショートカットと、クリップボード履歴の件数・日数は、アプリの設定画面（⌘,）から変えられる。
// 変えた内容は ~/Library/Application Support/MiniLauncher/settings.json に保存される。
// ここにあるのは、まだ何も設定していないときの値（既定値）と、画面からは変えない値。
// どの機能（プラグイン）を組み込むかは、main.go の一覧で決める。
const (
	appName = "MiniLauncher"
	appID   = "local.minilauncher" // build/Info.plist の CFBundleIdentifier と合わせる

	// グローバルショートカットの既定値。
	// 修飾キー: Cmd / Ctrl / Option / Shift、キー: 英数字1文字, Space, F1〜F20。
	defaultHotkeyLauncher  = "Option+Space"
	defaultHotkeyClipboard = "Ctrl+Option+V"

	// クリップボード履歴の既定値。
	defaultHistoryMax  = 200 // 残す件数
	defaultHistoryDays = 0   // 残す日数（0 は無期限）

	// ウィンドウの大きさ（frontend/style.css もこの大きさを前提にしている）。
	windowWidth  = 720
	windowHeight = 440

	pollInterval   = 500 * time.Millisecond // クリップボードの変更を確かめる間隔
	expireInterval = time.Minute            // 期限を過ぎた履歴を消す間隔

	maxResults = 60 // 一度に表示する件数（アプリ・履歴とも）
	iconPixels = 64 // アプリアイコンの解像度（表示は 32pt）
)
