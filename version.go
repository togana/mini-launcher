package main

// アプリのバージョン。リリースの PR で tagpr が書き換え、./build.sh が Info.plist に写す。
// リリースのタグから先頭の v を除いたものと同じにする。違うと、自動アップデートが同じ版を何度も勧める。
const version = "2026.1219.1"

// 自動アップデートで新しい版を探す GitHub のリポジトリ（owner/repo）。
// リリースのビルドだけ、./build.sh が -ldflags で入れる。手元のビルドでは空のままにして、
// アップデートを探さない（作業中のビルドがリリース版に置き換わらないように）。
var updateRepository string
