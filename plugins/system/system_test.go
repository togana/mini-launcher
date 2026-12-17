package system

import (
	"errors"
	"reflect"
	"testing"
)

func fakes() (*Plugin, *[]string, map[string]error) {
	var calls []string
	errs := map[string]error{}
	call := func(name string) func() error {
		return func() error {
			calls = append(calls, name)
			return errs[name]
		}
	}
	return New(Config{Sleep: call("sleep"), Lock: call("lock")}), &calls, errs
}

func TestSearch(t *testing.T) {
	p, calls, _ := fakes()
	cases := []struct {
		query string
		want  []string
	}{
		{"スリープ", []string{"sleep"}},
		{"すりーぷ", []string{"sleep"}},
		{"sleep", []string{"sleep"}},
		{"sle", []string{"sleep"}},
		{"SLEEP", []string{"sleep"}},
		{"lock", []string{"lock"}},
		{"ロック", []string{"lock"}},
		{"ろっく", []string{"lock"}},
		{"画面", []string{"lock"}},
		{"システム", []string{"lock", "sleep"}},
		{"system", []string{"lock", "sleep"}},
		{"しすてむ", []string{"lock", "sleep"}},
		{"", nil},
		{"   ", nil},
		{"sl", nil},
		{"1+1", nil},
		{"Safari", nil},
		{"slack", nil},
	}
	for _, c := range cases {
		var got []string
		for _, item := range p.Search(c.query) {
			got = append(got, item.ID)
			if item.Title == "" || item.Glyph == "" || item.Subtitle != "" {
				t.Errorf("Search(%q) item %+v", c.query, item)
			}
		}
		if !reflect.DeepEqual(got, c.want) {
			t.Errorf("Search(%q) = %v, want %v", c.query, got, c.want)
		}
	}
	if len(*calls) != 0 {
		t.Errorf("Search ran %v", *calls)
	}
}

func TestRun(t *testing.T) {
	for _, id := range []string{"sleep", "lock"} {
		p, calls, _ := fakes()
		if err := p.Run(id, ""); err != nil {
			t.Errorf("Run(%q) = %v", id, err)
		}
		if !reflect.DeepEqual(*calls, []string{id}) {
			t.Errorf("Run(%q) called %v", id, *calls)
		}
	}
}

func TestRunError(t *testing.T) {
	p, _, errs := fakes()
	want := errors.New("failed")
	errs["lock"] = want
	if err := p.Run("lock", ""); err != want {
		t.Errorf("Run(lock) = %v, want %v", err, want)
	}
}

func TestRunUnknown(t *testing.T) {
	p, calls, _ := fakes()
	if err := p.Run("restart", ""); err == nil {
		t.Error("Run(restart) = nil")
	}
	if len(*calls) != 0 {
		t.Errorf("Run(restart) called %v", *calls)
	}
}

func TestInfo(t *testing.T) {
	info := New(Config{}).Info()
	if info.ID != "system" || info.Action != "実行" || info.Accepts != "" {
		t.Errorf("Info() = %+v", info)
	}
}
