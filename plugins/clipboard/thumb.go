package clipboard

import (
	"bytes"
	"image"
	"image/color"
	"image/draw"
	"image/png"
)

// サムネイルを作るために展開してよいバイト数の上限。
const maxThumbDecodeBytes = 256 << 20

// fitsPixels は、画像の縦×横が maxImagePixels に収まるかを確かめる。
// 小さなファイルでも巨大な縦横を名乗れ、表示やコピーで展開すると、その縦横ぶんのメモリを使う。
func fitsPixels(cfg image.Config) bool {
	return cfg.Width > 0 && cfg.Height > 0 && cfg.Width <= maxImagePixels/cfg.Height
}

// canThumb は、サムネイルを作るときの展開がバイト数の上限に収まるかを、ヘッダーだけで確かめる。
// 画素数だけで決めると、16 ビットの画像は1画素あたりの大きさが倍になるので、
// 小さなファイルから数百 MB を確保してしまう。
func canThumb(pngData []byte, cfg image.Config) bool {
	perPixel := decodedBytesPerPixel(cfg.ColorModel)
	if isInterlaced(pngData) {
		perPixel *= 2 // png.Decode は、とびとびの画素を別の画像に展開してから写す
	}
	return fitsPixels(cfg) && cfg.Width*cfg.Height <= maxThumbDecodeBytes/perPixel
}

// decodedBytesPerPixel は、png.Decode が作る画像の1画素の大きさ。
// 透明な色を1つ決める指定（tRNS）があると、透明度つきの画像に展開されて大きくなる。
// png.DecodeConfig はその指定まで読まないので、パレット以外は、いつもあるものとして数える。
func decodedBytesPerPixel(m color.Model) int {
	if _, ok := m.(color.Palette); ok {
		return 1
	}
	switch m {
	case color.RGBAModel, color.NRGBAModel, color.GrayModel:
		return 4
	}
	return 8
}

// isInterlaced は、PNG の先頭にいつもある IHDR の、最後の1バイトを見る。
func isInterlaced(pngData []byte) bool {
	const at = 8 + 8 + 12 // 目印、IHDR の長さと名前、縦横・ビット数・色の種類・圧縮・フィルター
	return len(pngData) > at && pngData[at] != 0
}

// thumbColumns は、幅 sw の画像を幅 dw に縮めるとき、dx 列目にまとめる元の列の範囲。
func thumbColumns(dx, dw, sw int) (x0, x1 int) {
	x0 = dx * sw / dw
	return x0, max(x0+1, (dx+1)*sw/dw)
}

func makeThumb(pngData []byte, maxSide int) ([]byte, error) {
	src, err := png.Decode(bytes.NewReader(pngData))
	if err != nil {
		return nil, err
	}
	b := src.Bounds()
	sw, sh := b.Dx(), b.Dy()
	if sw <= maxSide && sh <= maxSide {
		return pngData, nil
	}
	dw, dh := maxSide, maxSide
	if sw >= sh {
		dh = max(1, sh*maxSide/sw)
	} else {
		dw = max(1, sw*maxSide/sh)
	}

	dst := image.NewRGBA(image.Rect(0, 0, dw, dh))
	row := image.NewRGBA(image.Rect(0, 0, sw, 1)) // 画像全体を写すとメモリが倍になるので、1行ずつ写す
	sums := make([]uint32, dw*4)
	for dy := 0; dy < dh; dy++ {
		y0 := dy * sh / dh
		y1 := max(y0+1, (dy+1)*sh/dh)
		clear(sums)
		for y := y0; y < y1; y++ {
			draw.Draw(row, row.Rect, src, b.Min.Add(image.Pt(0, y)), draw.Src)
			for dx := 0; dx < dw; dx++ {
				x0, x1 := thumbColumns(dx, dw, sw)
				var r, g, bl, a uint32
				p := row.Pix[x0*4 : x1*4]
				for i := 0; i < len(p); i += 4 {
					r += uint32(p[i])
					g += uint32(p[i+1])
					bl += uint32(p[i+2])
					a += uint32(p[i+3])
				}
				sum := sums[dx*4 : dx*4+4]
				sum[0] += r
				sum[1] += g
				sum[2] += bl
				sum[3] += a
			}
		}
		for dx := 0; dx < dw; dx++ {
			x0, x1 := thumbColumns(dx, dw, sw)
			n := uint32((y1 - y0) * (x1 - x0))
			for c := dx * 4; c < dx*4+4; c++ {
				dst.Pix[dy*dst.Stride+c] = uint8(sums[c] / n)
			}
		}
	}

	var out bytes.Buffer
	enc := png.Encoder{CompressionLevel: png.BestSpeed}
	if err := enc.Encode(&out, dst); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
