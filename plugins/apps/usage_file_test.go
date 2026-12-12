package apps

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"reflect"
	"strings"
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

// 読めない usage.json をそのままにすると、次の起動で 1 件だけの中身に上書きされ、元の回数を戻せなくなる。
func TestIndexSetsAsideUsageFileItCannotRead(t *testing.T) {
	for name, content := range map[string]string{
		"途中で切れている": `{"/Applications/Safari.app": 4, "/Applications/Sp`,
		"回数が数字でない": `{"/Applications/Safari.app": 4, "/Applications/Spotify.app": "many"}`,
		"形が違う":     `["/Applications/Safari.app"]`,
	} {
		t.Run(name, func(t *testing.T) {
			root := t.TempDir()
			makeTree(t, root, "Safari.app")
			safari := filepath.Join(root, "Safari.app")
			usage := filepath.Join(t.TempDir(), "usage.json")
			if err := os.WriteFile(usage, []byte(content), 0o600); err != nil {
				t.Fatal(err)
			}

			ix := NewIndex([]string{root}, usage, nil)
			ix.Rescan()

			if kept, err := os.ReadFile(usage + ".broken"); err != nil || string(kept) != content {
				t.Fatalf("usage.json.broken = %q, %v; want the unreadable file kept as it was", kept, err)
			}
			if _, err := os.Stat(usage); !os.IsNotExist(err) {
				t.Errorf("usage.json still exists after it was set aside (err = %v)", err)
			}

			ix.RecordLaunch(safari)
			if got, want := readUsage(t, usage), map[string]int{safari: 1}; !reflect.DeepEqual(got, want) {
				t.Errorf("usage.json = %v, want %v (counts start over, nothing half-read is carried on)", got, want)
			}
			if kept, _ := os.ReadFile(usage + ".broken"); string(kept) != content {
				t.Errorf("usage.json.broken changed after a launch: %q", kept)
			}
		})
	}
}

// 空のファイルは「まだ何も記録していない」と同じで、退避するものがない。
func TestIndexTreatsEmptyUsageFileAsNoCounts(t *testing.T) {
	root := t.TempDir()
	makeTree(t, root, "Safari.app")
	safari := filepath.Join(root, "Safari.app")
	usage := filepath.Join(t.TempDir(), "usage.json")
	if err := os.WriteFile(usage, []byte("\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	ix := NewIndex([]string{root}, usage, nil)
	ix.Rescan()
	ix.RecordLaunch(safari)

	if _, err := os.Stat(usage + ".broken"); !os.IsNotExist(err) {
		t.Errorf("an empty usage.json was set aside (err = %v)", err)
	}
	if got, want := readUsage(t, usage), map[string]int{safari: 1}; !reflect.DeepEqual(got, want) {
		t.Errorf("usage.json = %v, want %v", got, want)
	}
}

func captureLog(t *testing.T) *bytes.Buffer {
	t.Helper()
	var out bytes.Buffer
	before, flags := log.Writer(), log.Flags()
	log.SetOutput(&out)
	log.SetFlags(0)
	t.Cleanup(func() {
		log.SetOutput(before)
		log.SetFlags(flags)
	})
	return &out
}

// 保存に失敗しても起動は続けるが、黙っていると並び順が育たない理由がわからない。
func TestRecordLaunchLogsWhenUsageFileCannotBeWritten(t *testing.T) {
	root := t.TempDir()
	makeTree(t, root, "Safari.app")
	safari := filepath.Join(root, "Safari.app")
	usage := filepath.Join(t.TempDir(), "no-such-dir", "usage.json")
	out := captureLog(t)

	ix := NewIndex([]string{root}, usage, nil)
	ix.Rescan()
	ix.RecordLaunch(safari)

	if !strings.Contains(out.String(), "起動回数を保存できませんでした") {
		t.Errorf("log = %q, want a line saying the count was not saved", out.String())
	}
	if got := names(ix.Search("s", 0)); !reflect.DeepEqual(got, []string{"Safari"}) {
		t.Errorf("Search(s) = %v after a failed save, want the index still usable", got)
	}
}
