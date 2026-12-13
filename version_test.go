package main

import (
	"testing"

	"golang.org/x/mod/semver"
)

// Wails の自動アップデートは、タグと version を golang.org/x/mod/semver で比べる。
// SemVer として読めない版（2026.01.0 のように 0 で始まる桁があるもの）は、どの版とも比べられず、
// 自動アップデートが黙って止まる。リリースの PR で tagpr が書き換えた version を、マージ前に止める。
func TestVersionIsValidSemver(t *testing.T) {
	if !semver.IsValid("v" + version) {
		t.Fatalf("version %q は SemVer として読めません。どの桁も 0 で始めないでください（.tagpr の calendarVersioning を参照）", version)
	}
}
