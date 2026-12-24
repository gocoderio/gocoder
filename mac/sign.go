package main

import (
	"bytes"
	"crypto/sha256"
	"debug/macho"
	"encoding/binary"
	"errors"
	"fmt"
)

// The signature of a program that says no name (ad hoc). A Mac with an Apple chip starts no program without one,
// and it holds the hashes of the app's other files. It is laid out as Apple's Security framework does, in
// CSCommon.h and codedirectory.h.
const (
	magicSignature    = 0xfade0cc0
	magicDirectory    = 0xfade0c02
	magicRequirements = 0xfade0c01
	magicWrapper      = 0xfade0b01
	pageBits          = 12
	pageSize          = 1 << pageBits
	flagAdHoc         = 2
	flagMainProgram   = 1
	commandSignature  = 0x1d
	directorySize     = 88 // of version 0x20400, before its texts and hashes
	specials          = 3  // Info.plist, the requirements and the list of resources
)

// signProgram signs a Mach-O program for one kind of Mac. info and resources are the texts of Info.plist and of
// _CodeSignature/CodeResources.
func signProgram(program []byte, id string, info, resources []byte) ([]byte, error) {
	f, err := macho.NewFile(bytes.NewReader(program))
	if err != nil {
		return nil, err
	}
	if f.Magic != macho.Magic64 || f.Type != macho.TypeExec {
		return nil, errors.New("it is not a program for a 64-bit Mac")
	}
	le := binary.LittleEndian
	const header = 32
	var linkedit, text, signature, first int // offsets of the commands, and of the first section
	first = len(program)
	at := header
	for range f.Ncmd {
		cmd, size := le.Uint32(program[at:]), int(le.Uint32(program[at+4:]))
		switch macho.LoadCmd(cmd) {
		case commandSignature:
			signature = at
		case macho.LoadCmdSegment64:
			name := string(bytes.TrimRight(program[at+8:at+24], "\x00"))
			if name == "__LINKEDIT" {
				linkedit = at
			}
			if name == "__TEXT" {
				text = at
			}
		}
		at += size
	}
	for _, s := range f.Sections {
		if s.Offset != 0 && int(s.Offset) < first {
			first = int(s.Offset)
		}
	}
	if linkedit == 0 || text == 0 {
		return nil, errors.New("the program has no __LINKEDIT or __TEXT")
	}
	limit := len(program)
	if signature != 0 { // the linker's own: this one goes in its place
		limit = int(le.Uint32(program[signature+8:]))
	}
	out := bytes.Clone(program[:limit])
	for len(out)%16 != 0 {
		out = append(out, 0)
	}
	limit = len(out)
	if signature == 0 {
		if at+16 > first {
			return nil, errors.New("the program has no room for a signature")
		}
		signature = at
		le.PutUint32(out[at:], commandSignature)
		le.PutUint32(out[at+4:], 16)
		le.PutUint32(out[16:], f.Ncmd+1)
		le.PutUint32(out[20:], f.Cmdsz+16)
	}

	pages := (limit + pageSize - 1) / pageSize
	texts := directorySize + len(id) + 1
	hashes := texts + specials*sha256.Size
	directory := hashes + pages*sha256.Size
	const index = 12 + 3*8
	size := index + directory + 12 + 8
	le.PutUint32(out[signature+8:], uint32(limit))
	le.PutUint32(out[signature+12:], uint32(size))
	segment := limit + size - int(le.Uint64(out[linkedit+40:])) // to the end of the file
	le.PutUint64(out[linkedit+48:], uint64(segment))
	le.PutUint64(out[linkedit+32:], uint64((segment+0x3fff)&^0x3fff))

	requirements := be(magicRequirements, 12, 0)
	var b bytes.Buffer
	b.Write(be(magicSignature, uint32(size), 3,
		0, index, // the directory
		2, uint32(index+directory), // the requirements
		0x10000, uint32(index+directory+12))) // where a name would be
	b.Write(be(magicDirectory, uint32(directory), 0x20400, flagAdHoc, uint32(hashes), directorySize, specials, uint32(pages), uint32(limit)))
	b.Write([]byte{sha256.Size, 2, 0, pageBits}) // 2 is SHA-256
	b.Write(be(0, 0, 0, 0))
	b.Write(make([]byte, 8))
	for _, n := range []uint64{le.Uint64(out[text+40:]), le.Uint64(out[text+48:]), flagMainProgram} {
		b.Write(binary.BigEndian.AppendUint64(nil, n))
	}
	b.WriteString(id + "\x00")
	for _, data := range [][]byte{resources, requirements, info} {
		sum := sha256.Sum256(data)
		b.Write(sum[:])
	}
	for start := 0; start < limit; start += pageSize {
		sum := sha256.Sum256(out[start:min(start+pageSize, limit)])
		b.Write(sum[:])
	}
	b.Write(requirements)
	b.Write(be(magicWrapper, 8))
	if b.Len() != size {
		return nil, fmt.Errorf("the signature has %d bytes, and not %d", b.Len(), size)
	}
	return append(out, b.Bytes()...), nil
}

func be(numbers ...uint32) []byte {
	var out []byte
	for _, n := range numbers {
		out = binary.BigEndian.AppendUint32(out, n)
	}
	return out
}
