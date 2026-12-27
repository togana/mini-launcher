# Changelog

## [v2026.1227.0](https://github.com/togana/mini-launcher/compare/v2026.1226.0...v2026.1227.0) - 2026-12-27

- fix: 注釈の文字を引いて動かすあいだ、1コマごとに幅を測り直さないようにする by @togana in https://github.com/togana/mini-launcher/pull/82
- fix: プレビューの「3分前」を、行と同じに一覧の結果が届いた時刻から数える by @togana in https://github.com/togana/mini-launcher/pull/84

## [v2026.1226.0](https://github.com/togana/mini-launcher/compare/v2026.1223.1...v2026.1226.0) - 2026-12-26

- fix: 更新の窓で、リリースノートの HTML コメントだけの行を出さない by @togana in https://github.com/togana/mini-launcher/pull/73
- fix: 設定画面を閉じたら、まだ Go に送っていない変更を送らないようにする by @togana in https://github.com/togana/mini-launcher/pull/75
- fix: 設定画面で、変更に失敗した理由をすぐに消さず、開いてすぐに増えた履歴も件数に入れる by @togana in https://github.com/togana/mini-launcher/pull/76
- fix: ランチャーで、実行に失敗しても選んでいた行を失わず、履歴が変わっても読んでいたプレビューの位置を残す by @togana in https://github.com/togana/mini-launcher/pull/77
- fix: 注釈の画面で、引いている途中のコピーが見えているものと違う画像を送らず、マウスの下に来た図形の案内をすぐに出し、送っている間は注釈を変えられないようにする by @togana in https://github.com/togana/mini-launcher/pull/78
- 注釈の画面で、小さすぎる図形を途中で見せず、境目ちょうどの操作が効くようにし、oracle に残る gap を閉じる by @togana in https://github.com/togana/mini-launcher/pull/79
- fix: ランチャーの検索の欄でつづりを確認せず、一覧とプレビューの画像をドラッグで持ち出せないようにする by @togana in https://github.com/togana/mini-launcher/pull/80
- fix: クリップボード履歴で画像を選んでも、プレビューに画像が出ないのを直す by @togana in https://github.com/togana/mini-launcher/pull/81

## [v2026.1223.1](https://github.com/togana/mini-launcher/compare/v2026.1223.0...v2026.1223.1) - 2026-12-23

- fix: 注釈に大量の文字を貼り付けても、画面が固まらないようにする by @togana in https://github.com/togana/mini-launcher/pull/70
- fix: 更新の窓で、リリースノートのリンクを押せない文字で出す by @togana in https://github.com/togana/mini-launcher/pull/71

## [v2026.1223.0](https://github.com/togana/mini-launcher/compare/v2026.1222.0...v2026.1223.0) - 2026-12-23

- test: 注釈画面の oracle に、カーソルの法則を足す by @togana in https://github.com/togana/mini-launcher/pull/45
- test: 注釈画面の oracle に、マウスを置いた所の法則を足す by @togana in https://github.com/togana/mini-launcher/pull/47
- test: 注釈画面の oracle に、マウスを置いたまま図形が変わったときの法則を足す by @togana in https://github.com/togana/mini-launcher/pull/48
- test: 注釈画面の oracle に、コピーの返事を待つあいだと閉じ方の法則を足す by @togana in https://github.com/togana/mini-launcher/pull/49
- test: 注釈画面の oracle に、文字を打っているあいだの入力欄の法則を足す by @togana in https://github.com/togana/mini-launcher/pull/50
- fix: 遅れて、または 2 回届いた画像で、いまの画像と注釈を消さない by @togana in https://github.com/togana/mini-launcher/pull/51
- test: 注釈画面の oracle に、ドラッグの法則を 2 本足す by @togana in https://github.com/togana/mini-launcher/pull/52
- test: 注釈画面の oracle に、重なり・画像の大きさ・送る画像の法則を足す by @togana in https://github.com/togana/mini-launcher/pull/53
- fix: 設定画面で、押したときに見えていた行と警告にだけ効くようにする（見ていない警告で履歴が消えないように） by @togana in https://github.com/togana/mini-launcher/pull/56
- fix: 検索や削除の返事を待つあいだに操作しても、↵ と ⌃X が違う行に効かないようにする by @togana in https://github.com/togana/mini-launcher/pull/57
- fix: 設定画面で、開き直したあとに前の失敗を出さず、警告中に増えた履歴も件数に入れる by @togana in https://github.com/togana/mini-launcher/pull/58
- ci: リリースのビルドと署名を別のジョブに分け、mise の版とタグのコミットを固定する by @togana in https://github.com/togana/mini-launcher/pull/54
- クリップボード履歴の保存と削除の不具合を直し、約束をランダムな操作で確かめる by @togana in https://github.com/togana/mini-launcher/pull/59
- feat: 自動アップデートで、リリースの署名と版を確かめてから入れ替える by @togana in https://github.com/togana/mini-launcher/pull/61
- ci: Dependabot の自動マージから、書き込みトークンのそばで動く外部のアクションを外す by @togana in https://github.com/togana/mini-launcher/pull/55
- 次の ⌃X で消せたら、前の失敗の理由も消す by @togana in https://github.com/togana/mini-launcher/pull/60
- fix: クリップボードの巨大な画像と文字を、展開や読み込みの前に断る by @togana in https://github.com/togana/mini-launcher/pull/62
- ci: 署名鍵を main で動く workflow だけが読めるようにし、証明書を作り直す by @togana in https://github.com/togana/mini-launcher/pull/64
- mod に続く括弧の中でも、桁区切りのカンマを使えるようにする by @togana in https://github.com/togana/mini-launcher/pull/63
- fix: 「履歴に残さない」印が中身のあとから付いたコピーも、履歴に残さない by @togana in https://github.com/togana/mini-launcher/pull/65
- feat: クリップボード履歴の合計サイズに上限を付け、設定で変えられるようにする by @togana in https://github.com/togana/mini-launcher/pull/67
- feat: 注釈画面を esc で閉じたときも、画像をクリップボードに入れる by @togana in https://github.com/togana/mini-launcher/pull/66
- fix: 大きすぎる画像に注釈を入れようとしたとき、画像がないと案内しない by @togana in https://github.com/togana/mini-launcher/pull/69
- ci: Dependabot の PR に後から Wails が加わったら、自動マージの予約を取り消す by @togana in https://github.com/togana/mini-launcher/pull/68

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
