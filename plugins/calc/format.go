package calc

import (
	"math/big"
	"strconv"
	"strings"
)

const (
	maxIntegerDigits  = 40
	significantDigits = 15
)

func format(v *big.Rat) (display, plain string) {
	sign := ""
	if v.Sign() < 0 {
		sign = "-"
		v = new(big.Rat).Neg(v)
	}

	if v.IsInt() {
		if digits := v.Num().String(); len(digits) <= maxIntegerDigits {
			return sign + group(digits), sign + digits
		}
	}

	text := new(big.Float).SetPrec(256).SetRat(v).Text('e', significantDigits-1)
	mantissa, exponentText, _ := strings.Cut(text, "e")
	exponent, _ := strconv.Atoi(exponentText)
	digits := strings.TrimRight(strings.Replace(mantissa, ".", "", 1), "0")
	if digits == "" {
		digits = "0"
	}

	if exponent < -7 || exponent >= significantDigits {
		s := digits[:1]
		if len(digits) > 1 {
			s += "." + digits[1:]
		}
		s = sign + s + "e" + strconv.Itoa(exponent)
		return s, s
	}

	var whole, fraction string
	switch {
	case exponent < 0:
		whole, fraction = "0", strings.Repeat("0", -exponent-1)+digits
	case exponent >= len(digits)-1:
		whole = digits + strings.Repeat("0", exponent-(len(digits)-1))
	default:
		whole, fraction = digits[:exponent+1], digits[exponent+1:]
	}
	if fraction != "" {
		fraction = "." + fraction
	}
	return sign + group(whole) + fraction, sign + whole + fraction
}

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
