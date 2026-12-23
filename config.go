package main

import "time"

const (
	appName = "MiniLauncher"
	appID   = "io.github.togana.minilauncher"

	defaultHotkeyLauncher  = "Ctrl+Space"
	defaultHotkeyClipboard = "Shift+Cmd+V"
	defaultHotkeyShot      = "Shift+Cmd+S"

	defaultHistoryMax  = 1000
	defaultHistoryDays = 0
	defaultHistoryMB   = 1024 // 1 GB

	windowWidth  = 720
	windowHeight = 440

	// 注釈の画面。上の道具の帯と下のキー案内の高さは、frontend/src/features/editor/editor.tsx と同じにする。
	editorMinWidth      = 660
	editorMinHeight     = 360
	editorToolbarHeight = 48
	editorFooterHeight  = 30
	editorPadding       = 16

	pollInterval   = 500 * time.Millisecond
	expireInterval = time.Minute

	// 起動時のアップデートの確認に失敗したとき、もう一度確かめるまでの間。
	// ログイン直後は、まだネットにつながっていないことがある。
	updateRetryDelay = time.Minute

	maxResults = 60
	iconPixels = 64
)
