// decompress: Valve replay CDN now serves zstd payloads (even under .dem.bz2 names).
// Detects zstd vs bzip2 by magic bytes and writes the raw .dem.
package main

import (
	"bufio"
	"compress/bzip2"
	"io"
	"log"
	"os"

	"github.com/klauspost/compress/zstd"
)

func main() {
	in, err := os.Open(os.Args[1])
	if err != nil {
		log.Fatal(err)
	}
	defer in.Close()
	br := bufio.NewReader(in)
	magic, _ := br.Peek(4)
	var r io.Reader
	switch {
	case magic[0] == 0x28 && magic[1] == 0xB5 && magic[2] == 0x2F && magic[3] == 0xFD:
		d, err := zstd.NewReader(br, zstd.WithDecoderMaxWindow(1<<31))
		if err != nil {
			log.Fatal(err)
		}
		defer d.Close()
		r = d
		log.Print("format: zstd")
	case magic[0] == 'B' && magic[1] == 'Z' && magic[2] == 'h':
		r = bzip2.NewReader(br)
		log.Print("format: bzip2")
	default:
		log.Fatalf("unknown magic %x", magic)
	}
	out, err := os.Create(os.Args[2])
	if err != nil {
		log.Fatal(err)
	}
	n, err := io.Copy(out, r)
	if err != nil {
		log.Fatal(err)
	}
	out.Close()
	log.Printf("wrote %d bytes", n)
}
