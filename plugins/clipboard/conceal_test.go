package clipboard

import (
	"image/color"
	"testing"
	"time"
)

// 中身を載せたあとで「残さない」印を足すアプリがある。印を足しても ChangeCount は変わらない。
func (f *fakePasteboard) conceal() { f.info.Concealed = true }

func TestWatcherHonorsMarkerAddedAfterTheContent(t *testing.T) {
	shot := testPNG(t, 10, 10, color.White)
	copies := map[string]func(*fakePasteboard){
		"文字":   func(pb *fakePasteboard) { pb.copy(Contents{HasString: true}, "hunter2", nil) },
		"画像":   func(pb *fakePasteboard) { pb.copy(Contents{HasImage: true}, "", shot) },
		"ファイル": func(pb *fakePasteboard) { pb.copy(Contents{HasFileURL: true}, "", nil, "/tmp/secret.txt") },
	}
	for name, copyTo := range copies {
		t.Run(name+"、読む前の待ち時間に印が付く", func(t *testing.T) {
			pb, s, w := newWatcherFixture(t)
			copyTo(pb)
			w.wait = func(time.Duration) { pb.conceal() }
			if w.Poll() || s.Len() != 0 {
				t.Fatalf("recorded %v", texts(s.List("", 0)))
			}
			if pb.reads != 0 {
				t.Errorf("concealed content was read %d times", pb.reads)
			}
		})
		t.Run(name+"、読んでいる最中に印が付く", func(t *testing.T) {
			pb, s, w := newWatcherFixture(t)
			copyTo(pb)
			pb.onRead = pb.conceal
			if w.Poll() || s.Len() != 0 {
				t.Fatalf("recorded %v", texts(s.List("", 0)))
			}
		})
	}
}

// 番号は、中身が載る前（クリップボードを空にした時点）に進む。
func TestWatcherWaitsForTheContentToArrive(t *testing.T) {
	pb, s, w := newWatcherFixture(t)
	pb.copy(Contents{}, "", nil)
	pb.front = "コピー元"
	w.wait = func(d time.Duration) {
		if d <= 0 {
			t.Errorf("wait(%v)", d)
		}
		pb.info, pb.text = Contents{HasString: true}, "late"
		pb.front = "次に開いたアプリ"
	}
	if !w.Poll() {
		t.Fatal("the copy was missed")
	}
	eq(t, "app", s.List("", 0)[0].App, "コピー元")
}

func TestWatcherDoesNotWaitWithoutAChange(t *testing.T) {
	_, _, w := newWatcherFixture(t)
	w.wait = func(time.Duration) { t.Error("waited although nothing was copied") }
	w.Poll()
}

func TestPluginReadsDropContentThatBecomesConcealed(t *testing.T) {
	shot := testPNG(t, 10, 10, color.White)
	for name, during := range map[string]func(*fakePasteboard){
		"同じコピーに印が付く": (*fakePasteboard).conceal,
		"印付きのコピーに変わる": func(pb *fakePasteboard) {
			pb.copy(Contents{HasString: true, HasImage: true, Concealed: true}, "hunter2", shot)
		},
		"印のないコピーに変わる": func(pb *fakePasteboard) { pb.copy(Contents{HasString: true, HasImage: true}, "next", shot) },
	} {
		t.Run(name, func(t *testing.T) {
			f := newPluginFixture(t, "")
			pb, p := f.pb, f.Plugin
			pb.copy(Contents{HasString: true, HasImage: true}, "plain", shot)
			pb.onRead = func() { pb.onRead = nil; during(pb) }
			if text, tooLarge := p.ReadText(100); text != "" || tooLarge {
				t.Errorf("ReadText = %q, %v", text, tooLarge)
			}
			pb.copy(Contents{HasString: true, HasImage: true}, "plain", shot)
			pb.onRead = func() { pb.onRead = nil; during(pb) }
			if png, ok := p.ReadImage(); ok || png != nil {
				t.Errorf("ReadImage = %d bytes, %v", len(png), ok)
			}
		})
	}
}
