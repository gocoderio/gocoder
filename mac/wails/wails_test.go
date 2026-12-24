package wails

import "testing"

type bound struct{ n int }

func (b *bound) Hello() string { return "x" }

func TestService(t *testing.T) {
	b := &bound{n: 1}
	if got, ok := service(b).Instance().(*bound); !ok || got != b {
		t.Fatalf("got %v: Wails 3 keeps the service in another way", service(b).Instance())
	}
}
