package main

import (
	"testing"

	"minilauncher/internal/signedrelease"
)

// 埋め込んだ公開鍵を読めないと、リリース版が自動アップデートを始めない。手元のビルドでは気づけないので、ここで止める。
func TestUpdateKeyIsUsable(t *testing.T) {
	if _, err := signedrelease.New(nil, "owner/repo", updateKey); err != nil {
		t.Fatal(err)
	}
}
