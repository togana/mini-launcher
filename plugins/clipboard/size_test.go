package clipboard

import (
	"bytes"
	"compress/zlib"
	"encoding/binary"
	"hash/crc32"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"runtime"
	"testing"
	"time"
)

// PNG の色の種類（IHDR の値）。
const (
	gray  = 0
	rgb   = 2
	index = 3
	rgba  = 6
)

type rawPNG struct {
	width, height   int
	colorType, bits byte
	transparent     bool // 透明な色を1つ決める指定（tRNS）を付ける
	interlaced      bool
	headerOnly      bool // 中身を入れない。巨大な縦横を名乗る画像を、すぐに作るため
}

// encode は、png.Encode では作れない PNG（tRNS、インターレース、縦横だけが巨大なもの）を組み立てる。
func (r rawPNG) encode() []byte {
	out := bytes.NewBufferString("\x89PNG\r\n\x1a\n")
	chunk := func(name string, data []byte) {
		body := append([]byte(name), data...)
		_ = binary.Write(out, binary.BigEndian, uint32(len(data)))
		out.Write(body)
		_ = binary.Write(out, binary.BigEndian, crc32.ChecksumIEEE(body))
	}
	header := binary.BigEndian.AppendUint32(nil, uint32(r.width))
	header = binary.BigEndian.AppendUint32(header, uint32(r.height))
	header = append(header, r.bits, r.colorType, 0, 0, 0)
	passes := [][4]int{{0, 0, 1, 1}}
	if r.interlaced {
		header[12] = 1
		passes = [][4]int{{0, 0, 8, 8}, {4, 0, 8, 8}, {0, 4, 4, 8}, {2, 0, 4, 4}, {0, 2, 2, 4}, {1, 0, 2, 2}, {0, 1, 1, 2}}
	}
	chunk("IHDR", header)
	if r.headerOnly {
		return out.Bytes()
	}
	channels := map[byte]int{gray: 1, rgb: 3, index: 1, rgba: 4}[r.colorType]
	if r.colorType == index {
		chunk("PLTE", make([]byte, 3))
	}
	if r.transparent {
		chunk("tRNS", make([]byte, 2*channels))
	}
	var data bytes.Buffer
	z := zlib.NewWriter(&data)
	for _, p := range passes {
		w, h := (r.width-p[0]+p[2]-1)/p[2], (r.height-p[1]+p[3]-1)/p[3]
		_, _ = z.Write(make([]byte, h*(1+(w*channels*int(r.bits)+7)/8)))
	}
	_ = z.Close()
	chunk("IDAT", data.Bytes())
	chunk("IEND", nil)
	return out.Bytes()
}

func TestAddImagePixelLimit(t *testing.T) {
	s := openStore(t, t.TempDir(), Options{})
	for _, c := range []struct {
		name          string
		width, height int
		want          bool
	}{
		{"上限ちょうど", 10_000, 5_000, true},
		{"1列だけ超える", 10_001, 5_000, false},
		{"縦×横が int をあふれる", 1<<31 - 1, 1<<31 - 1, false},
	} {
		before := s.Len()
		// 1ビットの白黒なので、展開しても小さい。
		data := rawPNG{width: c.width, height: c.height, colorType: gray, bits: 1, headerOnly: true}.encode()
		got, err := s.AddImage(data, "")
		// 縦横が大きすぎると、png のほうが先に断ることもある。
		if got != c.want || (c.want && err != nil) {
			t.Errorf("%s: AddImage = %v, %v, want %v", c.name, got, err, c.want)
		}
		if added := s.Len() - before; (added == 1) != c.want {
			t.Errorf("%s: added %d entries", c.name, added)
		}
	}
	files, _ := os.ReadDir(s.imageDir())
	eq(t, "image files", len(files), 1)
}

// 注釈の画面は、ここで返した画像をそのまま展開する。
func TestReadImageRefusesImagesOverThePixelLimit(t *testing.T) {
	f := newPluginFixture(t, "")
	for _, c := range []struct {
		width int
		want  bool
	}{{10_000, true}, {10_001, false}} {
		f.pb.copy(Contents{HasImage: true}, "", rawPNG{width: c.width, height: 5_000, colorType: gray, bits: 1, headerOnly: true}.encode())
		if data, ok := f.ReadImage(); ok != c.want || (len(data) > 0) != c.want {
			t.Errorf("width %d: ReadImage = %d bytes, %v; want %v", c.width, len(data), ok, c.want)
		}
	}
}

// 上限がなかったころの履歴には、巨大な縦横の画像が残っていることがある。
func TestServeHTTPRefusesImagesOverThePixelLimit(t *testing.T) {
	f := newPluginFixture(t, "")
	for _, c := range []struct {
		width, want int
	}{{10_000, http.StatusOK}, {10_001, http.StatusNotFound}} {
		entryID := newID()
		data := rawPNG{width: c.width, height: 5_000, colorType: gray, bits: 1, headerOnly: true}.encode()
		if err := os.WriteFile(f.Store.ImagePath(entryID), data, 0o600); err != nil {
			t.Fatal(err)
		}
		f.Store.mu.Lock()
		f.Store.insertLocked(Entry{ID: entryID, Kind: KindImage, Width: c.width, Height: 5_000, Bytes: len(data), Hash: entryID, Time: time.Now()})
		f.Store.mu.Unlock()
		for _, kind := range []string{"/image/", "/thumb/"} {
			res := httptest.NewRecorder()
			f.ServeHTTP(res, httptest.NewRequest(http.MethodGet, kind+entryID, nil))
			if res.Code != c.want {
				t.Errorf("%s with width %d = %d, want %d", kind, c.width, res.Code, c.want)
			}
		}
	}
}

// canThumb の見積もりが実際より小さいと、上限より多くのメモリを使ってしまう。
func TestThumbMemoryStaysWithinTheEstimate(t *testing.T) {
	const side = 1000
	for name, r := range map[string]rawPNG{
		"白黒":              {colorType: gray, bits: 8},
		"白黒と透明色":          {colorType: gray, bits: 8, transparent: true},
		"16 ビットの白黒と透明色":   {colorType: gray, bits: 16, transparent: true},
		"カラー":             {colorType: rgb, bits: 8},
		"カラーと透明色":         {colorType: rgb, bits: 8, transparent: true},
		"16 ビットのカラーと透明色":  {colorType: rgb, bits: 16, transparent: true},
		"透明度つき":           {colorType: rgba, bits: 8},
		"16 ビットの透明度つき":    {colorType: rgba, bits: 16},
		"パレット":            {colorType: index, bits: 8},
		"カラーと透明色、インターレース": {colorType: rgb, bits: 8, transparent: true, interlaced: true},
		"16 ビットの透明度つき、インターレース": {colorType: rgba, bits: 16, interlaced: true},
	} {
		r.width, r.height = side, side
		data := r.encode()
		cfg, err := png.DecodeConfig(bytes.NewReader(data))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		var before, after runtime.MemStats
		runtime.ReadMemStats(&before)
		if _, err := makeThumb(data, 240); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		runtime.ReadMemStats(&after)

		estimate := decodedBytesPerPixel(cfg.ColorModel) * side * side
		if r.interlaced {
			estimate *= 2
		}
		// 縮小版や1行ぶんの作業用は、画像の大きさによらず小さいので、1.5 MB まで許す。
		if used := after.TotalAlloc - before.TotalAlloc; used > uint64(estimate)+1_500_000 {
			t.Errorf("%s: allocated %d bytes, estimated %d", name, used, estimate)
		}
	}
}

func TestCanThumbCountsInterlacing(t *testing.T) {
	r := rawPNG{width: 8000, height: 6000, colorType: rgba, bits: 8, headerOnly: true}
	for _, interlaced := range []bool{false, true} {
		r.interlaced = interlaced
		data := r.encode()
		cfg, err := png.DecodeConfig(bytes.NewReader(data))
		if err != nil {
			t.Fatal(err)
		}
		if got := canThumb(data, cfg); got == interlaced {
			t.Errorf("interlaced=%v: canThumb = %v", interlaced, got)
		}
	}
}
