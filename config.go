package main

import "time"

const (
	appName = "MiniLauncher"
	appID   = "local.minilauncher"

	defaultHotkeyLauncher  = "Option+Space"
	defaultHotkeyClipboard = "Ctrl+Option+V"
	defaultHotkeyShot      = "Ctrl+Option+S"

	defaultHistoryMax  = 200
	defaultHistoryDays = 0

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

	maxResults = 60
	iconPixels = 64
)
