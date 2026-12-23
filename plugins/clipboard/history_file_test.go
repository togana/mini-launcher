package clipboard

import (
	"bytes"
	"encoding/json"
	"image/color"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"testing"
	"time"

	"minilauncher/internal/settings"
)

// リリース済みのアプリが書いた history.json。項目名や値の形を変えると、使っている人の履歴が読めなくなる。
// 期待する形をコードから作ると、コードを変えたときに一緒に変わってしまうので、文字のまま書いてある。
// 文字の hash は、同じ文字をもう一度コピーしたときに同じ項目だと見分けるのに使われる。
// このファイルにある文字の hash は printf 'text\0本文' | shasum -a 256 の先頭 32 桁で、コードを通さずに出した。
const releasedHistory = `[
 {
  "id": "mg3k9z1p2q0a1b2c3d4",
  "kind": "image",
  "width": 400,
  "height": 200,
  "bytes": 1234,
  "hash": "fedcba9876543210fedcba9876543210",
  "app": "Preview",
  "time": "2026-12-01T09:05:00Z"
 },
 {
  "id": "mg3k9y0p2q0deadbeef",
  "kind": "text",
  "text": "hello\nworld",
  "bytes": 11,
  "hash": "69c492a068d747733b198a8783d4419e",
  "app": "Safari",
  "time": "2026-11-30T18:00:00+09:00"
 }
]`

const (
	releasedImageID = "mg3k9z1p2q0a1b2c3d4"
	releasedTextID  = "mg3k9y0p2q0deadbeef"
)

func writeReleasedHistory(t *testing.T, dir string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, "history.json"), []byte(releasedHistory), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestStoreLoadsHistoryFileOfReleasedApp(t *testing.T) {
	dir := t.TempDir()
	writeReleasedHistory(t, dir)
	s := openStore(t, dir, Options{})

	want := []Entry{
		{
			ID: releasedImageID, Kind: "image", Width: 400, Height: 200, Bytes: 1234,
			Hash: "fedcba9876543210fedcba9876543210", App: "Preview",
			Time: time.Date(2026, 12, 1, 9, 5, 0, 0, time.UTC),
		},
		{
			ID: releasedTextID, Kind: "text", Text: "hello\nworld", Bytes: 11,
			Hash: "69c492a068d747733b198a8783d4419e", App: "Safari",
			Time: time.Date(2026, 11, 30, 9, 0, 0, 0, time.UTC),
		},
	}
	got := s.List("", 0)
	if len(got) != len(want) {
		t.Fatalf("loaded %d entries, want %d: %+v", len(got), len(want), got)
	}
	for i := range want {
		g, w := got[i], want[i]
		if !g.Time.Equal(w.Time) {
			t.Errorf("entry %d: time = %v, want %v", i, g.Time, w.Time)
		}
		g.Time, w.Time = time.Time{}, time.Time{}
		if g != w {
			t.Errorf("entry %d = %+v, want %+v", i, g, w)
		}
	}
}

func TestStoreDedupesAgainstHistoryFileOfReleasedApp(t *testing.T) {
	dir := t.TempDir()
	writeReleasedHistory(t, dir)
	s := openStore(t, dir, Options{})

	if !s.AddText("hello\nworld", "") {
		t.Fatal("AddText = false")
	}
	got := s.List("", 0)
	if len(got) != 2 || got[0].ID != releasedTextID {
		t.Errorf("the same text was not matched to the saved entry: %+v", got)
	}
}

func TestPluginServesImageFilesOfReleasedApp(t *testing.T) {
	dir := t.TempDir()
	writeReleasedHistory(t, dir)
	full, small := testPNG(t, 12, 12, color.White), testPNG(t, 6, 6, color.Black)
	// Open は、一覧に載っていない 1 分より古い画像を片付ける。片付けの対象になる古さにしておく。
	old := time.Now().Add(-time.Hour)
	for path, data := range map[string][]byte{
		filepath.Join(dir, "images", releasedImageID+".png"): full,
		filepath.Join(dir, "thumbs", releasedImageID+".png"): small,
	} {
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, data, 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(path, old, old); err != nil {
			t.Fatal(err)
		}
	}

	pb := &fakePasteboard{}
	p, err := New(Config{
		Dir:               dir,
		Settings:          settings.Open(filepath.Join(t.TempDir(), "settings.json")),
		Pasteboard:        pb,
		DefaultMaxEntries: 200,
		MaxResults:        10,
	})
	if err != nil {
		t.Fatal(err)
	}
	h := http.StripPrefix("/plugin/clipboard", p)

	if code, _, body := fetch(t, h, "/plugin/clipboard/image/"+releasedImageID); code != 200 || !bytes.Equal(body, full) {
		t.Errorf("GET image: %d (%d bytes), want the file in images/", code, len(body))
	}
	if code, _, body := fetch(t, h, "/plugin/clipboard/thumb/"+releasedImageID); code != 200 || !bytes.Equal(body, small) {
		t.Errorf("GET thumb: %d (%d bytes), want the file in thumbs/", code, len(body))
	}
	if err := p.Run(releasedImageID, ""); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(pb.png, full) {
		t.Error("the image put on the pasteboard differs from the file in images/")
	}
}

func TestStoreWritesHistoryFileInReleasedShape(t *testing.T) {
	c := newClock()
	dir := t.TempDir()
	s := openStore(t, dir, Options{Now: c.Now})

	s.AddText("no app", "")
	c.advance(time.Minute)
	s.AddText("hello", "Safari")
	c.advance(time.Minute)
	shot := testPNG(t, 30, 20, color.White)
	if ok, err := s.AddImage(shot, "Preview"); !ok || err != nil {
		t.Fatalf("AddImage = %v, %v", ok, err)
	}

	data, err := os.ReadFile(filepath.Join(dir, "history.json"))
	if err != nil {
		t.Fatal(err)
	}
	var got []map[string]any
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatalf("history.json is not an array of objects: %v\n%s", err, data)
	}
	if len(got) != 3 {
		t.Fatalf("history.json has %d entries, want 3:\n%s", len(got), data)
	}

	idShape := regexp.MustCompile(`^[a-z0-9]{1,40}$`)
	seen := map[string]bool{}
	for i, e := range got {
		id, _ := e["id"].(string)
		if !idShape.MatchString(id) || seen[id] {
			t.Errorf("entry %d: id = %#v, want a unique run of 1 to 40 lowercase letters and digits", i, e["id"])
		}
		seen[id] = true
	}
	imageID, _ := got[0]["id"].(string)
	if saved, err := os.ReadFile(filepath.Join(dir, "images", imageID+".png")); err != nil || !bytes.Equal(saved, shot) {
		t.Errorf("images/<id>.png does not hold the copied image (err=%v)", err)
	}
	if !exists(filepath.Join(dir, "thumbs", imageID+".png")) {
		t.Error("thumbs/<id>.png was not written")
	}
	for _, e := range got {
		delete(e, "id")
	}

	hashShape := regexp.MustCompile(`^[0-9a-f]{32}$`)
	if hash, _ := got[0]["hash"].(string); !hashShape.MatchString(hash) {
		t.Errorf("image hash = %#v, want 32 lowercase hex digits", got[0]["hash"])
	}
	delete(got[0], "hash")

	want := []map[string]any{
		{"kind": "image", "width": 30.0, "height": 20.0, "bytes": float64(len(shot)), "thumbBytes": float64(len(shot)), "app": "Preview", "time": "2026-12-01T09:02:00Z"},
		{"kind": "text", "text": "hello", "bytes": 5.0, "hash": "306f89347195cc05509ddca47462e259", "app": "Safari", "time": "2026-12-01T09:01:00Z"},
		{"kind": "text", "text": "no app", "bytes": 6.0, "hash": "585c4c4b869662a0176d5d025b968b91", "time": "2026-12-01T09:00:00Z"},
	}
	for i := range want {
		if !reflect.DeepEqual(got[i], want[i]) {
			t.Errorf("entry %d besides id = %v, want %v", i, got[i], want[i])
		}
	}
}
