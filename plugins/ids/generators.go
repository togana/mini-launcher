package ids

import (
	"encoding/binary"
	"encoding/hex"
	"math/big"
	"time"
)

// Generator は、発行できる ID の種類1つ。
type Generator struct {
	ID   string // Run に渡る名前（英小文字・数字・-）。一覧での見分けに使うので、重ならないこと
	Name string // 一覧に出す名前。入っている語は検索に使われる

	// Keywords は、名前のほかに検索に使う語（英小文字）。
	// 「id」と打てばどの種類も出るので、それは書かなくてよい。
	Keywords []string

	// Random は、ID を1つ作るのに使う乱数のバイト数。
	Random int

	// New は ID を1つ作る。now は作る時刻、random は Random バイトの乱数。
	// 時刻や乱数を自分で取りに行かず、渡されたものだけを使うこと（同じ値からは同じ ID ができる）。
	New func(now time.Time, random []byte) string

	// Sorted は、時刻で始まっていて、文字として小さい順に並べると作った順になる種類かどうか。
	// true の種類は、まとめて作るときに小さい順に並べて返す。
	Sorted bool
}

// 最初から入っている種類。
//
// main.go で ids.New(copy, ids.UUIDv4, ids.ULID) のように並べると、その種類だけを、その順で出せる。
var (
	UUIDv4   = Generator{ID: "uuid-v4", Name: "UUID v4", Keywords: []string{"uuid4", "uuidv4", "guid"}, Random: 16, New: newUUIDv4}
	UUIDv7   = Generator{ID: "uuid-v7", Name: "UUID v7", Keywords: []string{"uuid7", "uuidv7"}, Random: 10, New: newUUIDv7, Sorted: true}
	ULID     = Generator{ID: "ulid", Name: "ULID", Random: 10, New: newULID, Sorted: true}
	NanoID   = Generator{ID: "nanoid", Name: "Nano ID", Keywords: []string{"nanoid"}, Random: 21, New: newNanoID}
	KSUID    = Generator{ID: "ksuid", Name: "KSUID", Random: 16, New: newKSUID, Sorted: true}
	ObjectID = Generator{ID: "objectid", Name: "ObjectID", Keywords: []string{"oid", "mongodb"}, Random: 8, New: newObjectID, Sorted: true}
)

// generators は、ids.New で種類を選ばなかったときに出す一覧。一覧にはこの順に並ぶ。
//
// 種類を足すときは、ここに1つ書き足す（{ID: ..., Name: ..., Random: ..., New: ...} の形でそのまま書ける）。
var generators = []Generator{UUIDv4, UUIDv7, ULID, NanoID, KSUID, ObjectID}

// ---- UUID（RFC 9562）----

// newUUIDv4 は、乱数だけで作る UUID（122 ビットが乱数）。
func newUUIDv4(_ time.Time, random []byte) string {
	var b [16]byte
	copy(b[:], random)
	return formatUUID(b, 4)
}

// newUUIDv7 は、先頭の 48 ビットが時刻（ミリ秒）、残りが乱数（74 ビット）の UUID。作った順に並ぶ。
func newUUIDv7(now time.Time, random []byte) string {
	var b [16]byte
	putMillis(b[:6], now)
	copy(b[6:], random)
	return formatUUID(b, 7)
}

// formatUUID は、b にバージョンとバリアントの印を入れて、8-4-4-4-12 桁の16進数で書く。
func formatUUID(b [16]byte, version byte) string {
	b[6] = b[6]&0x0f | version<<4
	b[8] = b[8]&0x3f | 0x80
	h := hex.EncodeToString(b[:])
	return h[:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
}

// putMillis は、now を「1970 年からのミリ秒」の 48 ビットにして、上の桁から dst の6バイトに書く。
func putMillis(dst []byte, now time.Time) {
	ms := uint64(now.UnixMilli())
	for i := range 6 {
		dst[i] = byte(ms >> (40 - 8*i))
	}
}

// ---- ULID ----

// newULID は、時刻（ミリ秒、48 ビット）と乱数（80 ビット）を、紛らわしい文字（I L O U）を除いた
// 32 種類の英数字 26 文字で書く。作った順に並ぶ。
func newULID(now time.Time, random []byte) string {
	var b [16]byte
	putMillis(b[:6], now)
	copy(b[6:], random)
	return encode(b[:], "0123456789ABCDEFGHJKMNPQRSTVWXYZ", 26)
}

// ---- Nano ID ----

// newNanoID は、URL にそのまま書ける 64 種類の文字（英数字と _ -）から、乱数で 21 文字を選ぶ。
func newNanoID(_ time.Time, random []byte) string {
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-"
	out := make([]byte, len(random))
	for i, v := range random {
		out[i] = alphabet[v&63] // 64 種類なので、1バイトの下位 6 ビットで偏りなく選べる
	}
	return string(out)
}

// ---- KSUID ----

// newKSUID は、時刻（秒、32 ビット。2014-05-13 からの経過）と乱数（128 ビット）を、
// 英数字 62 種類の 27 文字で書く。秒の単位で、作った順に並ぶ。
func newKSUID(now time.Time, random []byte) string {
	const epoch = 1400000000 // KSUID が時刻の起点にしている日時（UNIX 時間）
	var b [20]byte
	binary.BigEndian.PutUint32(b[:4], uint32(now.Unix()-epoch))
	copy(b[4:], random)
	return encode(b[:], "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", 27)
}

// ---- ObjectID（MongoDB）----

// newObjectID は、時刻（秒、32 ビット）と乱数（64 ビット）を、24 桁の16進数で書く。
// 秒の単位で、作った順に並ぶ。
func newObjectID(now time.Time, random []byte) string {
	var b [12]byte
	binary.BigEndian.PutUint32(b[:4], uint32(now.Unix()))
	copy(b[4:], random)
	return hex.EncodeToString(b[:])
}

// encode は、data を1つの大きな数として読み、alphabet の文字を数字に使って width 桁で書く
// （上の桁が余るときは、alphabet の最初の文字で埋める）。
func encode(data []byte, alphabet string, width int) string {
	n := new(big.Int).SetBytes(data)
	base := big.NewInt(int64(len(alphabet)))
	digit := new(big.Int)
	out := make([]byte, width)
	for i := width - 1; i >= 0; i-- {
		n.QuoRem(n, base, digit)
		out[i] = alphabet[digit.Int64()]
	}
	return string(out)
}
