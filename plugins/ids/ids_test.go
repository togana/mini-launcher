package ids

import (
	"bytes"
	"encoding/hex"
	"errors"
	"math/big"
	mathrand "math/rand"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"minilauncher/plugins"
)

// ---- ID の作り方（generators.go）----

func unhex(t *testing.T, s string) []byte {
	t.Helper()
	b, err := hex.DecodeString(s)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// 仕様書や本家のライブラリに載っている例と、同じ結果になること。
// （期待する値は、このコードで作ったものではなく、仕様書などに書かれている値。）
func TestKnownExamples(t *testing.T) {
	const maxMillis = 1<<48 - 1 // 48 ビットで書ける最大のミリ秒
	zeros, ones := strings.Repeat("00", 21), strings.Repeat("ff", 21)
	cases := []struct {
		name   string
		new    func(time.Time, []byte) string
		now    time.Time
		random string // 16進数。印（バージョンなど）で上書きされる部分には、わざと違う値を入れてある
		want   string
	}{
		// RFC 9562 の付録 A.3 と A.6 の例。
		{"UUID v4, RFC 9562 A.3", newUUIDv4, time.Time{}, "919108f752d1a320dbacf847db4148a8", "919108f7-52d1-4320-9bac-f847db4148a8"},
		{"UUID v7, RFC 9562 A.6", newUUIDv7, time.UnixMilli(0x017F22E279B0), "fcc358c4dc0c0c07398f", "017f22e2-79b0-7cc3-98c4-dc0c0c07398f"},
		{"UUID v4, all zero", newUUIDv4, time.Time{}, zeros[:32], "00000000-0000-4000-8000-000000000000"},
		{"UUID v4, all one", newUUIDv4, time.Time{}, ones[:32], "ffffffff-ffff-4fff-bfff-ffffffffffff"},
		{"UUID v7, all zero", newUUIDv7, time.UnixMilli(0), zeros[:20], "00000000-0000-7000-8000-000000000000"},
		{"UUID v7, all one", newUUIDv7, time.UnixMilli(maxMillis), ones[:20], "ffffffff-ffff-7fff-bfff-ffffffffffff"},

		// ULID の本家のライブラリにある例（時刻 1469918176385 は 01ARYZ6S41 と書く）と、最小・最大。
		{"ULID, spec example", newULID, time.UnixMilli(1469918176385), "d6764c61efb99302bd5b", "01ARYZ6S41TSV4RRFFQ69G5FAV"},
		{"ULID, all zero", newULID, time.UnixMilli(0), zeros[:20], "00000000000000000000000000"},
		{"ULID, all one", newULID, time.UnixMilli(maxMillis), ones[:20], "7ZZZZZZZZZZZZZZZZZZZZZZZZZ"},

		// KSUID の本家（segmentio/ksuid）の README の例と、最小・最大。
		{"KSUID, README example", newKSUID, time.Unix(1507608047, 0), "b5a1cd34b5f99d1154fb6853345c9735", "0ujtsYcgvSTl8PAuAdqWYSMnLOv"},
		{"KSUID, all zero", newKSUID, time.Unix(1400000000, 0), zeros[:32], "000000000000000000000000000"},
		{"KSUID, all one", newKSUID, time.Unix(1400000000+0xFFFFFFFF, 0), ones[:32], "aWgEPTl1tmebfsQzFP4bxwgy80V"},

		{"ObjectID", newObjectID, time.Unix(0x65a1b2c3, 0), "0102030405060708", "65a1b2c30102030405060708"},
		{"ObjectID, sub-second part is dropped", newObjectID, time.Unix(0x65a1b2c3, 999_999_999), "fffefdfcfbfaf9f8", "65a1b2c3fffefdfcfbfaf9f8"},

		// Nano ID: 下位 6 ビットで 64 文字から選ぶ（上位 2 ビットは見ない）。
		{"Nano ID, 0..20", newNanoID, time.Time{}, "000102030405060708090a0b0c0d0e0f1011121314", "ABCDEFGHIJKLMNOPQRSTU"},
		{"Nano ID, high bits ignored", newNanoID, time.Time{}, "404142434445464748494a4b4c4d4e4fd0d1d2d3d4", "ABCDEFGHIJKLMNOPQRSTU"},
		{"Nano ID, 43..63", newNanoID, time.Time{}, "2b2c2d2e2f303132333435363738393a3b3c3d3e3f", "rstuvwxyz0123456789_-"},
	}
	for _, c := range cases {
		if got := c.new(c.now, unhex(t, c.random)); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}

// decode は encode の逆（テスト用に、別の書き方で用意したもの）。s を alphabet の進数で読んで、size バイトにする。
func decode(t *testing.T, s, alphabet string, size int) []byte {
	t.Helper()
	n := new(big.Int)
	for _, ch := range s {
		digit := strings.IndexRune(alphabet, ch)
		if digit < 0 {
			t.Fatalf("%q has a character outside %q", s, alphabet)
		}
		n.Mul(n, big.NewInt(int64(len(alphabet))))
		n.Add(n, big.NewInt(int64(digit)))
	}
	if n.BitLen() > size*8 {
		t.Fatalf("%q does not fit in %d bytes", s, size)
	}
	return n.FillBytes(make([]byte, size))
}

const (
	crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
	base62    = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"
)

// formats は、最初から入っている種類の ID の形。
// 表（generators）にあとから足した種類はここにないので、形や読み戻しの確認は飛ばす
// （足しても、このファイルを直さずにテストが通る）。
var formats = map[string]*regexp.Regexp{
	"uuid-v4":  regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`),
	"uuid-v7":  regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`),
	"ulid":     regexp.MustCompile(`^[0-7][0-9A-HJKMNP-TV-Z]{25}$`),
	"nanoid":   regexp.MustCompile(`^[A-Za-z0-9_-]{21}$`),
	"ksuid":    regexp.MustCompile(`^[0-9A-Za-z]{27}$`),
	"objectid": regexp.MustCompile(`^[0-9a-f]{24}$`),
}

// どんな時刻と乱数からでも、決まった形の ID ができて、読み戻すと元の時刻と乱数が出てくること。
func TestRoundTrip(t *testing.T) {
	rng := mathrand.New(mathrand.NewSource(1))
	for round := 0; round < 2000; round++ {
		// 1970 年から 2200 年ごろまでの、ミリ秒単位の時刻（KSUID は 2014 年より前を書けないので、後で分ける）。
		ms := rng.Int63n(7_258_118_400_000)
		now := time.UnixMilli(ms)
		for _, g := range generators {
			if formats[g.ID] == nil {
				continue
			}
			random := make([]byte, g.Random)
			rng.Read(random)
			id := g.New(now, random)
			if !formats[g.ID].MatchString(id) {
				t.Fatalf("%s: %q does not look right (time %d, random %x)", g.ID, id, ms, random)
			}
			if again := g.New(now, random); again != id {
				t.Fatalf("%s: same time and random gave %q and %q", g.ID, id, again)
			}

			var gotTime int64 // 読み戻した時刻
			var wantTime int64
			var payload, want []byte // 読み戻した乱数の部分と、渡した乱数
			switch g.ID {
			case "uuid-v4":
				raw := unhex(t, strings.ReplaceAll(id, "-", ""))
				payload, want = raw, slices.Clone(random)
				// 印の入る 6 ビットだけは乱数と違ってよい。そこを外して比べる。
				for _, b := range [][]byte{payload, want} {
					b[6] &= 0x0f
					b[8] &= 0x3f
				}
			case "uuid-v7":
				raw := unhex(t, strings.ReplaceAll(id, "-", ""))
				gotTime, wantTime = new(big.Int).SetBytes(raw[:6]).Int64(), ms
				payload, want = raw[6:], slices.Clone(random)
				for _, b := range [][]byte{payload, want} {
					b[0] &= 0x0f
					b[2] &= 0x3f
				}
			case "ulid":
				raw := decode(t, id, crockford, 16)
				gotTime, wantTime = new(big.Int).SetBytes(raw[:6]).Int64(), ms
				payload, want = raw[6:], random
			case "nanoid":
				const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-"
				for i, ch := range id {
					payload = append(payload, byte(strings.IndexRune(alphabet, ch)))
					want = append(want, random[i]&63)
				}
			case "ksuid":
				if ms < 1_400_000_000_000 || ms >= (1_400_000_000+1<<32)*1000 {
					continue // KSUID が書けるのは、起点の 2014 年から 2150 年まで
				}
				raw := decode(t, id, base62, 20)
				gotTime, wantTime = new(big.Int).SetBytes(raw[:4]).Int64()+1_400_000_000, ms/1000
				payload, want = raw[4:], random
			case "objectid":
				if ms >= 1<<32*1000 {
					continue // 32 ビットの秒で書けるのは 2106 年まで
				}
				raw := unhex(t, id)
				gotTime, wantTime = new(big.Int).SetBytes(raw[:4]).Int64(), ms/1000
				payload, want = raw[4:], random
			default:
				t.Fatalf("no round-trip check for %s", g.ID)
			}
			if gotTime != wantTime || !bytes.Equal(payload, want) {
				t.Fatalf("%s: %q reads back as time %d, random %x; want time %d, random %x", g.ID, id, gotTime, payload, wantTime, want)
			}
		}
	}
}

// 時刻で始まる種類は、あとの時刻に作ったものほど、文字としても大きいこと（乱数がどんな値でも）。
func TestTimeOrder(t *testing.T) {
	steps := map[string]time.Duration{"uuid-v7": time.Millisecond, "ulid": time.Millisecond, "ksuid": time.Second, "objectid": time.Second}
	base := time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC)
	for _, g := range generators {
		if formats[g.ID] == nil {
			continue
		}
		step, sorted := steps[g.ID]
		if sorted != g.Sorted {
			t.Errorf("%s: Sorted = %v, want %v", g.ID, g.Sorted, sorted)
		}
		if !g.Sorted {
			continue
		}
		largest := bytes.Repeat([]byte{0xff}, g.Random)
		smallest := make([]byte, g.Random)
		// 桁上がりの境目（1秒、256 ミリ秒、約 65 秒、約 18 時間…）をまたいでも順番が保たれること。
		for _, start := range []time.Time{base, time.UnixMilli(0x0193_00FF_FFFF), time.Unix(0x6700_0000-1, 999_000_000), time.Unix(1_400_000_000, 0)} {
			earlier, later := g.New(start, largest), g.New(start.Add(step), smallest)
			if earlier >= later {
				t.Errorf("%s: %q (earlier, largest random) is not below %q (one step later, smallest random)", g.ID, earlier, later)
			}
		}
	}
}

// ID の一覧に、書き間違いがないこと。
func TestGeneratorTable(t *testing.T) {
	seen := map[string]bool{}
	for _, g := range generators {
		if g.ID == "" || g.Name == "" || g.New == nil || g.Random <= 0 || seen[g.ID] || strings.ContainsAny(g.ID, ": \n") {
			t.Errorf("bad generator: %+v", g.ID)
		}
		seen[g.ID] = true
		for _, k := range g.Keywords {
			if k != plugins.Fold(k) || strings.Contains(k, " ") {
				t.Errorf("%s: keyword %q must be a single word in lower case", g.ID, k)
			}
		}
		// 作った ID は1行に収まること（まとめて作ったときに、1行に1つで書くため）。
		if id := g.New(time.Unix(1_800_000_000, 0), make([]byte, g.Random)); id == "" || strings.ContainsAny(id, "\n\r") {
			t.Errorf("%s: produced %q", g.ID, id)
		}
	}
	for id := range formats {
		if !seen[id] {
			t.Errorf("%s is missing from the table (if it was removed on purpose, remove it from the tests too)", id)
		}
	}
}

// ---- ランチャーとの接続（plugin.go）----

type fixture struct {
	*Plugin
	copied  []string
	copyErr error
	clock   time.Time
	asked   []int // random に求められたバイト数
}

// newFixture は、時刻と乱数を決め打ちにしたプラグインを作る（乱数は種を固定した疑似乱数）。
func newFixture() *fixture {
	f := &fixture{clock: time.Date(2026, 12, 10, 9, 30, 0, 123_000_000, time.UTC)}
	f.Plugin = New(func(text string) error {
		if f.copyErr != nil {
			return f.copyErr
		}
		f.copied = append(f.copied, text)
		return nil
	})
	rng := mathrand.New(mathrand.NewSource(7))
	f.Plugin.now = func() time.Time { return f.clock }
	f.Plugin.random = func(b []byte) {
		f.asked = append(f.asked, len(b))
		rng.Read(b)
	}
	return f
}

func titles(items []plugins.Item) []string {
	var out []string
	for _, item := range items {
		out = append(out, item.Title)
	}
	return out
}

func itemIDs(items []plugins.Item) []string {
	var out []string
	for _, item := range items {
		out = append(out, item.ID)
	}
	return out
}

func TestInfo(t *testing.T) {
	info := newFixture().Info()
	if info.ID != "ids" || info.Name == "" || info.Action != "コピー" || info.Accepts == "" || info.Glyph == "" || info.Tab != nil {
		t.Errorf("Info() = %+v", info)
	}
}

// main.go で種類を並べると、その種類だけが、その順で出る。
func TestChosenKinds(t *testing.T) {
	var copied []string
	copy := func(text string) error { copied = append(copied, text); return nil }

	// 何も並べなければ、表（generators）にある全部。
	var everything []string
	for _, g := range generators {
		everything = append(everything, g.Name)
	}
	if got := titles(New(copy).Search("id")); !reflect.DeepEqual(got, everything) || len(got) < 6 {
		t.Errorf("New(copy): %v, want %v", got, everything)
	}

	hex4 := Generator{ID: "hex4", Name: "Hex 4", Random: 2, New: func(_ time.Time, random []byte) string { return hex.EncodeToString(random) }}
	p := New(copy, ULID, UUIDv4, hex4)
	if got, want := titles(p.Search("id")), []string{"ULID", "UUID v4", "Hex 4"}; !reflect.DeepEqual(got, want) {
		t.Errorf("chosen kinds: %v, want %v", got, want)
	}
	if got, want := titles(p.Search("uuid")), []string{"UUID v4"}; !reflect.DeepEqual(got, want) {
		t.Errorf("Search(uuid) = %v, want %v", got, want)
	}
	for _, q := range []string{"ksuid", "uuid7", "nano", "oid"} {
		if got := p.Search(q); len(got) != 0 {
			t.Errorf("Search(%q) = %v, want nothing (not chosen)", q, titles(got))
		}
	}
	// 選ばなかった種類は、実行もできない。自分で書いた種類は、最初から入っているものと同じように使える。
	if err := p.Run("ksuid"); err == nil || err.Error() != "その種類の ID はありません。" || len(copied) != 0 {
		t.Errorf("Run(ksuid) = %v, copied %q", err, copied)
	}
	if err := p.Run("hex4:2"); err != nil || len(copied) != 1 || !regexp.MustCompile(`^[0-9a-f]{4}\n[0-9a-f]{4}$`).MatchString(copied[0]) {
		t.Errorf("Run(hex4:2) = %v, copied %q", err, copied)
	}
}

func TestSearchByName(t *testing.T) {
	f := newFixture()
	uuids := []string{"UUID v4", "UUID v7"}
	all := []string{"UUID v4", "UUID v7", "ULID", "Nano ID", "KSUID", "ObjectID"}
	cases := []struct {
		query string
		want  []string
	}{
		{"uuid", uuids},
		{"UUID", uuids},
		{"ｕｕｉｄ", uuids}, // 全角のままでも
		{" uuid ", uuids},
		{"uui", uuids}, // 3文字からは前方一致
		{"uu", nil},
		{"u", nil},
		{"uuid v4", uuids[:1]},
		{"uuid v7", uuids[1:]},
		{"v7 uuid", uuids[1:]},
		{"uuidv7", uuids[1:]},
		{"uuid7", uuids[1:]},
		{"uuidv4", uuids[:1]},
		{"uuid4", uuids[:1]},
		{"v4", uuids[:1]}, // 短くても、名前の語とちょうど同じなら出る
		{"v7", uuids[1:]},
		{"v", nil},
		{"guid", uuids[:1]},
		{"ulid", []string{"ULID"}},
		{"uli", []string{"ULID"}},
		{"nanoid", []string{"Nano ID"}},
		{"nano", []string{"Nano ID"}},
		{"nano id", []string{"Nano ID"}},
		{"ksuid", []string{"KSUID"}},
		{"objectid", []string{"ObjectID"}},
		{"object", []string{"ObjectID"}},
		{"oid", []string{"ObjectID"}},
		{"mongo", []string{"ObjectID"}},
		{"id", all}, // 「id」で全部
		{"ID", all},
		{"ｉｄ", all},
		{"id uuid", uuids}, // ほかの語と並べてもよい
		{"i", nil},
		{"ids", nil},
		{"uuid ulid", nil}, // 両方に当たる種類はない
		{"uuid x", nil},
		{"", nil},
		{"   ", nil},
		{"safari", nil},
		{"1+1", nil},
		{"5", nil},      // 数字だけでは出ない
		{"12 5", nil},   //
		{"id5", nil},    // 数は空白で区切る
		{"5 uuid", nil}, // 数は最後に書く
	}
	// 表にあとから種類を足してもこのテストを直さなくて済むよう、ここに挙げた種類だけを見る。
	known := func(titles []string) []string {
		var out []string
		for _, title := range titles {
			if slices.Contains(all, title) {
				out = append(out, title)
			}
		}
		return out
	}
	for _, c := range cases {
		if got := known(titles(f.Search(c.query))); !reflect.DeepEqual(got, c.want) {
			t.Errorf("Search(%q) = %v, want %v", c.query, got, c.want)
		}
	}

	// 当たらない入力では、乱数も時刻も取りに行かない（1文字打つたびに呼ばれるので）。
	f.asked = nil
	for _, q := range []string{"", "safari", "uu", "1+1", "5", "base64"} {
		f.Search(q)
	}
	if len(f.asked) != 0 {
		t.Errorf("random bytes were requested for queries that match nothing: %v", f.asked)
	}

	// 「id」では、表にある種類が全部、表の順に出る（あとから足した種類も、何も書かなくても出る）。
	var everything []string
	for _, g := range generators {
		everything = append(everything, g.Name)
	}
	if got := titles(f.Search("id")); !reflect.DeepEqual(got, everything) {
		t.Errorf("Search(id) = %v, want every generator: %v", got, everything)
	}
	if got := known(everything); !reflect.DeepEqual(got, all) {
		t.Errorf("generators = %v, want %v (in this order)", got, all)
	}

	// 表に1つ足すと（README の「ID の種類を足す」の形）、名前・検索語・「id」のどれでも出る。
	added := Generator{ID: "test-pin", Name: "テスト用 暗証番号", Keywords: []string{"pin"}, Random: 4, New: func(_ time.Time, random []byte) string {
		out := make([]byte, len(random))
		for i, v := range random {
			out[i] = '0' + v%10
		}
		return string(out)
	}}
	extended := newFixture()
	extended.generators = append(slices.Clone(generators), added)
	for _, q := range []string{"pin", "暗証", "テスト用", "pin 暗証番号"} {
		if got := titles(extended.Search(q)); !reflect.DeepEqual(got, []string{added.Name}) {
			t.Errorf("with an added generator: Search(%q) = %v", q, got)
		}
	}
	if got := titles(extended.Search("id")); !reflect.DeepEqual(got, append(slices.Clone(everything), added.Name)) {
		t.Errorf("with an added generator: Search(id) = %v", got)
	}
	items := extended.Search("pin 3")
	if len(items) != 1 || items[0].ID != "test-pin:3" || !regexp.MustCompile(`^\d{4}　ほか 2 個$`).MatchString(items[0].Subtitle) {
		t.Fatalf("with an added generator: %+v", items)
	}
	if err := extended.Run("test-pin:3"); err != nil || len(extended.copied) != 1 || !regexp.MustCompile(`^\d{4}\n\d{4}\n\d{4}$`).MatchString(extended.copied[0]) {
		t.Errorf("Run(added generator): err=%v copied=%q", err, extended.copied)
	}
}

// 1つ作る: 行に出ている ID が、そのままコピーされる。
func TestSearchAndRun(t *testing.T) {
	f := newFixture()
	items := f.Search("id")
	if len(items) != len(generators) {
		t.Fatalf("Search(id) returned %d rows", len(items))
	}
	row := map[string]plugins.Item{}
	var wantAsked []int
	for i, g := range generators {
		item := items[i]
		row[item.ID] = item
		wantAsked = append(wantAsked, g.Random)
		if item.ID != g.ID || item.Title != g.Name || item.Glyph == "" || item.Icon != "" || item.Thumb != "" || !item.Time.IsZero() || item.Weak {
			t.Errorf("%s: unexpected row %+v", g.ID, item)
		}
		if formats[g.ID] != nil && !formats[g.ID].MatchString(item.Subtitle) {
			t.Errorf("%s: subtitle %q is not an ID of this kind", g.ID, item.Subtitle)
		}
	}
	// 乱数は、種類ごとに必要な分だけ求める。
	if !reflect.DeepEqual(f.asked, wantAsked) {
		t.Errorf("random bytes requested: %v, want %v", f.asked, wantAsked)
	}

	// 時刻で始まる種類には、作った時刻（f.clock）が入っている。
	ms := f.clock.UnixMilli()
	if raw := unhex(t, strings.ReplaceAll(row["uuid-v7"].Subtitle, "-", "")); new(big.Int).SetBytes(raw[:6]).Int64() != ms {
		t.Errorf("UUID v7 %q does not carry the time %d", row["uuid-v7"].Subtitle, ms)
	}
	if raw := decode(t, row["ulid"].Subtitle, crockford, 16); new(big.Int).SetBytes(raw[:6]).Int64() != ms {
		t.Errorf("ULID %q does not carry the time %d", row["ulid"].Subtitle, ms)
	}
	if raw := decode(t, row["ksuid"].Subtitle, base62, 20); new(big.Int).SetBytes(raw[:4]).Int64()+1_400_000_000 != ms/1000 {
		t.Errorf("KSUID %q does not carry the time %d", row["ksuid"].Subtitle, ms/1000)
	}
	if raw := unhex(t, row["objectid"].Subtitle); new(big.Int).SetBytes(raw[:4]).Int64() != ms/1000 {
		t.Errorf("ObjectID %q does not carry the time %d", row["objectid"].Subtitle, ms/1000)
	}

	// どの行を選んでも、その行に出ているものがコピーされる（下の行から順に試す）。
	for i := len(items) - 1; i >= 0; i-- {
		if err := f.Run(items[i].ID); err != nil {
			t.Fatalf("Run(%q): %v", items[i].ID, err)
		}
		if got := f.copied[len(f.copied)-1]; got != items[i].Subtitle {
			t.Errorf("Run(%q) copied %q, but the row showed %q", items[i].ID, got, items[i].Subtitle)
		}
	}
	if len(f.copied) != len(items) {
		t.Errorf("copied %d times, want %d", len(f.copied), len(items))
	}

	// 検索し直すと新しい ID になるが、候補を見分ける値（Item.ID）は変わらない。
	// コピーされるのは、最後に出したほう。
	again := f.Search("id")
	if !reflect.DeepEqual(itemIDs(again), itemIDs(items)) {
		t.Errorf("item IDs changed between searches: %v → %v", itemIDs(items), itemIDs(again))
	}
	newer := ""
	for i := range items {
		if again[i].Subtitle == items[i].Subtitle {
			t.Errorf("%s: the same ID %q was issued twice", items[i].ID, items[i].Subtitle)
		}
		if again[i].ID == "ulid" {
			newer = again[i].Subtitle
		}
	}
	if err := f.Run("ulid"); err != nil || f.copied[len(f.copied)-1] != newer {
		t.Errorf("Run(ulid) after a second search copied %q, want the newer %q (err=%v)", f.copied[len(f.copied)-1], newer, err)
	}

	// コピーに失敗したら、そのエラーを返す。
	f.copyErr = errors.New("コピーできませんでした。")
	if err := f.Run("ulid"); !errors.Is(err, f.copyErr) {
		t.Errorf("Run with a failing copy: %v", err)
	}
}

// まとめて作る: 「uuid 5」のように、最後に数を書く。
func TestCount(t *testing.T) {
	f := newFixture()
	items := f.Search("uuid 3")
	if got, want := titles(items), []string{"UUID v4 × 3", "UUID v7 × 3"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("titles = %v, want %v", got, want)
	}
	if got, want := itemIDs(items), []string{"uuid-v4:3", "uuid-v7:3"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("item IDs = %v, want %v", got, want)
	}
	if want := []int{16 * 3, 10 * 3}; !reflect.DeepEqual(f.asked, want) {
		t.Errorf("random bytes requested: %v, want %v", f.asked, want)
	}
	for i, kind := range []string{"uuid-v4", "uuid-v7"} {
		if err := f.Run(items[i].ID); err != nil {
			t.Fatal(err)
		}
		lines := strings.Split(f.copied[i], "\n")
		if len(lines) != 3 {
			t.Fatalf("%s: copied %d lines: %q", kind, len(lines), f.copied[i])
		}
		for _, line := range lines {
			if !formats[kind].MatchString(line) {
				t.Errorf("%s: line %q is not an ID of this kind", kind, line)
			}
		}
		if lines[0] == lines[1] || lines[1] == lines[2] || lines[0] == lines[2] {
			t.Errorf("%s: the same ID appears twice: %q", kind, lines)
		}
		// 行には、1つめと残りの数が出ている。
		if want := lines[0] + "　ほか 2 個"; items[i].Subtitle != want {
			t.Errorf("%s: subtitle = %q, want %q", kind, items[i].Subtitle, want)
		}
	}

	cases := []struct {
		query string
		id    string
		title string
		lines int // 0 は「作れない数」
	}{
		{"ulid 1", "ulid", "ULID", 1}, // 1 は、数を書かないのと同じ
		{"ulid 2", "ulid:2", "ULID × 2", 2},
		{"ulid ５", "ulid:5", "ULID × 5", 5}, // 全角の数字でも
		{"ulid 007", "ulid:7", "ULID × 7", 7},
		{"ULID  12", "ulid:12", "ULID × 12", 12},
		{"ulid 1000", "ulid:1000", "ULID × 1,000", 1000},
		{"ulid 1001", "ulid:1001", "ULID", 0},
		{"ulid 0", "ulid:0", "ULID", 0},
		{"ulid 000", "ulid:0", "ULID", 0},
		{"ulid 5000", "ulid:1001", "ULID", 0},
		{"ulid 99999999999999999999999", "ulid:1001", "ULID", 0}, // 桁あふれするほど大きい数
	}
	for _, c := range cases {
		f := newFixture()
		items := f.Search(c.query)
		if len(items) != 1 || items[0].ID != c.id || items[0].Title != c.title {
			t.Errorf("Search(%q) = %+v, want id %q, title %q", c.query, items, c.id, c.title)
			continue
		}
		err := f.Run(items[0].ID)
		if c.lines == 0 {
			// 作れない数のときは、行に理由を出す。↵ でも何もコピーしない。
			if items[0].Subtitle != "一度に作れるのは 1〜1,000 個です" || err == nil || err.Error() != "一度に作れるのは 1〜1,000 個です。" || len(f.copied) != 0 || len(f.asked) != 0 {
				t.Errorf("Search(%q): subtitle %q, Run error %v, copied %d, random requests %v", c.query, items[0].Subtitle, err, len(f.copied), f.asked)
			}
			continue
		}
		if err != nil || len(f.copied) != 1 {
			t.Errorf("Run(%q): err=%v copied=%d", items[0].ID, err, len(f.copied))
			continue
		}
		lines := strings.Split(f.copied[0], "\n")
		if len(lines) != c.lines || strings.HasSuffix(f.copied[0], "\n") {
			t.Errorf("Search(%q): copied %d lines, want %d", c.query, len(lines), c.lines)
		}
		if !strings.HasPrefix(items[0].Subtitle, lines[0]) {
			t.Errorf("Search(%q): subtitle %q does not start with the first copied ID %q", c.query, items[0].Subtitle, lines[0])
		}
	}

	// 「uuid 7」は「7 個」と読む（v7 は uuid7・uuidv7・uuid v7 と書く）。
	if got, want := titles(newFixture().Search("uuid 7")), []string{"UUID v4 × 7", "UUID v7 × 7"}; !reflect.DeepEqual(got, want) {
		t.Errorf("Search(uuid 7) = %v, want %v", got, want)
	}
	// 全部の種類をまとめて。
	if got := newFixture().Search("id 2"); len(got) != len(generators) || got[0].ID != generators[0].ID+":2" || got[len(got)-1].Title != generators[len(generators)-1].Name+" × 2" {
		t.Errorf("Search(id 2) = %+v", got)
	}
	// 千の位の区切りは、補足にも入る。
	if got := newFixture().Search("nano 1000"); len(got) != 1 || !strings.HasSuffix(got[0].Subtitle, "　ほか 999 個") {
		t.Errorf("Search(nano 1000) = %+v", got)
	}
}

// まとめて作ったとき、時刻で始まる種類は小さい順に並んでいて、同じものがないこと（本物の乱数で）。
func TestBatchOrder(t *testing.T) {
	var copied string
	p := New(func(text string) error { copied = text; return nil })
	for _, g := range generators {
		word := strings.Fields(plugins.Fold(g.Name))[0]
		items := p.Search(word + " 1000")
		i := slices.IndexFunc(items, func(item plugins.Item) bool { return item.ID == g.ID+":1000" })
		if i < 0 {
			t.Fatalf("%s: no row for %q", g.ID, word+" 1000")
		}
		if err := p.Run(items[i].ID); err != nil {
			t.Fatal(err)
		}
		lines := strings.Split(copied, "\n")
		unique := map[string]bool{}
		for _, line := range lines {
			unique[line] = true
			if formats[g.ID] != nil && !formats[g.ID].MatchString(line) {
				t.Fatalf("%s: %q is not an ID of this kind", g.ID, line)
			}
		}
		if len(lines) != 1000 || len(unique) != 1000 {
			t.Errorf("%s: %d lines, %d different IDs; want 1000 of each", g.ID, len(lines), len(unique))
		}
		if sorted := slices.IsSorted(lines); sorted != g.Sorted {
			t.Errorf("%s: batch sorted = %v, want %v", g.ID, sorted, g.Sorted)
		}
		if !strings.HasPrefix(items[i].Subtitle, lines[0]+"　") {
			t.Errorf("%s: the row shows %q, but the first copied line is %q", g.ID, items[i].Subtitle, lines[0])
		}
	}
}

// まとめて作るとき、ID 1つごとに、乱数の別々の部分を使っていること（使い回したり、ずらして重ねたりしない）。
func TestBatchUsesSeparateRandomBytes(t *testing.T) {
	for _, g := range generators {
		f := newFixture()
		var given []byte
		f.Plugin.random = func(b []byte) {
			for i := range b {
				b[i] = byte(i*37 + i/7 + 11) // 場所ごとに違う、決まった値
			}
			given = slices.Clone(b)
		}
		if err := f.Run(g.ID + ":4"); err != nil {
			t.Fatal(err)
		}
		if len(given) != g.Random*4 {
			t.Fatalf("%s: asked for %d random bytes, want %d", g.ID, len(given), g.Random*4)
		}
		var want []string
		for i := 0; i < 4; i++ {
			want = append(want, g.New(f.clock, given[i*g.Random:(i+1)*g.Random]))
		}
		if g.Sorted {
			slices.Sort(want)
		}
		if got := strings.Split(f.copied[0], "\n"); !reflect.DeepEqual(got, want) {
			t.Errorf("%s: got %q, want %q", g.ID, got, want)
		}
	}
}

// 一覧に出したものがもうないとき（別の入力で作り直されたあと、など）でも、選ばれた種類を作ってコピーする。
func TestRunWithoutSearch(t *testing.T) {
	f := newFixture()
	if err := f.Run("ulid"); err != nil || len(f.copied) != 1 || !formats["ulid"].MatchString(f.copied[0]) {
		t.Fatalf("Run(ulid) without a search: err=%v copied=%q", err, f.copied)
	}
	if err := f.Run("uuid-v7:3"); err != nil || len(strings.Split(f.copied[1], "\n")) != 3 {
		t.Fatalf("Run(uuid-v7:3) without a search: err=%v copied=%q", err, f.copied)
	}

	f.Search("uuid") // いま一覧にあるのは UUID だけ
	if err := f.Run("ksuid"); err != nil || !formats["ksuid"].MatchString(f.copied[2]) {
		t.Errorf("Run(ksuid) after searching for uuid: err=%v copied=%q", err, f.copied)
	}
	f.Search("uuid 2")
	if err := f.Run("uuid-v4"); err != nil || !formats["uuid-v4"].MatchString(f.copied[3]) { // 1個のほうは、もう一覧にない
		t.Errorf("Run(uuid-v4) after searching for uuid 2: err=%v copied=%q", err, f.copied)
	}

	before := len(f.copied)
	for id, want := range map[string]string{
		"":                            "その種類の ID はありません。",
		"nope":                        "その種類の ID はありません。",
		"nope:3":                      "その種類の ID はありません。",
		"ULID":                        "その種類の ID はありません。",
		"ulid:0":                      "一度に作れるのは 1〜1,000 個です。",
		"ulid:-1":                     "一度に作れるのは 1〜1,000 個です。",
		"ulid:1001":                   "一度に作れるのは 1〜1,000 個です。",
		"ulid:":                       "一度に作れるのは 1〜1,000 個です。",
		"ulid:abc":                    "一度に作れるのは 1〜1,000 個です。",
		"ulid:3:4":                    "一度に作れるのは 1〜1,000 個です。",
		"ulid:9999999999999999999999": "一度に作れるのは 1〜1,000 個です。",
	} {
		if err := f.Run(id); err == nil || err.Error() != want {
			t.Errorf("Run(%q) = %v, want %q", id, err, want)
		}
	}
	if len(f.copied) != before {
		t.Errorf("something was copied by a failing Run: %q", f.copied[before:])
	}
}

// 検索と実行が同時に走っても壊れないこと（go test -race で確かめる）。
func TestConcurrentUse(t *testing.T) {
	var mu sync.Mutex
	copies := 0
	p := New(func(text string) error {
		mu.Lock()
		defer mu.Unlock()
		copies++
		return nil
	})
	queries := []string{"id", "uuid 3", "ulid", "nano 2"}
	rows := 0 // 4つの入力を1回ずつ検索したときの行数の合計
	for _, query := range queries {
		rows += len(p.Search(query))
	}
	var wg sync.WaitGroup
	for worker := 0; worker < 8; worker++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 200; i++ {
				for _, item := range p.Search(queries[(worker+i)%4]) {
					if err := p.Run(item.ID); err != nil {
						t.Error(err)
					}
				}
			}
		}()
	}
	wg.Wait()
	if want := 8 * 200 / 4 * rows; copies != want || rows < 4 {
		t.Errorf("copies = %d, want %d (%d rows per round)", copies, want, rows)
	}
}

// いまの時刻と本物の乱数で作ったものが、いまの時刻を持っていること。
func TestRealClock(t *testing.T) {
	p := New(func(string) error { return nil })
	before := time.Now().UnixMilli()
	items := p.Search("ulid")
	after := time.Now().UnixMilli()
	if len(items) != 1 {
		t.Fatalf("Search(ulid) = %+v", items)
	}
	got := new(big.Int).SetBytes(decode(t, items[0].Subtitle, crockford, 16)[:6]).Int64()
	if got < before || got > after {
		t.Errorf("ULID %q carries the time %d, want between %d and %d", items[0].Subtitle, got, before, after)
	}
}
