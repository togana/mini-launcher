#!/bin/bash
set -euo pipefail
usage() {
	echo "usage: parity.sh record <out-dir>" >&2
	echo "       parity.sh compare <before-dir> <after-dir>" >&2
	exit 2
}

compare() {
	local before=${1:?} after=${2:?} bad=0 n=0 f
	diff -r -x '*.png' "$before" "$after" || bad=1
	for f in "$before"/*.png; do
		n=$((n + 1))
		cmp -s "$f" "$after/$(basename "$f")" || { echo "screenshot differs: $(basename "$f")"; bad=1; }
	done
	if [[ $bad == 0 ]]; then
		echo "一致: $(find "$before" -type f ! -name '*.png' | wc -l | tr -d ' ') 件のテキストと $n 枚のスクリーンショット"
	else
		echo "差があります" >&2
		exit 1
	fi
}

case ${1:-} in
compare) shift; compare "$@"; exit ;;
record) mkdir -p "${2:?}" && OUT=$(cd "$2" && pwd) ;;
*) usage ;;
esac
cd "$(git rev-parse --show-toplevel)"
V=.claude/skills/verify-minilauncher/scripts/verify.sh
step=0

norm() {
	sed -E -e 's/ \[ref=[^]]*\]//g' -e 's/, ref=e[0-9]+//g' -e 's/[0-9]+ ?(秒|分|時間|日)前/N\1前/g' -e 's/"time": "[^"]*"/"time": "T"/g'
}
snap() {
	step=$((step + 1))
	local name
	name=$(printf '%02d-%s' "$step" "$1")
	$V ab snapshot | norm >"$OUT/$name.aria.txt"
	$V ab get text '#hints' 2>/dev/null | norm >"$OUT/$name.hints.txt" || true
	$V ab screenshot "$OUT/$name.png" >/dev/null
}
record() {
	step=$((step + 1))
	local name
	name=$(printf '%02d-%s' "$step" "$1")
	{
		[[ $1 == initial ]] || echo "clipboard: $(pbpaste)"
		echo "history-count: $($V history | wc -l | tr -d ' ')"
		echo "history-head: $($V history | head -3 | norm)"
		local s="$RUN/home/Library/Application Support/MiniLauncher/settings.json"
		[[ -f $s ]] && echo "settings: $(tr -d ' \n' <"$s")" || echo "settings: (none)"
	} >"$OUT/$name.state.txt"
}
key() { $V ab press "$1" >/dev/null; $V ab wait 600 >/dev/null; }
# 設定の行は機能が増えると並びが変わる。矢印の回数がずれたまま進むと別の行を書き換えてしまうので、
# 値を変える前に、選んでいる行を確かめる。
expect_row() {
	local selected
	selected=$($V ab get text '#settings-list [aria-selected="true"]' 2>/dev/null || true)
	if [[ $selected != *"$1"* ]]; then
		echo "設定画面で「$1」の行を選んでいるはずが、「$selected」でした。parity.sh の矢印の回数を、いまの行の並びに合わせてください。" >&2
		exit 4
	fi
}

# 「消して変更」の確認が出ているか。出ていないときの esc は画面を閉じ、↵ は別の行の操作になるので、押す前に確かめる。
pending() { [[ $($V ab get text '#hints' 2>/dev/null || true) == *消して変更* ]]; }
expect_pending() {
	pending && return
	echo "設定画面で「消して変更」の確認が出ているはずが、出ていません。parity.sh の手順を、いまの件数の選択肢と履歴の件数に合わせてください。" >&2
	exit 4
}

# $ROOT/current は全セッションで共有で、ほかのセッションの build で向き先が変わる。
# そのままだと途中から相手の実行を操作してしまうので、build が出した RUN_ID をすぐ固定する。
built=$(SKIP_BUILD_SH=${SKIP_BUILD_SH:-} $V build | tee /dev/stderr)
RUN_ID=$(sed -n 's/^RUN_ID=//p' <<<"$built" | tail -1)
[[ -n $RUN_ID ]] || { echo "build が RUN_ID を出しませんでした" >&2; exit 1; }
export RUN_ID
$V seed-history 60
$V launch
$V doctor | tail -1 | grep -q '操作してよい'
$V open
eval "$($V env)"
$V clip save
trap '$V cleanup >/dev/null' EXIT

$V ab set media dark >/dev/null
record initial

$V ab focus '#query' >/dev/null
$V ab keyboard type '1,200 * 1.1' >/dev/null
$V ab wait 800 >/dev/null
snap launcher-calc
key Enter
sleep 1
record launcher-calc-enter

$V reset >/dev/null
$V ab fill '#query' '1/0' >/dev/null
$V ab wait 800 >/dev/null
snap launcher-div0

$V reset >/dev/null
$V ab fill '#query' 'base64' >/dev/null
$V ab wait 800 >/dev/null
snap launcher-convert

$V reset >/dev/null
key Tab
snap history-tab
key ArrowDown
snap history-down
$V ab fill '#query' 'mlverify-seed-5' >/dev/null
$V ab wait 800 >/dev/null
snap history-filter
key Enter
sleep 1
record history-restore

$V reset >/dev/null
key Tab
key Control+x
snap history-delete
record history-delete

$V reset >/dev/null
$V ab click '#modes button[data-mode="clipboard"]' >/dev/null
$V ab wait 600 >/dev/null
snap history-button

$V reset >/dev/null
key Meta+Comma
snap settings-open
key ArrowDown
key ArrowDown
key ArrowDown
expect_row '履歴に残す件数'
key ArrowLeft
snap settings-count-step
record settings-count-step
key Backspace
record settings-reset
# 履歴（60 件）が消える件数まで減らし、確認を出す。既定の件数は変わることがあるので、回数は決め打ちしない。
for _ in 1 2 3 4 5 6; do
	pending && break
	key ArrowLeft
done
expect_pending
snap settings-confirm
record settings-confirm
key Escape
snap settings-cancel
record settings-cancel
key ArrowLeft
expect_pending
key Enter
snap settings-applied
record settings-applied
key ArrowDown
expect_row '履歴を残す期間'
key ArrowLeft
snap settings-days
record settings-days
key ArrowUp
key ArrowUp
key ArrowUp
key ArrowUp
expect_row 'ランチャーを開く'
key Enter
snap settings-shortcut-wait
key F17
snap settings-shortcut-f17
key Escape
key Meta+Comma
snap settings-back

$V reset >/dev/null
$V ab click '#settings-button' >/dev/null
$V ab wait 600 >/dev/null
snap settings-button
key Tab
snap settings-tab

foreign=$(grep -h -v -e '"app": "MiniLauncher"' -e '"app": "verify-seed"' "$OUT"/*.state.txt | grep '"app"' | sort -u || true)
if [[ -n $foreign ]]; then
	echo "記録中にほかのアプリでコピーされ、検証用の履歴に混ざりました。コピーせずに record をやり直してください:" >&2
	echo "$foreign" >&2
	exit 3
fi
echo "parity journey done: $OUT"
