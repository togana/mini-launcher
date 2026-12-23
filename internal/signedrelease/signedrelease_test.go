package signedrelease

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/updater"
	"github.com/wailsapp/wails/v3/pkg/updater/providers/github"
)

const (
	current = "2026.1222.0"
	next    = "2026.1223.0"
	zipName = "MiniLauncher-darwin-arm64.zip"
)

// signer は、リリースの workflow と同じ openssl のコマンドで署名する。
type signer struct{ private, public string }

func newSigner(t *testing.T) signer {
	t.Helper()
	dir := t.TempDir()
	s := signer{filepath.Join(dir, "key.pem"), filepath.Join(dir, "public.pem")}
	openssl(t, nil, "genrsa", "-out", s.private, "3072")
	openssl(t, nil, "rsa", "-in", s.private, "-pubout", "-out", s.public)
	return s
}

func (s signer) sign(t *testing.T, data string) string {
	t.Helper()
	return openssl(t, strings.NewReader(data), "dgst", "-sha256", "-sign", s.private)
}

func (s signer) publicKey(t *testing.T) []byte {
	t.Helper()
	key, err := os.ReadFile(s.public)
	if err != nil {
		t.Fatal(err)
	}
	return key
}

func openssl(t *testing.T, stdin io.Reader, args ...string) string {
	t.Helper()
	cmd := exec.Command("/usr/bin/openssl", args...)
	cmd.Stdin = stdin
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.Output()
	if err != nil {
		t.Fatalf("openssl %v: %v\n%s", args, err, &stderr)
	}
	return string(out)
}

func checksums(version, zip string) string {
	return fmt.Sprintf("# MiniLauncher %s\n%x  %s\n", version, sha256.Sum256([]byte(zip)), zipName)
}

// serve は、files を付けた最新のリリース version がある GitHub の代わりを立てて、その取得元を返す。
func serve(t *testing.T, version string, files map[string]string, publicKey []byte) *Provider {
	t.Helper()
	mux := http.NewServeMux()
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)

	var assets []map[string]any
	for name, body := range files {
		path := "/download/v" + version + "/" + name
		assets = append(assets, map[string]any{"name": name, "size": len(body), "url": server.URL + path})
		mux.HandleFunc(path, func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, body) })
	}
	mux.HandleFunc("/repos/owner/repo/releases/latest", func(w http.ResponseWriter, _ *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"tag_name": "v" + version, "assets": assets})
	})

	source, err := github.New(github.Config{Repository: "owner/repo", BaseURL: server.URL})
	if err != nil {
		t.Fatal(err)
	}
	p, err := New(source, "owner/repo", publicKey)
	if err != nil {
		t.Fatal(err)
	}
	p.downloads = server.URL + "/download"
	return p
}

var request = updater.CheckRequest{CurrentVersion: current, Platform: "darwin", Arch: "arm64"}

func TestCheckReturnsTheSignedDigest(t *testing.T) {
	key := newSigner(t)
	sums := checksums(next, "new zip")
	p := serve(t, next, map[string]string{zipName: "new zip", checksumsName: sums, signatureName: key.sign(t, sums)}, key.publicKey(t))

	release, err := p.Check(context.Background(), request)
	if err != nil {
		t.Fatal(err)
	}
	if release.Version != next || release.Artifact.Filename != zipName {
		t.Errorf("release = %s %s, want %s %s", release.Version, release.Artifact.Filename, next, zipName)
	}
	want := sha256.Sum256([]byte("new zip"))
	if v := release.Verification; v == nil || v.DigestAlgo != "sha256" || !bytes.Equal(v.Digest, want[:]) {
		t.Errorf("verification = %+v, want the sha256 of the zip", v)
	}
}

func TestCheckRejectsReleasesWithoutAValidSignature(t *testing.T) {
	key, other := newSigner(t), newSigner(t)
	sums, old := checksums(next, "zip"), checksums(current, "zip")
	signed := func(sums string) map[string]string {
		return map[string]string{zipName: "zip", checksumsName: sums, signatureName: key.sign(t, sums)}
	}
	without := func(name string) map[string]string {
		files := signed(sums)
		delete(files, name)
		return files
	}

	tests := []struct {
		name  string
		files map[string]string
		want  string // エラーに入る文字。ほかの理由で断ったのを、通ったことにしないため
	}{
		{"署名がない", without(signatureName), signatureName + " を取れません"},
		{"checksums.txt がない", without(checksumsName), checksumsName + " を取れません"},
		{"署名が空", map[string]string{zipName: "zip", checksumsName: sums, signatureName: ""}, "署名が合いません"},
		{"別の鍵の署名", map[string]string{zipName: "zip", checksumsName: sums, signatureName: other.sign(t, sums)}, "署名が合いません"},
		{"署名のあとで書き換えた", map[string]string{zipName: "bad", checksumsName: checksums(next, "bad"), signatureName: key.sign(t, sums)}, "署名が合いません"},
		{"前の版の zip と署名を付け直した", signed(old), "版 " + current + " のもの"},
		{"版の行がない", signed(strings.SplitN(sums, "\n", 2)[1]), "版がありません"},
		{"空の checksums.txt", signed(""), "版がありません"},
		{"zip の行がない", signed(strings.ReplaceAll(sums, zipName, "other.zip")), zipName + " がありません"},
		{"ハッシュが短い", signed("# MiniLauncher " + next + "\nabcd  " + zipName + "\n"), "SHA-256 ではありません"},
		{"ハッシュが 16 進数でない", signed("# MiniLauncher " + next + "\n" + strings.Repeat("z", 64) + "  " + zipName + "\n"), "SHA-256 ではありません"},
		{"大きすぎる", signed(sums + strings.Repeat("#", maxFileSize)), "大きすぎます"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			release, err := serve(t, next, tt.files, key.publicKey(t)).Check(context.Background(), request)
			if err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Errorf("error = %v, want one containing %q", err, tt.want)
			}
			if release != nil {
				t.Errorf("release = %+v, want nil", release)
			}
		})
	}
}

func TestCheckIsUpToDateWithoutReadingTheSignature(t *testing.T) {
	key := newSigner(t)
	release, err := serve(t, current, nil, key.publicKey(t)).Check(context.Background(), request)
	if release != nil || err != nil {
		t.Errorf("Check = %+v, %v, want nil, nil", release, err)
	}
}

// 署名が正しくても、zip だけがすり替わっていれば Wails が入れ替えない。
func TestUpdaterRejectsASwappedZip(t *testing.T) {
	key := newSigner(t)
	sums := checksums(next, "good")
	p := serve(t, next, map[string]string{zipName: "evil", checksumsName: sums, signatureName: key.sign(t, sums)}, key.publicKey(t))

	u := updater.New(silentHost{})
	if err := u.Init(updater.Config{
		CurrentVersion: current, Providers: []updater.Provider{p}, Platform: "darwin", Arch: "arm64", Window: updater.WindowNone,
	}); err != nil {
		t.Fatal(err)
	}
	err := u.CheckAndInstall(context.Background())
	if err == nil || !strings.Contains(err.Error(), "digest mismatch") {
		t.Errorf("CheckAndInstall = %v, want a digest mismatch", err)
	}
	if u.State() == updater.StateReady {
		t.Error("the swapped zip is ready to install")
	}
}

type silentHost struct{ updater.Host }

func (silentHost) Emit(string, ...any) bool         { return true }
func (silentHost) OnEvent(string, func(any)) func() { return func() {} }

func TestNewRejectsKeysItCannotUse(t *testing.T) {
	ec := openssl(t, strings.NewReader(openssl(t, nil, "ecparam", "-name", "prime256v1", "-genkey", "-noout")), "ec", "-pubout")
	for name, key := range map[string]string{"空": "", "PEM でない": "key", "中身が壊れている": "-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----\n", "RSA でない": ec} {
		if _, err := New(nil, "owner/repo", []byte(key)); err == nil {
			t.Errorf("%s: New accepted the key", name)
		}
	}
}
