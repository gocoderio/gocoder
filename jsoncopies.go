package main

// The interpreter's own copy of encoding/json. Go's compiled package finds the methods of a value with
// package reflect, which does not see those of a program that yaegi runs: a program whose types have an
// UnmarshalJSON was refused. yaegi sends the copy the values of the program's own types, and the rest
// goes to Go's package. It is for one Go release, as the path says: with another, the build stops here.
import (
	_ "github.com/traefik/yaegi/v2/aot/go1_26/encoding/json"
	"github.com/traefik/yaegi/v2/vm"
)

// packageModes keeps fmt as it is. The copy of json brings one of fmt too, whose Println writes to
// GoCoder's own output, not to the program's.
var packageModes = map[string]vm.Mode{"fmt": vm.ModeNative}
