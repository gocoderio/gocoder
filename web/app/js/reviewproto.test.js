// Tests of web/app/js/reviewproto.js. The first explores every order in which things can happen between two tabs of
// GoCoder, a second chat and the person, with the page's own decisions: a message gets lost or comes twice, files
// change, a tab closes and GoCoder is opened again. reviewproto/ has a larger model, in Go.

// explore visits every state that can be reached. steps(state) gives [[name, state]], wrong(state) says what is wrong, or
// '', and done(state) whether the work is finished. It resolves to { states, wrong, path, stuck }: stuck is how many
// states there are from which the work can no longer finish. It keeps the states as text, and stops at MOST: a page that
// runs out of memory crashes, with all that is open in it.
const MOST = 60000
async function explore(first, steps, wrong, done) {
  const at = new Map([[JSON.stringify(first), 0]])
  const list = [first]
  const from = [-1]
  const names = ['']
  const edges = [] // from, to, from, to ...
  const pathTo = function (n) { const path = []; for (; from[n] >= 0; n = from[n]) path.unshift(names[n]); return path }
  const good = []
  // Let the parallel page tests handle storage and load events between batches.
  let nextYield = performance.now() + 16
  for (let n = 0; n < list.length; n++) {
    if (performance.now() >= nextYield) {
      // A boosted scheduler.yield continuation can starve iframe load events.
      await new Promise(resolve => setTimeout(resolve, 0))
      nextYield = performance.now() + 16
    }
    const state = list[n]
    let is = wrong(state)
    const next = is ? [] : steps(state)
    if (typeof next === 'string') is = next
    if (is) return { states: list.length, wrong: is, path: pathTo(n), stuck: 0 }
    good.push(done(state))
    next.forEach(function (step) {
      const key = JSON.stringify(step[1])
      let to = at.get(key)
      if (to === undefined) {
        to = list.length
        at.set(key, to)
        list.push(step[1])
        from.push(n)
        names.push(step[0])
      }
      edges.push(n, to)
    })
    if (list.length > MOST) return { states: list.length, wrong: 'there are more than ' + MOST + ' states, so it stopped', path: [], stuck: 0 }
  }
  for (let changed = true; changed;) { // backwards, so that few rounds are needed
    changed = false
    for (let i = edges.length - 2; i >= 0; i -= 2) if (good[edges[i + 1]] && !good[edges[i]]) changed = good[edges[i]] = true
  }
  const stuck = good.indexOf(false)
  return { states: list.length, wrong: '', path: stuck < 0 ? [] : pathTo(stuck), stuck: good.filter(function (g) { return !g }).length }
}

// protocol gives the steps of the protocol for explore. rule leaves one part of it out. onlyPerson: the round of tab a is one
// that only the person can answer, and the person does nothing. one: only tab a has a round. The numbers are the most
// times that a review opens, a tab closes and the files change.
function protocol(p, options) {
  const o = Object.assign({ opens: 1, closes: 0, versions: 1 }, options)
  // Events replace messages and answer records. Only tabs and round fields mutate.
  const copy = s => ({ ...s, tabs: s.tabs.slice(), rounds: s.rounds.map(r => ({ ...r })) })
  const tabs = function (s) { return new Set(s.tabs) }
  const first = { tabs: ['a', 'b'], closed: 0, clock: 0, rounds: [], ask: null, reply: null, waits: null, read: null, n: 0 }
  function steps(s) {
    const out = []
    const add = function (name, change) { const to = copy(s); if (change(to) !== false) out.push([name, to]) }
    const find = function (to, id) { return to.rounds.find(function (r) { return r.id === id }) }
    s.tabs.forEach(function (me) {
      const round = p.current(s.rounds, me)
      const id = me === 'c' ? '' : 'round-' + me // the tab that is opened again makes none of its own
      if (!round && id && !find(s, id) && !(o.one && me !== 'a')) add(me + ': a chat starts a round', function (to) { to.rounds.push({ id: id, tab: me, state: 'working', version: 1, commits: 0, opens: 0 }) })
      if (!round) return
      const mine = function (to) { return find(to, round.id) }
      const person = !o.onlyPerson
      if (round.state === 'working' && round.opens < o.opens) add(me + ': the review opens', function (to) { Object.assign(mine(to), { state: 'review', shownAt: ++to.clock, opens: round.opens + 1, why: '' }) })
      if (round.state === 'review' && !round.taken && round.version < o.versions) add(me + ': the files change', function (to) { mine(to).version++ })
      if (round.state === 'review' && !round.taken && person) {
        add(me + ': the person approves', function (to) { mine(to).taken = round.version })
        if (round.opens < o.opens) add(me + ': the person sends back', function (to) { mine(to).state = 'working' })
      }
      if (round.taken) add(me + ': commits', function (to) {
        const r = mine(to)
        r.commits++
        r.landed = r.version
        r.state = 'committed'
      })
      if (s.closed < o.closes) add(me + ': the tab closes', function (to) {
        to.closed++
        to.tabs = to.tabs.filter(function (t) { return t !== me })
        const r = mine(to)
        delete r.taken // what it was about to do is gone with it: the review shows again
      })
    })
    if (s.closed && !s.tabs.includes('c')) add('GoCoder is opened again', function (to) {
      to.tabs.push('c')
      const left = p.left(to.rounds, tabs(to))
      if (left) left.tab = 'c'
    })
    if (s.ask) {
      const speakers = s.tabs.filter(function (me) { return p.turn(s.rounds, tabs(s), me, s.ask.round || '').speaks })
      if (speakers.length !== 1) return speakers.length + ' tabs answer one question'
      const me = speakers[0]
      ;[false, true].forEach(function (twice) {
        add(me + ': answers' + (twice ? ', and the question comes again' : ''), function (to) {
          const turn = p.turn(to.rounds, tabs(to), me, s.ask.round || '')
          const round = p.isOf(turn.round, me) ? turn.round : null
          const reply = { n: s.ask.n, ok: false }
          if (!s.ask.round) {
            if (round && round.state === 'review') {
              round.why = o.onlyPerson && round.id === 'round-a' ? 'only the person' : ''
              if (!round.why) Object.assign(reply, { ok: true, round: round.id, shownAt: round.shownAt, version: round.version })
            }
          } else {
            const counts = p.counts(round, s.ask, round && round.version)
            if (counts.again) reply.ok = true
            else if (!counts.fail && !round.taken) {
              if (round.shownAt !== s.ask.shownAt || round.version !== s.ask.version) to.wrong = 'an answer counted for a review that was not read'
              if (round.last === s.ask.id) to.wrong = 'one answer counted twice'
              reply.ok = true
              round.last = s.ask.id
              round.answer = { id: s.ask.id, result: { ok: true } }
              if (s.ask.approve) round.taken = round.version
              else round.state = 'working'
            }
          }
          to.reply = reply
          if (!twice) to.ask = null
        })
      })
      add('a question is lost', function (to) { to.ask = null })
    }
    if (s.reply) {
      add('an answer is lost', function (to) { to.reply = null })
      if (s.waits && s.waits.n === s.reply.n) add('the second chat gets the answer', function (to) {
        to.read = !s.waits.round && s.reply.ok ? { round: s.reply.round, shownAt: s.reply.shownAt, version: s.reply.version } : null
        to.reply = to.waits = null
      })
    }
    if (s.waits) {
      if (!s.ask && !s.reply) add('the second chat asks again', function (to) { to.ask = s.waits })
    } else if (!s.read) {
      if (s.rounds.some(function (r) { return r.state === 'review' })) add('the second chat looks', function (to) { to.n = (s.n + 1) % 3; to.ask = to.waits = { n: to.n } })
    } else {
      [true, false].forEach(function (approve) {
        const round = find(s, s.read.round)
        if (!approve && round.opens >= o.opens) return // so that the states come to an end
        add('the second chat ' + (approve ? 'approves ' : 'sends back ') + s.read.round, function (to) {
          to.n = (s.n + 1) % 3
          to.read = null
          to.ask = to.waits = Object.assign({ n: to.n, approve: approve, id: [s.read.round, s.read.shownAt, s.read.version, approve].join() }, s.read)
        })
      })
    }
    return out
  }
  const wrong = function (s) {
    if (s.wrong) return s.wrong
    const bad = s.rounds.find(function (r) { return r.commits > 1 || r.state === 'failed' })
    return bad ? bad.id + ' was committed twice, or ended by another chat' : ''
  }
  const finished = function (s, id) { const r = s.rounds.find(function (one) { return one.id === id }); return !!r && r.state === 'committed' }
  return { first: first, steps: steps, wrong: wrong, finished: finished }
}
const all = function (one) { return function (s) { return s.rounds.length > 0 && !s.waits && s.rounds.every(function (r) { return one.finished(s, r.id) }) } }

// All at once is too much for a page: two rounds with a tab that closes, two with files that change, and one round that is
// sent back, with both. reviewproto/ has them together.
const SIZES = [{ closes: 1 }, { versions: 2 }, { one: true, opens: 2, closes: 1, versions: 2 }]
test('in every order of events, one tab answers, an answer counts once and for what was read, and the work can finish', async function (t) {
  for (const options of SIZES) {
    const one = protocol(reviewProto, options)
    const got = await explore(one.first, one.steps, one.wrong, all(one))
    t.equal(got.wrong, '', got.path.join(' > '))
    t.equal(got.stuck, 0, got.path.join(' > '))
    t.ok(got.states > 5000, 'it looked at ' + got.states + ' states')
  }
})

test('a review that only the person can answer does not keep the second chat from the others', async function (t) {
  const one = protocol(reviewProto, { onlyPerson: true })
  const got = await explore(one.first, one.steps, one.wrong, function (s) { return one.finished(s, 'round-b') })
  t.equal(got.wrong + got.stuck, '0', got.path.join(' > '))
})

test('without one of its rules the protocol fails: the check above notices', async function (t) {
  const list = function (alive, me) { return Array.from(alive).concat(alive.has(me) ? [] : [me]).sort() }
  const broken = {
    'every tab answers': { turn: function (r, alive, me, id) { return Object.assign(reviewProto.turn(r, alive, me, id), { speaks: true }) } },
    'the tab of a round answers, also when it is closed': { turn: function (r, alive, me, id) { const turn = reviewProto.turn(r, alive, me, id); return Object.assign(turn, { speaks: turn.round && turn.round.tab ? turn.round.tab === me : list(alive, me)[0] === me }) } },
    'an answer counts for any review': { counts: function (round, answer) { return round && round.answer && round.answer.id === answer.id ? { again: {} } : round && round.state === 'review' ? {} : { fail: 'missing' } } },
    'a closed tab keeps its round': { left: function () { return null } },
  }
  for (const name in broken) {
    let noticed = false
    for (const options of SIZES) {
      const one = protocol(Object.assign({}, reviewProto, broken[name]), options)
      const got = await explore(one.first, one.steps, one.wrong, all(one))
      noticed = noticed || got.wrong !== '' && !/^there are more/.test(got.wrong) || got.stuck > 0
    }
    t.ok(noticed, name + ' was not noticed')
  }
  const waits = Object.assign({}, reviewProto, { turn: function (r, alive, me, id) { // the oldest first, whoever has to answer it
    const oldest = r.filter(function (x) { return x.state === 'review' }).sort(function (a, b) { return a.shownAt - b.shownAt })[0]
    return reviewProto.turn(r, alive, me, id || oldest && oldest.id || '')
  } })
  const one = protocol(waits, { onlyPerson: true })
  t.ok((await explore(one.first, one.steps, one.wrong, function (s) { return one.finished(s, 'round-b') })).stuck > 0, 'one for the person keeps the others waiting')
})

test('a confirmed takeover keeps the round and rejects a second claimant', async function (t) {
  const source = {name:'gocoder',host:'github.com',repo:'gocoderio/gocoder',ref:'test'}
  const wanted = {id:'r',tab:'old',rev:3}
  const original = {...wanted,state:'working',issue:{repo:source.repo,number:7},history:['started']}
  const saved = [original]
  const claim = target => navigator.locks.request('test-claim-' + key, () => {
    const problem = reviewProto.resumeProblem(saved,wanted,target,source)
    if (problem) return problem
    saved[0] = reviewProto.transfer(saved[0],target)
    return ''
  })
  const key = crypto.randomUUID()
  await navigator.locks.request('test-owner-' + key, async () => {
    const results = await Promise.all([claim('one'),claim('two')])
    t.equal(results.filter(x => !x).length,1)
    t.equal(reviewProto.current(saved,'old'),null)
    t.equal(saved[0].rev,4)
    t.equal(saved[0].issue.number,7)
    t.equal(saved[0].history[0],'started')
    t.equal(saved[0].revoked[0],'old')
  })
})

test('a live owner blocks recovery and only one competing tab can resume after reload', async function (t) {
  const key = 'test-resume-' + Math.random()
  const source = {name:'gocoder', host:'github.com', repo:'gocoderio/gocoder', ref:'test'}
  const wanted = {id:'one', rev:2, tab:'old'}
  const saved = {...wanted, state:'working', scope:'gocoder', history:['first'], issue:{number:7, repo:source.repo}}
  const claim = me => reviewProto.withClosedOwner(key, () => {
    const problem = reviewProto.resumeProblem([saved], wanted, me, source)
    if (problem) return problem
    saved.tab = me
    saved.rev++
    return 'resumed'
  })
  await navigator.locks.request(key, async () => t.match(await claim('first'), /still open/))
  t.equal(saved.tab, 'old')
  const results = await Promise.all([claim('first'), claim('second')])
  t.equal(results.filter(s => s === 'resumed').length, 1)
  t.equal(saved.rev, 3)
  t.equal(saved.issue.number, 7)
  t.deepEqual(saved.history, ['first'])
})

test('resume only the exact abandoned round in its original checkout', function (t) {
  const source = {name:'gocoder', host:'github.com', repo:'gocoderio/gocoder', ref:'test'}
  const r = {id:'one', state:'working', tab:'old', rev:3, scope:'gocoder', issue:{repo:source.repo, number:7}, plan:{files:['a']}, history:['kept']}
  const wanted = {id:r.id, tab:r.tab, rev:r.rev}
  const problem = (list, identity = source) => reviewProto.resumeProblem(list, wanted, 'new', identity)
  t.equal(problem([r]), '', 'existing GoCoder round can resume after reload')
  t.equal(problem([{...r, checkout:source}]), '')
  const legacy = {...r, scope:undefined}
  t.equal(problem([legacy]), '')
  t.match(problem([legacy], {...source, ref:'main'}), /checkout/)
  t.match(problem([legacy], null), /checkout/)
  t.match(problem([{...r, tab:'winner', rev:4}]), /changed/)
  t.match(problem([{...r, rev:4}]), /changed/)
  t.match(problem([{...r, state:'review'}]), /changed/)
  t.match(problem([]), /changed/)
  t.match(problem([r, {...r, id:'other', tab:'new'}]), /Finish/)
  for (const identity of [null, {...source,ref:'main'}, {...source,repo:'other/repo'}, {...source,name:'copy'}]) t.match(problem([r],identity), /checkout/)
  t.match(problem([{...r, issue:{repo:'other/repo'}}]), /checkout/)
  t.equal(r.tab, 'old')
})

test('a round of before, without a tab, is of every tab; the one that waits the longest comes first', function (t) {
  const p = reviewProto
  const old = { id: 'o', state: 'working' }
  t.equal(p.current([old], 'x').id, 'o')
  const a = { id: 'a', tab: 'x', state: 'review', shownAt: 5 }
  const b = { id: 'b', tab: 'y', state: 'review', shownAt: 3 }
  t.equal(p.next([a, b], new Set(['x', 'y'])).id, 'b')
  t.equal(p.next([a, b], new Set(['x'])).id, 'a', 'not that of a closed tab')
  t.equal(p.next([a, Object.assign({ forPerson: true }, b)], new Set(['x', 'y'])).id, 'a')
  t.equal(p.current([a, b], 'x').id, 'a', 'though b is the last')
  t.equal(p.left([a, b], new Set(['x'])).id, 'b')
  t.equal(p.left([a, b], new Set(['x', 'y'])), null)
  const turn = p.turn([b], new Set(['x', 'z']), 'x', 'b')
  t.deepEqual([turn.speaks, turn.gone], [true, true], 'another tab says that it is gone')
})
