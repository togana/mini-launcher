// Package apps はインストール済みアプリの一覧づくりと検索を担当する。
// macOS固有の処理（ローカライズされた表示名の取得）は関数として外から受け取るので、
// このパッケージ自体は純粋なGoでテストできる。
package apps

import (
	"encoding/json"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// App は1つのアプリ。
type App struct {
	Name string // 表示名（システムの言語に合わせた名前。例: メモ）
	File string // バンドルのファイル名から .app を除いたもの（例: Notes）
	Path string // 例: /System/Applications/Notes.app

	normName, normFile   string
	wordsName, wordsFile []string
}

// DefaultRoots はアプリを探す場所の既定値。
func DefaultRoots() []string {
	roots := []string{
		"/Applications",
		"/System/Applications",
		"/System/Library/CoreServices/Applications",
		"/System/Library/CoreServices/Finder.app",
	}
	if home, err := os.UserHomeDir(); err == nil {
		roots = append(roots, filepath.Join(home, "Applications"))
	}
	return roots
}

// Index はアプリ一覧と起動回数を持つ。
type Index struct {
	roots       []string
	usageFile   string
	displayName func(path string) string

	mu        sync.RWMutex
	apps      []App
	byPath    map[string]bool
	usage     map[string]int
	scannedAt time.Time
}

// NewIndex は Index を作る。displayName が nil か空文字を返す場合はファイル名を使う。
// usageFile が空なら起動回数は保存しない。最初の Rescan は呼び出し側で行う。
func NewIndex(roots []string, usageFile string, displayName func(string) string) *Index {
	ix := &Index{
		roots:       roots,
		usageFile:   usageFile,
		displayName: displayName,
		byPath:      map[string]bool{},
		usage:       map[string]int{},
	}
	if usageFile != "" {
		if data, err := os.ReadFile(usageFile); err == nil {
			_ = json.Unmarshal(data, &ix.usage)
			if ix.usage == nil {
				ix.usage = map[string]int{}
			}
		}
	}
	return ix
}

// maxDepth は各ルートから何階層下のフォルダまで探すか。
// /Applications/Utilities や /Applications/Adobe XXX/ の中まで届けば十分。
const maxDepth = 2

// Rescan はディスクを走査して一覧を作り直す。
func (ix *Index) Rescan() {
	var paths []string
	seenDirs := map[string]bool{}
	for _, root := range ix.roots {
		if strings.HasSuffix(root, ".app") {
			if _, err := os.Stat(root); err == nil {
				paths = append(paths, root)
			}
			continue
		}
		scanDir(root, maxDepth, &paths, seenDirs)
	}

	apps := make([]App, 0, len(paths))
	byPath := make(map[string]bool, len(paths))
	for _, p := range paths {
		if byPath[p] {
			continue
		}
		byPath[p] = true
		file := strings.TrimSuffix(filepath.Base(p), ".app")
		name := ""
		if ix.displayName != nil {
			name = strings.TrimSuffix(ix.displayName(p), ".app")
		}
		if name == "" {
			name = file
		}
		apps = append(apps, App{
			Name: name, File: file, Path: p,
			normName: normalize(name), normFile: normalize(file),
			wordsName: splitWords(name), wordsFile: splitWords(file),
		})
	}
	sort.Slice(apps, func(i, j int) bool { return apps[i].normName < apps[j].normName })

	ix.mu.Lock()
	ix.apps, ix.byPath, ix.scannedAt = apps, byPath, time.Now()
	ix.mu.Unlock()
}

// RescanIfStale は前回の走査から maxAge 以上たっていれば走査し直す。
func (ix *Index) RescanIfStale(maxAge time.Duration) {
	ix.mu.RLock()
	stale := time.Since(ix.scannedAt) >= maxAge
	ix.mu.RUnlock()
	if stale {
		ix.Rescan()
	}
}

func scanDir(dir string, depth int, out *[]string, seenDirs map[string]bool) {
	// シンボリックリンクで同じ場所を二度たどらないようにする。
	real, err := filepath.EvalSymlinks(dir)
	if err != nil || seenDirs[real] {
		return
	}
	seenDirs[real] = true

	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, e := range entries {
		name := e.Name()
		if strings.HasPrefix(name, ".") {
			continue
		}
		full := filepath.Join(dir, name)
		if strings.HasSuffix(name, ".app") {
			// Safari のようにシンボリックリンクで置かれているものもあるので種類は問わない。
			*out = append(*out, full)
			continue
		}
		if depth <= 0 {
			continue
		}
		isDir := e.IsDir()
		if e.Type()&os.ModeSymlink != 0 {
			if st, err := os.Stat(full); err == nil {
				isDir = st.IsDir()
			}
		}
		if isDir {
			scanDir(full, depth-1, out, seenDirs)
		}
	}
}

// Search は query に一致するアプリを良い順に最大 limit 件返す。
// query が空なら、よく使う順（同数なら名前順）の一覧を返す。
func (ix *Index) Search(query string, limit int) []App {
	found, _ := ix.SearchRanked(query, limit)
	return found
}

// SearchRanked は Search と同じ結果に加えて、そのうち先頭の何件が「しっかり当たった」ものかを返す
// （名前や単語の先頭からの一致と、頭文字での一致）。残りは、名前の途中に含まれるだけ・文字が
// 飛び飛びに含まれるだけの、弱い一致。
func (ix *Index) SearchRanked(query string, limit int) (found []App, strong int) {
	q := normalize(query)

	ix.mu.RLock()
	defer ix.mu.RUnlock()

	type hit struct {
		app   *App
		tier  tier
		usage int
	}
	hits := make([]hit, 0, len(ix.apps))
	for i := range ix.apps {
		a := &ix.apps[i]
		t := tierExact // 空の検索語は全件
		if q != "" {
			t = match(q, a.normName, a.wordsName)
			if t2 := match(q, a.normFile, a.wordsFile); t2 > t {
				t = t2
			}
			if t == tierNone {
				continue
			}
		}
		hits = append(hits, hit{a, t, ix.usage[a.Path]})
	}
	sort.SliceStable(hits, func(i, j int) bool {
		a, b := hits[i], hits[j]
		if a.tier != b.tier {
			return a.tier > b.tier
		}
		if a.usage != b.usage {
			return a.usage > b.usage
		}
		if la, lb := len(a.app.normName), len(b.app.normName); q != "" && la != lb {
			return la < lb
		}
		return a.app.normName < b.app.normName
	})
	if limit > 0 && len(hits) > limit {
		hits = hits[:limit]
	}
	found = make([]App, len(hits))
	for i, h := range hits {
		found[i] = *h.app
		if h.tier >= tierAcronym {
			strong++ // 一致の強い順に並んでいるので、強いものは先頭に固まっている
		}
	}
	return found, strong
}

// Contains は path が一覧にあるアプリかどうかを返す。
func (ix *Index) Contains(path string) bool {
	ix.mu.RLock()
	defer ix.mu.RUnlock()
	return ix.byPath[path]
}

// Len は一覧の件数を返す。
func (ix *Index) Len() int {
	ix.mu.RLock()
	defer ix.mu.RUnlock()
	return len(ix.apps)
}

// RecordLaunch は起動回数を1増やして保存する。
func (ix *Index) RecordLaunch(path string) {
	ix.mu.Lock()
	ix.usage[path]++
	data, err := json.MarshalIndent(ix.usage, "", "  ")
	ix.mu.Unlock()
	if err != nil || ix.usageFile == "" {
		return
	}
	_ = writeFileAtomic(ix.usageFile, data, 0o600)
}

func writeFileAtomic(path string, data []byte, perm os.FileMode) error {
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, perm); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
