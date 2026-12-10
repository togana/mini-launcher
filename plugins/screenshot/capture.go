package screenshot

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"hash/crc32"
	"math"
	"os/exec"
	"strings"
)

// Interactive は、macOS の screencapture で範囲を選ばせて撮る（⇧⌘4 と同じ操作。space でウィンドウ選択、esc でやめる）。
// 画面を写すには、このアプリに「画面収録」の許可が要る。
func Interactive(path string) error {
	// -i 範囲かウィンドウを選ぶ、-o ウィンドウの影を入れない、-x 音を鳴らさない
	out, err := exec.Command("/usr/sbin/screencapture", "-i", "-o", "-x", "-t", "png", path).CombinedOutput()
	if err != nil {
		if msg := strings.TrimSpace(string(out)); msg != "" {
			return fmt.Errorf("%w（%s）", err, msg)
		}
	}
	return err
}

var pngSignature = []byte("\x89PNG\r\n\x1a\n")

const (
	pointsPerMeter = 72 / 0.0254
	// 先頭の印（8 バイト）と、必ず最初に来る IHDR チャンク（長さ・名前・中身 13 バイト・CRC）。
	pngHeaderEnd = 8 + 4 + 4 + 13 + 4
)

// resolution は、PNG に書かれた解像度（pHYs。1 メートルあたりのピクセル数）を返す。
func resolution(data []byte) (perMeter uint32, ok bool) {
	if !bytes.HasPrefix(data, pngSignature) {
		return 0, false
	}
	for rest := data[len(pngSignature):]; len(rest) >= 12; {
		length := int(binary.BigEndian.Uint32(rest))
		kind := string(rest[4:8])
		if kind == "IDAT" || length < 0 || len(rest) < 12+length {
			return 0, false
		}
		if kind == "pHYs" {
			if length != 9 || rest[16] != 1 {
				return 0, false
			}
			return binary.BigEndian.Uint32(rest[8:]), true
		}
		rest = rest[12+length:]
	}
	return 0, false
}

// pixelsPerPoint は、PNG に書かれた解像度から、1 ポイントあたりのピクセル数を返す。
// macOS のスクリーンショットは、Retina の画面なら 144 dpi、そうでなければ 72 dpi と書いてある。
// 書かれていないか、おかしな値のときは 0。
func pixelsPerPoint(data []byte) float64 {
	perMeter, ok := resolution(data)
	if !ok {
		return 0
	}
	scale := math.Round(float64(perMeter)/pointsPerMeter*100) / 100
	if scale < 1 || scale > 4 {
		return 0
	}
	return scale
}

// withPixelsPerPoint は、解像度の書かれていない PNG に、解像度を書き足す。
// 注釈を入れた画像は画面（WebView）が作るので、解像度が抜けている。元のスクリーンショットと同じ値を
// 書いておくと、貼り付けた先で macOS のスクリーンショットと同じ大きさになる（Retina で 2 倍に膨らまない）。
func withPixelsPerPoint(data []byte, scale float64) []byte {
	if scale <= 0 || len(data) < pngHeaderEnd || !bytes.HasPrefix(data, pngSignature) || string(data[12:16]) != "IHDR" {
		return data
	}
	if _, ok := resolution(data); ok {
		return data
	}
	perMeter := uint32(math.Round(scale * pointsPerMeter))
	chunk := binary.BigEndian.AppendUint32(nil, 9)
	chunk = append(chunk, "pHYs"...)
	chunk = binary.BigEndian.AppendUint32(chunk, perMeter)
	chunk = binary.BigEndian.AppendUint32(chunk, perMeter)
	chunk = append(chunk, 1)
	chunk = binary.BigEndian.AppendUint32(chunk, crc32.ChecksumIEEE(chunk[4:]))

	out := make([]byte, 0, len(data)+len(chunk))
	out = append(out, data[:pngHeaderEnd]...)
	out = append(out, chunk...)
	return append(out, data[pngHeaderEnd:]...)
}
