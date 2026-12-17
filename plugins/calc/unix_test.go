package calc

import (
	"reflect"
	"testing"
	"time"

	"minilauncher/plugins"
)

func TestUnix(t *testing.T) {
	jst := time.FixedZone("JST", 9*60*60)
	var copied []string
	p := New(func(text string) error { copied = append(copied, text); return nil })
	p.now = func() time.Time { return time.Date(2026, 12, 12, 13, 5, 45, 678e6, jst) }

	cases := []struct{ query, title, subtitle, data string }{
		{"unix", "1797048345", "いまの UNIX 時刻（秒）", "1797048345"},
		{"epoch", "1797048345", "いまの UNIX 時刻（秒）", "1797048345"},
		{"timestamp", "1797048345", "いまの UNIX 時刻（秒）", "1797048345"},
		{"UNIX", "1797048345", "いまの UNIX 時刻（秒）", "1797048345"},
		{"ｕｎｉｘ", "1797048345", "いまの UNIX 時刻（秒）", "1797048345"},
		{"unix ms", "1797048345678", "いまの UNIX 時刻（ミリ秒）", "1797048345678"},
		{"unix 1797048345", "2026年12月12日（土）13:05:45", "UNIX 時刻（秒）→ この Mac の時刻", "2026-12-12 13:05:45"},
		{"unix 1797048345678", "2026年12月12日（土）13:05:45", "UNIX 時刻（ミリ秒）→ この Mac の時刻", "2026-12-12 13:05:45"},
		{"unix 0", "1970年1月1日（木）9:00:00", "UNIX 時刻（秒）→ この Mac の時刻", "1970-01-01 09:00:00"},
		{"2026/12/25 to unix", "1798124400", "2026年12月25日 0:00 → UNIX 時刻", "1798124400"},
		{"2026-12-25 to unix", "1798124400", "2026年12月25日 0:00 → UNIX 時刻", "1798124400"},
		{"2026年12月25日をunix", "1798124400", "2026年12月25日 0:00 → UNIX 時刻", "1798124400"},
		{"2026/1/5 in epoch", "1767538800", "2026年1月5日 0:00 → UNIX 時刻", "1767538800"},
		{"2026/12/25 as unix", "1798124400", "2026年12月25日 0:00 → UNIX 時刻", "1798124400"},
		{"2026/12/25 -> unix", "1798124400", "2026年12月25日 0:00 → UNIX 時刻", "1798124400"},
		{"2026/12/25はunix", "1798124400", "2026年12月25日 0:00 → UNIX 時刻", "1798124400"},
		{"2026-12-25 TO Timestamp", "1798124400", "2026年12月25日 0:00 → UNIX 時刻", "1798124400"},
		{"2028/2/29 → unix", "1835362800", "2028年2月29日 0:00 → UNIX 時刻", "1835362800"},
	}
	for _, c := range cases {
		want := []plugins.Item{{ID: "unix", Title: c.title, Subtitle: c.subtitle, Glyph: glyph, Data: c.data}}
		if got := p.Search(c.query); !reflect.DeepEqual(got, want) {
			t.Errorf("Search(%q) = %+v, want %+v", c.query, got, want)
		}
	}

	for _, q := range []string{
		"1797048345", "unix -5", "unix 1.5", "unix abc", "unix 99999999999999999999", "unix 9999999999999999",
		"unixx", "unix ms ms", "2026/13/45 to unix", "2027/2/29 to unix", "12/25 to unix", "to unix",
	} {
		if got := p.Search(q); got != nil {
			t.Errorf("Search(%q) = %+v, want nil", q, got)
		}
	}

	item := p.Search("unix 1797048345")[0]
	if err := p.Run(item.ID, item.Data); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(copied, []string{"2026-12-12 13:05:45"}) {
		t.Errorf("copied = %q", copied)
	}
}
