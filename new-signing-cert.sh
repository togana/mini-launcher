#!/bin/bash
# リリース版の署名に使う証明書を作り直す（docs/development.md の「署名」を参照）。
#
#   ./new-signing-cert.sh [控えの .p12 の置き場所]
#
# 証明書が変わると、使っている人の許可（ペースト・画面収録）が1回外れる。
# 前の公開鍵で更新を確かめるアプリは、新しい鍵のリリースを受け付けない。
set -euo pipefail
cd "$(dirname "$0")"

backup="${1:-$HOME/Downloads/MiniLauncher-signing.p12}"
# release.yml の SIGNING_IDENTITY と同じ名前にする。
name="MiniLauncher Release"

if [[ -e "$backup" ]]; then
	echo "${backup} がもうあります。前の証明書の控えかもしれないので、上書きしません。" >&2
	exit 1
fi
if ! gh api 'repos/{owner}/{repo}/environments/release' >/dev/null; then
	echo "GitHub に environment の release がありません。先に作ってください。" >&2
	exit 1
fi

read -r -s -p "証明書のパスワード（控えておくもの）: " P12_PASSWORD
echo
read -r -s -p "もう一度: " again
echo
if [[ -z "$P12_PASSWORD" || "$P12_PASSWORD" != "$again" ]]; then
	echo "パスワードが空か、2回の入力が違います。" >&2
	exit 1
fi
export P12_PASSWORD

umask 077
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

cat >"$work/cert.cnf" <<CNF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = ${name}
[ext]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
CNF

# macOS の security が読める形で書き出すため、Homebrew などの openssl ではなく、macOS のものを使う。
openssl=/usr/bin/openssl
"$openssl" req -x509 -newkey rsa:3072 -nodes -days 7300 -config "$work/cert.cnf" \
	-keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
"$openssl" pkcs12 -export -inkey "$work/key.pem" -in "$work/cert.pem" -name "$name" \
	-passout env:P12_PASSWORD -out "$work/signing.p12"
"$openssl" x509 -in "$work/cert.pem" -noout -pubkey >"$work/update-key.pem"

# secrets に入れる前に、release.yml と同じ取り出し方で署名し、公開鍵と合うことを確かめる。
echo test >"$work/message"
"$openssl" pkcs12 -in "$work/signing.p12" -passin env:P12_PASSWORD -nocerts -nodes 2>/dev/null |
	"$openssl" dgst -sha256 -sign /dev/stdin -out "$work/message.sig" "$work/message"
"$openssl" dgst -sha256 -verify "$work/update-key.pem" -signature "$work/message.sig" "$work/message" >/dev/null

# 控えを先に置く。secrets の値はあとから読み出せないので、途中で失敗しても鍵を失わないように。
cp "$work/signing.p12" "$backup"
base64 -i "$work/signing.p12" | gh secret set MACOS_SIGNING_P12 --env release
printf '%s' "$P12_PASSWORD" | gh secret set MACOS_SIGNING_P12_PASSWORD --env release
cat "$work/update-key.pem" >assets/update-key.pem

echo
echo "できました。残りの作業:"
echo "  1. ${backup} とパスワードをパスワードマネージャーに入れ、ファイルを消す"
echo "  2. assets/update-key.pem の変更を PR で main に入れる"
