#!/bin/bash
# MiniLauncher.app をビルドする（Mac 上で実行）。
#
#   ./build.sh                                      アドホック署名でビルド
#   CODESIGN_IDENTITY="MiniLauncher Dev" ./build.sh   指定した証明書で署名（README 参照）
#
# できあがり: build/MiniLauncher.app
set -euo pipefail
cd "$(dirname "$0")"

APP="build/MiniLauncher.app"
BIN="minilauncher"
IDENTITY="${CODESIGN_IDENTITY:--}" # "-" はアドホック署名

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

echo "画面（frontend/）をビルドしています…"
(cd frontend && npm ci --no-audit --no-fund && npm run build)

echo "ビルドしています…"
mkdir -p "$APP/Contents/MacOS"
go build -tags production -trimpath -buildvcs=false -ldflags="-s -w" -o "$APP/Contents/MacOS/$BIN" .
cp build/Info.plist "$APP/Contents/Info.plist"

codesign --force --deep --sign "$IDENTITY" "$APP"

echo "できました: $APP"
echo "起動: open $APP"
