# Changelog

## [v2026.1222.0](https://github.com/togana/mini-launcher/compare/v2026.1219.0...v2026.1222.0) - 2026-12-22

- test: 注釈画面の oracle に、修飾キーつきのキーは何もせず、効くキーはふつうの働きを止める法則を足す by @togana in https://github.com/togana/mini-launcher/pull/35
- test: 注釈画面の oracle に、画像を受け取れていない画面では esc と「閉じる」だけが効く法則を足す by @togana in https://github.com/togana/mini-launcher/pull/37
- test: 注釈画面の oracle に、選んだ図形を消す履歴とテキストを動かす履歴を足す by @togana in https://github.com/togana/mini-launcher/pull/38
- ci: bump jdx/mise-action from 5.6.0 to 5.6.2 in the actions group by @dependabot[bot] in https://github.com/togana/mini-launcher/pull/39
- test: 注釈画面の oracle に、キャンバスの印の法則を足す by @togana in https://github.com/togana/mini-launcher/pull/41
- ci: @tanstack/oracles が fast-check 4 しか受け付けないので、Dependabot で fast-check のメジャー更新を上げない by @togana in https://github.com/togana/mini-launcher/pull/42

## [v2026.1219.0](https://github.com/togana/mini-launcher/compare/v2026.1218.0...v2026.1219.0) - 2026-12-19

- fix: main の先頭が公開済みのリリースなら tagpr を動かさない by @togana in https://github.com/togana/mini-launcher/pull/33

## [v2026.1218.0](https://github.com/togana/mini-launcher/compare/v2026.1217.0...v2026.1218.0) - 2026-12-18

- fix: oracles:gaps で create-editor.ts と editor.tsx の両方を調べる by @togana in https://github.com/togana/mini-launcher/pull/27
- fix: 更新の窓のボタンが、アプリが非アクティブなときも1回のクリックで効くようにする by @togana in https://github.com/togana/mini-launcher/pull/31
- feat: アップデートの自動確認を、6時間おきから起動時だけにする by @togana in https://github.com/togana/mini-launcher/pull/32
- feat: 計算に UNIX 時刻の変換を足し、単位・日付・進数の仕様書を消す by @togana in https://github.com/togana/mini-launcher/pull/29
- feat: システムコマンドに画面のロックとスリープを足し、システムコマンドの仕様書を消す by @togana in https://github.com/togana/mini-launcher/pull/30

## [v2026.1217.0](https://github.com/togana/mini-launcher/compare/v2026.1213.0...v2026.1217.0) - 2026-12-17

- fix: アップデート画面の青いボタンがホバーで白くなり文字が読めなくなるのを直す by @togana in https://github.com/togana/mini-launcher/pull/12
- ci: bump actions/cache from 5.1.0 to 6.1.0 in the actions group by @dependabot[bot] in https://github.com/togana/mini-launcher/pull/15
- deps: Bump the "app" group with 1 update across multiple ecosystems by @dependabot[bot] in https://github.com/togana/mini-launcher/pull/16
- fix: 注釈の図形を動かして元の場所で離すと、取り消しが1段積まれる不具合を直し、取り消しの oracle を足す by @togana in https://github.com/togana/mini-launcher/pull/14
- test: 取り消しの oracle に、次の画像が届いたときと、文字を打っている途中の取り消し・やり直しを足す by @togana in https://github.com/togana/mini-launcher/pull/17
- test: 注釈画面の oracle に、操作の結果の法則を足す by @togana in https://github.com/togana/mini-launcher/pull/18
- fix: マウスを動かさずに図形が消えると、帯の案内とカーソルがもうない図形を示し続ける不具合を直す by @togana in https://github.com/togana/mini-launcher/pull/19
- fix: 動かしている途中の esc のあと、帯の案内がもうない図形を示す不具合を直し、閉じ方とコピーの法則を足す by @togana in https://github.com/togana/mini-launcher/pull/20
- test: 注釈画面の oracle に、帯で選ばれている道具・色・太さの法則を足す by @togana in https://github.com/togana/mini-launcher/pull/21
- test: 注釈画面の oracle に、帯の案内がいまできることを言う法則を足す by @togana in https://github.com/togana/mini-launcher/pull/22
- test: 注釈画面の oracle に、打っている途中の入力欄が確定する文字と同じ場所・大きさ・色に出る法則を足す by @togana in https://github.com/togana/mini-launcher/pull/23
- test: 注釈画面の oracle に、ドラッグの途中の見た目がそこで離したときと同じになる法則を足す by @togana in https://github.com/togana/mini-launcher/pull/24
- test: 注釈画面の oracle に、コピーの失敗と描き終えた知らせの法則を足す by @togana in https://github.com/togana/mini-launcher/pull/25
- test: 注釈画面の oracle に、閉じたあとは何も効かず、次の画像はまっさらに開く法則を足す by @togana in https://github.com/togana/mini-launcher/pull/26

## [v2026.1213.0](https://github.com/togana/mini-launcher/compare/v0.1.3...v2026.1213.0) - 2026-12-13

- test: ↵ やクリックで実行するテストは隠すまで待ち、遅れた Hide が次のテストに紛れないようにする by @togana in https://github.com/togana/mini-launcher/pull/5
- ci: check で Go のモジュールとビルド結果をキャッシュし、コンパイルの時間を縮める by @togana in https://github.com/togana/mini-launcher/pull/6
- docs: README を使う人向けに短くし、使い方の詳細と開発の話を docs に分ける by @togana in https://github.com/togana/mini-launcher/pull/8
- perf: スクリーンショットの注釈の窓を撮るときに作り、閉じたら捨てる by @togana in https://github.com/togana/mini-launcher/pull/9
- ci: リリースのバージョンを日付（年.月日.その日の何本目）に切り替える by @togana in https://github.com/togana/mini-launcher/pull/10

## [v0.1.3](https://github.com/togana/mini-launcher/compare/v0.1.2...v0.1.3) - 2026-12-13

- ci: tagpr を GitHub App のトークンで動かし、リリース PR でも check が動くようにする by @togana in https://github.com/togana/mini-launcher/pull/4

## [v0.1.2](https://github.com/togana/mini-launcher/compare/v0.1.1...v0.1.2) - 2026-12-12

## [v0.1.1](https://github.com/togana/mini-launcher/compare/v0.1.0...v0.1.1) - 2026-12-12

## [v0.1.0](https://github.com/togana/mini-launcher/commits/v0.1.0) - 2026-12-12
