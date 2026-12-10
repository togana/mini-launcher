package apps

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestNormalize(t *testing.T) {
	cases := map[string]string{
		"Safari":             "safari",
		"Ｓａｆａｒｉ":             "safari", // 全角英字
		"めも":                 "メモ",     // ひらがな → カタカナ
		"システム設定":             "システム設定",
		"  Visual   Studio ": "visual studio",
		"App　Store":          "app store", // 全角スペース
	}
	for in, want := range cases {
		if got := normalize(in); got != want {
			t.Errorf("normalize(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSplitWords(t *testing.T) {
	cases := map[string][]string{
		"Visual Studio Code": {"visual", "studio", "code"},
		"TextEdit":           {"text", "edit"},
		"iTerm":              {"i", "term"},
		"VLC":                {"vlc"},
		"1Password 7":        {"1password", "7"},
		"システム設定":             {"システム設定"},
		"Google Chrome.app":  {"google", "chrome", "app"},
	}
	for in, want := range cases {
		if got := splitWords(in); !reflect.DeepEqual(got, want) {
			t.Errorf("splitWords(%q) = %v, want %v", in, got, want)
		}
	}
}

func TestMatchTiers(t *testing.T) {
	cases := []struct {
		query, name string
		want        tier
	}{
		{"safari", "Safari", tierExact},
		{"saf", "Safari", tierPrefix},
		{"visual st", "Visual Studio Code", tierPrefix},
		{"code", "Visual Studio Code", tierWordPrefix},
		{"edit", "TextEdit", tierWordPrefix},
		{"vsc", "Visual Studio Code", tierAcronym},
		{"vs", "Visual Studio Code", tierAcronym},
		{"ord", "Microsoft Word", tierSubstring},
		{"sfr", "Safari", tierFuzzy},
		{"vs code", "Visual Studio Code", tierFuzzy},
		{"xyz", "Safari", tierNone},
		{"s", "Photos", tierSubstring}, // 1文字はあいまい一致させない（部分一致まで）
		{"z", "Photos", tierNone},
		{"メモ", "メモ", tierExact},
		{"めも", "メモ", tierExact},
		{"せってい", "システム設定", tierNone}, // 漢字の読みまでは見ない
		{"システム", "システム設定", tierPrefix},
	}
	for _, c := range cases {
		got := match(normalize(c.query), normalize(c.name), splitWords(c.name))
		if got != c.want {
			t.Errorf("match(%q, %q) = %d, want %d", c.query, c.name, got, c.want)
		}
	}
}

// makeTree は一時フォルダに .app（中身は空のフォルダ）を作る。
func makeTree(t *testing.T, root string, appPaths ...string) {
	t.Helper()
	for _, p := range appPaths {
		if err := os.MkdirAll(filepath.Join(root, p, "Contents"), 0o755); err != nil {
			t.Fatal(err)
		}
	}
}

func names(list []App) []string {
	out := make([]string, len(list))
	for i, a := range list {
		out[i] = a.Name
	}
	return out
}

func TestRescanFindsApps(t *testing.T) {
	root := t.TempDir()
	makeTree(t, root,
		"Applications/Safari.app",
		"Applications/Utilities/Terminal.app",
		"Applications/Adobe Photoshop 2026/Adobe Photoshop 2026.app",
		"Applications/a/b/c/TooDeep.app",                     // 深すぎるので対象外
		"Applications/Safari.app/Contents/Helpers/Inner.app", // .app の中は見ない
		"Applications/.hidden/Secret.app",                    // 隠しフォルダは見ない
		"Elsewhere/Linked.app",
		"System/Finder.app",
	)
	// シンボリックリンクで置かれたアプリ（macOS の Safari がこの形）。
	if err := os.Symlink(filepath.Join(root, "Elsewhere/Linked.app"), filepath.Join(root, "Applications/Linked.app")); err != nil {
		t.Fatal(err)
	}
	// 自分自身を指すリンクがあっても無限ループしない。
	if err := os.Symlink(filepath.Join(root, "Applications"), filepath.Join(root, "Applications/loop")); err != nil {
		t.Fatal(err)
	}

	ix := NewIndex([]string{
		filepath.Join(root, "Applications"),
		filepath.Join(root, "System/Finder.app"), // .app を直接指定
		filepath.Join(root, "does-not-exist"),
	}, "", nil)
	ix.Rescan()

	got := names(ix.Search("", 0))
	want := []string{"Adobe Photoshop 2026", "Finder", "Linked", "Safari", "Terminal"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("apps = %v, want %v", got, want)
	}
	if !ix.Contains(filepath.Join(root, "Applications/Safari.app")) {
		t.Error("Contains(Safari.app) = false")
	}
	if ix.Contains(filepath.Join(root, "Applications/a/b/c/TooDeep.app")) {
		t.Error("Contains(TooDeep.app) = true")
	}
}

func TestSearchUsesLocalizedAndFileNames(t *testing.T) {
	root := t.TempDir()
	makeTree(t, root, "Notes.app", "System Settings.app", "Safari.app")
	localized := map[string]string{"Notes.app": "メモ", "System Settings.app": "システム設定.app"}
	ix := NewIndex([]string{root}, "", func(p string) string { return localized[filepath.Base(p)] })
	ix.Rescan()

	for query, want := range map[string]string{
		"めも":       "メモ",     // 変換前のひらがなでも当たる
		"notes":    "メモ",     // 英語のファイル名でも当たる
		"しすてむ":     "システム設定", // 表示名の ".app" は取り除かれる
		"settings": "システム設定",
		"saf":      "Safari", // 表示名が取れなければファイル名
	} {
		got := ix.Search(query, 0)
		if len(got) == 0 || got[0].Name != want {
			t.Errorf("Search(%q) = %v, want first %q", query, names(got), want)
		}
	}
	if got := ix.Search("zzz", 0); len(got) != 0 {
		t.Errorf("Search(zzz) = %v, want none", names(got))
	}
}

func TestSearchRanking(t *testing.T) {
	root := t.TempDir()
	makeTree(t, root, "Slack.app", "Safari.app", "System Settings.app", "Spotify.app", "Microsoft Outlook.app", "Xcode.app", "Visual Studio Code.app")
	usage := filepath.Join(t.TempDir(), "usage.json")
	ix := NewIndex([]string{root}, usage, nil)
	ix.Rescan()

	// 同じ強さの一致なら、短い名前 → 名前順。
	if got, want := names(ix.Search("s", 3)), []string{"Slack", "Safari", "Spotify"}; !reflect.DeepEqual(got, want) {
		t.Errorf("Search(s) = %v, want %v", got, want)
	}
	// 先頭一致は途中一致より上。
	if got := names(ix.Search("code", 0)); !reflect.DeepEqual(got, []string{"Visual Studio Code", "Xcode"}) {
		t.Errorf("Search(code) = %v", got)
	}

	// よく起動するものが上に来る。
	spotify := filepath.Join(root, "Spotify.app")
	ix.RecordLaunch(spotify)
	ix.RecordLaunch(spotify)
	ix.RecordLaunch(filepath.Join(root, "Safari.app"))
	if got, want := names(ix.Search("s", 3)), []string{"Spotify", "Safari", "Slack"}; !reflect.DeepEqual(got, want) {
		t.Errorf("after launches Search(s) = %v, want %v", got, want)
	}
	// 空の検索語はよく使う順。
	if got := names(ix.Search("", 2)); !reflect.DeepEqual(got, []string{"Spotify", "Safari"}) {
		t.Errorf("Search(\"\") = %v", got)
	}

	// 起動回数は保存され、次回起動時に読み込まれる。
	ix2 := NewIndex([]string{root}, usage, nil)
	ix2.Rescan()
	if got := names(ix2.Search("s", 1)); !reflect.DeepEqual(got, []string{"Spotify"}) {
		t.Errorf("reloaded Search(s) = %v", got)
	}
}

func TestRescanIfStale(t *testing.T) {
	root := t.TempDir()
	makeTree(t, root, "One.app")
	ix := NewIndex([]string{root}, "", nil)
	ix.Rescan()
	makeTree(t, root, "Two.app")
	ix.RescanIfStale(1 << 62) // まだ新しいので走査しない
	if ix.Len() != 1 {
		t.Fatalf("Len = %d, want 1", ix.Len())
	}
	ix.RescanIfStale(0)
	if ix.Len() != 2 {
		t.Fatalf("Len = %d, want 2", ix.Len())
	}
}

// SearchRanked は、しっかり当たったもの（先頭・単語の先頭・頭文字での一致）が先頭に何件あるかも返す。
func TestSearchRanked(t *testing.T) {
	root := t.TempDir()
	makeTree(t, root, "Slack.app", "Safari.app", "System Settings.app", "Spotify.app", "Microsoft Outlook.app", "Xcode.app", "Visual Studio Code.app")
	ix := NewIndex([]string{root}, "", nil)
	ix.Rescan()

	cases := []struct {
		query  string
		limit  int
		want   []string
		strong int
	}{
		{"", 0, []string{"Microsoft Outlook", "Safari", "Slack", "Spotify", "System Settings", "Visual Studio Code", "Xcode"}, 7}, // 何も打っていないときは全部
		{"saf", 0, []string{"Safari"}, 1},                       // 先頭一致
		{"code", 0, []string{"Visual Studio Code", "Xcode"}, 1}, // 単語の先頭 ／ 途中に含まれるだけ
		{"vsc", 0, []string{"Visual Studio Code"}, 1},           // 頭文字
		{"uuid", 0, []string{"Visual Studio Code"}, 0},          // 文字が飛び飛びに含まれるだけ
		{"ft", 0, []string{"Microsoft Outlook"}, 0},             // 途中に含まれるだけ
		{"s", 0, []string{"Slack", "Safari", "Spotify", "System Settings", "Visual Studio Code", "Microsoft Outlook"}, 5},
		{"s", 3, []string{"Slack", "Safari", "Spotify"}, 3}, // 件数を絞ったら、その中で数える
		{"s", 5, []string{"Slack", "Safari", "Spotify", "System Settings", "Visual Studio Code"}, 5},
		{"s", 6, []string{"Slack", "Safari", "Spotify", "System Settings", "Visual Studio Code", "Microsoft Outlook"}, 5},
		{"zzz", 0, []string{}, 0},
	}
	for _, c := range cases {
		found, strong := ix.SearchRanked(c.query, c.limit)
		if got := names(found); (len(got) != 0 || len(c.want) != 0) && !reflect.DeepEqual(got, c.want) || strong != c.strong {
			t.Errorf("SearchRanked(%q, %d) = %v with %d strong, want %v with %d strong", c.query, c.limit, got, strong, c.want, c.strong)
		}
		if got := names(ix.Search(c.query, c.limit)); (len(got) != 0 || len(c.want) != 0) && !reflect.DeepEqual(got, c.want) {
			t.Errorf("Search(%q, %d) = %v, want %v", c.query, c.limit, got, c.want)
		}
	}
}
