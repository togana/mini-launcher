#!/bin/bash
# build.sh がビルドした build/minilauncher を MiniLauncher.app に入れて署名する（Mac 上で実行）。
# 手元では build.sh が続けて呼ぶ。CI のリリースでは、署名鍵を持つジョブがこれだけを動かす
# （.github/workflows/release.yml）。署名鍵のそばで動くので、Go・npm・mise など外から取ってくるものを
# ここで使わないこと。バイナリも動かさない。
#
# 環境変数（RELEASE、CODESIGN_IDENTITY、CODESIGN_KEYCHAIN）は build.sh と同じ。
#
# できあがり: build/MiniLauncher.app（リリース用は dist/ に zip と checksums.txt も）
set -euo pipefail
cd "$(dirname "$0")"

APP="build/MiniLauncher.app"
BIN="minilauncher"
IDENTITY="${CODESIGN_IDENTITY:--}" # "-" はアドホック署名
RELEASE="${RELEASE:-}"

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

if [[ ! -f "build/$BIN" || -L "build/$BIN" ]]; then
	echo "build/$BIN がありません。先に ./build.sh でビルドしてください。" >&2
	exit 1
fi

# 前のビルドの残りに署名しないよう、.app は毎回作り直す。
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS"
mv "build/$BIN" "$APP/Contents/MacOS/$BIN"
chmod 755 "$APP/Contents/MacOS/$BIN" # CI の artifact は実行の許可を落とす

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

echo "できました: ${APP}（${VERSION}）"

if [[ -n "$RELEASE" ]]; then
	# 名前に darwin と CPU の種類（Go での呼び方）を入れる。自動アップデートは、この2つで自分に合う zip を選ぶ。
	ARCH="$(lipo -archs "$APP/Contents/MacOS/$BIN")"
	case "$ARCH" in
	arm64) ;;
	x86_64) ARCH="amd64" ;;
	*)
		echo "CPU の種類「${ARCH}」のリリースは作れません。" >&2
		exit 1
		;;
	esac
	ZIP="MiniLauncher-darwin-$ARCH.zip"
	rm -rf dist
	mkdir -p dist
	# 中身は .app だけにする（自動アップデートは、zip の一番上にあるものが1つでないと入れ替えない）。
	ditto -c -k --norsrc --noextattr --noqtn --noacl --keepParent "$APP" "dist/$ZIP"
	# 1行目に版を入れる。CI がこのファイルに署名し、アプリは署名・版・ハッシュを確かめてから入れ替える
	# （internal/signedrelease）。版がないと、前の版の zip と署名を新しい版に見せかけられる。
	# 「#」で始まる行は、署名を見ない古い版のアプリと shasum -c では読み飛ばされる。
	(cd dist && { echo "# MiniLauncher $VERSION" && shasum -a 256 "$ZIP"; } >checksums.txt)
	echo "リリース用: dist/$ZIP と dist/checksums.txt"
else
	echo "起動: open $APP"
fi
