package clipboard

import (
	"bytes"
	"fmt"
	"image/color"
	"math/rand"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// 履歴の約束を、ランダムな操作の列で確かめる。
//
//   - 一覧は、最後に使った順に並び、同じ内容は1件だけで、件数・合計サイズ・期間の上限に収まる。
//   - 一覧にある画像は、いつ開き直しても、コピーしたときの中身のまま読める。
//   - 最後の保存に成功していれば、開き直しても一覧は変わらない。失敗していれば、最後に保存できた一覧に戻る。
//   - 一覧を読めなくなっても、全消去するまで、その一覧にあった画像は消えない。
//   - 全消去のあと、消した内容はどのファイルにも残らない。
//
// 期待する一覧は、コードの手順をなぞらず、項目ごとの「最後に使った時刻」だけから決める。
type modelItem struct {
	content string
	app     string
	used    time.Time
	turn    int // 同じ時刻に使ったものの前後
}

type storeModel struct {
	items     map[string]modelItem
	size      func(content string) int64 // その項目が使うディスクの大きさ
	limits    Limits
	savedView []string
	kept      map[string][]byte // 読めなくなった一覧にあった画像
}

func (m *storeModel) live(l Limits, now time.Time) []modelItem {
	var out []modelItem
	for _, it := range m.items {
		newer, total := 0, m.size(it.content)
		for _, other := range m.items {
			if other.turn > it.turn {
				newer++
				total += m.size(other.content)
			}
		}
		if newer < l.MaxEntries && (l.MaxBytes == 0 || total <= l.MaxBytes) && (l.MaxAge == 0 || !it.used.Add(l.MaxAge).Before(now)) {
			out = append(out, it)
		}
	}
	return out
}

func (m *storeModel) trim(now time.Time) {
	live := m.live(m.limits, now)
	m.items = map[string]modelItem{}
	for _, it := range live {
		m.items[it.content] = it
	}
}

func (m *storeModel) view() []string {
	out := make([]string, len(m.items))
	for _, it := range m.items {
		newer := 0
		for _, other := range m.items {
			if other.turn > it.turn {
				newer++
			}
		}
		out[newer] = fmt.Sprintf("%s|%s|%d", it.content, it.app, it.used.Unix())
	}
	return out
}

type storeRun struct {
	t      *testing.T
	dir    string
	clock  *clock
	store  *Store
	model  *storeModel
	images map[string][]byte // 名前 → PNG
	texts  []string
	locked bool
	log    []string
}

func (r *storeRun) nameOf(png []byte) string {
	for name, data := range r.images {
		if bytes.Equal(data, png) {
			return name
		}
	}
	return "壊れた画像"
}

func (r *storeRun) viewOf(s *Store) []string {
	out := []string{}
	for _, e := range s.List("", 0) {
		content := e.Text
		if e.Kind == KindImage {
			data, _ := os.ReadFile(s.ImagePath(e.ID))
			content = r.nameOf(data)
			if thumb, _ := os.ReadFile(s.ThumbPath(e.ID)); len(thumb) == 0 {
				content += "（縮小版なし）"
			}
		}
		out = append(out, fmt.Sprintf("%s|%s|%d", content, e.App, e.Time.Unix()))
	}
	return out
}

func (r *storeRun) fail(what string, got, want any) {
	r.t.Helper()
	r.t.Fatalf("%s\n got: %v\nwant: %v\n操作:\n  %s", what, got, want, strings.Join(r.log, "\n  "))
}

func (r *storeRun) lock(on bool) {
	r.t.Helper()
	mode := os.FileMode(0o700)
	if on {
		mode = 0o500
	}
	if err := os.Chmod(r.dir, mode); err != nil {
		r.t.Fatal(err)
	}
	r.locked = on
}

// 片付けは、できてから 1 分以内のファイルを残す。片付けの対象になる古さにしておく。
func (r *storeRun) ageFiles() {
	old := time.Now().Add(-time.Hour)
	_ = filepath.Walk(r.dir, func(path string, info os.FileInfo, err error) error {
		if err == nil && info.Mode().IsRegular() {
			_ = os.Chtimes(path, old, old)
		}
		return nil
	})
}

func (r *storeRun) reopen() {
	r.t.Helper()
	r.ageFiles()
	l := r.model.limits
	r.store = openStore(r.t, r.dir, Options{MaxEntries: l.MaxEntries, MaxBytes: l.MaxBytes, MaxAge: l.MaxAge, Now: r.clock.Now})
}

func (r *storeRun) use(content, app string) {
	it := r.model.items[content]
	it.content, it.used, it.turn = content, r.clock.Now(), len(r.log)
	if app != "" {
		it.app = app
	}
	r.model.items[content] = it
}

func (r *storeRun) step(rng *rand.Rand) {
	r.t.Helper()
	note := func(format string, args ...any) { r.log = append(r.log, fmt.Sprintf(format, args...)) }
	app := []string{"", "Safari", "Notes"}[rng.Intn(3)]
	pick := func() (Entry, string, bool) {
		all := r.store.List("", 0)
		if len(all) == 0 {
			return Entry{}, "", false
		}
		i := rng.Intn(len(all))
		return all[i], strings.SplitN(r.model.view()[i], "|", 2)[0], true
	}
	saves := true // この操作で一覧を保存し直すか

	switch op := rng.Intn(20); {
	case op < 5:
		text := r.texts[rng.Intn(len(r.texts))]
		note("文字 %q (%s)", text, app)
		r.store.AddText(text, app)
		// 上限の見直しは、増えたときにだけ行う。
		_, had := r.model.items[text]
		r.use(text, app)
		if !had {
			r.model.trim(r.clock.Now())
		}
	case op < 9:
		name := fmt.Sprint("画像", rng.Intn(len(r.images)))
		note("%s (%s)", name, app)
		if ok, err := r.store.AddImage(r.images[name], app); !ok || err != nil {
			r.fail("AddImage", err, nil)
		}
		_, had := r.model.items[name]
		r.use(name, app)
		if !had {
			r.model.trim(r.clock.Now())
		}
	case op == 9:
		e, content, ok := pick()
		if !ok {
			return
		}
		note("使う %s", content)
		r.store.Touch(e.ID)
		r.use(content, "")
	case op < 12:
		e, content, ok := pick()
		if !ok {
			return
		}
		note("消す %s", content)
		err := r.store.Delete(e.ID)
		if (err != nil) != r.locked {
			r.fail("Delete の失敗", err, r.locked)
		}
		if err == nil {
			delete(r.model.items, content)
		}
	case op == 12:
		note("全消去")
		err := r.store.Clear()
		if (err != nil) != r.locked {
			r.fail("Clear の失敗", err, r.locked)
		}
		if err == nil {
			r.model.items = map[string]modelItem{}
			r.model.kept = map[string][]byte{}
			r.checkNothingLeft()
		}
	case op == 13:
		l := Limits{MaxEntries: 1 + rng.Intn(6), MaxAge: time.Duration(rng.Intn(4)) * day}
		if rng.Intn(2) == 0 {
			l.MaxBytes = 1 + rng.Int63n(600)
		}
		confirmed := rng.Intn(2) == 0
		note("上限 %v 確認済み=%v", l, confirmed)
		want := len(r.model.items) - len(r.model.live(l, r.clock.Now()))
		removes, applied := r.store.SetLimits(l, confirmed)
		if removes != want || applied != (confirmed || want == 0) {
			r.fail("SetLimits", fmt.Sprint(removes, applied), fmt.Sprint(want, confirmed || want == 0))
		}
		saves = applied && want > 0
		if applied {
			r.model.limits = l
			r.model.trim(r.clock.Now())
		}
	case op == 14:
		d := time.Duration(1+rng.Intn(30)) * time.Hour
		note("%v 進む", d)
		r.clock.advance(d)
		saves = false
	case op == 15:
		note("期限切れを消す")
		before := len(r.model.items)
		r.model.trim(r.clock.Now())
		if got, want := r.store.Expire(), before-len(r.model.items); got != want {
			r.fail("Expire", got, want)
		}
		saves = before > len(r.model.items)
	case op == 16:
		note("保存できない=%v", !r.locked)
		r.lock(!r.locked)
		saves = false
	case op < 19:
		note("開き直す")
		r.lock(false)
		r.restart()
		saves = false
	default:
		note("一覧が壊れて開き直す")
		r.lock(false)
		r.restart()
		for _, e := range r.store.List("", 0) {
			if e.Kind == KindImage {
				path := r.store.ImagePath(e.ID)
				r.model.kept[path], _ = os.ReadFile(path)
			}
		}
		if err := os.WriteFile(filepath.Join(r.dir, "history.json"), []byte("{broken"), 0o600); err != nil {
			r.t.Fatal(err)
		}
		r.reopen()
		r.model.items = map[string]modelItem{}
		r.model.savedView = []string{}
		saves = false
	}

	want := r.model.view()
	if saves && !r.locked {
		r.model.savedView = want
	}
	if got := r.viewOf(r.store); !equalViews(got, want) {
		r.fail("一覧", got, want)
	}
	for path, data := range r.model.kept {
		if got, _ := os.ReadFile(path); !bytes.Equal(got, data) {
			r.fail("読めなくなった一覧にあった画像", len(got), len(data))
		}
	}
}

// restart は、最後に保存できた一覧から始まることを確かめて、モデルもそこへ戻す。
func (r *storeRun) restart() {
	r.t.Helper()
	saved := r.model.savedView
	items := map[string]modelItem{}
	for i, line := range saved {
		f := strings.Split(line, "|")
		var sec int64
		fmt.Sscan(f[2], &sec)
		items[f[0]] = modelItem{content: f[0], app: f[1], used: time.Unix(sec, 0), turn: -i}
	}
	r.model.items = items
	r.model.trim(r.clock.Now())
	r.model.savedView = r.model.view()
	r.reopen()
	if got := r.viewOf(r.store); !equalViews(got, r.model.savedView) {
		r.fail("開き直した一覧", got, r.model.savedView)
	}
}

func (r *storeRun) checkNothingLeft() {
	r.t.Helper()
	_ = filepath.Walk(r.dir, func(path string, info os.FileInfo, err error) error {
		if err != nil || !info.Mode().IsRegular() {
			return err
		}
		if data, _ := os.ReadFile(path); filepath.Base(path) != "history.json" || len(data) > len("null") {
			r.fail("全消去のあとに残ったファイル", filepath.Base(path), "空の history.json だけ")
		}
		return nil
	})
}

func equalViews(a, b []string) bool { return strings.Join(a, "\n") == strings.Join(b, "\n") }

func TestStoreKeepsItsPromises(t *testing.T) {
	images := map[string][]byte{}
	for i := range 4 {
		images[fmt.Sprint("画像", i)] = testPNG(t, 4+i, 4, color.White)
	}
	texts := []string{"a", "bb", "ccc", strings.Repeat("d", 100), strings.Repeat("e", 200)}
	// 小さな画像の縮小版は元と同じなので、画像は2枚ぶんの大きさを使う。
	size := func(content string) int64 {
		if png, ok := images[content]; ok {
			return int64(2 * len(png))
		}
		return int64(len(content))
	}
	for seed := range int64(40) {
		t.Run(fmt.Sprint(seed), func(t *testing.T) {
			t.Parallel()
			r := &storeRun{
				t: t, dir: t.TempDir(), clock: newClock(), images: images, texts: texts,
				model: &storeModel{
					items: map[string]modelItem{}, size: size, limits: Limits{MaxEntries: 5}, savedView: []string{},
					kept: map[string][]byte{},
				},
			}
			t.Cleanup(func() { _ = os.Chmod(r.dir, 0o700) })
			r.reopen()
			rng := rand.New(rand.NewSource(seed))
			for range 60 {
				r.step(rng)
			}
		})
	}
}

func TestSameImageAddedAtOnceIsOneEntry(t *testing.T) {
	shot := testPNG(t, 300, 300, color.White)
	for range 20 {
		s := openStore(t, t.TempDir(), Options{})
		var wg sync.WaitGroup
		for range 2 {
			wg.Go(func() { _, _ = s.AddImage(shot, "") })
		}
		wg.Wait()
		same(t, "同時に入れた同じ画像の件数", s.Len(), 1)
	}
}

func TestCopyingAgainRestoresLostImage(t *testing.T) {
	s := openStore(t, t.TempDir(), Options{})
	shot := testPNG(t, 8, 8, color.White)
	for _, damage := range []func(string) error{
		os.Remove,
		func(path string) error { return os.WriteFile(path, nil, 0o600) },
	} {
		_, _ = s.AddImage(shot, "")
		id := s.List("", 1)[0].ID
		if err := damage(s.ImagePath(id)); err != nil {
			t.Fatal(err)
		}
		_, _ = s.AddImage(shot, "")
		same(t, "件数", s.Len(), 1)
		if got, _ := os.ReadFile(s.ImagePath(s.List("", 1)[0].ID)); !bytes.Equal(got, shot) {
			t.Error("コピーし直しても、画像が元に戻らない")
		}
	}
}

// time.Now の経過時間の目盛りは、Mac のスリープ中に止まる。残っていると、眠っていた分だけ期限が延びる。
func TestEntryTimesFollowTheWallClock(t *testing.T) {
	s := openStore(t, t.TempDir(), Options{})
	s.AddText("a", "")
	s.AddText("b", "")
	s.AddText("a", "")
	for _, e := range s.List("", 0) {
		if e.Time != e.Time.Round(0) {
			t.Errorf("%s: 経過時間の目盛りが残っている: %v", e.Text, e.Time)
		}
	}
	if now := s.now(); now != now.Round(0) {
		t.Errorf("now に経過時間の目盛りが残っている: %v", now)
	}
}

func TestStaleTemporaryIndexIsRemoved(t *testing.T) {
	dir := t.TempDir()
	stale, fresh := filepath.Join(dir, "history.json.1.tmp"), filepath.Join(dir, "history.json.2.tmp")
	for _, path := range []string{stale, fresh} {
		if err := os.WriteFile(path, []byte("secret"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	old := time.Now().Add(-time.Hour)
	_ = os.Chtimes(stale, old, old)
	s := openStore(t, dir, Options{})
	same(t, "古い書きかけと新しい書きかけ", []bool{exists(stale), exists(fresh)}, []bool{false, true})
	if err := s.Clear(); err != nil {
		t.Fatal(err)
	}
	same(t, "全消去のあとの書きかけ", exists(fresh), false)
}

// 開いたときに上限で減らした一覧を保存できなければ、ファイルの一覧には減らす前の項目が残る。その画像は消さない。
func TestOpenKeepsImagesWhenItCannotSave(t *testing.T) {
	r := &storeRun{t: t, dir: t.TempDir(), images: map[string][]byte{}}
	t.Cleanup(func() { _ = os.Chmod(r.dir, 0o700) })
	s := openStore(t, r.dir, Options{})
	for i := range 3 {
		name := fmt.Sprint("画像", i)
		r.images[name] = testPNG(t, 4+i, 4, color.White)
		if ok, err := s.AddImage(r.images[name], ""); !ok || err != nil {
			t.Fatal(ok, err)
		}
	}
	want := r.viewOf(s)
	r.ageFiles()
	r.lock(true)
	same(t, "減らした件数", openStore(t, r.dir, Options{MaxEntries: 1}).Len(), 1)
	r.lock(false)
	same(t, "上限を戻して開き直した一覧", r.viewOf(openStore(t, r.dir, Options{})), want)
}
