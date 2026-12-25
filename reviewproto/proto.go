// Package reviewproto is a model of how a second chat and the tabs of GoCoder talk about reviews, in the manner of
// Hoare's Communicating Sequential Processes (Doug 2026-12-25). Each process has its own state. They share nothing but
// messages, which may get lost, come late or come twice. A tab may close at any step, files may change, and the person
// may answer first. Check goes through every order in which that can happen. What the page itself decides is in
// web/app/js/reviewproto.js, and the test of that file goes through its orders too.
package reviewproto

import "fmt"

const tabs = 2 // tab i makes round i

type state int8

const (
	idle state = iota
	working
	review
	approving // an answer was taken, and the commit is not made yet
	committed
	failed // ended by something else than an answer
)

type round struct {
	St       state
	Ver      int8 // the version of the changes in the tab that makes them
	OK       int8 // the version that was approved
	Landed   int8 // the version on GitHub, 0 for none
	Commits  int8 // how often it was committed there
	Answered int8 // the id of the last answer of the reviewer that was taken, 0 for none
	Wrong    int8 // only watches: 1 an answer about other changes was taken, 2 one answer was taken twice
}

type kind int8

const (
	none kind = iota
	read
	approve
	sendBack
)

func (k kind) String() string { return [...]string{"-", "read", "approve", "send back"}[k] }

type message struct {
	K        kind
	R, V, ID int8
	Yes      bool
}

type system struct {
	Rounds  [tabs]round
	Up      [tabs]bool
	Crashes int8
	Req     message // on its way to the tabs
	Rep     message // on its way to the reviewer
	Wait    message // what the reviewer waits for an answer to
	Seen    message // what it has read: a round and its version
	LastID  int8    // 1 to 3, and round again
	Last    int8    // before: the one round that was open
}

type step struct {
	Name string
	To   system
}

// Config says what can happen, and which protocol it is.
type Config struct {
	Before   bool // the protocol until 2026-12-25
	One      bool // only the first tab makes a round
	Reload   bool // a tab that closed may come back
	MaxCrash int8
	MaxVer   int8
	Without  string // a rule that is left out, to see that the check notices
}

func (c Config) steps(s system) (out []step) {
	add := func(name string, to system) { out = append(out, step{name, to}) }
	for i := range s.Rounds {
		tab := fmt.Sprintf("tab%d", i+1)
		r := s.Rounds[i]
		if !s.Up[i] {
			if c.Reload {
				t := s
				t.Up[i] = true
				add(tab+": comes back", t)
			}
			continue
		}
		if r.St == idle && !(c.One && i > 0) {
			t := s
			t.Rounds[i] = round{St: working, Ver: 1}
			if c.Before { // one open round for the whole browser: a new one ended the other
				for j := range t.Rounds {
					if j != i && (t.Rounds[j].St == working || t.Rounds[j].St == review) {
						t.Rounds[j].St = failed
					}
				}
				t.Last = int8(i)
			}
			add(tab+": a chat starts a round", t)
		}
		if r.St == working {
			t := s
			t.Rounds[i].St = review
			add(tab+": the review opens", t)
		}
		if r.St >= working && r.St <= approving && r.Ver < c.MaxVer {
			t := s
			t.Rounds[i].Ver++
			add(tab+": the files change", t)
		}
		if r.St == review {
			t := s
			t.Rounds[i].St, t.Rounds[i].OK = approving, r.Ver
			add(tab+": the person approves", t)
			t = s
			t.Rounds[i].St = working
			add(tab+": the person sends back", t)
		}
		if r.St == approving {
			t := s
			switch {
			case r.Landed != 0 && c.Without != "looks on GitHub first": // it was made before the tab closed
				t.Rounds[i].St = committed
				add(tab+": finds its commit on GitHub", t)
			case r.OK != r.Ver && c.Without != "version at the commit":
				t.Rounds[i].St = review
				add(tab+": the files are not those that were approved, so the review opens again", t)
			default:
				t.Rounds[i].Landed = r.Ver
				t.Rounds[i].Commits++
				add(tab+": commits to GitHub", t)
			}
		}
		if s.Crashes < c.MaxCrash {
			t := s
			t.Up[i] = false
			t.Crashes++
			add(tab+": closes", t)
		}
	}
	c.answer(s, add)
	c.reviewer(s, add)
	return out
}

// answer has the tab that a request is for take it.
func (c Config) answer(s system, add func(string, system)) {
	q := s.Req
	if q.K == none {
		return
	}
	who := int(q.R)
	if c.Before || c.Without == "only the owner answers" {
		who = 0 // the tab that the reviewer is connected to, whoever made the round
	}
	if s.Up[who] {
		t := s
		t.Req = message{}
		r := &t.Rounds[q.R]
		reply := message{K: q.K, R: q.R, ID: q.ID}
		have := r.Ver
		if who != int(q.R) {
			have = 0 // its own copy of the files, without the changes
		}
		switch {
		case q.K == read:
			reply.Yes, reply.V = r.St == review, have
			r.Answered = 0 // the reviewer got the answer to what it asked before
		case !c.Before && r.Answered == q.ID && c.Without != "same answer when asked again":
			reply.Yes = true // the same answer, and nothing is done twice
		case r.St == review && (q.V == have || c.Without == "version in the answer"):
			reply.Yes = true
			if r.Answered == q.ID {
				r.Wrong = 2
			} else if q.V != r.Ver && !c.Before {
				r.Wrong = 1
			}
			r.Answered = q.ID
			if q.K == sendBack {
				r.St = working
			} else {
				r.St, r.OK = approving, q.V
			}
		}
		t.Rep = reply
		name := fmt.Sprintf("tab%d: answers %v of round%d", who+1, q.K, q.R+1)
		add(name, t)
		if !c.Before {
			t.Req = q
			add(name+", and the message comes again", t)
		}
	}
	s.Req = message{}
	add("a request is lost", s)
}

// reviewer is the second chat.
func (c Config) reviewer(s system, add func(string, system)) {
	if s.Rep.K != none {
		t := s
		t.Rep = message{}
		add("a reply is lost", t)
		if s.Wait.K != none && s.Rep.ID == s.Wait.ID {
			t.Wait, t.Seen = message{}, message{}
			if s.Rep.K == read && s.Rep.Yes {
				t.Seen = message{K: read, R: s.Rep.R, V: s.Rep.V}
			}
			add("reviewer: gets the reply", t)
		}
	}
	ask := func(name string, m message) {
		t := s
		t.LastID = s.LastID%3 + 1
		m.ID = t.LastID
		t.Wait, t.Req = m, m
		add("reviewer: "+name, t)
	}
	switch {
	case s.Wait.K != none:
		up := s.Up[s.Wait.R]
		if c.Before {
			up = s.Up[0]
		}
		if up && s.Req.K == none && s.Rep.K == none {
			t := s
			t.Req = s.Wait // with the same id
			add("reviewer: asks again", t)
		}
		if !up && c.Without != "notices a closed tab" { // its lock is free
			t := s
			t.Wait, t.Seen, t.Req, t.Rep = message{}, message{}, message{}, message{}
			add("reviewer: that tab is gone, so it goes on", t)
		}
	case s.Seen.K == none:
		for i, r := range s.Rounds {
			if r.St == review && (c.Before && int(s.Last) == i || !c.Before && s.Up[i]) {
				ask(fmt.Sprintf("asks for round%d", i+1), message{K: read, R: int8(i)})
			}
		}
	default:
		for _, k := range []kind{approve, sendBack} {
			ask(fmt.Sprintf("%v round%d", k, s.Seen.R+1), message{K: k, R: s.Seen.R, V: s.Seen.V})
		}
	}
}

// broken says what must never be, or "".
func (s system) broken() string {
	for i, r := range s.Rounds {
		what := ""
		switch {
		case r.St == failed:
			what = "was ended by another chat"
		case r.Wrong == 1:
			what = "took an answer about other changes than it has"
		case r.Wrong == 2:
			what = "took one answer twice"
		case r.Commits > 1:
			what = "was committed twice"
		case r.Landed != 0 && r.Landed != r.OK:
			what = "has a commit that is not what was approved"
		}
		if what != "" {
			return fmt.Sprintf("round%d %s", i+1, what)
		}
	}
	if s.Seen.K == read && s.Seen.V == 0 {
		return fmt.Sprintf("the reviewer read files without the changes of round%d", s.Seen.R+1)
	}
	return ""
}

// done is whether every round of a tab that is open is committed, and nobody waits.
func (c Config) done(s system) bool {
	for i, r := range s.Rounds {
		if s.Up[i] && r.St != committed && !(c.One && i > 0) || !s.Up[i] && c.Reload {
			return false
		}
	}
	return s.Wait.K == none
}

// Result is what Check found: how many states there are, the first thing that went wrong with the steps to it, in how
// many states nothing can happen though the work is not done, and from how many the work can no longer finish.
type Result struct {
	States    int
	Broken    string
	Path      []string
	Deadlocks int
	Stuck     int
}

// OK is whether nothing is wrong.
func (r Result) OK() bool { return r.Broken == "" && r.Deadlocks == 0 && r.Stuck == 0 }

// Check goes through all states that can be reached.
func (c Config) Check() (res Result) {
	var first system
	for i := range first.Up {
		first.Up[i] = true
	}
	at := map[system]int32{first: 0}
	list := []system{first}
	from := []int32{-1}
	var src, dst []int32 // the steps, as pairs
	for n := int32(0); int(n) < len(list); n++ {
		s := list[n]
		if res.Broken = s.broken(); res.Broken != "" {
			res.States = len(list)
			for ; from[n] >= 0; n = from[n] {
				for _, one := range c.steps(list[from[n]]) {
					if one.To == list[n] {
						res.Path = append([]string{one.Name}, res.Path...)
						break
					}
				}
			}
			return res
		}
		steps := c.steps(s)
		if len(steps) == 0 && !c.done(s) {
			res.Deadlocks++
		}
		for _, one := range steps {
			k, ok := at[one.To]
			if !ok {
				k = int32(len(list))
				at[one.To] = k
				list = append(list, one.To)
				from = append(from, n)
			}
			src, dst = append(src, n), append(dst, k)
		}
	}
	res.States = len(list)
	// Backwards from the states where the work is done.
	good := make([]bool, len(list))
	for n, s := range list {
		good[n] = c.done(s)
	}
	for changed := true; changed; {
		changed = false
		for i := len(src) - 1; i >= 0; i-- {
			if good[dst[i]] && !good[src[i]] {
				good[src[i]], changed = true, true
			}
		}
	}
	for _, g := range good {
		if !g {
			res.Stuck++
		}
	}
	return res
}
