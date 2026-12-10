package ids

import (
	"encoding/binary"
	"encoding/hex"
	"math/big"
	"time"
)

type Generator struct {
	ID   string
	Name string

	Keywords []string

	Random int

	New func(now time.Time, random []byte) string

	Sorted bool
}

var (
	UUIDv4   = Generator{ID: "uuid-v4", Name: "UUID v4", Keywords: []string{"uuid4", "uuidv4", "guid"}, Random: 16, New: newUUIDv4}
	UUIDv7   = Generator{ID: "uuid-v7", Name: "UUID v7", Keywords: []string{"uuid7", "uuidv7"}, Random: 10, New: newUUIDv7, Sorted: true}
	ULID     = Generator{ID: "ulid", Name: "ULID", Random: 10, New: newULID, Sorted: true}
	NanoID   = Generator{ID: "nanoid", Name: "Nano ID", Keywords: []string{"nanoid"}, Random: 21, New: newNanoID}
	KSUID    = Generator{ID: "ksuid", Name: "KSUID", Random: 16, New: newKSUID, Sorted: true}
	ObjectID = Generator{ID: "objectid", Name: "ObjectID", Keywords: []string{"oid", "mongodb"}, Random: 8, New: newObjectID, Sorted: true}
)

var generators = []Generator{UUIDv4, UUIDv7, ULID, NanoID, KSUID, ObjectID}

func newUUIDv4(_ time.Time, random []byte) string {
	var b [16]byte
	copy(b[:], random)
	return formatUUID(b, 4)
}

func newUUIDv7(now time.Time, random []byte) string {
	var b [16]byte
	putMillis(b[:6], now)
	copy(b[6:], random)
	return formatUUID(b, 7)
}

func formatUUID(b [16]byte, version byte) string {
	b[6] = b[6]&0x0f | version<<4
	b[8] = b[8]&0x3f | 0x80
	h := hex.EncodeToString(b[:])
	return h[:8] + "-" + h[8:12] + "-" + h[12:16] + "-" + h[16:20] + "-" + h[20:]
}

func putMillis(dst []byte, now time.Time) {
	ms := uint64(now.UnixMilli())
	for i := range 6 {
		dst[i] = byte(ms >> (40 - 8*i))
	}
}

func newULID(now time.Time, random []byte) string {
	var b [16]byte
	putMillis(b[:6], now)
	copy(b[6:], random)
	return encode(b[:], "0123456789ABCDEFGHJKMNPQRSTVWXYZ", 26)
}

func newNanoID(_ time.Time, random []byte) string {
	const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-"
	out := make([]byte, len(random))
	for i, v := range random {
		out[i] = alphabet[v&63]
	}
	return string(out)
}

func newKSUID(now time.Time, random []byte) string {
	const epoch = 1400000000 // KSUID が時刻の起点にしている日時（UNIX 時間）
	var b [20]byte
	binary.BigEndian.PutUint32(b[:4], uint32(now.Unix()-epoch))
	copy(b[4:], random)
	return encode(b[:], "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz", 27)
}

func newObjectID(now time.Time, random []byte) string {
	var b [12]byte
	binary.BigEndian.PutUint32(b[:4], uint32(now.Unix()))
	copy(b[4:], random)
	return hex.EncodeToString(b[:])
}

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
