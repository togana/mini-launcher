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
	ID     string    `json:"id"`
	Kind   Kind      `json:"kind"`
	Text   string    `json:"text,omitempty"`
	Width  int       `json:"width,omitempty"`
	Height int       `json:"height,omitempty"`
	Bytes  int       `json:"bytes"`
	Hash   string    `json:"hash"`
	App    string    `json:"app,omitempty"`
	Time   time.Time `json:"time"`
}

type Limits struct {
	MaxEntries int
	MaxAge     time.Duration
}

type Options struct {
	MaxEntries    int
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

// クリップボードの画像を PNG にするために展開してよい縦×横の画素数の上限。
// 4800 万画素のカメラの写真が収まる大きさにしてある。
const maxImagePixels = 50_000_000

type Store struct {
	dir  string
	opts Options

	mu      sync.Mutex
	entries []Entry
	limits  Limits
}

func Open(dir string, opts Options) (*Store, error) {
	opts.fill()
	s := &Store{dir: dir, opts: opts, limits: Limits{MaxEntries: opts.MaxEntries, MaxAge: opts.MaxAge}}
	for _, d := range []string{dir, s.imageDir(), s.thumbDir()} {
		if err := os.MkdirAll(d, 0o700); err != nil {
			return nil, err
		}
	}
	data, err := os.ReadFile(s.indexPath())
	readable := true
	switch {
	case errors.Is(err, os.ErrNotExist):
	case err != nil:
		return nil, err
	default:
		if err := json.Unmarshal(data, &s.entries); err != nil {
			readable = false
			s.entries = nil
			if err := atomicfile.SetAside(s.indexPath()); err != nil {
				return nil, err
			}
			log.Printf("履歴を読めなかったので history.json.broken に移しました: %v", err)
		}
	}
	if s.applyLimitsLocked() > 0 {
		s.saveLocked()
	}
	// 一覧が読めなかったときは、どの画像も一覧に載っていないように見える。
	// そこで片付けると、.broken から戻せたはずの画像まで消してしまう。
	if readable {
		s.removeOrphans()
	}
	return s, nil
}

func (s *Store) now() time.Time {
	if s.opts.Now != nil {
		return s.opts.Now()
	}
	return time.Now()
}

func (s *Store) indexPath() string { return filepath.Join(s.dir, "history.json") }
func (s *Store) imageDir() string  { return filepath.Join(s.dir, "images") }
func (s *Store) thumbDir() string  { return filepath.Join(s.dir, "thumbs") }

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
	if s.bumpLocked(hash, app) {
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
	hash := hashOf(KindImage, pngData)

	s.mu.Lock()
	if s.bumpLocked(hash, app) {
		s.mu.Unlock()
		return true, nil
	}
	s.mu.Unlock()

	id := newID()
	if err := os.WriteFile(s.ImagePath(id), pngData, 0o600); err != nil {
		return false, err
	}
	if canThumb(cfg) {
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

func (s *Store) Expire() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	n := s.applyLimitsLocked()
	if n > 0 {
		s.saveLocked()
	}
	return n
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

func (s *Store) saveLocked() {
	data, err := json.MarshalIndent(s.entries, "", " ")
	if err == nil {
		err = atomicfile.Write(s.indexPath(), data, 0o600)
	}
	if err != nil {
		log.Printf("履歴を保存できませんでした: %v", err)
	}
}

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

func (s *Store) Clear() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, e := range s.entries {
		s.removeFiles(e)
	}
	s.entries = nil
	s.saveLocked()
}

func (s *Store) Len() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.entries)
}
