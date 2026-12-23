package clipboard

import (
	"bytes"
	"context"
	"errors"
	"image"
	"image/color"
	"image/png"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func testPNG(t *testing.T, w, h int, c color.Color) []byte {
	t.Helper()
	img := image.NewNRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			img.Set(x, y, c)
		}
	}
	img.Set(0, 0, color.NRGBA{1, 2, 3, 255})
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func openStore(t *testing.T, dir string, opts Options) *Store {
	t.Helper()
	s, err := Open(dir, opts)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func texts(entries []Entry) []string {
	out := make([]string, len(entries))
	for i, e := range entries {
		if e.Kind == KindImage {
			out[i] = "<image>"
		} else {
			out[i] = e.Text
		}
	}
	return out
}

func exists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}

func TestStoreTextOrderAndDedupe(t *testing.T) {
	s := openStore(t, t.TempDir(), Options{})
	for _, v := range []string{"one", "two", "three"} {
		if !s.AddText(v, "Editor") {
			t.Fatalf("AddText(%q) = false", v)
		}
	}
	if got, want := texts(s.List("", 0)), []string{"three", "two", "one"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("list = %v, want %v", got, want)
	}

	id := s.List("", 0)[2].ID
	s.AddText("one", "Browser")
	list := s.List("", 0)
	if got, want := texts(list), []string{"one", "three", "two"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("after dedupe = %v, want %v", got, want)
	}
	if list[0].ID != id || list[0].App != "Browser" {
		t.Errorf("deduped entry = %+v, want same id %s with app Browser", list[0], id)
	}

	if s.AddText("   \n\t", "") {
		t.Error("blank text was recorded")
	}
	if s.AddText(string([]byte{0xff, 0xfe, 'a'}), "") {
		t.Error("invalid UTF-8 was recorded")
	}
	if s.Len() != 3 {
		t.Errorf("Len = %d, want 3", s.Len())
	}
}

func TestStoreLimitsAndSearch(t *testing.T) {
	s := openStore(t, t.TempDir(), Options{MaxEntries: 3, MaxTextBytes: 10})
	if s.AddText("this is longer than ten bytes", "") {
		t.Error("oversized text was recorded")
	}
	s.AddText("Alpha", "Notes")
	s.AddText("beta", "Safari")
	if ok, err := s.AddImage(testPNG(t, 8, 8, color.White), "Preview"); !ok || err != nil {
		t.Fatalf("AddImage = %v, %v", ok, err)
	}
	s.AddText("gamma", "Notes")
	if got, want := texts(s.List("", 0)), []string{"gamma", "<image>", "beta"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("list = %v, want %v", got, want)
	}

	if got := texts(s.List("BET", 0)); !reflect.DeepEqual(got, []string{"beta"}) {
		t.Errorf("List(BET) = %v", got)
	}
	if got := texts(s.List("preview", 0)); !reflect.DeepEqual(got, []string{"<image>"}) {
		t.Errorf("List(preview) = %v", got)
	}
	if got := texts(s.List("", 2)); !reflect.DeepEqual(got, []string{"gamma", "<image>"}) {
		t.Errorf("List(limit 2) = %v", got)
	}
	if got := s.List("nothing", 0); len(got) != 0 {
		t.Errorf("List(nothing) = %v", texts(got))
	}
}

func TestStoreSearchFoldsLikeTheLauncher(t *testing.T) {
	s := openStore(t, t.TempDir(), Options{})
	s.AddText("beta", "Safari")
	s.AddText("かな　メモ", "Notes")
	for q, want := range map[string]string{"ｂｅｔａ": "beta", "カナ メモ": "かな　メモ", "  かな   メモ ": "かな　メモ", "ｓａｆａｒｉ": "beta"} {
		if got := texts(s.List(q, 0)); !reflect.DeepEqual(got, []string{want}) {
			t.Errorf("List(%q) = %v, want [%s]", q, got, want)
		}
	}
}

func TestStoreImagesAndPersistence(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir, Options{MaxEntries: 2, ThumbSide: 100})

	big := testPNG(t, 400, 200, color.NRGBA{200, 30, 30, 255})
	if ok, err := s.AddImage(big, "Screenshot"); !ok || err != nil {
		t.Fatalf("AddImage = %v, %v", ok, err)
	}
	img := s.List("", 0)[0]
	if img.Kind != KindImage || img.Width != 400 || img.Height != 200 || img.Bytes != len(big) {
		t.Fatalf("image entry = %+v", img)
	}
	if !ValidID(img.ID) {
		t.Fatalf("id %q is not valid", img.ID)
	}
	saved, err := os.ReadFile(s.ImagePath(img.ID))
	if err != nil || !bytes.Equal(saved, big) {
		t.Fatalf("stored image differs from the original (err=%v)", err)
	}
	thumbCfg := decodeConfig(t, s.ThumbPath(img.ID))
	if thumbCfg.Width != 100 || thumbCfg.Height != 50 {
		t.Errorf("thumb = %dx%d, want 100x50", thumbCfg.Width, thumbCfg.Height)
	}
	for _, p := range []string{s.ImagePath(img.ID), s.ThumbPath(img.ID), filepath.Join(dir, "history.json")} {
		st, err := os.Stat(p)
		if err != nil {
			t.Fatal(err)
		}
		if st.Mode().Perm() != 0o600 {
			t.Errorf("%s has mode %v, want 0600", filepath.Base(p), st.Mode().Perm())
		}
	}

	s.AddImage(big, "")
	if s.Len() != 1 {
		t.Errorf("Len after duplicate image = %d, want 1", s.Len())
	}
	if ok, err := s.AddImage([]byte("not a png"), ""); ok || err == nil {
		t.Errorf("AddImage(garbage) = %v, %v", ok, err)
	}
	if ok, _ := s.AddImage(nil, ""); ok {
		t.Error("AddImage(nil) = true")
	}

	s.AddText("hello", "")
	s2 := openStore(t, dir, Options{MaxEntries: 2})
	if got, want := texts(s2.List("", 0)), []string{"hello", "<image>"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("reopened list = %v, want %v", got, want)
	}

	s2.AddText("a", "")
	s2.AddText("b", "")
	if exists(s2.ImagePath(img.ID)) || exists(s2.ThumbPath(img.ID)) {
		t.Error("image files of an evicted entry were left behind")
	}
}

func decodeConfig(t *testing.T, path string) image.Config {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	cfg, err := png.DecodeConfig(f)
	if err != nil {
		t.Fatal(err)
	}
	return cfg
}

func TestStoreDeleteClearTouch(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir, Options{})
	s.AddText("a", "")
	s.AddImage(testPNG(t, 4, 4, color.Black), "")
	s.AddText("c", "")
	list := s.List("", 0)
	imgID := list[1].ID

	s.Touch(list[2].ID)
	if got, want := texts(s.List("", 0)), []string{"a", "c", "<image>"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("after Touch = %v, want %v", got, want)
	}

	if s.Delete(imgID) != nil || s.Delete("nope") == nil {
		t.Error("Delete returned the wrong result")
	}
	if exists(s.ImagePath(imgID)) {
		t.Error("image file was not removed on Delete")
	}
	if _, ok := s.Get(imgID); ok {
		t.Error("Get found a deleted entry")
	}

	s.AddImage(testPNG(t, 4, 4, color.White), "")
	id2 := s.List("", 0)[0].ID
	s.Clear()
	if s.Len() != 0 || exists(s.ImagePath(id2)) {
		t.Error("Clear left entries or files behind")
	}
	if got := openStore(t, dir, Options{}).Len(); got != 0 {
		t.Errorf("reopened after Clear: Len = %d", got)
	}
}

func TestOpenRecoversFromBadState(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir, Options{})
	s.AddText("keep", "")

	orphan, fresh := s.ImagePath("orphan123"), s.ThumbPath("fresh456")
	os.WriteFile(orphan, []byte("x"), 0o600)
	os.WriteFile(fresh, []byte("x"), 0o600)
	old := time.Now().Add(-2 * time.Minute)
	os.Chtimes(orphan, old, old)
	s = openStore(t, dir, Options{})
	if exists(orphan) {
		t.Error("old orphan image was not removed")
	}
	if !exists(fresh) {
		t.Error("a file that was just created was removed")
	}
	if s.Len() != 1 {
		t.Fatalf("Len = %d, want 1", s.Len())
	}

	os.WriteFile(filepath.Join(dir, "history.json"), []byte("{broken"), 0o600)
	s = openStore(t, dir, Options{})
	if s.Len() != 0 || !exists(filepath.Join(dir, "history.json.broken")) {
		t.Error("corrupt history.json was not set aside")
	}
}

func TestUnreadableIndexKeepsImages(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir, Options{})
	if _, err := s.AddImage(testPNG(t, 4, 4, color.White), "Preview"); err != nil {
		t.Fatal(err)
	}
	id := s.List("", 0)[0].ID
	old := time.Now().Add(-time.Hour)
	for _, p := range []string{s.ImagePath(id), s.ThumbPath(id)} {
		os.Chtimes(p, old, old)
	}

	os.WriteFile(filepath.Join(dir, "history.json"), []byte(`[{"id":"`+id+`","kind":"image","time":"broken"}]`), 0o600)
	openStore(t, dir, Options{})
	if !exists(s.ImagePath(id)) || !exists(s.ThumbPath(id)) {
		t.Error("images were deleted although the index could not be read")
	}
	if !exists(filepath.Join(dir, "history.json.broken")) {
		t.Error("the unreadable index was not kept")
	}
}

func TestValidID(t *testing.T) {
	for _, id := range []string{newID(), "abc123"} {
		if !ValidID(id) {
			t.Errorf("ValidID(%q) = false", id)
		}
	}
	for _, id := range []string{"", "..", "../etc/passwd", "a/b", "ABC", "a.png", strings.Repeat("a", 41)} {
		if ValidID(id) {
			t.Errorf("ValidID(%q) = true", id)
		}
	}
}

func TestMakeThumb(t *testing.T) {
	small := testPNG(t, 50, 20, color.White)
	if got, err := makeThumb(small, 100); err != nil || !bytes.Equal(got, small) {
		t.Errorf("small image should be returned unchanged (err=%v)", err)
	}

	tall, err := makeThumb(testPNG(t, 300, 900, color.White), 90)
	if err != nil {
		t.Fatal(err)
	}
	cfg, _ := png.DecodeConfig(bytes.NewReader(tall))
	if cfg.Width != 30 || cfg.Height != 90 {
		t.Errorf("tall thumb = %dx%d, want 30x90", cfg.Width, cfg.Height)
	}

	thin, err := makeThumb(testPNG(t, 2000, 2, color.White), 100)
	if err != nil {
		t.Fatal(err)
	}
	cfg, _ = png.DecodeConfig(bytes.NewReader(thin))
	if cfg.Width != 100 || cfg.Height != 1 {
		t.Errorf("thin thumb = %dx%d, want 100x1", cfg.Width, cfg.Height)
	}
}

func TestMakeThumbAveragesColors(t *testing.T) {
	src := image.NewNRGBA(image.Rect(0, 0, 200, 100))
	for y := 0; y < 100; y++ {
		for x := 0; x < 200; x++ {
			if x < 100 {
				src.Set(x, y, color.NRGBA{255, 0, 0, 255})
			} else {
				src.Set(x, y, color.NRGBA{0, 0, 255, 255})
			}
		}
	}
	var buf bytes.Buffer
	png.Encode(&buf, src)
	out, err := makeThumb(buf.Bytes(), 2)
	if err != nil {
		t.Fatal(err)
	}
	img, _ := png.Decode(bytes.NewReader(out))
	if got := color.NRGBAModel.Convert(img.At(0, 0)); got != (color.NRGBA{255, 0, 0, 255}) {
		t.Errorf("left pixel = %v, want red", got)
	}
	if got := color.NRGBAModel.Convert(img.At(1, 0)); got != (color.NRGBA{0, 0, 255, 255}) {
		t.Errorf("right pixel = %v, want blue", got)
	}

	half := image.NewNRGBA(image.Rect(0, 0, 100, 100))
	for y := 0; y < 100; y++ {
		for x := 0; x < 100; x++ {
			if (x+y)%2 == 0 {
				half.Set(x, y, color.NRGBA{255, 255, 255, 255})
			}
		}
	}
	buf.Reset()
	png.Encode(&buf, half)
	out, err = makeThumb(buf.Bytes(), 10)
	if err != nil {
		t.Fatal(err)
	}
	img, _ = png.Decode(bytes.NewReader(out))
	got := color.NRGBAModel.Convert(img.At(5, 5)).(color.NRGBA)
	if got.R < 250 || got.G < 250 || got.B < 250 || got.A < 120 || got.A > 135 {
		t.Errorf("half-transparent white became %v", got)
	}
}

type fakePasteboard struct {
	count  int64
	info   Contents
	text   string
	png    []byte
	paths  []string
	front  string
	reads  int
	writes []string

	// onRead は、中身を読むたびに呼ばれる。読んでいる最中に別のコピーが来る場面を作るのに使う。
	onRead func()

	refuseWrites bool
}

func (f *fakePasteboard) ChangeCount() int64 { return f.count }
func (f *fakePasteboard) Contents() Contents { return f.info }
func (f *fakePasteboard) read() {
	f.reads++
	if f.onRead != nil {
		f.onRead()
	}
}
func (f *fakePasteboard) ReadString(maxBytes int) (text string, tooLarge bool) {
	f.read()
	if len(f.text) > maxBytes {
		return "", true
	}
	return f.text, false
}
func (f *fakePasteboard) ReadImagePNG(maxBytes, maxPixels int) []byte {
	f.read()
	if cfg, err := png.DecodeConfig(bytes.NewReader(f.png)); err == nil && cfg.Width*cfg.Height > maxPixels {
		return nil
	}
	if len(f.png) > maxBytes {
		return nil
	}
	return f.png
}
func (f *fakePasteboard) ReadFilePaths() []string { f.read(); return f.paths }
func (f *fakePasteboard) FrontmostApp() string    { return f.front }

var errRefused = errors.New("refused")

func (f *fakePasteboard) WriteString(s string) (int64, error) {
	if f.refuseWrites {
		return 0, errRefused
	}
	f.count++
	f.info, f.text, f.png, f.paths = Contents{HasString: true}, s, nil, nil
	f.writes = append(f.writes, "text:"+s)
	return f.count, nil
}
func (f *fakePasteboard) WriteImagePNG(b []byte) (int64, error) {
	if f.refuseWrites {
		return 0, errRefused
	}
	f.count++
	f.info, f.text, f.png, f.paths = Contents{HasImage: true}, "", b, nil
	f.writes = append(f.writes, "image")
	return f.count, nil
}

func (f *fakePasteboard) copy(info Contents, text string, png []byte, paths ...string) {
	f.count++
	f.info, f.text, f.png, f.paths = info, text, png, paths
}

func noWait(time.Duration) {}

func newWatcherFixture(t *testing.T) (*fakePasteboard, *Store, *Watcher) {
	t.Helper()
	pb := &fakePasteboard{}
	s := openStore(t, t.TempDir(), Options{})
	w := NewWatcher(pb, s, 0)
	w.wait = noWait
	w.Poll()
	return pb, s, w
}

func TestWatcherCapturesTextAndImages(t *testing.T) {
	pb := &fakePasteboard{count: 41, info: Contents{HasString: true}, text: "from before launch", front: "Safari"}
	s := openStore(t, t.TempDir(), Options{})
	w := NewWatcher(pb, s, 0)
	w.wait = noWait

	if w.Poll() || s.Len() != 0 {
		t.Fatal("first Poll captured pre-existing content")
	}
	w.Poll()
	if pb.reads != 0 {
		t.Fatalf("pasteboard was read %d times without a change", pb.reads)
	}

	pb.copy(Contents{HasString: true}, "hello", nil)
	if !w.Poll() {
		t.Fatal("text copy was not captured")
	}
	if w.Poll() {
		t.Fatal("same change was captured twice")
	}

	shot := testPNG(t, 30, 20, color.White)
	pb.front = "Screenshot"
	pb.copy(Contents{HasImage: true}, "", shot)
	if !w.Poll() {
		t.Fatal("image copy was not captured")
	}

	list := s.List("", 0)
	if got, want := texts(list), []string{"<image>", "hello"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("history = %v, want %v", got, want)
	}
	if list[0].App != "Screenshot" || list[1].App != "Safari" || list[0].Width != 30 {
		t.Errorf("entries = %+v", list)
	}
}

func TestWatcherClassification(t *testing.T) {
	shot := testPNG(t, 10, 10, color.White)
	cases := []struct {
		name  string
		info  Contents
		text  string
		png   []byte
		paths []string
		want  string
	}{
		{name: "プレーンテキスト", info: Contents{HasString: true}, text: "plain", want: "plain"},
		{name: "スクリーンショット", info: Contents{HasImage: true}, png: shot, want: "<image>"},
		{name: "パスワードマネージャー", info: Contents{HasString: true, Concealed: true}, text: "hunter2", want: ""},
		{name: "印付きの画像", info: Contents{HasImage: true, Concealed: true}, png: shot, want: ""},
		{name: "Excelのセル（文字＋書式＋画像）", info: Contents{HasString: true, HasRichText: true, HasImage: true}, text: "A1\tB1", png: shot, want: "A1\tB1"},
		{name: "ブラウザの画像コピー（画像＋URL＋HTML）", info: Contents{HasString: true, HasRichText: true, HasImage: true}, text: "https://example.com/cat.png", png: shot, want: "<image>"},
		{name: "画像＋URLだけ", info: Contents{HasString: true, HasImage: true}, text: "https://example.com/cat.png", png: shot, want: "<image>"},
		{name: "画像＋HTMLだけ", info: Contents{HasRichText: true, HasImage: true}, png: shot, want: "<image>"},
		{name: "Finderのファイル（ファイル名ではなくパスを残す）", info: Contents{HasFileURL: true, HasString: true}, text: "a.png", paths: []string{"/tmp/a.png", "/tmp/b.png"}, want: "/tmp/a.png\n/tmp/b.png"},
		{name: "画像＋ファイル参照（撮影ツールなど）は画像", info: Contents{HasFileURL: true, HasImage: true}, png: shot, paths: []string{"/tmp/shot.png"}, want: "<image>"},
		{name: "ファイル参照だけでパスが読めなければファイル名", info: Contents{HasFileURL: true, HasString: true}, text: "a.png", want: "a.png"},
		{name: "画像の変換に失敗したら文字にフォールバック", info: Contents{HasString: true, HasImage: true}, text: "https://example.com/x.webp", png: nil, want: "https://example.com/x.webp"},
		{name: "壊れた画像", info: Contents{HasImage: true}, png: []byte("garbage"), want: ""},
		{name: "空", info: Contents{}, want: ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			pb := &fakePasteboard{}
			s := openStore(t, t.TempDir(), Options{})
			w := NewWatcher(pb, s, 0)
			w.wait = noWait
			w.Poll()
			pb.copy(c.info, c.text, c.png, c.paths...)
			added := w.Poll()
			got := ""
			if list := s.List("", 0); len(list) > 0 {
				got = texts(list)[0]
			}
			if got != c.want || added != (c.want != "") {
				t.Errorf("recorded %q (added=%v), want %q", got, added, c.want)
			}
			if c.info.Concealed && pb.reads != 0 {
				t.Errorf("concealed content was read %d times", pb.reads)
			}
		})
	}
}

func TestWatcherDropsCopyThatChangesWhileReading(t *testing.T) {
	shot := testPNG(t, 10, 10, color.White)
	secret := testPNG(t, 10, 10, color.Black)
	cases := []struct {
		name string
		info Contents
		text string
		png  []byte
	}{
		{name: "文字を読んでいる最中", info: Contents{HasString: true}, text: "plain"},
		{name: "画像を読んでいる最中", info: Contents{HasImage: true}, png: shot},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			pb := &fakePasteboard{}
			s := openStore(t, t.TempDir(), Options{})
			w := NewWatcher(pb, s, 0)
			w.wait = noWait
			w.Poll()

			pb.copy(c.info, c.text, c.png)
			pb.onRead = func() {
				pb.onRead = nil
				pb.copy(Contents{HasString: true, HasImage: true, Concealed: true}, "hunter2", secret)
			}
			if w.Poll() || s.Len() != 0 {
				t.Fatalf("recorded %v while the pasteboard changed under the read", texts(s.List("", 0)))
			}
			if w.Poll() || s.Len() != 0 {
				t.Fatalf("recorded the concealed copy: %v", texts(s.List("", 0)))
			}

			pb.copy(Contents{HasString: true}, "after", nil)
			if !w.Poll() {
				t.Fatal("next copy was not captured")
			}
			same(t, "history", texts(s.List("", 0)), []string{"after"})
		})
	}
}

func TestWatcherDropsFileCopyThatChangesWhileReading(t *testing.T) {
	cases := []struct {
		name string
		next Contents
		want []string
	}{
		{name: "別のファイルのコピーに変わった", next: Contents{HasFileURL: true}, want: []string{"/tmp/next.txt"}},
		{name: "履歴に残さないコピーに変わった", next: Contents{HasFileURL: true, Concealed: true}, want: []string{}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			pb := &fakePasteboard{}
			s := openStore(t, t.TempDir(), Options{})
			w := NewWatcher(pb, s, 0)
			w.wait = noWait
			w.Poll()

			pb.copy(Contents{HasFileURL: true}, "", nil, "/tmp/first.txt")
			pb.onRead = func() {
				pb.onRead = nil
				pb.copy(c.next, "", nil, "/tmp/next.txt")
			}
			if w.Poll() || s.Len() != 0 {
				t.Fatalf("recorded %v while the pasteboard changed under the read", list(s))
			}
			if got, want := w.Poll(), len(c.want) > 0; got != want {
				t.Errorf("next Poll = %v, want %v", got, want)
			}
			same(t, "history", list(s), c.want)
		})
	}
}

func TestWatcherSkipsOversizedText(t *testing.T) {
	pb := &fakePasteboard{}
	s := openStore(t, t.TempDir(), Options{MaxTextBytes: 8})
	w := NewWatcher(pb, s, 0)
	w.wait = noWait
	w.Poll()

	pb.copy(Contents{HasString: true}, "123456789", nil)
	if w.Poll() || s.Len() != 0 {
		t.Fatal("text over MaxTextBytes was recorded")
	}
	pb.copy(Contents{HasString: true}, "12345678", nil)
	if !w.Poll() {
		t.Fatal("text at MaxTextBytes was not recorded")
	}
}

func TestCanThumb(t *testing.T) {
	cfg := func(m color.Model, w, h int) image.Config {
		return image.Config{ColorModel: m, Width: w, Height: h}
	}
	cases := []struct {
		name string
		cfg  image.Config
		want bool
	}{
		{name: "6K のスクリーンショット（8 ビット・透明あり）", cfg: cfg(color.NRGBAModel, 6016, 3384), want: true},
		{name: "4800 万画素の写真（8 ビット・透明なし）", cfg: cfg(color.RGBAModel, 8064, 6048), want: true},
		{name: "4800 万画素で透明あり", cfg: cfg(color.NRGBAModel, 8064, 6048), want: true},
		{name: "16 ビットで 5000 万画素", cfg: cfg(color.NRGBA64Model, 10000, 5000), want: false},
		{name: "16 ビットで 2000 万画素", cfg: cfg(color.NRGBA64Model, 5000, 4000), want: true},
		{name: "パレット", cfg: cfg(color.Palette{color.Black, color.White}, 4000, 4000), want: true},
		{name: "幅が 0", cfg: cfg(color.RGBAModel, 0, 100), want: false},
	}
	for _, c := range cases {
		if got := canThumb(nil, c.cfg); got != c.want {
			t.Errorf("%s: canThumb = %v, want %v", c.name, got, c.want)
		}
	}
}

func TestCopyToPasteboard(t *testing.T) {
	pb := &fakePasteboard{}
	s := openStore(t, t.TempDir(), Options{})
	w := NewWatcher(pb, s, 0)
	w.wait = noWait
	w.Poll()

	shot := testPNG(t, 12, 12, color.White)
	pb.copy(Contents{HasString: true}, "first", nil)
	w.Poll()
	pb.copy(Contents{HasImage: true}, "", shot)
	w.Poll()
	pb.copy(Contents{HasString: true}, "third", nil)
	w.Poll()
	list := s.List("", 0)

	if err := w.CopyToPasteboard(list[2].ID); err != nil {
		t.Fatal(err)
	}
	if pb.text != "first" {
		t.Errorf("pasteboard text = %q, want first", pb.text)
	}
	if w.Poll() {
		t.Error("our own write was captured as a new copy")
	}
	if got, want := texts(s.List("", 0)), []string{"first", "third", "<image>"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("history = %v, want %v", got, want)
	}

	if err := w.CopyToPasteboard(list[1].ID); err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(pb.png, shot) {
		t.Error("pasteboard image differs from the stored one")
	}
	if w.Poll() || s.Len() != 3 {
		t.Error("image write-back created a new entry")
	}
	if got := texts(s.List("", 0))[0]; got != "<image>" {
		t.Errorf("first entry = %q, want <image>", got)
	}
	if !reflect.DeepEqual(pb.writes, []string{"text:first", "image"}) {
		t.Errorf("writes = %v", pb.writes)
	}

	if err := w.CopyToPasteboard("missing"); err == nil {
		t.Error("CopyToPasteboard(missing) returned nil error")
	}

	pb.copy(Contents{HasString: true}, "fourth", nil)
	if !w.Poll() || s.List("", 0)[0].Text != "fourth" {
		t.Error("copy after write-back was not captured")
	}
}

func TestWatcherRun(t *testing.T) {
	pb := &fakePasteboard{}
	s := openStore(t, t.TempDir(), Options{})
	w := NewWatcher(pb, s, 5*time.Millisecond)
	changed := make(chan struct{}, 8)
	w.OnChange = func() { changed <- struct{}{} }
	w.Poll()
	pb.copy(Contents{HasString: true}, "via Run", nil)

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { w.Run(ctx); close(done) }()

	select {
	case <-changed:
	case <-time.After(2 * time.Second):
		t.Fatal("OnChange was not called")
	}
	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("Run did not stop after cancel")
	}
	if s.Len() != 1 {
		t.Errorf("Len = %d, want 1", s.Len())
	}
}

func TestIsSingleURL(t *testing.T) {
	for _, s := range []string{"https://example.com/a.png", "http://x.test", "file:///tmp/a.png", "data:image/png;base64,AAAA"} {
		if !isSingleURL(s) {
			t.Errorf("isSingleURL(%q) = false", s)
		}
	}
	for _, s := range []string{"hello", "see https://example.com", "https://a.test https://b.test", "mailto:a@b.c", "C:\\path", ""} {
		if isSingleURL(s) {
			t.Errorf("isSingleURL(%q) = true", s)
		}
	}
}
