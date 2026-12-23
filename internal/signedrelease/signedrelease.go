// Package signedrelease は、自動アップデートの取得元（updater.Provider）を包み、リリースの署名を確かめる。
//
// リリースには、zip のほかに次の2つを付ける（package.sh と .github/workflows/release.yml が作る）。
//
//	checksums.txt      1行目に「# MiniLauncher <版>」、続けて zip の SHA-256
//	checksums.txt.sig  checksums.txt への署名（RSA PKCS#1 v1.5、SHA-256）
//
// 版も署名に含めるので、前に出した正しい zip と署名を、新しい版に見せかけて付け直しても通らない。
// Wails の Config.PublicKey は zip のハッシュだけを確かめ、版を見ないので使わない。
package signedrelease

import (
	"context"
	"crypto"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/wailsapp/wails/v3/pkg/updater"
)

const (
	checksumsName = "checksums.txt"
	signatureName = checksumsName + ".sig"
	versionPrefix = "# MiniLauncher "

	maxFileSize = 64 << 10 // checksums.txt も署名も、ふつうは 1KB に満たない
)

// Provider は、中の取得元が見つけたリリースのうち、署名を確かめられたものだけを返す。
type Provider struct {
	updater.Provider
	key       *rsa.PublicKey
	downloads string // リリースのファイルの置き場所（…/releases/download）
	client    *http.Client
}

// New は source を包む。repository は GitHub の owner/repo、publicKey は PEM の公開鍵。
func New(source updater.Provider, repository string, publicKey []byte) (*Provider, error) {
	block, _ := pem.Decode(publicKey)
	if block == nil {
		return nil, errors.New("公開鍵が PEM ではありません")
	}
	parsed, err := x509.ParsePKIXPublicKey(block.Bytes)
	if err != nil {
		return nil, fmt.Errorf("公開鍵を読めません: %w", err)
	}
	key, ok := parsed.(*rsa.PublicKey)
	if !ok {
		return nil, fmt.Errorf("公開鍵が RSA ではありません（%T）", parsed)
	}
	return &Provider{
		Provider:  source,
		key:       key,
		downloads: "https://github.com/" + repository + "/releases/download",
		client:    &http.Client{Timeout: 30 * time.Second},
	}, nil
}

// Check は新しいリリースを探し、署名を確かめる。確かめられなければエラーを返し、zip は取りに行かない。
func (p *Provider) Check(ctx context.Context, req updater.CheckRequest) (*updater.Release, error) {
	release, err := p.Provider.Check(ctx, req)
	if err != nil || release == nil {
		return nil, err
	}
	digest, err := p.signedDigest(ctx, release)
	if err != nil {
		return nil, fmt.Errorf("リリース %s の署名を確かめられません: %w", release.Version, err)
	}
	// Wails は、取ってきた zip がこのハッシュと同じときだけ入れ替える。
	release.Verification = &updater.Verification{DigestAlgo: "sha256", Digest: digest}
	return release, nil
}

// signedDigest は、署名された checksums.txt から、release の zip の SHA-256 を読む。
func (p *Provider) signedDigest(ctx context.Context, release *updater.Release) ([]byte, error) {
	checksums, err := p.fetch(ctx, release.Version, checksumsName)
	if err != nil {
		return nil, err
	}
	signature, err := p.fetch(ctx, release.Version, signatureName)
	if err != nil {
		return nil, err
	}
	sum := sha256.Sum256(checksums)
	if err := rsa.VerifyPKCS1v15(p.key, crypto.SHA256, sum[:], signature); err != nil {
		return nil, fmt.Errorf("%s の署名が合いません: %w", checksumsName, err)
	}

	// ここから先は、署名した人が書いた中身として読める。
	first, rest, _ := strings.Cut(string(checksums), "\n")
	version, ok := strings.CutPrefix(first, versionPrefix)
	if !ok {
		return nil, fmt.Errorf("%s の1行目に版がありません", checksumsName)
	}
	if version != release.Version {
		return nil, fmt.Errorf("%s は版 %s のものです", checksumsName, version)
	}
	for line := range strings.Lines(rest) {
		fields := strings.Fields(line)
		if len(fields) != 2 || fields[1] != release.Artifact.Filename {
			continue
		}
		digest, err := hex.DecodeString(fields[0])
		if err != nil || len(digest) != sha256.Size {
			return nil, fmt.Errorf("%s の %s のハッシュが SHA-256 ではありません", checksumsName, fields[1])
		}
		return digest, nil
	}
	return nil, fmt.Errorf("%s に %s がありません", checksumsName, release.Artifact.Filename)
}

func (p *Provider) fetch(ctx context.Context, version, name string) ([]byte, error) {
	address := p.downloads + "/" + url.PathEscape("v"+version) + "/" + name
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, address, nil)
	if err != nil {
		return nil, err
	}
	res, err := p.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s を取れません（HTTP %d）", name, res.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, maxFileSize+1))
	if err != nil {
		return nil, fmt.Errorf("%s を読めません: %w", name, err)
	}
	if len(body) > maxFileSize {
		return nil, fmt.Errorf("%s が大きすぎます", name)
	}
	return body, nil
}
