package apps

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// usage.json は「アプリのパス: 起動した回数」の形で保存されている。
// 形を変えると、使っている人の並び順が初期状態に戻る。期待する形はコードから作らず、文字のまま書く。

func TestIndexLoadsUsageFileOfReleasedApp(t *testing.T) {
	root := t.TempDir()
	makeTree(t, root, "Slack.app", "Safari.app", "Spotify.app")
	usage := filepath.Join(t.TempDir(), "usage.json")
	content := fmt.Sprintf("{\n  %q: 1,\n  %q: 3\n}", filepath.Join(root, "Safari.app"), filepath.Join(root, "Spotify.app"))
	if err := os.WriteFile(usage, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}

	fresh := NewIndex([]string{root}, "", nil)
	fresh.Rescan()
	if got, want := names(fresh.Search("s", 0)), []string{"Slack", "Safari", "Spotify"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("without a usage file Search(s) = %v, want %v", got, want)
	}

	ix := NewIndex([]string{root}, usage, nil)
	ix.Rescan()
	if got, want := names(ix.Search("s", 0)), []string{"Spotify", "Safari", "Slack"}; !reflect.DeepEqual(got, want) {
		t.Errorf("with the usage file Search(s) = %v, want %v", got, want)
	}
}

func readUsage(t *testing.T, path string) map[string]int {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]int
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatalf("usage.json is not an object of path to count: %v\n%s", err, data)
	}
	return got
}

func TestRecordLaunchWritesUsageFileInReleasedShape(t *testing.T) {
	root := t.TempDir()
	makeTree(t, root, "Safari.app", "Spotify.app")
	safari, spotify := filepath.Join(root, "Safari.app"), filepath.Join(root, "Spotify.app")
	usage := filepath.Join(t.TempDir(), "usage.json")

	ix := NewIndex([]string{root}, usage, nil)
	ix.Rescan()
	ix.RecordLaunch(spotify)
	ix.RecordLaunch(spotify)
	ix.RecordLaunch(safari)

	if got, want := readUsage(t, usage), map[string]int{spotify: 2, safari: 1}; !reflect.DeepEqual(got, want) {
		t.Errorf("usage.json = %v, want %v", got, want)
	}
	info, err := os.Stat(usage)
	if err != nil {
		t.Fatal(err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Errorf("usage.json has mode %v, want 0600", info.Mode().Perm())
	}
}

func TestRecordLaunchKeepsCountsOfReleasedUsageFile(t *testing.T) {
	root := t.TempDir()
	makeTree(t, root, "Safari.app")
	safari := filepath.Join(root, "Safari.app")
	usage := filepath.Join(t.TempDir(), "usage.json")
	content := fmt.Sprintf(`{%q: 4, "/Applications/Uninstalled.app": 7}`, safari)
	if err := os.WriteFile(usage, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}

	ix := NewIndex([]string{root}, usage, nil)
	ix.Rescan()
	ix.RecordLaunch(safari)

	want := map[string]int{safari: 5, "/Applications/Uninstalled.app": 7}
	if got := readUsage(t, usage); !reflect.DeepEqual(got, want) {
		t.Errorf("usage.json = %v, want %v", got, want)
	}
}
