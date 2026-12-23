package screenshot

import (
	"bytes"
	"errors"
	"image"
	"image/png"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"testing"

	"minilauncher/plugins"
)

func testPNG(t *testing.T, width, height int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewRGBA(image.Rect(0, 0, width, height))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

// withDPI は、PNG に解像度の情報（pHYs）を足す。macOS のスクリーンショットと同じ形。
func withDPI(data []byte, dpi float64) []byte {
	return withPixelsPerPoint(data, dpi/72)
}

type fixture struct {
	*Plugin
	captured   []byte // 次に「撮れる」画像。nil なら、利用者がやめたことにする
	captures   int
	clipboard  []byte
	unreadable bool // クリップボードに画像はあるが、大きすぎて読ませてもらえない
	copied     [][]byte
	copyErr    error
	opened     []Shot
	hidden     int
	restored   int
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	f := &fixture{}
	f.Plugin = New(Config{
		Capture: func(path string) error {
			f.captures++
			if f.captured == nil {
				return errors.New("exit status 1")
			}
			return os.WriteFile(path, f.captured, 0o600)
		},
		HasImage:  func() bool { return len(f.clipboard) > 0 },
		ReadImage: func() ([]byte, bool) { return f.clipboard, len(f.clipboard) > 0 && !f.unreadable },
		CopyImage: func(data []byte) error {
			if f.copyErr != nil {
				return f.copyErr
			}
			f.copied = append(f.copied, data)
			return nil
		},
		Hide:   func() func() { f.hidden++; return func() { f.restored++ } },
		Open:   func(shot Shot) { f.opened = append(f.opened, shot) },
		Hotkey: "Ctrl+Option+S",
	})
	return f
}

func eq(t *testing.T, name string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s = %v, want %v", name, got, want)
	}
}

func titles(items []plugins.Item) []string {
	out := []string{}
	for _, item := range items {
		out = append(out, item.ID+":"+item.Subtitle)
	}
	return out
}

func TestSearch(t *testing.T) {
	f := newFixture(t)
	const hint = "範囲を選ぶと、矢印・囲い・テキストを入れてコピーできます"
	for _, query := range []string{"screenshot", "Screen", "スクショ", "すくしょ", "スクリーン", "capture", "キャプチャ", "ｓｃｒｅｅｎｓｈｏｔ"} {
		eq(t, query, titles(f.Search(query)), []string{"capture:" + hint})
	}
	for _, query := range []string{"", "s", "sc", "screenshots", "screen shot x", "ス", "chrome"} {
		eq(t, query, titles(f.Search(query)), []string{})
	}
	eq(t, "annotate without image", titles(f.Search("注釈")), []string{"clipboard:クリップボードに画像がありません"})

	f.clipboard = testPNG(t, 4, 4)
	eq(t, "capture with image", titles(f.Search("スクショ")), []string{"capture:" + hint, "clipboard:"})
	eq(t, "annotate with image", titles(f.Search("annotate")), []string{"clipboard:"})
	eq(t, "row action", f.Search("annotate")[0].Action, "注釈を入れる")
}

func TestCapture(t *testing.T) {
	f := newFixture(t)
	f.captured = withDPI(testPNG(t, 640, 400), 144)
	f.Capture()
	eq(t, "opened", f.opened, []Shot{{ID: "1", URL: "/plugin/screenshot/image/1", Width: 640, Height: 400, Scale: 2}})
	eq(t, "hidden and restored", []int{f.hidden, f.restored}, []int{1, 0})

	code, ctype, body := request(f, http.MethodGet, "/image/1", nil)
	if code != 200 || ctype != "image/png" || !bytes.Equal(body, f.captured) {
		t.Errorf("GET image: %d %s (%d bytes)", code, ctype, len(body))
	}

	// 利用者が esc でやめたとき。前の1枚はそのまま残し、隠したウィンドウを元に戻す。
	f.captured = nil
	f.Capture()
	eq(t, "opened after cancel", len(f.opened), 1)
	eq(t, "hidden and restored after cancel", []int{f.hidden, f.restored}, []int{2, 1})
	if code, _, _ := request(f, http.MethodGet, "/image/1", nil); code != 200 {
		t.Errorf("GET image after a cancelled capture = %d", code)
	}

	f.captured = testPNG(t, 10, 20)
	f.Capture()
	eq(t, "second shot", f.opened[1], Shot{ID: "2", URL: "/plugin/screenshot/image/2", Width: 10, Height: 20})
	if code, _, _ := request(f, http.MethodGet, "/image/1", nil); code == 200 {
		t.Error("the replaced shot is still served")
	}

	f.captured = []byte("not a png")
	f.Capture()
	eq(t, "opened after a broken file", len(f.opened), 2)
	eq(t, "restored after a broken file", f.restored, 2)

	f.Discard("1")
	if code, _, _ := request(f, http.MethodGet, "/image/2", nil); code != 200 {
		t.Errorf("Discard of an old shot dropped the current one (%d)", code)
	}
	f.Discard("2")
	if code, _, _ := request(f, http.MethodGet, "/image/2", nil); code == 200 {
		t.Error("the discarded shot is still served")
	}
}

func TestCaptureIgnoresASecondRequestWhileSelecting(t *testing.T) {
	f := newFixture(t)
	f.captured = testPNG(t, 8, 8)
	inner := f.cfg.Capture
	f.cfg.Capture = func(path string) error {
		f.Capture() // 選んでいる間に、もう一度ショートカットが押された
		return inner(path)
	}
	f.Capture()
	eq(t, "captures and opened", []int{f.captures, len(f.opened)}, []int{1, 1})
}

func TestRun(t *testing.T) {
	f := newFixture(t)
	if err := f.Run("clipboard", ""); err == nil || err.Error() != "クリップボードに画像がありません。" {
		t.Errorf("Run(clipboard) without an image = %v", err)
	}
	f.clipboard = testPNG(t, 30, 20)
	if err := f.Run("clipboard", ""); err != nil {
		t.Fatal(err)
	}
	eq(t, "opened", f.opened, []Shot{{ID: "1", URL: "/plugin/screenshot/image/1", Width: 30, Height: 20}})
	eq(t, "hidden", f.hidden, 0)

	f.unreadable = true
	if err := f.Run("clipboard", ""); err == nil || err.Error() != "クリップボードの画像が大きすぎるか、壊れているので開けません。" {
		t.Errorf("Run(clipboard) with an image that is too large = %v", err)
	}
	eq(t, "opened (unchanged)", len(f.opened), 1)
	f.unreadable = false

	f.clipboard = []byte("broken")
	if err := f.Run("clipboard", ""); err == nil {
		t.Error("Run(clipboard) with a broken image succeeded")
	}
	if err := f.Run("other", ""); err == nil {
		t.Error("Run(other) succeeded")
	}
}

func TestTrigger(t *testing.T) {
	f := newFixture(t)
	trigger := f.Trigger()
	eq(t, "trigger", []string{trigger.Label, trigger.Hotkey}, []string{"スクリーンショットを撮る", "Ctrl+Option+S"})
	if trigger.Run == nil {
		t.Fatal("Trigger().Run is nil")
	}
}

func request(f *fixture, method, target string, body io.Reader) (int, string, []byte) {
	rec := httptest.NewRecorder()
	f.ServeHTTP(rec, httptest.NewRequest(method, target, body))
	data, _ := io.ReadAll(rec.Result().Body)
	return rec.Code, rec.Header().Get("Content-Type"), data
}

func TestCopy(t *testing.T) {
	f := newFixture(t)
	annotated := testPNG(t, 12, 12)
	if code, _, body := request(f, http.MethodPost, "/copy", bytes.NewReader(annotated)); code != http.StatusNoContent {
		t.Fatalf("POST copy = %d %q", code, body)
	}
	if len(f.copied) != 1 || !bytes.Equal(f.copied[0], annotated) {
		t.Errorf("copied %d images", len(f.copied))
	}

	for name, body := range map[string]string{"text": "hello", "empty": ""} {
		if code, _, _ := request(f, http.MethodPost, "/copy", strings.NewReader(body)); code != http.StatusBadRequest {
			t.Errorf("POST copy (%s) = %d", name, code)
		}
	}
	// 元のスクリーンショットに解像度が書いてあれば、コピーする画像にも同じ値を書く。
	f.captured = withDPI(testPNG(t, 12, 12), 144)
	f.Capture()
	request(f, http.MethodPost, "/copy", bytes.NewReader(annotated))
	stamped := f.copied[len(f.copied)-1]
	if cfg, err := png.DecodeConfig(bytes.NewReader(stamped)); err != nil || cfg.Width != 12 || pixelsPerPoint(stamped) != 2 {
		t.Errorf("copied image after a 144 dpi capture: %v, %v pixels per point", err, pixelsPerPoint(stamped))
	}
	if _, err := png.Decode(bytes.NewReader(stamped)); err != nil {
		t.Errorf("the stamped image does not decode: %v", err)
	}
	f.copied = f.copied[:1]

	f.copyErr = errors.New("クリップボードに書き込めませんでした。")
	if code, _, body := request(f, http.MethodPost, "/copy", bytes.NewReader(annotated)); code != 500 || !strings.Contains(string(body), "書き込めません") {
		t.Errorf("POST copy with a failing clipboard = %d %q", code, body)
	}
	eq(t, "copied", len(f.copied), 1)

	for _, probe := range [][2]string{
		{http.MethodGet, "/copy"}, {http.MethodPost, "/image/1"}, {http.MethodGet, "/image/"},
		{http.MethodGet, "/image/9"}, {http.MethodGet, "/"}, {http.MethodPost, "/copy/x"},
	} {
		if code, _, _ := request(f, probe[0], probe[1], bytes.NewReader(annotated)); code != http.StatusNotFound {
			t.Errorf("%s %s = %d, want 404", probe[0], probe[1], code)
		}
	}
}

func TestPixelsPerPoint(t *testing.T) {
	plain := testPNG(t, 2, 2)
	for name, tc := range map[string]struct {
		data []byte
		want float64
	}{
		"no pHYs":       {plain, 0},
		"72 dpi":        {withDPI(plain, 72), 1},
		"144 dpi":       {withDPI(plain, 144), 2},
		"216 dpi":       {withDPI(plain, 216), 3},
		"already set":   {withDPI(withDPI(plain, 144), 72), 2},
		"too small":     {withDPI(plain, 30), 0},
		"too large":     {withDPI(plain, 1200), 0},
		"not a png":     {[]byte("hello, this is not a png at all"), 0},
		"truncated":     {withDPI(plain, 144)[:40], 0},
		"only a header": {plain[:8], 0},
	} {
		if got := pixelsPerPoint(tc.data); got != tc.want {
			t.Errorf("%s: pixelsPerPoint = %v, want %v", name, got, tc.want)
		}
	}
}
