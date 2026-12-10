package main

import "time"

const (
	appName = "MiniLauncher"
	appID   = "local.minilauncher"

	defaultHotkeyLauncher  = "Option+Space"
	defaultHotkeyClipboard = "Ctrl+Option+V"

	defaultHistoryMax  = 200
	defaultHistoryDays = 0

	windowWidth  = 720
	windowHeight = 440

	pollInterval   = 500 * time.Millisecond
	expireInterval = time.Minute

	maxResults = 60
	iconPixels = 64
)
