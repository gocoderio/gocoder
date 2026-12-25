package reviewproto

import (
	"os"
	"strings"
	"testing"
)

// The usual sizes are small enough for a browser, where a page that runs out of memory crashes with all that is open in
// it. REVIEWPROTO=all go test ./reviewproto has everything at once: millions of states.
func sizes() map[string]Config {
	if os.Getenv("REVIEWPROTO") == "all" {
		return map[string]Config{
			"a tab closes and comes back": {Reload: true, MaxCrash: 1, MaxVer: 2},
			"a tab closes for good":       {MaxCrash: 1, MaxVer: 2},
		}
	}
	return map[string]Config{
		"two rounds":                                   {MaxVer: 1},
		"two rounds, and a tab closes for good":        {MaxCrash: 1, MaxVer: 1},
		"one round, files change, and its tab reloads": {One: true, Reload: true, MaxCrash: 2, MaxVer: 3},
	}
}

func TestProtocol(t *testing.T) {
	for name, c := range sizes() {
		r := c.Check()
		t.Logf("%s: %d states", name, r.States)
		if !r.OK() {
			t.Errorf("%s: %q, %d deadlocks, %d states from which it cannot finish, after:\n%s", name, r.Broken, r.Deadlocks, r.Stuck, strings.Join(r.Path, "\n"))
		}
	}
}

// Each rule is needed: without it the check has to find something.
func TestEachRuleIsNeeded(t *testing.T) {
	for _, rule := range []string{"version in the answer", "version at the commit", "same answer when asked again", "looks on GitHub first", "notices a closed tab", "only the owner answers"} {
		noticed := false
		for _, c := range sizes() {
			c.Without = rule
			noticed = noticed || !c.Check().OK()
		}
		if !noticed {
			t.Errorf("nothing went wrong without the rule %q", rule)
		}
	}
}

// What went wrong before: a round ended by another chat, and a review read from files without its changes.
func TestBefore(t *testing.T) {
	r := (Config{Before: true, MaxVer: 1}).Check()
	if r.Broken == "" {
		t.Error("the check does not notice what was wrong before")
	}
}
