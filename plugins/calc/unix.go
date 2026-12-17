package calc

import (
	"fmt"
	"regexp"
	"strconv"
	"time"

	"minilauncher/plugins"
)

// plugins.Fold を通したあとの入力に当てる（小文字・半角・ひらがなはカタカナ）。
var (
	unixNow    = regexp.MustCompile(`^(?:unix|epoch|timestamp)( ms)?$`)
	unixToDate = regexp.MustCompile(`^(?:unix|epoch|timestamp) ([0-9]+)$`)
	dateToUnix = regexp.MustCompile(`^(.+?) ?(?:to|in|as|→|->|ヲ|ハ) ?(?:unix|epoch|timestamp)$`)
	ymd        = regexp.MustCompile(`^([0-9]{4})(?:-([0-9]{1,2})-([0-9]{1,2})|/([0-9]{1,2})/([0-9]{1,2})|年([0-9]{1,2})月([0-9]{1,2})日)$`)
)

var weekdays = [...]string{"日", "月", "火", "水", "木", "金", "土"}

// unix は UNIX 時刻の行を返す。当たらなければ ok は false。
func (p *Plugin) unix(query string) (item plugins.Item, ok bool) {
	q := plugins.Fold(query)
	now := p.now()
	row := func(title, subtitle, data string) (plugins.Item, bool) {
		return plugins.Item{ID: "unix", Title: title, Subtitle: subtitle, Glyph: glyph, Data: data}, true
	}

	if m := unixNow.FindStringSubmatch(q); m != nil {
		if m[1] != "" {
			ms := strconv.FormatInt(now.UnixMilli(), 10)
			return row(ms, "いまの UNIX 時刻（ミリ秒）", ms)
		}
		s := strconv.FormatInt(now.Unix(), 10)
		return row(s, "いまの UNIX 時刻（秒）", s)
	}

	if m := unixToDate.FindStringSubmatch(q); m != nil {
		n, err := strconv.ParseInt(m[1], 10, 64)
		if err != nil {
			return item, false
		}
		t, unit := time.Unix(n, 0), "秒"
		if len(m[1]) == 13 {
			t, unit = time.UnixMilli(n), "ミリ秒"
		}
		t = t.In(now.Location())
		if t.Year() > 9999 {
			return item, false
		}
		title := fmt.Sprintf("%d年%d月%d日（%s）%d:%02d:%02d",
			t.Year(), t.Month(), t.Day(), weekdays[t.Weekday()], t.Hour(), t.Minute(), t.Second())
		return row(title, "UNIX 時刻（"+unit+"）→ この Mac の時刻", t.Format("2006-01-02 15:04:05"))
	}

	if m := dateToUnix.FindStringSubmatch(q); m != nil {
		d, ok := parseDate(m[1], now.Location())
		if !ok {
			return item, false
		}
		s := strconv.FormatInt(d.Unix(), 10)
		return row(s, fmt.Sprintf("%d年%d月%d日 0:00 → UNIX 時刻", d.Year(), d.Month(), d.Day()), s)
	}
	return item, false
}

// parseDate は 2026-12-25・2026/12/25・2026年12月25日 を、その日の 0 時として読む。ない日付は ok が false。
func parseDate(s string, loc *time.Location) (time.Time, bool) {
	m := ymd.FindStringSubmatch(s)
	if m == nil {
		return time.Time{}, false
	}
	parts := []int{}
	for _, part := range m[1:] {
		if part != "" {
			n, _ := strconv.Atoi(part)
			parts = append(parts, n)
		}
	}
	y, mo, d := parts[0], parts[1], parts[2]
	t := time.Date(y, time.Month(mo), d, 0, 0, 0, 0, loc)
	if t.Year() != y || int(t.Month()) != mo || t.Day() != d {
		return time.Time{}, false
	}
	return t, true
}
