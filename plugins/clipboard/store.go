package clipboard

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"image/png"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"minilauncher/internal/atomicfile"
	"minilauncher/plugins"
)

type Kind string

const (
	KindText  Kind = "text"
	KindImage Kind = "image"
)

type Entry struct {
	ID     string `json:"id"`
	Kind   Kind   `json:"kind"`
	Text   string `json:"text,omitempty"`
	Width  int    `json:"width,omitempty"`
	Height int    `json:"height,omitempty"`
	Bytes  int    `json:"bytes"`
	// 縮小版の大きさ。これを数えていなかったころの記録では 0。
	ThumbBytes int       `json:"thumbBytes,omitempty"`
	Hash       string    `json:"hash"`
	App        string    `json:"app,omitempty"`
	Time       time.Time `json:"time"`
}

func (e Entry) size() int64 { return int64(e.Bytes) + int64(e.ThumbBytes) }

// Limits は、履歴に残す量の上限。MaxBytes と MaxAge は、0 なら上限なし。
type Limits struct {
	MaxEntries int
	MaxBytes   int64
	MaxAge     time.Duration
}

type Options struct {
	MaxEntries    int
	MaxBytes      int64
	MaxAge        time.Duration
	MaxTextBytes  int
	MaxImageBytes int
	ThumbSide     int

	Now func() time.Time
}

func (o *Options) fill() {
	if o.MaxEntries <= 0 {
		o.MaxEntries = 200
	}
	o.MaxBytes = max(o.MaxBytes, 0)
	o.MaxAge = max(o.MaxAge, 0)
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

// 扱う画像の縦×横の画素数の上限。これを超える画像は、展開も記録もしない。
// 4800 万画素のカメラの写真が収まる大きさにしてある。
const maxImagePixels = 50_000_000

var (
	errNotFound = errors.New("履歴に見つかりません")
	errNotSaved = errors.New("履歴を保存できなかったので、消していません。")
)

type Store struct {
	dir  string
	opts Options

	mu      sync.Mutex
	entries []Entry
	limits  Limits
}

func Open(dir string, opts Options) (*Store, error) {
	opts.fill()
	s := &Store{dir: dir, opts: opts, limits: Limits{opts.MaxEntries, opts.MaxBytes, opts.MaxAge}}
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
			s.entries = nil
			if err := atomicfile.SetAside(s.indexPath()); err != nil {
				return nil, err
			}
			log.Printf("履歴を読めなかったので history.json.broken に移しました: %v", err)
		}
	}
	keep, drop := split(s.entries, s.limits, s.now())
	s.entries = keep
	// 減らした一覧を保存できなければ、ファイルの一覧にはまだ載っている画像があるので、片付けない。
	if len(drop) == 0 || s.commitLocked(drop) == nil {
		s.removeOrphans()
	}
	return s, nil
}

// now は、壁時計の時刻だけを返す。
// time.Now に付いてくる経過時間の目盛りは Mac のスリープ中に止まるので、
// 残したまま引き算すると、眠っていた分だけ履歴の期限が延びてしまう。
func (s *Store) now() time.Time {
	now := time.Now
	if s.opts.Now != nil {
		now = s.opts.Now
	}
	return now().Round(0)
}

func (s *Store) indexPath() string  { return filepath.Join(s.dir, "history.json") }
func (s *Store) brokenPath() string { return s.indexPath() + ".broken" }
func (s *Store) imageDir() string   { return filepath.Join(s.dir, "images") }
func (s *Store) thumbDir() string   { return filepath.Join(s.dir, "thumbs") }

var idPattern = regexp.MustCompile(`^[a-z0-9]{1,40}$`)

func ValidID(id string) bool { return idPattern.MatchString(id) }

func (s *Store) ImagePath(id string) string { return filepath.Join(s.imageDir(), id+".png") }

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

func (s *Store) AddText(text, app string) bool {
	if strings.TrimSpace(text) == "" || len(text) > s.opts.MaxTextBytes || !utf8.ValidString(text) {
		return false
	}
	hash := hashOf(KindText, []byte(text))

	s.mu.Lock()
	defer s.mu.Unlock()
	if i := s.findLocked(hash); i >= 0 {
		s.bumpLocked(i, app)
		return true
	}
	s.insertLocked(Entry{
		ID: newID(), Kind: KindText, Text: text, Bytes: len(text),
		Hash: hash, App: app, Time: s.now(),
	})
	return true
}

func (s *Store) AddImage(pngData []byte, app string) (bool, error) {
	if len(pngData) == 0 || len(pngData) > s.opts.MaxImageBytes {
		return false, nil
	}
	cfg, err := png.DecodeConfig(bytes.NewReader(pngData))
	if err != nil {
		return false, err
	}
	if !fitsPixels(cfg) {
		return false, nil
	}
	hash := hashOf(KindImage, pngData)

	s.mu.Lock()
	if i := s.findLocked(hash); i >= 0 && s.hasImage(s.entries[i]) {
		s.bumpLocked(i, app)
		s.mu.Unlock()
		return true, nil
	}
	s.mu.Unlock()

	// 時間がかかるので、ほかの操作を待たせないようにロックの外で作る。
	var thumb []byte
	if canThumb(pngData, cfg) {
		thumb, _ = makeThumb(pngData, s.opts.ThumbSide)
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	e := Entry{
		ID: newID(), Kind: KindImage, Width: cfg.Width, Height: cfg.Height, Bytes: len(pngData), ThumbBytes: len(thumb),
		Hash: hash, App: app, Time: s.now(),
	}
	// 縮小版を作っているあいだに、同じ画像がほかから入ることがある。
	// 画像のファイルだけが無くなった項目も、ここで書き直して元に戻す。
	i := s.findLocked(hash)
	if i >= 0 {
		e = s.entries[i]
	}
	if err := atomicfile.Write(s.ImagePath(e.ID), pngData, 0o600); err != nil {
		return false, err
	}
	if thumb != nil {
		_ = atomicfile.Write(s.ThumbPath(e.ID), thumb, 0o600)
	}
	if i >= 0 {
		s.bumpLocked(i, app)
	} else {
		s.insertLocked(e)
	}
	return true, nil
}

func (s *Store) hasImage(e Entry) bool {
	info, err := os.Stat(s.ImagePath(e.ID))
	return err == nil && info.Size() == int64(e.Bytes)
}

func (s *Store) findLocked(hash string) int {
	return slices.IndexFunc(s.entries, func(e Entry) bool { return e.Hash == hash })
}

func (s *Store) bumpLocked(i int, app string) {
	e := s.entries[i]
	e.Time = s.now()
	if app != "" {
		e.App = app
	}
	copy(s.entries[1:i+1], s.entries[:i])
	s.entries[0] = e
	_ = s.saveLocked()
}

func (s *Store) insertLocked(e Entry) {
	keep, drop := split(append([]Entry{e}, s.entries...), s.limits, s.now())
	s.entries = keep
	s.commitLocked(drop)
}

// split は、新しい順に並んだ項目を、上限に収まるものと消すものに分ける。
// 合計サイズを一度超えたら、それより古いものは小さくても残さない（途中だけが抜けた履歴にしない）。
func split(entries []Entry, l Limits, now time.Time) (keep, drop []Entry) {
	var total int64
	for _, e := range entries {
		expired := l.MaxAge > 0 && now.Sub(e.Time) > l.MaxAge
		if !expired {
			total += e.size()
		}
		if expired || len(keep) >= l.MaxEntries || (l.MaxBytes > 0 && total > l.MaxBytes) {
			drop = append(drop, e)
		} else {
			keep = append(keep, e)
		}
	}
	return keep, drop
}

func (s *Store) applyLimitsLocked() int {
	keep, drop := split(s.entries, s.limits, s.now())
	if len(drop) > 0 {
		s.entries = keep
		s.commitLocked(drop)
	}
	return len(drop)
}

// commitLocked は、一覧を保存してから、一覧から外した項目の画像を消す。
// 先に画像を消すと、保存できなかったときや途中で落ちたときに、画像の無い項目が一覧に戻ってくる。
// 保存できなければ画像は残り、次に開いたときに片付く。
func (s *Store) commitLocked(drop []Entry) error {
	if err := s.saveLocked(); err != nil {
		return err
	}
	for _, e := range drop {
		s.removeFiles(e)
	}
	return nil
}

func (s *Store) Limits() Limits {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.limits
}

func (s *Store) SetLimits(l Limits, remove bool) (removes int, applied bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if l.MaxEntries <= 0 {
		l.MaxEntries = s.limits.MaxEntries
	}
	l.MaxBytes = max(l.MaxBytes, 0)
	l.MaxAge = max(l.MaxAge, 0)
	_, drop := split(s.entries, l, s.now())
	if len(drop) > 0 && !remove {
		return len(drop), false
	}
	s.limits = l
	s.applyLimitsLocked()
	return len(drop), true
}

func (s *Store) Expire() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.applyLimitsLocked()
}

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

func (s *Store) saveLocked() error {
	data, err := json.MarshalIndent(s.entries, "", " ")
	if err == nil {
		err = atomicfile.Write(s.indexPath(), data, 0o600)
	}
	if err != nil {
		log.Printf("履歴を保存できませんでした: %v", err)
	}
	return err
}

// leftovers は、保存の途中で落ちたときに残る、履歴の一覧の書きかけ。
func (s *Store) leftovers() []string {
	files, _ := filepath.Glob(s.indexPath() + ".*.tmp")
	return files
}

func (s *Store) imageFiles() []string {
	var files []string
	for _, dir := range []string{s.imageDir(), s.thumbDir()} {
		found, _ := os.ReadDir(dir)
		for _, f := range found {
			files = append(files, filepath.Join(dir, f.Name()))
		}
	}
	return files
}

func (s *Store) removeOrphans() {
	stale := s.leftovers()
	// 読めなかった一覧があるうちは、一覧に無い画像も、そこから戻せるかもしれないので残す。
	if _, err := os.Stat(s.brokenPath()); errors.Is(err, os.ErrNotExist) {
		known := map[string]bool{}
		for _, e := range s.entries {
			known[e.ID+".png"] = true
		}
		for _, file := range s.imageFiles() {
			if !known[filepath.Base(file)] {
				stale = append(stale, file)
			}
		}
	}
	for _, file := range stale {
		if info, err := os.Stat(file); err == nil && time.Since(info.ModTime()) >= time.Minute {
			_ = os.Remove(file)
		}
	}
}

func (s *Store) List(query string, limit int) []Entry {
	q := plugins.Fold(query)
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Entry, 0, 32)
	for _, e := range s.entries {
		if limit > 0 && len(out) >= limit {
			break
		}
		if q != "" &&
			!strings.Contains(plugins.Fold(e.App), q) &&
			!(e.Kind == KindText && strings.Contains(plugins.Fold(e.Text), q)) {
			continue
		}
		out = append(out, e)
	}
	return out
}

func (s *Store) indexLocked(id string) int {
	return slices.IndexFunc(s.entries, func(e Entry) bool { return e.ID == id })
}

func (s *Store) Get(id string) (Entry, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if i := s.indexLocked(id); i >= 0 {
		return s.entries[i], true
	}
	return Entry{}, false
}

func (s *Store) Touch(id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if i := s.indexLocked(id); i >= 0 {
		s.bumpLocked(i, "")
	}
}

// Delete は、消したことを保存できなければ、消さずに失敗を返す。
// 一覧からだけ消すと、次に開いたときに黙って戻ってくる。
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := s.indexLocked(id)
	if i < 0 {
		return errNotFound
	}
	before := s.entries
	s.entries = slices.Concat(before[:i], before[i+1:])
	if err := s.commitLocked(before[i : i+1]); err != nil {
		s.entries = before
		return errNotSaved
	}
	return nil
}

// Clear は、一覧に載っていないもの（読めなかった一覧、書きかけ、片付け前の画像）も含めて消す。
func (s *Store) Clear() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	before := s.entries
	s.entries = nil
	if err := s.saveLocked(); err != nil {
		s.entries = before
		return err
	}
	var failed error
	for _, file := range slices.Concat([]string{s.brokenPath()}, s.leftovers(), s.imageFiles()) {
		if err := os.Remove(file); err != nil && !errors.Is(err, os.ErrNotExist) {
			failed = errors.Join(failed, err)
		}
	}
	return failed
}

func (s *Store) Len() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.entries)
}
