package atomicfile

import (
	"os"
	"path/filepath"
)

// Write は、書きかけのファイルが path に残らないよう、同じフォルダの一時ファイルに書いて
// ディスクまで書き出してから置き換える。途中で電源が落ちても、path は前の中身か新しい中身のどちらかになる。
func Write(path string, data []byte, perm os.FileMode) (err error) {
	tmp, err := os.CreateTemp(filepath.Dir(path), filepath.Base(path)+".*.tmp")
	if err != nil {
		return err
	}
	defer func() {
		if err != nil {
			_ = os.Remove(tmp.Name())
		}
	}()
	if _, err = tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err = tmp.Chmod(perm); err != nil {
		_ = tmp.Close()
		return err
	}
	if err = tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err = tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}

// SetAside は、読めなかったファイルを path.broken に移して残す。
// 移したあとは path が無い状態になるので、次の保存で中身が上書きされても元のファイルは失われない。
func SetAside(path string) error {
	return os.Rename(path, path+".broken")
}
