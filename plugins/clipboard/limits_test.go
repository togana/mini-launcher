package clipboard

import (
	"fmt"
	"image/color"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
	"time"
)

// clock はテスト用の時計。
type clock struct {
	mu sync.Mutex
	t  time.Time
}

func newClock() *clock { return &clock{t: time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)} }

func (c *clock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *clock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

const day = 24 * time.Hour

func list(s *Store) []string { return texts(s.List("", 0)) }

func same(t *testing.T, name string, got, want any) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Errorf("%s = %v, want %v", name, got, want)
	}
}

func TestExpire(t *testing.T) {
	c := newClock()
	dir := t.TempDir()
	s := openStore(t, dir, Options{MaxAge: 7 * day, Now: c.Now})

	s.AddText("old text", "")
	if ok, err := s.AddImage(testPNG(t, 8, 8, color.White), ""); !ok || err != nil {
		t.Fatal(ok, err)
	}
	oldImage := s.List("", 1)[0]
	c.advance(5 * day)
	s.AddText("newer", "")

	// 期限内は何も消えない。ちょうど7日でもまだ残る。
	same(t, "Expire after 5 days", s.Expire(), 0)
	c.advance(2 * day)
	same(t, "Expire at exactly 7 days", s.Expire(), 0)
	same(t, "list", list(s), []string{"newer", "<image>", "old text"})

	// 7日を少しでも過ぎたら消える。画像はファイルごと消す。
	c.advance(time.Second)
	same(t, "Expire just after 7 days", s.Expire(), 2)
	same(t, "list", list(s), []string{"newer"})
	if exists(s.ImagePath(oldImage.ID)) || exists(s.ThumbPath(oldImage.ID)) {
		t.Error("files of the expired image were left behind")
	}
	same(t, "second Expire", s.Expire(), 0)

	// 消した結果は保存されている。
	same(t, "reopened", list(openStore(t, dir, Options{MaxAge: 7 * day, Now: c.Now})), []string{"newer"})

	// 期限なし（0）なら、どれだけ古くても消えない。
	s.SetLimits(Limits{MaxEntries: 200}, true)
	c.advance(10000 * day)
	same(t, "Expire without a limit", s.Expire(), 0)
	same(t, "list", list(s), []string{"newer"})
}

// 期限は「最後にコピーした、または履歴から選び直した時刻」から数える。
func TestExpiryCountsFromLastUse(t *testing.T) {
	c := newClock()
	s := openStore(t, t.TempDir(), Options{MaxAge: 7 * day, Now: c.Now})
	s.AddText("copied again", "")
	s.AddText("picked from history", "")
	s.AddText("untouched", "")
	picked := s.List("picked", 1)[0]

	c.advance(6 * day)
	s.AddText("copied again", "") // 同じ内容をもう一度コピー
	s.Touch(picked.ID)            // 履歴から選んでコピーし直した
	c.advance(2 * day)

	same(t, "expired", s.Expire(), 1)
	same(t, "list", list(s), []string{"picked from history", "copied again"})
}

// 新しくコピーしたときにも、期限切れは一緒に片づける。
func TestAddAlsoExpires(t *testing.T) {
	c := newClock()
	s := openStore(t, t.TempDir(), Options{MaxAge: day, Now: c.Now})
	s.AddText("yesterday", "")
	c.advance(day + time.Minute)
	s.AddText("today", "")
	same(t, "list", list(s), []string{"today"})
}

// 起動時にも、止まっている間に期限が切れたものと、設定より多いものを消す。
func TestOpenAppliesLimits(t *testing.T) {
	c := newClock()
	dir := t.TempDir()
	s := openStore(t, dir, Options{Now: c.Now})
	s.AddText("a", "")
	if ok, err := s.AddImage(testPNG(t, 8, 8, color.White), ""); !ok || err != nil {
		t.Fatal(ok, err)
	}
	img := s.List("", 1)[0]
	c.advance(3 * day)
	s.AddText("b", "")
	s.AddText("c", "")
	s.AddText("d", "")

	// 3日後に、期限2日で開き直す。
	s2 := openStore(t, dir, Options{MaxAge: 2 * day, Now: c.Now})
	same(t, "after reopening with a 2-day limit", list(s2), []string{"d", "c", "b"})
	if exists(s2.ImagePath(img.ID)) {
		t.Error("the expired image file was left behind")
	}
	// 件数を2件にして開き直す。
	s3 := openStore(t, dir, Options{MaxEntries: 2, Now: c.Now})
	same(t, "after reopening with a 2-entry limit", list(s3), []string{"d", "c"})
	same(t, "saved", list(openStore(t, dir, Options{Now: c.Now})), []string{"d", "c"})
}

func TestSetLimits(t *testing.T) {
	c := newClock()
	dir := t.TempDir()
	s := openStore(t, dir, Options{Now: c.Now})
	same(t, "default limits", s.Limits(), Limits{MaxEntries: 200})

	for i := 1; i <= 3; i++ {
		s.AddText(fmt.Sprint("old ", i), "")
	}
	c.advance(10 * day)
	for i := 1; i <= 4; i++ {
		s.AddText(fmt.Sprint("new ", i), "")
	}
	all := []string{"new 4", "new 3", "new 2", "new 1", "old 3", "old 2", "old 1"}

	// 何も消えない変更は、確認なしでその場で反映する。
	removes, applied := s.SetLimits(Limits{MaxEntries: 7, MaxAge: 11 * day}, false)
	same(t, "harmless change", []any{removes, applied}, []any{0, true})
	same(t, "limits", s.Limits(), Limits{MaxEntries: 7, MaxAge: 11 * day})

	// 消える履歴がある変更は、確認なし（remove=false）では何も変えずに件数だけ返す。
	removes, applied = s.SetLimits(Limits{MaxEntries: 5, MaxAge: 11 * day}, false)
	same(t, "fewer entries, unconfirmed", []any{removes, applied}, []any{2, false})
	removes, applied = s.SetLimits(Limits{MaxEntries: 7, MaxAge: 9 * day}, false)
	same(t, "shorter period, unconfirmed", []any{removes, applied}, []any{3, false})
	removes, applied = s.SetLimits(Limits{MaxEntries: 2, MaxAge: 9 * day}, false)
	same(t, "both, unconfirmed", []any{removes, applied}, []any{5, false})
	same(t, "limits unchanged", s.Limits(), Limits{MaxEntries: 7, MaxAge: 11 * day})
	same(t, "list unchanged", list(s), all)

	// 確認済み（remove=true）なら消して反映する。古いものから消える。
	removes, applied = s.SetLimits(Limits{MaxEntries: 5, MaxAge: 11 * day}, true)
	same(t, "fewer entries, confirmed", []any{removes, applied}, []any{2, true})
	same(t, "list", list(s), all[:5])
	removes, applied = s.SetLimits(Limits{MaxEntries: 5, MaxAge: 9 * day}, true)
	same(t, "shorter period, confirmed", []any{removes, applied}, []any{1, true})
	same(t, "list", list(s), all[:4])
	same(t, "saved", list(openStore(t, dir, Options{Now: c.Now})), all[:4])

	// 上限を変えたあとの追加は、新しい上限で押し出される。
	s.SetLimits(Limits{MaxEntries: 4}, true)
	s.AddText("newest", "")
	same(t, "list after adding", list(s), []string{"newest", "new 4", "new 3", "new 2"})

	// 増やす変更は remove に関係なく通る。0 以下の件数・負の期間は受け付けない。
	removes, applied = s.SetLimits(Limits{MaxEntries: 1000}, false)
	same(t, "more entries", []any{removes, applied}, []any{0, true})
	s.SetLimits(Limits{MaxEntries: 0, MaxAge: -time.Hour}, true)
	same(t, "nonsense values", s.Limits(), Limits{MaxEntries: 1000})
	same(t, "list", len(list(s)), 4)
}

func TestUsage(t *testing.T) {
	dir := t.TempDir()
	s := openStore(t, dir, Options{})
	entries, bytes := s.Usage()
	same(t, "empty store", []any{entries, bytes}, []any{0, int64(0)})

	s.AddText("hello", "")
	png := testPNG(t, 64, 64, color.White)
	if ok, err := s.AddImage(png, ""); !ok || err != nil {
		t.Fatal(ok, err)
	}
	entries, bytes = s.Usage()

	// 一覧のファイル + 画像 + 縮小画像の合計と一致する。
	var want int64
	filepath.Walk(dir, func(_ string, info os.FileInfo, err error) error {
		if err == nil && info.Mode().IsRegular() {
			want += info.Size()
		}
		return nil
	})
	if entries != 2 || bytes != want || bytes <= int64(len(png)) {
		t.Errorf("Usage() = %d entries, %d bytes; want 2 entries, %d bytes (image alone is %d)", entries, bytes, want, len(png))
	}

	s.Clear()
	entries, bytes = s.Usage()
	if entries != 0 || bytes > 16 { // 空の一覧（"null" や "[]"）だけが残る
		t.Errorf("after Clear: %d entries, %d bytes", entries, bytes)
	}
}

// 画面からの設定変更・定期的な期限切れの確認・コピーの記録が同時に動いても壊れない。
func TestLimitsConcurrently(t *testing.T) {
	c := newClock()
	s := openStore(t, t.TempDir(), Options{Now: c.Now})
	var wg sync.WaitGroup
	for i := 0; i < 6; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			for j := 0; j < 40; j++ {
				switch i % 3 {
				case 0:
					s.AddText(fmt.Sprint("text ", i, "-", j), "")
				case 1:
					s.SetLimits(Limits{MaxEntries: 5 + j%20, MaxAge: time.Duration(j%3) * day}, j%2 == 0)
					s.Usage()
				default:
					c.advance(time.Hour)
					s.Expire()
					s.Limits()
				}
			}
		}(i)
	}
	wg.Wait()
	s.SetLimits(Limits{MaxEntries: 5}, true)
	if n := s.Len(); n > 5 {
		t.Errorf("%d entries are left, want at most 5", n)
	}
}
