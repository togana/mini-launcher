#ifndef MINILAUNCHER_NATIVE_DARWIN_H
#define MINILAUNCHER_NATIVE_DARWIN_H

#include <stddef.h>
#include <stdint.h>

// char* / void* を返す関数の戻り値は malloc したもの。呼び出し側が free する。
// 該当データがなければ NULL を返す。

typedef struct {
    int has_string;
    int has_image;
    int has_file_url;
    int has_rich_text;
    int concealed;
} ml_pb_info;

// ---- ペーストボード（クリップボード） ----
long ml_pb_change_count(void);
void ml_pb_get_info(ml_pb_info *out);
// 上限を超えるものは読まずに NULL を返す。画像は展開する前に縦横の画素数も確かめる。
// 文字が上限を超えていたら、too_large を 1 にする。
char *ml_pb_read_string(size_t max_bytes, int *too_large);
void *ml_pb_read_png(size_t max_bytes, size_t max_pixels, size_t *out_len);
char *ml_pb_read_file_paths(void); // 改行区切り
// 書き込んだあとの changeCount を返す。書き込めなかったときは -1。
long ml_pb_write_string(const char *utf8);
// ほかのアプリ向けの TIFF も載せる。画素数が上限を超える画像は、展開しないように PNG だけにする。
long ml_pb_write_png(const void *bytes, size_t len, size_t max_pixels);

// ---- アプリ情報 ----
char *ml_frontmost_app_name(void);
char *ml_display_name(const char *path);
void *ml_icon_png(const char *path, int pixels, size_t *out_len);

// ---- プロセス ----
void ml_disable_app_nap(void);
// 画面をロックする関数が見つからなければ 0。戻り値の意味が公開されていないので、呼べたら 1。
int ml_lock_screen(void);

// ---- ウィンドウまわり（メインスレッドから呼ぶこと） ----
uint32_t ml_mouse_display_id(void);
void ml_focus_webview(void *ns_window);
void ml_accept_first_mouse(void *ns_window);

#endif
