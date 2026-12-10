//go:build !solid

package main

import "embed"

//go:embed all:frontend
var frontend embed.FS
