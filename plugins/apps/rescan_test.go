package apps

import (
	"sync/atomic"
	"testing"
	"time"
)

// slowIndex は、走査の途中（アプリの表示名を取るところ）で止まる Index を作る。
// entered は走査がそこまで来たら受け取れ、release を閉じると走査が進む。scans は走査を始めた回数。
func slowIndex(t *testing.T) (ix *Index, entered <-chan struct{}, release chan struct{}, scans *atomic.Int32) {
	t.Helper()
	root := t.TempDir()
	makeTree(t, root, "One.app")
	in := make(chan struct{}, 8)
	release = make(chan struct{})
	scans = &atomic.Int32{}
	ix = NewIndex([]string{root}, "", func(string) string {
		scans.Add(1)
		in <- struct{}{}
		<-release
		return ""
	})
	return ix, in, release, scans
}

// returnsSoon は、走査を待たされずに f が戻ることを確かめる。新しい走査を始めていれば、表示名のところで止まって戻らない。
func returnsSoon(t *testing.T, what string, f func()) {
	t.Helper()
	done := make(chan struct{})
	go func() {
		f()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatalf("%s が戻らない。走査中なのに、もう1回走査を始めている", what)
	}
}

// 空の検索のたびに RescanIfStale が呼ばれる。走査が終わるまでは古いままなので、
// 確かめずに始めると、開くたび・打つたびに同じ走査が重なって走る。
func TestRescanIfStaleDoesNotStartASecondScanWhileOneIsRunning(t *testing.T) {
	ix, entered, release, scans := slowIndex(t)
	first := make(chan struct{})
	go func() {
		ix.RescanIfStale(time.Minute)
		close(first)
	}()
	<-entered

	returnsSoon(t, "2回目の RescanIfStale", func() { ix.RescanIfStale(time.Minute) })
	returnsSoon(t, "3回目の RescanIfStale", func() { ix.RescanIfStale(time.Minute) })

	close(release)
	<-first
	if got := scans.Load(); got != 1 {
		t.Errorf("走査を %d 回始めた。1 回のはず", got)
	}
	if ix.Len() != 1 {
		t.Errorf("Len = %d, want 1", ix.Len())
	}
}

// 起動時の最初の走査（Rescan）が終わる前に来た空の検索も、走査を重ねない。
func TestRescanIfStaleWaitsOutTheStartupScan(t *testing.T) {
	ix, entered, release, scans := slowIndex(t)
	first := make(chan struct{})
	go func() {
		ix.Rescan()
		close(first)
	}()
	<-entered

	returnsSoon(t, "起動時の走査の途中の RescanIfStale", func() { ix.RescanIfStale(time.Minute) })

	close(release)
	<-first
	if got := scans.Load(); got != 1 {
		t.Errorf("走査を %d 回始めた。1 回のはず", got)
	}
}

// 走査が終わったあとは、古くなれば、また走査する。
func TestRescanIfStaleScansAgainAfterTheRunningScanEnds(t *testing.T) {
	ix, entered, release, scans := slowIndex(t)
	close(release)

	ix.RescanIfStale(time.Minute)
	<-entered
	ix.RescanIfStale(0)
	<-entered

	if got := scans.Load(); got != 2 {
		t.Errorf("走査を %d 回始めた。2 回のはず", got)
	}
}
