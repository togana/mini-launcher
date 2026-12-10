//go:build solid

package main

import "embed"

// 試作版の画面（frontend-solid/）。先に npm run build で dist を作っておく。
//
//go:embed all:frontend-solid/dist
var frontend embed.FS
