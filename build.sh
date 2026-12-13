#!/bin/bash
# MiniLauncher.app をビルドする（Mac 上で実行）。
#
#   ./build.sh                                        手元用。アドホック署名で、自動アップデートはしない
#   CODESIGN_IDENTITY="MiniLauncher Dev" ./build.sh   手元用を、指定した証明書で署名する（docs/development.md 参照）
#   RELEASE=1 CODESIGN_IDENTITY="…" ./build.sh        リリース用。自動アップデートつきで、dist/ に zip と checksums.txt も作る
#
# CODESIGN_KEYCHAIN にキーチェーンのパスを入れると、そこにある証明書で署名する（CI で使う）。
#
# 手元用は識別子の末尾に .dev を付けて、名前を「MiniLauncher Dev」にする。リリース版とは別のアプリとして
# 扱われるので、手元でビルドし直しても、リリース版の「画面収録」などの許可は外れない。
#
# できあがり: build/MiniLauncher.app（リリース用は dist/ も）
set -euo pipefail
cd "$(dirname "$0")"

APP="build/MiniLauncher.app"
BIN="minilauncher"
IDENTITY="${CODESIGN_IDENTITY:--}" # "-" はアドホック署名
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

VERSION="$(sed -n 's/^const version = "\(.*\)"$/\1/p' version.go)"
if [[ -z "$VERSION" ]]; then
	echo "version.go からバージョンを読めませんでした。" >&2
	exit 1
fi

# リリース版は、自動アップデートの前後で同じ証明書の署名でないと、macOS が別のアプリとみなして許可を外す。
# アドホック署名はビルドのたびに変わるので、リリースには使わない。
if [[ -n "$RELEASE" && "$IDENTITY" == "-" ]]; then
	echo "RELEASE=1 のときは CODESIGN_IDENTITY に証明書の名前を入れてください（アドホック署名ではリリースしません）。" >&2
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

echo "ビルドしています…（$VERSION${RELEASE:+、リリース用}）"
mkdir -p "$APP/Contents/MacOS"
go build -tags production -trimpath -buildvcs=false -ldflags="$LDFLAGS" -o "$APP/Contents/MacOS/$BIN" .

PLIST="$APP/Contents/Info.plist"
cp build/Info.plist "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" -c "Set :CFBundleVersion $VERSION" "$PLIST"
if [[ -z "$RELEASE" ]]; then
	ID="$(/usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$PLIST")"
	/usr/libexec/PlistBuddy \
		-c "Set :CFBundleIdentifier $ID.dev" \
		-c "Set :CFBundleName MiniLauncher Dev" \
		-c "Set :CFBundleDisplayName MiniLauncher Dev" \
		"$PLIST"
fi

SIGN=(codesign --force --deep --sign "$IDENTITY")
if [[ -n "${CODESIGN_KEYCHAIN:-}" ]]; then
	SIGN+=(--keychain "$CODESIGN_KEYCHAIN")
fi
"${SIGN[@]}" "$APP"
codesign --verify --deep --strict "$APP"

echo "できました: $APP"

if [[ -n "$RELEASE" ]]; then
	# 名前に darwin と CPU の種類（arm64 など）を入れる。自動アップデートは、この2つで自分に合う zip を選ぶ。
	ZIP="MiniLauncher-darwin-$(go env GOARCH).zip"
	rm -rf dist
	mkdir -p dist
	# 中身は .app だけにする（自動アップデートは、zip の一番上にあるものが1つでないと入れ替えない）。
	ditto -c -k --norsrc --noextattr --noqtn --noacl --keepParent "$APP" "dist/$ZIP"
	(cd dist && shasum -a 256 "$ZIP" >checksums.txt)
	echo "リリース用: dist/$ZIP と dist/checksums.txt"
else
	echo "起動: open $APP"
fi
