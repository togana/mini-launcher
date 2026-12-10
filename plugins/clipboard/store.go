// Package clipboard はクリップボード履歴のプラグイン。
//
//	store.go    履歴（テキストと画像）の保存、件数と期間の上限
//	watcher.go  クリップボードの監視
//	thumb.go    一覧に出す縮小画像
//	plugin.go   ランチャーとの接続（検索・コピー・プレビュー・設定）
//
// macOS のペーストボードには Pasteboard インターフェース越しに触るので、
// このパッケージ自体は純粋な Go でテストできる。
package clipboard

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"image/png"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

// Kind は履歴1件の種類。
type Kind string

const (
	KindText  Kind = "text"
	KindImage Kind = "image"
)

// Entry は履歴1件。画像の本体は images/<ID>.png に置き、ここには寸法だけを持つ。
type Entry struct {
	ID     string    `json:"id"`
	Kind   Kind      `json:"kind"`
	Text   string    `json:"text,omitempty"`
	Width  int       `json:"width,omitempty"`
	Height int       `json:"height,omitempty"`
	Bytes  int       `json:"bytes"`
	Hash   string    `json:"hash"`
	App    string    `json:"app,omitempty"` // コピーした時に最前面だったアプリ
	Time   time.Time `json:"time"`
}

// Limits は履歴をどこまで残すか。設定画面から変えられる。
type Limits struct {
	MaxEntries int           // 残す件数。超えた分は古いものから消す
	MaxAge     time.Duration // 最後にコピーしてからこの時間を過ぎたものは消す。0 なら期限なし
}

// Options は Store の設定。0 の項目は既定値になる。
type Options struct {
	MaxEntries    int           // 残す件数（既定 200）。あとから SetLimits で変えられる
	MaxAge        time.Duration // 残す期間（既定は期限なし）。あとから SetLimits で変えられる
	MaxTextBytes  int           // これより大きいテキストは記録しない（既定 1 MiB）
	MaxImageBytes int           // これより大きい画像(PNG)は記録しない（既定 32 MiB）
	ThumbSide     int           // サムネイルの長辺ピクセル（既定 240）

	Now func() time.Time // 現在時刻（テストで時計を進めるためのもの。nil なら time.Now）
}

func (o *Options) fill() {
	if o.MaxEntries <= 0 {
		o.MaxEntries = 200
	}
	if o.MaxAge < 0 {
		o.MaxAge = 0
	}
	if o.MaxTextBytes <= 0 {
		o.MaxTextBytes = 1 << 20
	}
	if o.MaxImageBytes <= 0 {
		o.MaxImageBytes = 32 << 20
	}
	if o.ThumbSide <= 0 {
		o.ThumbSide = 240
	}
}

// maxThumbPixels を超える画像はサムネイルを作らない（展開時のメモリを抑えるため）。
const maxThumbPixels = 50_000_000

// Store は履歴をディスクに保存する。
//
//	<dir>/history.json   一覧（新しい順）
//	<dir>/images/<id>.png  画像本体
//	<dir>/thumbs/<id>.png  一覧表示用の縮小画像
type Store struct {
	dir  string
	opts Options

	mu      sync.Mutex
	entries []Entry // 新しい順
	limits  Limits
}

// Open は dir を作成（なければ）して履歴を読み込む。
func Open(dir string, opts Options) (*Store, error) {
	opts.fill()
	s := &Store{dir: dir, opts: opts, limits: Limits{MaxEntries: opts.MaxEntries, MaxAge: opts.MaxAge}}
	// クリップボードには機密が混ざりうるので本人だけが読める権限にする。
	for _, d := range []string{dir, s.imageDir(), s.thumbDir()} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return nil, err
		}
	}
	data, err := os.ReadFile(s.indexPath())
	switch {
	case errors.Is(err, os.ErrNotExist):
	case err != nil:
		return nil, err
	default:
		if err := json.Unmarshal(data, &s.entries); err != nil {
			// 壊れた一覧は退避して空から始める（起動できなくなるよりよい）。
			_ = os.Rename(s.indexPath(), s.indexPath()+".broken")
			s.entries = nil
		}
	}
	// 前回の終了後に期限が切れたもの、設定より多いものを消す。
	if s.applyLimitsLocked() > 0 {
		s.saveLocked()
	}
	s.removeOrphans()
	return s, nil
}

func (s *Store) now() time.Time {
	if s.opts.Now != nil {
		return s.opts.Now()
	}
	return time.Now()
}

// Dir は履歴の保存先のフォルダを返す。
func (s *Store) Dir() string { return s.dir }

func (s *Store) indexPath() string { return filepath.Join(s.dir, "history.json") }
func (s *Store) imageDir() string  { return filepath.Join(s.dir, "images") }
func (s *Store) thumbDir() string  { return filepath.Join(s.dir, "thumbs") }

var idPattern = regexp.MustCompile(`^[a-z0-9]{1,40}$`)

// ValidID は id がこのパッケージの発行する形式かどうかを返す。
// URLから受け取ったidをファイル名に使う前のチェックに使う。
func ValidID(id string) bool { return idPattern.MatchString(id) }

// ImagePath は画像本体のパスを返す。
func (s *Store) ImagePath(id string) string { return filepath.Join(s.imageDir(), id+".png") }

// ThumbPath は縮小画像のパスを返す（大きすぎる画像などでは存在しないことがある）。
func (s *Store) ThumbPath(id string) string { return filepath.Join(s.thumbDir(), id+".png") }

func newID() string {
	var b [4]byte
	_, _ = rand.Read(b[:])
	return strconv.FormatInt(time.Now().UnixNano(), 36) + hex.EncodeToString(b[:])
}

func hashOf(kind Kind, data []byte) string {
	h := sha256.New()
	h.Write([]byte(kind))
	h.Write([]byte{0})
	h.Write(data)
	return hex.EncodeToString(h.Sum(nil))[:32]
}

// AddText はテキストを履歴の先頭に加える。空白だけ・大きすぎるものは記録しない。
// 同じ内容が既にあれば、その1件を先頭に移すだけにする。
func (s *Store) AddText(text, app string) bool {
	if strings.TrimSpace(text) == "" || len(text) > s.opts.MaxTextBytes || !utf8.ValidString(text) {
		return false
	}
	hash := hashOf(KindText, []byte(text))

	s.mu.Lock()
	defer s.mu.Unlock()
	if s.bumpLocked(hash, app) {
		return true
	}
	s.insertLocked(Entry{
		ID: newID(), Kind: KindText, Text: text, Bytes: len(text),
		Hash: hash, App: app, Time: s.now(),
	})
	return true
}

// AddImage は PNG 画像を履歴の先頭に加える。
func (s *Store) AddImage(pngData []byte, app string) (bool, error) {
	if len(pngData) == 0 || len(pngData) > s.opts.MaxImageBytes {
		return false, nil
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(pngData))
	if err != nil {
		return false, err
	}
	hash := hashOf(KindImage, pngData)

	s.mu.Lock()
	if s.bumpLocked(hash, app) {
		s.mu.Unlock()
		return true, nil
	}
	s.mu.Unlock()

	// ファイル書き出しと縮小は時間がかかることがあるのでロックの外で行う。
	id := newID()
	if err := os.WriteFile(s.ImagePath(id), pngData, 0o600); err != nil {
		return false, err
	}
	if cfg.Width*cfg.Height <= maxThumbPixels {
		if thumb, err := makeThumb(pngData, s.opts.ThumbSide); err == nil {
			_ = os.WriteFile(s.ThumbPath(id), thumb, 0o600)
		}
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	s.insertLocked(Entry{
		ID: id, Kind: KindImage, Width: cfg.Width, Height: cfg.Height, Bytes: len(pngData),
		Hash: hash, App: app, Time: s.now(),
	})
	return true, nil
}

// bumpLocked は同じ内容の既存エントリがあれば先頭に移して true を返す。
func (s *Store) bumpLocked(hash, app string) bool {
	for i, e := range s.entries {
		if e.Hash != hash {
			continue
		}
		e.Time = s.now()
		if app != "" {
			e.App = app
		}
		copy(s.entries[1:i+1], s.entries[:i])
		s.entries[0] = e
		s.saveLocked()
		return true
	}
	return false
}

func (s *Store) insertLocked(e Entry) {
	s.entries = append([]Entry{e}, s.entries...)
	s.applyLimitsLocked()
	s.saveLocked()
}

// split は entries（新しい順）を、上限 l のもとで残すものと消すものに分ける。
// 期限は「最後にコピーした（または履歴から選び直した）時刻」から数える。
func split(entries []Entry, l Limits, now time.Time) (keep, drop []Entry) {
	for _, e := range entries {
		expired := l.MaxAge > 0 && now.Sub(e.Time) > l.MaxAge
		if expired || len(keep) >= l.MaxEntries {
			drop = append(drop, e)
		} else {
			keep = append(keep, e)
		}
	}
	return keep, drop
}

// applyLimitsLocked は上限からはみ出した履歴を消し、消した件数を返す。
// 一覧の保存（saveLocked）は呼び出し側で行う。
func (s *Store) applyLimitsLocked() int {
	keep, drop := split(s.entries, s.limits, s.now())
	if len(drop) == 0 {
		return 0
	}
	s.entries = keep
	for _, e := range drop {
		s.removeFiles(e)
	}
	return len(drop)
}

// Limits は現在の上限を返す。
func (s *Store) Limits() Limits {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.limits
}

// SetLimits は上限を l に変える。
//
// 変えると消える履歴がある場合、remove が false なら何も変えずに、消える件数だけを
// 返す（applied は false）。画面で確認を取ってから remove を true にして呼び直す。
// 消える履歴がなければ、remove に関係なくその場で変える。
func (s *Store) SetLimits(l Limits, remove bool) (removes int, applied bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if l.MaxEntries <= 0 {
		l.MaxEntries = s.limits.MaxEntries
	}
	if l.MaxAge < 0 {
		l.MaxAge = 0
	}
	_, drop := split(s.entries, l, s.now())
	if len(drop) > 0 && !remove {
		return len(drop), false
	}
	s.limits = l
	if s.applyLimitsLocked() > 0 {
		s.saveLocked()
	}
	return len(drop), true
}

// Expire は期限を過ぎた履歴を消し、消した件数を返す。定期的に呼ぶ。
func (s *Store) Expire() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := s.applyLimitsLocked()
	if n > 0 {
		s.saveLocked()
	}
	return n
}

// Usage は履歴の件数と、ディスク上で使っている大きさ（バイト）を返す。
// 大きさは一覧のファイルと、画像・縮小画像のファイルの合計。
func (s *Store) Usage() (entries int, bytes int64) {
	s.mu.Lock()
	entries = len(s.entries)
	s.mu.Unlock()
	for _, dir := range []string{s.dir, s.imageDir(), s.thumbDir()} {
		files, _ := os.ReadDir(dir)
		for _, f := range files {
			if info, err := f.Info(); err == nil && info.Mode().IsRegular() {
				bytes += info.Size()
			}
		}
	}
	return entries, bytes
}

func (s *Store) removeFiles(e Entry) {
	if e.Kind == KindImage && ValidID(e.ID) {
		_ = os.Remove(s.ImagePath(e.ID))
		_ = os.Remove(s.ThumbPath(e.ID))
	}
}

func (s *Store) saveLocked() {
	data, err := json.MarshalIndent(s.entries, "", " ")
	if err != nil {
		return
	}
	tmp := s.indexPath() + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return
	}
	_ = os.Rename(tmp, s.indexPath())
}

// removeOrphans は一覧に載っていない画像ファイルを消す
// （画像を書いた直後に強制終了した場合などの残り）。
// できたばかりのファイルは、起動済みの別プロセスが書いている最中かもしれないので残す。
func (s *Store) removeOrphans() {
	known := map[string]bool{}
	for _, e := range s.entries {
		known[e.ID+".png"] = true
	}
	for _, dir := range []string{s.imageDir(), s.thumbDir()} {
		files, _ := os.ReadDir(dir)
		for _, f := range files {
			info, err := f.Info()
			if known[f.Name()] || err != nil || time.Since(info.ModTime()) < time.Minute {
				continue
			}
			_ = os.Remove(filepath.Join(dir, f.Name()))
		}
	}
}

// List は query を含む履歴を新しい順に最大 limit 件返す。
// 画像は query が空のとき、またはコピー元アプリ名に一致するときに含める。
func (s *Store) List(query string, limit int) []Entry {
	q := strings.ToLower(strings.TrimSpace(query))
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Entry, 0, 32)
	for _, e := range s.entries {
		if limit > 0 && len(out) >= limit {
			break
		}
		if q != "" &&
			!strings.Contains(strings.ToLower(e.App), q) &&
			!(e.Kind == KindText && strings.Contains(strings.ToLower(e.Text), q)) {
			continue
		}
		out = append(out, e)
	}
	return out
}

// Get は id の1件を返す。
func (s *Store) Get(id string) (Entry, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.entries {
		if e.ID == id {
			return e, true
		}
	}
	return Entry{}, false
}

// Touch は id の1件を先頭に移す（履歴から再コピーしたとき用）。
func (s *Store) Touch(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.entries {
		if e.ID == id {
			s.bumpLocked(e.Hash, "")
			return
		}
	}
}

// Delete は id の1件を消す。
func (s *Store) Delete(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, e := range s.entries {
		if e.ID == id {
			s.entries = append(s.entries[:i], s.entries[i+1:]...)
			s.removeFiles(e)
			s.saveLocked()
			return true
		}
	}
	return false
}

// Clear は履歴をすべて消す。
func (s *Store) Clear() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.entries {
		s.removeFiles(e)
	}
	s.entries = nil
	s.saveLocked()
}

// Len は履歴の件数を返す。
func (s *Store) Len() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.entries)
}
