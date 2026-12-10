package settings

import (
	"bytes"
	"encoding/json"
	"log"
	"os"
	"sync"

	"minilauncher/internal/atomicfile"
)

type File struct {
	path string

	mu       sync.Mutex
	sections map[string]json.RawMessage
}

func Open(path string) *File {
	f := &File{path: path, sections: map[string]json.RawMessage{}}
	raw, err := os.ReadFile(path)
	if err != nil || len(bytes.TrimSpace(raw)) == 0 {
		return f
	}
	var sections map[string]json.RawMessage
	if parseErr := json.Unmarshal(raw, &sections); parseErr != nil {
		// 読めないまま次の保存で上書きすると、ほかの節まで消える。元のファイルを残しておく。
		if err := atomicfile.SetAside(path); err != nil {
			log.Printf("読めない設定ファイルを退避できませんでした: %v", err)
		} else {
			log.Printf("設定ファイルを読めなかったので %s.broken に移しました: %v", path, parseErr)
		}
		return f
	}
	if sections != nil {
		f.sections = sections
	}
	return f
}

func (f *File) Load(name string, v any) {
	f.mu.Lock()
	raw := f.sections[name]
	f.mu.Unlock()
	if raw != nil {
		_ = json.Unmarshal(raw, v)
	}
}

func (f *File) Save(name string, v any) error {
	section, err := json.Marshal(v)
	if err != nil {
		return err
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sections[name] = section

	raw, err := json.MarshalIndent(f.sections, "", "  ")
	if err != nil {
		return err
	}
	return atomicfile.Write(f.path, append(raw, '\n'), 0o600)
}
