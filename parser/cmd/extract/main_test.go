package main

import (
	"reflect"
	"testing"
)

func TestDelta(t *testing.T) {
	in := []int32{100, 104, 104, 90}
	got := delta(in)
	if want := []int32{100, 4, 0, -14}; !reflect.DeepEqual(got, want) {
		t.Fatalf("delta = %v, want %v", got, want)
	}
	var sum int32
	for i, d := range got {
		sum += d
		if sum != in[i] {
			t.Fatalf("round trip broke at %d: %d != %d", i, sum, in[i])
		}
	}
	if len(delta(nil)) != 0 {
		t.Fatal("delta(nil) should be empty")
	}
}

func TestR1(t *testing.T) {
	if r1(12.349) != 12.3 || r1(-89.95) != -90 {
		t.Fatalf("r1 rounding wrong: %v %v", r1(12.349), r1(-89.95))
	}
}
