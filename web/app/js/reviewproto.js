// The decisions of the review protocol: whose round it is, which review comes next, which tab answers, and
// whether an answer counts. They are functions of what they are given and change nothing, so that the test of this
// file runs them through every order in which things can happen (Doug 2026-12-25: "Communicating Sequential
// Processes"). reviewproto/ has the same protocol as a model in Go.
//
// The processes are the tabs with GoCoder open, the second chat, and the person. They share nothing but messages:
//   - a round belongs to the tab that made it. Only that tab changes it, answers for it, tests it and commits it,
//     because only that tab has its files: each tab holds its own copy of them;
//   - the second chat asks, and one tab answers. A question may be lost, or come twice: it has an id, and the
//     same id gets the same answer;
//   - an answer names the review that was read, so it cannot count for a later one;
//   - a tab that is open holds a lock of the browser, which is free once the tab is closed, however it ended. So
//     nobody waits for a tab that is gone.
// rules: start
const reviewProto = (function () {
  const open = function (round) { return !!round && (round.state === 'working' || round.state === 'review') }
  // isOf is whether a round is of the tab me. One from before rounds had a tab is of every tab.
  const isOf = function (round, me) { return !!round && (round.tab === undefined || round.tab === me) }
  // current is the open round of the tab me, or null.
  const current = function (list, me) { return list.filter(function (r) { return open(r) && isOf(r, me) }).pop() || null }
  // latest is the last round of the tab me, open or not, or null.
  const latest = function (list, me) { return list.filter(function (r) { return isOf(r, me) }).pop() || null }
  // left is the last open round whose tab is closed, or null: a tab that opens goes on with it.
  const left = function (list, alive) { return list.filter(function (r) { return open(r) && r.tab !== undefined && !alive.has(r.tab) }).pop() || null }

  // Re-read under the recovery lock. A card can outlive both its revision and its owner.
  function withClosedOwner(ownerLock, claim) {
    return navigator.locks.request('gocoder-left', () => navigator.locks.request(ownerLock, {ifAvailable:true}, lock =>
      lock ? claim() : 'The original tab is still open. Close it and try again.'))
  }
  function transfer(round, tab) {
    const revoked = [...new Set([...(round.revoked || []), round.tab])].filter(id => id !== tab)
    return {...round, tab, revoked, rev:(round.rev || 0) + 1}
  }
  function resumeProblem(list, wanted, me, source) {
    if (current(list, me)) return 'Finish this tab’s current round first.'
    const r = list.find(item => item.id === wanted.id)
    if (!r || r.state !== 'working' || !r.tab || r.tab !== wanted.tab || r.rev !== wanted.rev) return 'The round changed. Reopen Rounds and check its owner.'
    const name = r.scope || r.project || r.plan?.project || 'gocoder'
    const saved = r.checkout || (name === 'gocoder' && {name, host:'github.com', repo:'gocoderio/gocoder', ref:'test'})
    if (!source || !saved || !saved.repo || !saved.ref || name !== source.name ||
        ['name','host','repo','ref'].some(k => saved[k] !== source[k]) ||
        (r.issue && (source.host !== 'github.com' || r.issue.repo !== source.repo)) ||
        (r.repo && r.repo !== source.repo) || (r.project && r.project !== name) || (r.plan?.project && r.plan.project !== name)) {
      return 'Cannot verify the original checkout. Open the same repository and branch in its original session.'
    }
    return ''
  }

  // next is the round that the second chat gets: the review that waits the longest, in a tab that is open. Those that
  // only the person can answer (why, forPerson) come after all others, so that they never keep the others waiting.
  // Without a review it is the last round.
  function next(list, alive) {
    const reviews = list.filter(function (r) { return r.state === 'review' && (r.tab === undefined || alive.has(r.tab)) })
      .sort(function (a, b) { return (a.shownAt || 0) - (b.shownAt || 0) })
    return reviews.find(function (r) { return !r.why && !r.forPerson }) || reviews[0] || list[list.length - 1] || null
  }

  // turn says which round a question is about, and whether the tab me answers it: the tab of the round, or when that is
  // closed, or there is none, the first of the open tabs. id is the round that the question names, or ''.
  function turn(list, alive, me, id) {
    const round = id ? list.find(function (r) { return r.id === id }) || null : next(list, alive)
    const tabs = Array.from(alive).concat(alive.has(me) ? [] : [me]).sort()
    const speaker = round && round.tab !== undefined && alive.has(round.tab) ? round.tab : tabs[0]
    return { round: round, speaks: speaker === me, gone: open(round) && round.tab !== undefined && !alive.has(round.tab) }
  }

  // counts says whether an answer of the second chat counts for a round: { again } with the result when it was given
  // before, { fail } with why not, or {}. shownAt and version are those of the review that it read, when it says them.
  function counts(round, answer, version) {
    if (round && round.answer && answer.id && round.answer.id === answer.id) return { again: round.answer.result }
    if (!round || round.state !== 'review') return { fail: 'missing' }
    if (answer.shownAt !== undefined && answer.shownAt !== round.shownAt) return { fail: 'changed' }
    if (answer.version && answer.version !== version) return { fail: 'changed' }
    return {}
  }

  return { open: open, isOf: isOf, current: current, latest: latest, left: left, transfer, resumeProblem, withClosedOwner, next: next, turn: turn, counts: counts }
})()
// rules: end
