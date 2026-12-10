package calc

import (
	"math/big"
	"strconv"
	"strings"
)

const (
	maxIntegerDigits  = 40 // これより長い整数は 1.23e45 の形で出す
	significantDigits = 15 // 小数は有効数字 15 桁に丸める（float64 の誤差が見えない桁数）
)

// format は計算結果を文字にする。
// display は画面用（3桁ごとにカンマ）、plain はコピー用（カンマなし）。
func format(v *big.Rat) (display, plain string) {
	sign := ""
	if v.Sign() < 0 {
		sign = "-"
		v = new(big.Rat).Neg(v)
	}

	// 整数は、桁が多くても丸めずにそのまま出す（2^64 など）。
	if v.IsInt() {
		if digits := v.Num().String(); len(digits) <= maxIntegerDigits {
			return sign + group(digits), sign + digits
		}
	}

	// 有効数字 15 桁に丸めて、「先頭の桁.残りの桁 e 指数」の形で受け取る。
	text := new(big.Float).SetPrec(256).SetRat(v).Text('e', significantDigits-1)
	mantissa, exponentText, _ := strings.Cut(text, "e")
	exponent, _ := strconv.Atoi(exponentText)
	digits := strings.TrimRight(strings.Replace(mantissa, ".", "", 1), "0")
	if digits == "" {
		digits = "0"
	}

	// 小さすぎる数と、有効数字より桁の多い数は 1.5e30 の形で出す
	// （普通の書き方にすると、丸めて捨てた桁まで 0 で埋めることになり、正確な値に見えてしまう）。
	if exponent < -7 || exponent >= significantDigits {
		s := digits[:1]
		if len(digits) > 1 {
			s += "." + digits[1:]
		}
		s = sign + s + "e" + strconv.Itoa(exponent)
		return s, s
	}

	// それ以外は、小数点を正しい位置に置く。
	var whole, fraction string
	switch {
	case exponent < 0: // 0.00123
		whole, fraction = "0", strings.Repeat("0", -exponent-1)+digits
	case exponent >= len(digits)-1: // 丸めたら整数になった
		whole = digits + strings.Repeat("0", exponent-(len(digits)-1))
	default:
		whole, fraction = digits[:exponent+1], digits[exponent+1:]
	}
	if fraction != "" {
		fraction = "." + fraction
	}
	return sign + group(whole) + fraction, sign + whole + fraction
}

// group は数字の並びに、右から3桁ごとにカンマを入れる。
func group(digits string) string {
	var b strings.Builder
	for i, c := range digits {
		if i > 0 && (len(digits)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(c)
	}
	return b.String()
}
