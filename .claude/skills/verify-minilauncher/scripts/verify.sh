#!/bin/bash
# verify-minilauncher の補助スクリプト。SKILL.md の手順から呼ぶ。
#
#   verify.sh build              ./build.sh を通し、検証用のサーバー版を $RUN/bin に作る（毎回新しい RUN_ID）
#   verify.sh seed-history <n>  起動前に、検証用の履歴へ目印つきのテキストを n 件入れる（mlverify-seed-1…）
#   verify.sh launch             検証用インスタンスを隔離した HOME で起動し、準備ができるまで待つ
#   verify.sh doctor             このインスタンスを操作してよいかを、読み取りだけで確かめる
#   verify.sh open               agent-browser で画面を開き、ビューの一覧が読めるまで待つ
#   verify.sh ab <args...>       この実行用のセッションで agent-browser を呼ぶ
#   verify.sh reset              画面を開き直す（↵ で閉じたあと、次の操作の前に）
#   verify.sh shot <name>        画面のスクリーンショットとアクセシビリティツリーを証拠に保存する
#   verify.sh clip save|restore  ユーザーのクリップボード（テキスト）を退避・復元する
#   verify.sh history            検証用インスタンスのクリップボード履歴を1行1件で出す
#   verify.sh evidence <name>    ログ・履歴・クリップボード・設定ファイルを証拠に写す
#   verify.sh cleanup            自分が起動した PID とブラウザのセッションだけを止め、証拠以外を消す
#   verify.sh env                RUN などを表示する（eval "$(verify.sh env)" で取り込める）
#
# 実行ごとのディレクトリ: ${VERIFY_ROOT:-$TMPDIR/minilauncher-verify}/<RUN_ID>
#   bin/       検証用のバイナリ（cleanup で消す）
#   home/      検証用インスタンスの HOME。設定と履歴はここに入る（cleanup で消す）
#   evidence/  証拠（cleanup しても残る）
set -euo pipefail

REPO="$(cd "$(dirname "$0")/../../../.." && pwd -P)"
ROOT="${VERIFY_ROOT:-${TMPDIR:-/tmp}/minilauncher-verify}"
mkdir -p "$ROOT"
ROOT="$(cd "$ROOT" && pwd -P)" # /var と /private/var の食い違いをなくす
PORT_DEFAULT="${VERIFY_PORT:-47821}"

# RUN_ID を指定しなければ、最後に build したもの（$ROOT/current）を使う。
RUN_ID_GIVEN="${RUN_ID:-}"
if [[ -n "$RUN_ID_GIVEN" ]]; then
	RUN="$ROOT/$RUN_ID_GIVEN"
elif [[ -L "$ROOT/current" && -d "$ROOT/current" ]]; then
	RUN="$(cd "$ROOT/current" && pwd -P)"
	RUN_ID="$(basename "$RUN")"
else
	RUN=""
	RUN_ID=""
fi

BIN() { echo "$RUN/bin/minilauncher"; }
DATA() { echo "$RUN/home/Library/Application Support/MiniLauncher"; }
PORT() { cat "$RUN/port" 2>/dev/null || echo "$PORT_DEFAULT"; }
URL() { echo "http://127.0.0.1:$(PORT)/"; }
SESSION() { echo "mlverify-$RUN_ID"; }

need_run() {
	if [[ -z "$RUN" || ! -d "$RUN" ]]; then
		echo "実行ディレクトリがありません。先に verify.sh build を実行してください。" >&2
		exit 1
	fi
}

# our_pid は、この実行で起動したプロセスの PID を返す。PID の再利用に備えて、コマンドのパスも見る。
our_pid() {
	[[ -n "$RUN" && -f "$RUN/pid" ]] || return 1
	local pid
	pid="$(cat "$RUN/pid")"
	[[ "$(ps -p "$pid" -o command= 2>/dev/null)" == "$(BIN)"* ]] || return 1
	echo "$pid"
}

# fingerprint は、ビルドに入りうる作業ツリーの状態（HEAD・差分・追跡していないファイル）の指紋。
# スキル自身（.claude/）の変更はバイナリに入らないので除く。
fingerprint() {
	(
		cd "$REPO"
		git rev-parse HEAD
		git diff HEAD -- . ':(exclude).claude'
		git ls-files -o --exclude-standard -- . ':(exclude).claude' | sort | while IFS= read -r f; do shasum "$f"; done
	) 2>/dev/null | shasum | cut -c1-12
}

listening_pid() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null | head -1; }

ab() { agent-browser --session "$(SESSION)" "$@"; }

cmd_build() {
	RUN_ID="${RUN_ID_GIVEN:-$(date +%Y%m%d-%H%M%S)}"
	RUN="$ROOT/$RUN_ID"
	mkdir -p "$RUN/bin" "$RUN/evidence"

	# ./build.sh は build/MiniLauncher.app を作り直す。ユーザーがそれを常駐させている
	# （メインのチェックアウトで使っている）ときに上書きすると、署名が変わって許可が外れることがある。
	if pgrep -fl "$REPO/build/MiniLauncher.app/Contents/MacOS/minilauncher" >/dev/null; then
		if [[ "${SKIP_BUILD_SH:-}" != 1 ]]; then
			echo "$REPO/build/MiniLauncher.app が起動中なので、./build.sh で上書きしません。" >&2
			echo "SKIP_BUILD_SH=1 を付けると、./build.sh を飛ばして検証用ビルドだけを作ります。" >&2
			exit 1
		fi
	fi
	if [[ "${SKIP_BUILD_SH:-}" == 1 ]]; then
		echo "== ./build.sh は飛ばしました（SKIP_BUILD_SH=1）。出荷用のビルドは確かめていません。"
		echo skipped >"$RUN/build-sh"
		echo "== 画面（frontend/）のビルド"
		(cd "$REPO/frontend" && { [[ -d node_modules ]] || npm ci --no-audit --no-fund; } && npm run build) >/dev/null
	else
		echo "== ./build.sh（出荷用のビルドが通ることの確認。build/MiniLauncher.app ができる）"
		(cd "$REPO" && ./build.sh)
		echo ok >"$RUN/build-sh"
	fi

	echo "== 検証用ビルド（同じコードを -tags production,server で。画面を HTTP で配る）"
	(
		cd "$REPO"
		export CGO_ENABLED=1 MACOSX_DEPLOYMENT_TARGET=12.0
		export CGO_CFLAGS="-mmacosx-version-min=12.0" CGO_LDFLAGS="-mmacosx-version-min=12.0"
		go build -tags production,server -trimpath -buildvcs=false -o "$(BIN)" . 2>&1 | grep -v '^ld: warning' || true
	)
	[[ -x "$(BIN)" ]] || { echo "検証用ビルドに失敗しました。" >&2; exit 1; }

	(cd "$REPO" && git rev-parse --short HEAD) >"$RUN/revision" 2>/dev/null || echo unknown >"$RUN/revision"
	fingerprint >"$RUN/fingerprint"
	ln -sfn "$RUN_ID" "$ROOT/current"
	echo "RUN_ID=$RUN_ID"
	echo "RUN=$RUN"
}

cmd_seed_history() {
	need_run
	local n="${1:?件数を指定}"
	if our_pid >/dev/null; then
		echo "起動中は入れられません（履歴は起動時に読む）。cleanup して build し直すか、launch の前に実行してください。" >&2
		exit 1
	fi
	mkdir -p "$(DATA)/clipboard"
	python3 - "$(DATA)/clipboard/history.json" "$n" <<'PY'
import datetime, hashlib, json, os, sys
path, n = sys.argv[1], int(sys.argv[2])
now = datetime.datetime.now(datetime.timezone.utc)
entries = []
for i in range(1, n + 1):  # history.json は新しい順。先頭が mlverify-seed-1（いちばん新しい）
    text = f"mlverify-seed-{i}"
    h = hashlib.sha256(b"text\0" + text.encode()).hexdigest()[:32]  # plugins/clipboard/store.go の hashOf と同じ
    entries.append({"id": f"seed{i:04d}", "kind": "text", "text": text, "bytes": len(text), "hash": h,
                    "app": "verify-seed", "time": (now - datetime.timedelta(minutes=i)).isoformat()})
with open(path, "w") as f:
    json.dump(entries, f, ensure_ascii=False, indent=1)
os.chmod(path, 0o600)
PY
	echo "$(DATA)/clipboard/history.json に $n 件入れました（新しい順に mlverify-seed-1 〜 mlverify-seed-$n）"
}

cmd_launch() {
	need_run
	[[ -x "$(BIN)" ]] || { echo "バイナリがありません（verify.sh build）。" >&2; exit 1; }
	local pid
	if pid="$(our_pid)"; then
		echo "すでに起動しています: PID $pid  $(URL)"
		return 0
	fi
	local port="$PORT_DEFAULT"
	if [[ -n "$(listening_pid "$port")" ]]; then
		echo "ポート $port は使われています（PID $(listening_pid "$port")）。VERIFY_PORT=<空きポート> を付けて launch し直してください。" >&2
		exit 1
	fi
	echo "$port" >"$RUN/port"
	mkdir -p "$(DATA)"
	(
		export HOME="$RUN/home" WAILS_SERVER_HOST=127.0.0.1 WAILS_SERVER_PORT="$port"
		nohup "$(BIN)" >"$RUN/app.log" 2>&1 </dev/null &
		echo $! >"$RUN/pid"
	)
	# 準備完了 = 自分の PID がポートを持ち、画面（index.html）が返ってくること。
	for _ in $(seq 1 50); do
		if ! our_pid >/dev/null; then
			echo "起動直後に終了しました。$RUN/app.log:" >&2
			cat "$RUN/app.log" >&2
			exit 1
		fi
		if [[ "$(listening_pid "$port")" == "$(cat "$RUN/pid")" ]] &&
			curl -fsS "$(URL)" 2>/dev/null | grep -q '<title>MiniLauncher</title>'; then
			echo "起動しました: PID $(cat "$RUN/pid")  $(URL)  （ログ: $RUN/app.log）"
			return 0
		fi
		sleep 0.2
	done
	echo "10 秒待っても準備ができませんでした。$RUN/app.log:" >&2
	cat "$RUN/app.log" >&2
	exit 1
}

cmd_doctor() {
	local ok=1 pid
	echo "RUN_ID:    ${RUN_ID:-（なし）}"
	echo "RUN:       ${RUN:-（なし）}"
	if [[ -z "$RUN" || ! -d "$RUN" ]]; then
		echo "NG  実行ディレクトリがない（verify.sh build を実行する）"
		exit 1
	fi
	echo "revision:  $(cat "$RUN/revision" 2>/dev/null)（./build.sh: $(cat "$RUN/build-sh" 2>/dev/null)）"
	if [[ "$(cat "$RUN/fingerprint" 2>/dev/null)" == "$(fingerprint)" ]]; then
		echo "OK  ビルドしたあとにコードは変わっていない（HEAD・差分・追跡していないファイル。.claude/ は除く）"
	else
		echo "NG  ビルドしたあとにコードが変わった（cleanup して build し直す）"; ok=0
	fi
	if pid="$(our_pid)"; then
		echo "OK  検証用インスタンスが動いている: PID $pid"
		local home
		home="$(ps eww -p "$pid" -o command= | tr ' ' '\n' | sed -n 's/^HOME=//p' | head -1)"
		if [[ "$home" == "$RUN/home" ]]; then
			echo "OK  HOME が隔離されている: $home"
		else
			echo "NG  HOME が $RUN/home ではない: '$home'"; ok=0
		fi
		local port listen
		port="$(PORT)"
		listen="$(lsof -nP -a -p "$pid" -iTCP -sTCP:LISTEN 2>/dev/null | awk 'NR>1{print $9}' | head -1)"
		if [[ "$listen" == "127.0.0.1:$port" ]]; then
			echo "OK  127.0.0.1:$port をこの PID が持っている（外には開いていない）"
		else
			echo "NG  ポートの状態がおかしい: '$listen'（期待: 127.0.0.1:$port）"; ok=0
		fi
		if curl -fsS "$(URL)" 2>/dev/null | grep -q '<title>MiniLauncher</title>'; then
			echo "OK  $(URL) が MiniLauncher の画面を返す"
		else
			echo "NG  $(URL) が画面を返さない"; ok=0
		fi
	else
		echo "NG  検証用インスタンスが動いていない（verify.sh launch）"; ok=0
	fi
	if grep -qiE "panic|fatal|goroutine [0-9]+ \[" "$RUN/app.log" 2>/dev/null; then
		echo "NG  ログに異常終了の跡がある: $RUN/app.log"; ok=0
	fi
	local others
	others="$(pgrep -fl 'Contents/MacOS/minilauncher' || true)"
	if [[ -n "$others" ]]; then
		echo "--  ほかの MiniLauncher（ユーザーのもの。触らない。クリップボードはこちらも記録する）:"
		echo "$others" | sed 's/^/      /'
	fi
	if [[ $ok == 1 ]]; then
		echo "=> 操作してよい"
	else
		echo "=> 操作しない（上の NG を直す）"
		exit 1
	fi
}

cmd_open() {
	need_run
	our_pid >/dev/null || { echo "検証用インスタンスが動いていません（verify.sh launch）。" >&2; exit 1; }
	ab open "$(URL)"
	ab set viewport 720 440 # 実際のウィンドウと同じ大きさ（config.go の windowWidth / windowHeight）
	# ビューの一覧は Go 側の Views を呼んで作る。ボタンが出れば、呼び出しの経路が生きている。
	ab wait '#modes button'
	ab wait 300
	echo "開きました: $(URL)（セッション $(SESSION)）"
}

cmd_reset() {
	need_run
	ab open "$(URL)" >/dev/null
	ab wait '#modes button' >/dev/null
	ab wait 300 >/dev/null
	echo "開き直しました"
}

cmd_shot() {
	need_run
	local name="${1:?名前を指定}"
	mkdir -p "$RUN/evidence"
	ab screenshot "$RUN/evidence/$name.png" >/dev/null
	ab snapshot >"$RUN/evidence/$name.aria.txt"
	echo "$RUN/evidence/$name.png"
	echo "$RUN/evidence/$name.aria.txt"
}

clipboard_is_ours() {
	python3 - "$(pbpaste)" "$(DATA)/clipboard/history.json" <<'PY'
import json, sys
now, path = sys.argv[1], sys.argv[2]
if now.startswith("mlverify-"):
    sys.exit(0)
try:
    entries = json.load(open(path))
except (OSError, ValueError):
    entries = []
sys.exit(0 if any(e.get("app") == "MiniLauncher" and e.get("text") == now for e in entries) else 1)
PY
}

cmd_clip() {
	need_run
	case "${1:-}" in
	save)
		pbpaste >"$RUN/user-clipboard.txt"
		echo "ユーザーのクリップボードを退避しました（$(wc -c <"$RUN/user-clipboard.txt" | tr -d ' ') バイト。テキスト以外は退避できない）"
		;;
	restore)
		if [[ ! -f "$RUN/user-clipboard.txt" ]]; then
			echo "退避したものはありません"
		elif pbpaste | cmp -s - "$RUN/user-clipboard.txt"; then
			rm -f "$RUN/user-clipboard.txt"
			echo "クリップボードは退避したときのままです"
		elif clipboard_is_ours; then
			pbcopy <"$RUN/user-clipboard.txt" && rm -f "$RUN/user-clipboard.txt"
			echo "ユーザーのクリップボードを戻しました"
		else
			rm -f "$RUN/user-clipboard.txt"
			echo "検証の間にほかのアプリでコピーされたものが入っているので、クリップボードは戻しません" >&2
		fi
		;;
	*) echo "使い方: verify.sh clip save|restore" >&2; exit 2 ;;
	esac
}

cmd_history() {
	need_run
	local f
	f="$(DATA)/clipboard/history.json"
	[[ -f "$f" ]] || { echo "（履歴ファイルなし）"; return 0; }
	python3 -c 'import json,sys
for e in json.load(open(sys.argv[1])):
    print(json.dumps({k:e.get(k) for k in ("kind","text","app","time") if k in e},ensure_ascii=False))' "$f"
}

cmd_evidence() {
	need_run
	local name="${1:?名前を指定}" dir="$RUN/evidence"
	mkdir -p "$dir"
	cp "$RUN/app.log" "$dir/$name.app.log" 2>/dev/null || true
	cmd_history >"$dir/$name.history.txt"
	pbpaste >"$dir/$name.clipboard.txt"
	cp "$(DATA)/settings.json" "$dir/$name.settings.json" 2>/dev/null || true
	cp "$(DATA)/usage.json" "$dir/$name.usage.json" 2>/dev/null || true
	echo "$dir:"
	ls -1 "$dir" | sed 's/^/  /'
}

cmd_cleanup() {
	need_run
	ab close >/dev/null 2>&1 || true
	local pid=""
	if pid="$(our_pid)"; then
		kill "$pid"
		for _ in $(seq 1 25); do our_pid >/dev/null || break; sleep 0.2; done
		if our_pid >/dev/null; then kill -9 "$pid"; fi
		echo "止めました: PID $pid"
	else
		echo "止めるプロセスはありません（記録した PID は動いていない）"
	fi
	if our_pid >/dev/null; then
		echo "PID $pid がまだ動いているので、作業物は消しません。" >&2
		exit 1
	fi
	if [[ -f "$RUN/user-clipboard.txt" ]]; then cmd_clip restore; fi
	if [[ -f "$RUN/app.log" ]]; then cp "$RUN/app.log" "$RUN/evidence/app.log"; fi
	rm -rf "$RUN/home" "$RUN/bin" "$RUN/pid"
	echo "証拠は残しています: $RUN/evidence"
	ls -1 "$RUN/evidence" | sed 's/^/  /'
}

cmd_env() {
	local url="" session=""
	if [[ -n "$RUN" ]]; then url="$(URL)"; session="$(SESSION)"; fi
	echo "export RUN_ID='$RUN_ID' RUN='$RUN' VERIFY_URL='$url' VERIFY_SESSION='$session'"
}

case "${1:-}" in
build) cmd_build ;;
seed-history) shift; cmd_seed_history "$@" ;;
launch) cmd_launch ;;
doctor) cmd_doctor ;;
open) cmd_open ;;
ab) shift; need_run; ab "$@" ;;
reset) cmd_reset ;;
shot) shift; cmd_shot "$@" ;;
clip) shift; cmd_clip "$@" ;;
history) cmd_history ;;
evidence) shift; cmd_evidence "$@" ;;
cleanup) cmd_cleanup ;;
env) cmd_env ;;
*) sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
