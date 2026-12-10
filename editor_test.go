package main

import (
	"testing"

	"minilauncher/plugins/screenshot"
)

func TestEditorSize(t *testing.T) {
	// 道具の帯とキー案内と余白のぶん、画像より縦に 110、横に 32 大きい。
	for name, tc := range map[string]struct {
		shot          screenshot.Shot
		width, height int
	}{
		"retina, shown 1:1":         {screenshot.Shot{Width: 1600, Height: 1000, Scale: 2}, 832, 610},
		"non-retina":                {screenshot.Shot{Width: 800, Height: 500, Scale: 1}, 832, 610},
		"unknown scale counts as 1": {screenshot.Shot{Width: 800, Height: 500}, 832, 610},
		"odd pixels round up":       {screenshot.Shot{Width: 1601, Height: 1001, Scale: 2}, 833, 611},
		"tiny":                      {screenshot.Shot{Width: 40, Height: 20, Scale: 2}, editorMinWidth, editorMinHeight},
		"wide and short":            {screenshot.Shot{Width: 2400, Height: 60, Scale: 2}, 1232, editorMinHeight},
		"whole screen":              {screenshot.Shot{Width: 3024, Height: 1964, Scale: 2}, 1360, 810},
	} {
		width, height := editorSize(tc.shot, 1512, 900)
		if width != tc.width || height != tc.height {
			t.Errorf("%s: editorSize = %d × %d, want %d × %d", name, width, height, tc.width, tc.height)
		}
	}
}
