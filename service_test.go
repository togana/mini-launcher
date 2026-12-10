package main

import (
	"os"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"
)

func exportedMethods() []string {
	typ := reflect.TypeOf(&Service{})
	var names []string
	for i := 0; i < typ.NumMethod(); i++ {
		names = append(names, typ.Method(i).Name)
	}
	return names
}

// Wails に登録しているのは *Service なので、その公開メソッドがそのまま JavaScript から呼べる。
// 埋め込んだ *backend.Backend の公開メソッドも含まれる。
func TestExportedMethodsAreTheJSAPI(t *testing.T) {
	want := []string{
		"EditorClose", "EditorReady", "EditorShot", "Hide", "Preview", "Remove", "ResetShortcut", "ResumeShortcuts", "Run",
		"Search", "SetOption", "SetShortcut", "Settings", "Show", "SuspendShortcuts", "Views",
	}
	if got := exportedMethods(); !reflect.DeepEqual(got, want) {
		t.Errorf("exported methods of *Service = %v, want %v\nevery exported method is callable from JavaScript through Wails; keep internal logic in unexported functions or fields, or add the method here if JS should call it", got, want)
	}
}

// 画面は Go のメソッドを "main.Service.Search" のような文字で呼ぶ。型やメソッドの名前を変えても
// どちらのコンパイルも通り、動かしたときに初めて失敗するので、画面が呼ぶ名前をここで突き合わせる。
func TestFrontendCallsTheExportedMethods(t *testing.T) {
	source, err := os.ReadFile("frontend/src/api/wails.ts")
	if err != nil {
		t.Fatal(err)
	}
	prefix := reflect.TypeOf(&Service{}).Elem().String() + "."
	if !strings.Contains(string(source), `"`+prefix+`"`) {
		t.Errorf("frontend/src/api/wails.ts does not call methods as %q + name", prefix)
	}
	var called []string
	for _, m := range regexp.MustCompile(`call<[^>]*>\("(\w+)"`).FindAllStringSubmatch(string(source), -1) {
		called = append(called, m[1])
	}
	slices.Sort(called)
	if want := exportedMethods(); !slices.Equal(called, want) {
		t.Errorf("methods the frontend calls = %v\nexported methods of *Service  = %v", called, want)
	}
}

// 画面が閉じる準備をしている間に開き直されていたら、古い番号の Hide は何もしない。
// ここではウィンドウを持たせていないので、隠そうとすれば落ちる。
func TestHideWithStaleTokenLeavesTheWindow(t *testing.T) {
	svc := &Service{shows: 2}

	svc.Hide(1)
}
