package calc

import (
	"math"
	"math/big"
	"strings"
	"unicode"
)

const (
	maxInput = 200
	maxBits  = 12000
)

func Eval(src string) (result *big.Rat, echo string, ok bool) {
	src = strings.TrimSpace(normalize(src))
	src = strings.TrimSpace(strings.TrimSuffix(src, "="))
	if src == "" || len([]rune(src)) > maxInput {
		return nil, "", false
	}

	defer func() {
		if r := recover(); r != nil {
			if _, expected := r.(failure); !expected {
				panic(r)
			}
			result, echo, ok = nil, "", false
		}
	}()

	p := &parser{tokens: lex(src)}
	value, _ := p.sum()
	if p.peek().kind != tokEnd {
		fail("式のあとに余分なものがある")
	}
	if !p.meaningful {
		return nil, "", false
	}
	return value, describe(p.tokens), true
}

type failure string

func fail(reason string) { panic(failure(reason)) }

func normalize(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch {
		case r >= '！' && r <= '～':
			r -= '！' - '!'
		case r == '×' || r == '✕' || r == '·' || r == '・':
			r = '*'
		case r == '÷':
			r = '/'
		case r == '−' || r == '‐' || r == '–' || r == '—':
			r = '-'
		case r == 'π':
			b.WriteString("pi")
			continue
		case unicode.IsSpace(r):
			r = ' '
		}
		b.WriteRune(r)
	}
	return b.String()
}

type tokenKind int

const (
	tokEnd tokenKind = iota
	tokNumber
	tokName
	tokSymbol
)

type token struct {
	kind  tokenKind
	text  string
	value *big.Rat
	based bool
}

func lex(src string) []token {
	var tokens []token
	var calls []bool
	insideCall := func() bool {
		for _, call := range calls {
			if call {
				return true
			}
		}
		return false
	}

	for i := 0; i < len(src); {
		c := src[i]
		switch {
		case c == ' ':
			i++
		case isDigit(c) || (c == '.' && i+1 < len(src) && isDigit(src[i+1])):
			tok, n := lexNumber(src[i:], !insideCall())
			tokens = append(tokens, tok)
			i += n
		case isLetter(c):
			j := i
			for j < len(src) && (isLetter(src[j]) || isDigit(src[j])) {
				j++
			}
			tokens = append(tokens, token{kind: tokName, text: strings.ToLower(src[i:j])})
			i = j
		case strings.IndexByte("+-*/^%(),", c) >= 0:
			switch c {
			case '(':
				// mod は名前で書く演算子なので、続く括弧は引数ではない。
				call := len(tokens) > 0 && tokens[len(tokens)-1].kind == tokName && tokens[len(tokens)-1].text != "mod"
				calls = append(calls, call)
			case ')':
				if len(calls) > 0 {
					calls = calls[:len(calls)-1]
				}
			}
			tokens = append(tokens, token{kind: tokSymbol, text: string(c)})
			i++
		default:
			fail("式に使えない文字がある")
		}
	}
	return append(tokens, token{kind: tokEnd})
}

func isDigit(c byte) bool  { return c >= '0' && c <= '9' }
func isLetter(c byte) bool { return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c == '_' }

func lexNumber(src string, grouped bool) (token, int) {
	if len(src) > 2 && src[0] == '0' {
		digits, base := "", 0
		switch src[1] {
		case 'x', 'X':
			digits, base = "0123456789abcdefABCDEF", 16
		case 'b', 'B':
			digits, base = "01", 2
		case 'o', 'O':
			digits, base = "01234567", 8
		}
		if base != 0 {
			n := 2
			for n < len(src) && strings.IndexByte(digits, src[n]) >= 0 {
				n++
			}
			value, ok := new(big.Int).SetString(src[2:n], base)
			if !ok || (n < len(src) && (isLetter(src[n]) || isDigit(src[n]))) {
				fail("数の書き方がおかしい")
			}
			return token{kind: tokNumber, text: src[:n], value: new(big.Rat).SetInt(value), based: true}, n
		}
	}

	n := 0
	for n < len(src) && isDigit(src[n]) {
		n++
	}
	if grouped && n >= 1 && n <= 3 {
		for n+3 < len(src) && src[n] == ',' && isDigit(src[n+1]) && isDigit(src[n+2]) && isDigit(src[n+3]) &&
			(n+4 >= len(src) || !isDigit(src[n+4])) {
			n += 4
		}
	}
	if n < len(src) && src[n] == '.' {
		m := n + 1
		for m < len(src) && isDigit(src[m]) {
			m++
		}
		if m == n+1 {
			fail("小数点のあとに数字がない")
		}
		n = m
	}
	if n < len(src) && (src[n] == 'e' || src[n] == 'E') {
		m := n + 1
		if m < len(src) && (src[m] == '+' || src[m] == '-') {
			m++
		}
		start := m
		for m < len(src) && isDigit(src[m]) {
			m++
		}
		switch {
		case m-start > 3:
			fail("指数が大きすぎる")
		case m > start:
			n = m
		case n+1 == len(src) || !isLetter(src[n+1]):
			fail("指数の書きかけ")
		}
	}
	text := src[:n]
	value, ok := new(big.Rat).SetString(strings.ReplaceAll(text, ",", ""))
	if !ok {
		fail("数として読めない")
	}
	return token{kind: tokNumber, text: text, value: value}, n
}

type parser struct {
	tokens []token
	pos    int

	meaningful bool
}

func (p *parser) peek() token { return p.tokens[p.pos] }

func (p *parser) next() token {
	t := p.tokens[p.pos]
	if t.kind != tokEnd {
		p.pos++
	}
	return t
}

func (p *parser) at(symbol string) bool {
	t := p.peek()
	return t.kind == tokSymbol && t.text == symbol
}

func (p *parser) expect(symbol string) {
	if !p.at(symbol) {
		fail(symbol + " がない")
	}
	p.next()
}

func (p *parser) sum() (*big.Rat, bool) {
	left, leftPercent := p.product()
	for p.at("+") || p.at("-") {
		op := p.next().text
		right, rightPercent := p.product()
		p.meaningful = true
		if rightPercent && !leftPercent {
			right = new(big.Rat).Mul(left, right)
		}
		if op == "+" {
			left = checked(new(big.Rat).Add(left, right))
		} else {
			left = checked(new(big.Rat).Sub(left, right))
		}
		leftPercent = leftPercent && rightPercent
	}
	return left, leftPercent
}

func (p *parser) product() (*big.Rat, bool) {
	left, percent := p.signed()
	for {
		t := p.peek()
		switch {
		case p.at("*"):
			p.next()
			right, _ := p.signed()
			left = checked(new(big.Rat).Mul(left, right))
		case p.at("/"):
			p.next()
			right, _ := p.signed()
			left = divide(left, right)
		case t.kind == tokName && t.text == "mod":
			p.next()
			right, _ := p.signed()
			left = modulo(left, right)
		case p.at("(") || t.kind == tokName:
			right, _ := p.power()
			left = checked(new(big.Rat).Mul(left, right))
		default:
			return left, percent
		}
		p.meaningful = true
		percent = false
	}
}

func (p *parser) signed() (*big.Rat, bool) {
	switch {
	case p.at("-"):
		p.next()
		value, percent := p.signed()
		return new(big.Rat).Neg(value), percent
	case p.at("+"):
		p.next()
		return p.signed()
	}
	return p.power()
}

func (p *parser) power() (*big.Rat, bool) {
	base, percent := p.percent()
	if !p.at("^") {
		return base, percent
	}
	p.next()
	exponent, _ := p.signed()
	p.meaningful = true
	return raise(base, exponent), false
}

func (p *parser) percent() (*big.Rat, bool) {
	value, percent := p.primary()
	for p.at("%") {
		p.next()
		value = new(big.Rat).Quo(value, big.NewRat(100, 1))
		percent = true
	}
	return value, percent
}

func (p *parser) primary() (*big.Rat, bool) {
	t := p.next()
	switch {
	case t.kind == tokNumber:
		if t.based {
			p.meaningful = true
		}
		return t.value, false

	case t.kind == tokSymbol && t.text == "(":
		value, percent := p.sum()
		p.expect(")")
		return value, percent

	case t.kind == tokName && p.at("("):
		f, ok := functions[t.text]
		if !ok {
			fail("知らない関数")
		}
		p.next()
		var args []*big.Rat
		if !p.at(")") {
			for {
				arg, _ := p.sum()
				args = append(args, arg)
				if !p.at(",") {
					break
				}
				p.next()
			}
		}
		p.expect(")")
		if len(args) < f.min || (f.max >= 0 && len(args) > f.max) {
			fail("引数の数が合わない")
		}
		p.meaningful = true
		return checked(f.call(args)), false

	case t.kind == tokName:
		if value, ok := constants[t.text]; ok {
			return value, false
		}
	}
	fail("式として読めない")
	return nil, false
}

func checked(v *big.Rat) *big.Rat {
	if v.Num().BitLen() > maxBits || v.Denom().BitLen() > maxBits {
		fail("数が大きすぎる")
	}
	return v
}

func divide(a, b *big.Rat) *big.Rat {
	if b.Sign() == 0 {
		fail("0 では割れない")
	}
	return checked(new(big.Rat).Quo(a, b))
}

func modulo(a, b *big.Rat) *big.Rat {
	if b.Sign() == 0 {
		fail("0 では割れない")
	}
	quotient := new(big.Rat).SetInt(floor(new(big.Rat).Quo(a, b)))
	return checked(new(big.Rat).Sub(a, quotient.Mul(quotient, b)))
}

func floor(v *big.Rat) *big.Int {
	return new(big.Int).Div(v.Num(), v.Denom())
}

func raise(base, exponent *big.Rat) *big.Rat {
	if exponent.IsInt() && exponent.Num().IsInt64() {
		n := exponent.Num().Int64()
		times := n
		if times < 0 {
			times = -times
		}
		if base.Sign() == 0 {
			if n < 0 {
				fail("0 では割れない")
			}
			if n == 0 {
				return big.NewRat(1, 1)
			}
			return new(big.Rat)
		}
		size := int64(base.Num().BitLen())
		if d := int64(base.Denom().BitLen()); d > size {
			size = d
		}
		if times > maxBits || size*times > maxBits {
			fail("数が大きすぎる")
		}
		k := big.NewInt(times)
		result := new(big.Rat).SetFrac(new(big.Int).Exp(base.Num(), k, nil), new(big.Int).Exp(base.Denom(), k, nil))
		if n < 0 {
			result.Inv(result)
		}
		return result
	}
	b, _ := base.Float64()
	e, _ := exponent.Float64()
	return fromFloat(math.Pow(b, e))
}

func fromFloat(f float64) *big.Rat {
	if math.IsNaN(f) || math.IsInf(f, 0) {
		fail("計算できない")
	}
	return new(big.Rat).SetFloat64(f)
}

type function struct {
	min, max int
	call     func(args []*big.Rat) *big.Rat
}

func float(f func(float64) float64) function {
	return function{1, 1, func(args []*big.Rat) *big.Rat {
		x, _ := args[0].Float64()
		return fromFloat(f(x))
	}}
}

var functions = map[string]function{
	"sqrt":  {1, 1, func(a []*big.Rat) *big.Rat { return sqrt(a[0]) }},
	"abs":   {1, 1, func(a []*big.Rat) *big.Rat { return new(big.Rat).Abs(a[0]) }},
	"floor": {1, 1, func(a []*big.Rat) *big.Rat { return new(big.Rat).SetInt(floor(a[0])) }},
	"ceil": {1, 1, func(a []*big.Rat) *big.Rat {
		down := floor(new(big.Rat).Neg(a[0]))
		return new(big.Rat).SetInt(down.Neg(down))
	}},
	"round": {1, 2, func(a []*big.Rat) *big.Rat {
		places := int64(0)
		if len(a) == 2 {
			if !a[1].IsInt() || !a[1].Num().IsInt64() || a[1].Num().Int64() < -30 || a[1].Num().Int64() > 30 {
				fail("桁数の指定がおかしい")
			}
			places = a[1].Num().Int64()
		}
		scale := raise(big.NewRat(10, 1), big.NewRat(places, 1))
		return new(big.Rat).Quo(roundHalfUp(new(big.Rat).Mul(a[0], scale)), scale)
	}},
	"min": {1, -1, func(a []*big.Rat) *big.Rat { return extreme(a, -1) }},
	"max": {1, -1, func(a []*big.Rat) *big.Rat { return extreme(a, 1) }},

	"ln":   float(math.Log),
	"log":  float(math.Log10),
	"log2": float(math.Log2),
	"exp":  float(math.Exp),
	"sin":  trig(math.Sin),
	"cos":  trig(math.Cos),
	"tan": {1, 1, func(a []*big.Rat) *big.Rat {
		if x, _ := a[0].Float64(); negligible(math.Cos(x), x) {
			fail("tan(pi/2) のように、値が定まらない")
		}
		return trig(math.Tan).call(a)
	}},
}

func trig(f func(float64) float64) function {
	return function{1, 1, func(args []*big.Rat) *big.Rat {
		x, _ := args[0].Float64()
		y := f(x)
		if negligible(y, x) {
			y = 0
		}
		return fromFloat(y)
	}}
}

func negligible(y, x float64) bool {
	const epsilon = 1.0 / (1 << 52)
	return math.Abs(y) <= math.Abs(x)*epsilon
}

var constants = map[string]*big.Rat{
	"pi": new(big.Rat).SetFloat64(math.Pi),
	"e":  new(big.Rat).SetFloat64(math.E),
}

func sqrt(v *big.Rat) *big.Rat {
	if v.Sign() < 0 {
		fail("負の数の平方根")
	}
	num, den := new(big.Int).Sqrt(v.Num()), new(big.Int).Sqrt(v.Denom())
	if new(big.Int).Mul(num, num).Cmp(v.Num()) == 0 && new(big.Int).Mul(den, den).Cmp(v.Denom()) == 0 {
		return new(big.Rat).SetFrac(num, den)
	}
	f, _ := v.Float64()
	return fromFloat(math.Sqrt(f))
}

func roundHalfUp(v *big.Rat) *big.Rat {
	half := big.NewRat(1, 2)
	if v.Sign() < 0 {
		up := floor(new(big.Rat).Sub(half, v))
		return new(big.Rat).SetInt(up.Neg(up))
	}
	return new(big.Rat).SetInt(floor(new(big.Rat).Add(v, half)))
}

func extreme(args []*big.Rat, sign int) *big.Rat {
	best := args[0]
	for _, a := range args[1:] {
		if a.Cmp(best) == sign {
			best = a
		}
	}
	return best
}

func describe(tokens []token) string {
	var b strings.Builder
	for i, t := range tokens {
		if t.kind == tokEnd {
			break
		}
		var prev token
		if i > 0 {
			prev = tokens[i-1]
		}
		afterValue := prev.kind == tokNumber || (prev.kind == tokSymbol && (prev.text == ")" || prev.text == "%")) ||
			(prev.kind == tokName && prev.text != "mod" && !(t.kind == tokSymbol && t.text == "("))

		switch {
		case t.kind == tokName && t.text == "mod":
			b.WriteString(" mod ")
		case t.kind == tokNumber || t.kind == tokName || (t.kind == tokSymbol && t.text == "("):
			if afterValue {
				b.WriteString(" × ")
			}
			b.WriteString(t.text)
		case t.text == "," || t.text == ")" || t.text == "%" || t.text == "^":
			b.WriteString(t.text)
			if t.text == "," {
				b.WriteByte(' ')
			}
		default:
			symbol := map[string]string{"+": "+", "-": "−", "*": "×", "/": "÷"}[t.text]
			if afterValue {
				b.WriteString(" " + symbol + " ")
			} else {
				b.WriteString(symbol)
			}
		}
	}
	return b.String()
}
