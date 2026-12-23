#!/bin/bash
# MiniLauncher.app をビルドする（Mac 上で実行）。
#
#   ./build.sh                                        手元用。アドホック署名で、自動アップデートはしない
#   CODESIGN_IDENTITY="MiniLauncher Dev" ./build.sh   手元用を、指定した証明書で署名する（docs/development.md 参照）
#   RELEASE=1 CODESIGN_IDENTITY="…" ./build.sh        リリース用。自動アップデートつきで、dist/ に zip と checksums.txt も作る
#
# CODESIGN_KEYCHAIN にキーチェーンのパスを入れると、そこにある証明書で署名する（CI で使う）。
# BUILD_ONLY=1 を付けると、バイナリ（build/minilauncher）だけを作って終わる。.app にして署名するのは
# package.sh で、CI のリリースでは別のジョブが動かす（npm などのコードを署名鍵のそばで動かさないため）。
#
# 手元用は識別子の末尾に .dev を付けて、名前を「MiniLauncher Dev」にする。リリース版とは別のアプリとして
# 扱われるので、手元でビルドし直しても、リリース版の「画面収録」などの許可は外れない。
#
# できあがり: build/MiniLauncher.app（リリース用は dist/ も）
set -euo pipefail
cd "$(dirname "$0")"

RELEASE="${RELEASE:-}"
UPDATE_REPOSITORY="${UPDATE_REPOSITORY:-togana/mini-launcher}"

if [[ "$(uname -s)" != "Darwin" ]]; then
	echo "このスクリプトは macOS 上で実行してください。" >&2
	exit 1
fi
if ! command -v go >/dev/null; then
	echo "Go が見つかりません。https://go.dev/dl/ から入れてください。" >&2
	exit 1
fi
if ! command -v npm >/dev/null || ! node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' 2>/dev/null; then
	echo "Node.js 22 以降が必要です（画面のビルドに使います）。mise install で mise.toml のバージョンが入ります。" >&2
	exit 1
fi
if ! xcode-select -p >/dev/null 2>&1; then
	echo "Xcode Command Line Tools が必要です。先に xcode-select --install を実行してください。" >&2
	exit 1
fi

# 初回だけ: 依存モジュール（Wails）を取得して go.sum を作る。
if [[ ! -f go.sum ]]; then
	echo "依存モジュールを取得しています…"
	go mod tidy
fi

# Wails 公式のビルド設定と同じ（macOS 12 以降向け、リリース用タグ）。
export CGO_ENABLED=1
export MACOSX_DEPLOYMENT_TARGET=12.0
export CGO_CFLAGS="-mmacosx-version-min=12.0"
export CGO_LDFLAGS="-mmacosx-version-min=12.0"

LDFLAGS="-s -w"
if [[ -n "$RELEASE" ]]; then
	LDFLAGS+=" -X main.updateRepository=$UPDATE_REPOSITORY"
fi

echo "画面（frontend/）をビルドしています…"
(cd frontend && npm ci --no-audit --no-fund && npm run build)

echo "ビルドしています…${RELEASE:+（リリース用）}"
go build -tags production -trimpath -buildvcs=false -ldflags="$LDFLAGS" -o build/minilauncher .

if [[ -n "${BUILD_ONLY:-}" ]]; then
	echo "できました: build/minilauncher"
	exit 0
fi
./package.sh
