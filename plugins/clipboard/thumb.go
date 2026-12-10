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

// canThumb は、サムネイルを作るときの展開がバイト数の上限に収まるかを、ヘッダーだけで確かめる。
// 画素数だけで決めると、16 ビットの画像は1画素あたりの大きさが倍になるので、
// 小さなファイルから数百 MB を確保してしまう。
func canThumb(cfg image.Config) bool {
	pixels := cfg.Width * cfg.Height
	return pixels > 0 && pixels <= maxThumbDecodeBytes/thumbBytesPerPixel(cfg.ColorModel)
}

// thumbBytesPerPixel は、png.Decode が作る画像の1画素の大きさに、
// makeThumb が *image.RGBA に写し直すときの 4 バイトを足したもの。
func thumbBytesPerPixel(m color.Model) int {
	if _, ok := m.(color.Palette); ok {
		return 1 + 4
	}
	switch m {
	case color.RGBAModel:
		return 4
	case color.GrayModel:
		return 1 + 4
	case color.Gray16Model:
		return 2 + 4
	case color.NRGBAModel:
		return 4 + 4
	}
	return 8 + 4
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

	rgba, ok := src.(*image.RGBA)
	if !ok || rgba.Rect.Min != (image.Point{}) {
		rgba = image.NewRGBA(image.Rect(0, 0, sw, sh))
		draw.Draw(rgba, rgba.Rect, src, b.Min, draw.Src)
	}

	dst := image.NewRGBA(image.Rect(0, 0, dw, dh))
	for dy := 0; dy < dh; dy++ {
		y0 := dy * sh / dh
		y1 := max(y0+1, (dy+1)*sh/dh)
		for dx := 0; dx < dw; dx++ {
			x0 := dx * sw / dw
			x1 := max(x0+1, (dx+1)*sw/dw)
			var r, g, bl, a uint32
			for y := y0; y < y1; y++ {
				p := rgba.Pix[y*rgba.Stride+x0*4 : y*rgba.Stride+x1*4]
				for i := 0; i < len(p); i += 4 {
					r += uint32(p[i])
					g += uint32(p[i+1])
					bl += uint32(p[i+2])
					a += uint32(p[i+3])
				}
			}
			n := uint32((y1 - y0) * (x1 - x0))
			o := dy*dst.Stride + dx*4
			dst.Pix[o] = uint8(r / n)
			dst.Pix[o+1] = uint8(g / n)
			dst.Pix[o+2] = uint8(bl / n)
			dst.Pix[o+3] = uint8(a / n)
		}
	}

	var out bytes.Buffer
	enc := png.Encoder{CompressionLevel: png.BestSpeed}
	if err := enc.Encode(&out, dst); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
