package main

import (
	"reflect"
	"testing"
)

// Wails に登録しているのは *Service なので、その公開メソッドがそのまま JavaScript から呼べる。
// 埋め込んだ *backend.Backend の公開メソッドも含まれる。
func TestExportedMethodsAreTheJSAPI(t *testing.T) {
	want := []string{
		"EditorClose", "EditorReady", "EditorShot", "Hide", "Preview", "Remove", "ResetShortcut", "ResumeShortcuts", "Run",
		"Search", "SetOption", "SetShortcut", "Settings", "Show", "SuspendShortcuts", "Views",
	}
	typ := reflect.TypeOf(&Service{})
	var got []string
	for i := 0; i < typ.NumMethod(); i++ {
		got = append(got, typ.Method(i).Name)
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("exported methods of *Service = %v, want %v\nevery exported method is callable from JavaScript through Wails; keep internal logic in unexported functions or fields, or add the method here if JS should call it", got, want)
	}
}
