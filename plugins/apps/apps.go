package apps

import (
	"bytes"
	"encoding/json"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"minilauncher/internal/atomicfile"
)

type App struct {
	Name string
	File string
	Path string

	normName, normFile   string
	wordsName, wordsFile []string
}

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

type Index struct {
	roots       []string
	usageFile   string
	displayName func(path string) string

	mu        sync.RWMutex
	apps      []App
	byPath    map[string]bool
	usage     map[string]int
	scannedAt time.Time
	// 進行中の走査の数。RescanIfStale は、これが 0 のときだけ走査を始める。
	scanning int
}

func NewIndex(roots []string, usageFile string, displayName func(string) string) *Index {
	ix := &Index{
		roots:       roots,
		usageFile:   usageFile,
		displayName: displayName,
		byPath:      map[string]bool{},
		usage:       map[string]int{},
	}
	if usageFile != "" {
		ix.usage = loadUsage(usageFile)
	}
	return ix
}

// loadUsage は起動回数を読む。読めないファイルは path.broken に移して残す。
// そのままにすると、次の起動のときに 1 件だけの中身で上書きして、元の回数を戻せなくなる。
func loadUsage(path string) map[string]int {
	data, err := os.ReadFile(path)
	if err != nil || len(bytes.TrimSpace(data)) == 0 {
		return map[string]int{}
	}
	var usage map[string]int
	if parseErr := json.Unmarshal(data, &usage); parseErr != nil {
		if err := atomicfile.SetAside(path); err != nil {
			log.Printf("読めない起動回数のファイルを退避できませんでした: %v", err)
		} else {
			log.Printf("起動回数を読めなかったので %s.broken に移しました: %v", path, parseErr)
		}
		return map[string]int{}
	}
	if usage == nil {
		usage = map[string]int{}
	}
	return usage
}

const maxDepth = 2

func (ix *Index) Rescan() {
	ix.mu.Lock()
	ix.scanning++
	ix.mu.Unlock()
	ix.scan()
}

// scan は走査して一覧を入れ替える。呼ぶ前に scanning を 1 増やしておく。終わったら自分で減らす。
func (ix *Index) scan() {
	defer func() {
		ix.mu.Lock()
		ix.scanning--
		ix.mu.Unlock()
	}()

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

// RescanIfStale は、前の走査から maxAge たっていれば走査する。走査が進行中なら何もしない。
// 空の検索のたびに呼ばれるので、進行中かを見ないと、終わるまでの間に同じ走査が重なって走る。
func (ix *Index) RescanIfStale(maxAge time.Duration) {
	ix.mu.Lock()
	if ix.scanning > 0 || time.Since(ix.scannedAt) < maxAge {
		ix.mu.Unlock()
		return
	}
	ix.scanning++
	ix.mu.Unlock()
	ix.scan()
}

func scanDir(dir string, depth int, out *[]string, seenDirs map[string]bool) {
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

func (ix *Index) Search(query string, limit int) []App {
	found, _ := ix.SearchRanked(query, limit)
	return found
}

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
		t := tierExact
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
			strong++
		}
	}
	return found, strong
}

func (ix *Index) Contains(path string) bool {
	ix.mu.RLock()
	defer ix.mu.RUnlock()
	return ix.byPath[path]
}

func (ix *Index) Len() int {
	ix.mu.RLock()
	defer ix.mu.RUnlock()
	return len(ix.apps)
}

func (ix *Index) RecordLaunch(path string) {
	ix.mu.Lock()
	ix.usage[path]++
	data, err := json.MarshalIndent(ix.usage, "", "  ")
	ix.mu.Unlock()
	if err != nil || ix.usageFile == "" {
		return
	}
	if err := atomicfile.Write(ix.usageFile, data, 0o600); err != nil {
		log.Printf("起動回数を保存できませんでした: %v", err)
	}
}
