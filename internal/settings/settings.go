package settings

import (
	"encoding/json"
	"os"
	"sync"
)

type File struct {
	path string

	mu       sync.Mutex
	sections map[string]json.RawMessage
}

func Open(path string) *File {
	f := &File{path: path, sections: map[string]json.RawMessage{}}
	if raw, err := os.ReadFile(path); err == nil {
		var sections map[string]json.RawMessage
		if json.Unmarshal(raw, &sections) == nil && sections != nil {
			f.sections = sections
		}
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
	tmp := f.path + ".tmp"
	if err := os.WriteFile(tmp, append(raw, '\n'), 0o600); err != nil {
		return err
	}
	if err := os.Rename(tmp, f.path); err != nil {
		_ = os.Remove(tmp)
		return err
	}
	return nil
}
