package calc

// 式の読み取りと計算。
//
// 数は有理数（math/big の Rat）で持つ。そのため 0.1 + 0.2 がちょうど 0.3 になり、
// 2^64 のような大きな整数も桁が欠けない。平方根や三角関数のように有理数で
// 表せない計算だけ、浮動小数点数（float64）で行う。
//
// 書ける式:
//
//	数      12  1,200  0.5  .5  1e3  0xFF  0b1010  0o17
//	演算    + - * / ^（べき乗）  mod（余り）  括弧  2(3+4) や 2pi のような掛け算の省略
//	%       50% は 0.5。足し算・引き算の右側では「その割合ぶん」（200 + 10% は 220）
//	関数    sqrt abs round floor ceil ln log log2 exp sin cos tan min max（三角関数はラジアン）
//	定数    pi  e
//
// 全角の数字や記号、× ÷ も使える。

import (
	"math"
	"math/big"
	"strings"
	"unicode"
)

const (
	maxInput = 200   // これより長い入力は式として扱わない（文字数）
	maxBits  = 12000 // 計算の途中で、分子・分母がこのビット数を超えたら打ち切る
)

// Eval は式 src を計算する。
//
// 式として読めないとき、計算できないとき（0 で割るなど）、そして「42」や「pi」のように
// 計算するところがない入力のときは、ok が false になる。アプリ名などを打っている途中に
// 計算結果が出てこないよう、演算子か関数（または 16 進数などの書き方）を含む入力だけを式とみなす。
//
// echo は、入力をどう読んだかを整えて書き直したもの（例: "1,200 × 1.1"）。
func Eval(src string) (result *big.Rat, echo string, ok bool) {
	src = strings.TrimSpace(normalize(src))
	src = strings.TrimSpace(strings.TrimSuffix(src, "=")) // 「12*8=」と打つ人のために
	if src == "" || len([]rune(src)) > maxInput {
		return nil, "", false
	}

	// 読み取りや計算の途中で続けられなくなったら、fail が panic で抜けてくる。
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

// failure は「この入力は計算できない」ことを表す。Eval の中だけで使う。
type failure string

func fail(reason string) { panic(failure(reason)) }

// normalize は全角の英数字・記号や × ÷ などを、半角の書き方にそろえる。
func normalize(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch {
		case r >= '！' && r <= '～': // 全角の英数字・記号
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
		case unicode.IsSpace(r): // 全角の空白やタブも
			r = ' '
		}
		b.WriteRune(r)
	}
	return b.String()
}

// ---- 字句 ----

type tokenKind int

const (
	tokEnd tokenKind = iota
	tokNumber
	tokName   // 関数名・定数名・mod
	tokSymbol // + - * / ^ % ( ) ,
)

type token struct {
	kind  tokenKind
	text  string   // 入力に書かれていたとおりの文字（名前は小文字にしたもの）
	value *big.Rat // 数のときの値
	based bool     // 0x などの書き方だった数
}

// lex は入力を数・名前・記号に分ける。
func lex(src string) []token {
	var tokens []token
	var calls []bool // 開いている括弧ごとに、関数の括弧かどうか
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
			// 関数の括弧の中では、カンマは引数の区切り（max(1,200) は 1 と 200）。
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
				afterName := len(tokens) > 0 && tokens[len(tokens)-1].kind == tokName
				calls = append(calls, afterName)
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

// lexNumber は src の先頭にある数を読み、その長さ（バイト数）も返す。
// grouped が true なら、1,200 のような3桁区切りのカンマを数の一部として読む。
func lexNumber(src string, grouped bool) (token, int) {
	// 0x（16進）・0b（2進）・0o（8進）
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
	// 3桁区切り: 先頭は 1〜3 桁で、そのあと「カンマ + ちょうど 3 桁」が続く形だけを認める。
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
	// 指数（1e3, 2.5e-3）。e のあとに数字が続くときだけ。そうでなければ e は定数として読む。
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
			// 「1e」「2e+」は指数の書きかけ。「1 × e」とは読まない（e を掛けたいときは 2 e や 2*e と書く）。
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

// ---- 構文と計算 ----
//
// 優先順位は低い順に、足し算・引き算 < 掛け算・割り算・mod < 符号 < べき乗 < %。

type parser struct {
	tokens []token
	pos    int

	// meaningful は、演算子や関数など「計算した」と言えるものが式に含まれていたか。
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

// sum は足し算・引き算を読む。2つ目の戻り値は、値が「%」で書かれた割合かどうか。
func (p *parser) sum() (*big.Rat, bool) {
	left, leftPercent := p.product()
	for p.at("+") || p.at("-") {
		op := p.next().text
		right, rightPercent := p.product()
		p.meaningful = true
		if rightPercent && !leftPercent {
			// 200 + 10% は「200 にその 10% を足す」。10% + 5% のような割合どうしは、そのまま足す。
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

// product は掛け算・割り算・mod を読む。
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
			// 2(3+4)、(1+2)(3+4)、2pi のように、掛け算の記号を省いた書き方。
			right, _ := p.power()
			left = checked(new(big.Rat).Mul(left, right))
		default:
			return left, percent
		}
		p.meaningful = true
		percent = false
	}
}

// signed は先頭の + と - を読む。-2^2 は -(2^2) になる。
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

// power はべき乗を読む。右から計算する（2^3^2 は 2^9）。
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

// percent は数のあとの % を読む。
func (p *parser) percent() (*big.Rat, bool) {
	value, percent := p.primary()
	for p.at("%") {
		p.next()
		value = new(big.Rat).Quo(value, big.NewRat(100, 1))
		percent = true
	}
	return value, percent
}

// primary は数・括弧・関数・定数を読む。
func (p *parser) primary() (*big.Rat, bool) {
	t := p.next()
	switch {
	case t.kind == tokNumber:
		if t.based {
			p.meaningful = true // 0xFF は、それだけで「10 進に直す」という計算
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

// ---- 演算 ----

// checked は、値が大きくなりすぎていないことを確かめる。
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

// modulo は a を b で割った余り。符号は b に合わせる（-7 mod 3 は 2）。
func modulo(a, b *big.Rat) *big.Rat {
	if b.Sign() == 0 {
		fail("0 では割れない")
	}
	quotient := new(big.Rat).SetInt(floor(new(big.Rat).Quo(a, b)))
	return checked(new(big.Rat).Sub(a, quotient.Mul(quotient, b)))
}

// floor は v を超えない最大の整数。
func floor(v *big.Rat) *big.Int {
	// 分母はいつも正なので、Div（ユークリッド除法）は切り捨てになる。
	return new(big.Int).Div(v.Num(), v.Denom())
}

// raise は base の exponent 乗。指数が整数なら、桁を欠かさずに計算する。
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
		// 結果の大きさを先に見積もって、大きすぎる計算は始めない。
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

// fromFloat は浮動小数点数での計算結果を Rat に戻す。
func fromFloat(f float64) *big.Rat {
	if math.IsNaN(f) || math.IsInf(f, 0) {
		fail("計算できない")
	}
	return new(big.Rat).SetFloat64(f)
}

// ---- 関数と定数 ----

type function struct {
	min, max int // 引数の数（max が -1 ならいくつでも）
	call     func(args []*big.Rat) *big.Rat
}

// float は、浮動小数点数で計算する1引数の関数を作る。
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
	// round(x) は四捨五入。round(x, n) は小数第 n 位まで。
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

// trig は三角関数（角度はラジアン）を作る。
//
// pi は浮動小数点数ではちょうどの値にならないので、sin(pi) は 0 ではなく 1.2e-16 のような
// ごく小さい数になる。引数そのものが持つ誤差より小さい結果は、0 として扱う。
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

// negligible は、三角関数の結果 y が「引数 x の誤差の範囲で 0」と言えるかを返す。
// 浮動小数点数の x は、およそ |x| × 2^-52 の刻みでしか表せない。結果がそれより小さければ、
// 0 との違いは引数の丸めによるもの。（sin(1e-20) のような小さい引数では、結果も x と同じ
// 大きさがあるので、これには当たらない。）
func negligible(y, x float64) bool {
	const epsilon = 1.0 / (1 << 52)
	return math.Abs(y) <= math.Abs(x)*epsilon
}

var constants = map[string]*big.Rat{
	"pi": new(big.Rat).SetFloat64(math.Pi),
	"e":  new(big.Rat).SetFloat64(math.E),
}

// sqrt は平方根。4 や 1/4 のように、ちょうど割り切れる場合は桁を欠かさない。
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

// roundHalfUp は四捨五入（-2.5 は -3）。
func roundHalfUp(v *big.Rat) *big.Rat {
	half := big.NewRat(1, 2)
	if v.Sign() < 0 {
		up := floor(new(big.Rat).Sub(half, v)) // floor(-v + 1/2)
		return new(big.Rat).SetInt(up.Neg(up))
	}
	return new(big.Rat).SetInt(floor(new(big.Rat).Add(v, half)))
}

// extreme は args のうち、いちばん大きいもの（sign が正）か小さいもの（負）を返す。
func extreme(args []*big.Rat, sign int) *big.Rat {
	best := args[0]
	for _, a := range args[1:] {
		if a.Cmp(best) == sign {
			best = a
		}
	}
	return best
}

// ---- 読み取った式の書き直し ----

// describe は、読み取った式を整えた書き方にする（例: "1,200*1.1" → "1,200 × 1.1"）。
// 省略された掛け算は × を補うので、入力がどう解釈されたかを確かめられる。
func describe(tokens []token) string {
	var b strings.Builder
	for i, t := range tokens {
		if t.kind == tokEnd {
			break
		}
		var prev token // 先頭では kind が tokEnd
		if i > 0 {
			prev = tokens[i-1]
		}
		// 直前で値が終わっているか（数・定数・閉じ括弧・%）。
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
		default: // + - * /
			symbol := map[string]string{"+": "+", "-": "−", "*": "×", "/": "÷"}[t.text]
			if afterValue {
				b.WriteString(" " + symbol + " ")
			} else {
				b.WriteString(symbol) // 符号
			}
		}
	}
	return b.String()
}
