// Rounds: the loop of an agent that improves a project, as the person sees and steers it. A round
// starts with a goal (gocoder.rounds.start), collects what its calls changed and checked, and ends in
// a review in the page: the diff in the place of the editor, with Approve & commit, Send back to the
// agent and Discard. The person decides there; the agent waits for the answer with gocoder.rounds.answer.
// While a round runs, a strip says that the agent is working, and Take over stops its calls until the
// person gives the controls back. Every round is kept in this browser; the newest 30 keep their changes.
async function checkRoundIssue(issue, scope) {
  const latest = await lookupRoundIssue(issue.repo, issue.number, scope)
  if (typeof latest === 'string') return latest
  if (latest.title !== issue.title || latest.body !== issue.body) return 'Issue changed. Recheck the original request with the developer.'
  return ''
}

async function lookupRoundIssue(repo, number, scope) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !Number.isSafeInteger(number)) return 'Invalid issue reference.'
  try {
    const response = await fetch('https://api.github.com/repos/' + repo + '/issues/' + number, {credentials:'omit', cache:'no-store', redirect:'error'})
    if (response.ok || [401,403,404].includes(response.status)) {
      const latest = response.ok ? await response.json() : (await github('issues', {repo,number}, 20000)).issues[0]
      if (!latest) return 'Issue is closed or no longer available.'
      const source = checkoutIdentity(scope)
      if (projectBar.active() !== scope || source?.host !== 'github.com' || source.repo !== repo) return 'Repository changed during issue check.'
      if (latest.number !== number || latest.pull_request || latest.state !== 'open') return 'Issue is closed or no longer available. Reassess before continuing.'
      return {repo, number, title:latest.title, body:latest.body || ''}
    }
  } catch {}
  return 'Cannot verify the GitHub issue. Retry before proceeding.'
}

function showIssueLabel(node, issue) {
  if (!issue || !/^[\w.-]+\/[\w.-]+$/.test(issue.repo) || !Number.isSafeInteger(issue.number)) return
  const link = document.createElement('a')
  link.href = 'https://github.com/' + issue.repo + '/issues/' + issue.number
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  link.textContent = '#' + issue.number
  node.replaceChildren(link, ' · ' + issue.title)
  node.dataset.issue = JSON.stringify({repo:issue.repo, number:issue.number, title:issue.title})
}

const rounds = (function () {
  const KEY = 'gocoder.rounds'
  // Every round is kept, so that the count goes up with each one: its goal, summary and commit are
  // small. Its diff is what takes room, and only the newest MAX_WITH_DIFF keep theirs; an older round
  // links to its commit (Doug 2026-12-16). They were the last 30, and the count stayed at 30.
  const MAX_WITH_DIFF = 30
  const MAX_DIFF = 20000 // characters of a round's diff that are kept
  let paused = false
  let strip = null
  let drawer = null
  let pending = null // the person's answer to the last review, once they have given it
  let only = '' // selected repository, or '' for all
  const waiting = [] // the calls of gocoder.rounds.answer that wait for it
  // The marks rules: start and rules: end are around what decides who approves: see reviewer.js.
  // rules: start
  // The pass of the one commit that Approve & commit makes (Doug 2026-12-19), until that commit takes it:
  // gocoder.repo.commit and gocoder.self.commit refuse every other call, so an agent never commits by itself.
  let approving = null
  let answering = false // while an answer to a review is carried out
  // byPerson has a button do fn for the person's own click or key, and not for click() of a script: an answer is
  // theirs. It is a listener, not onclick, which a script could call with an event of its own making.
  const byPerson = function (button, fn) {
    button.addEventListener('click', function (event) { if (event.isTrusted) fn() })
  }
  // rules: end
  let theirs = '' // the id of the round whose review a second chat has: see showSecond
  let planPanel = null // the plan that waits for the person's yes: see showPlan

  // A tab updates only its round. A stale snapshot of a different round cannot erase a start.
  // Older workspaces keep their history in KEY. Individual records take precedence.
  const prefix = KEY + '.record.'
  function records(storage) {
    function read() {
      const list = JSON.parse(storage.getItem(KEY) || '[]')
      const byID = new Map(list.map(r => [r.id, r]))
      for (const key of Object.keys(storage)) {
        if (!key.startsWith(prefix)) continue
        const r = JSON.parse(storage.getItem(key))
        if (r && (!byID.has(r.id) || (byID.get(r.id).rev || 0) <= (r.rev || 0))) byID.set(r.id, r)
      }
      return [...byID.values()].sort((a, b) => a.started - b.started)
    }
    // Revision keys prevent a delayed legacy update from replacing a later takeover.
    function persist(r) {
      const root = prefix + r.id
      const rev = r.rev || 0
      storage.setItem(root + ':' + rev, JSON.stringify(r))
      for (const k of Object.keys(storage)) {
        if (k.startsWith(root + ':') && Number(k.slice(root.length + 1)) < rev) storage.removeItem(k)
      }
    }
    function write(r) {
      persist(r)
      reconcile()
    }
    function reconcile() {
      // The original list routes reviews in older editors. Its write is best effort.
      try {
        const tracked = new Set(Object.keys(storage).filter(k => k.startsWith(prefix)).map(k => k.split(':')[0]))
        const next = JSON.stringify(read().map(item => {
          const root = prefix + item.id
          const saved = storage.getItem(root + ':' + (item.rev || 0))
          if (!tracked.has(root) && !reviewProto.open(item)) return item
          if (!saved) persist(item)
          return withoutDiff(item)
        }))
        if (storage.getItem(KEY) === next) return false
        storage.setItem(KEY, next)
        return true
      } catch { return false }
    }
    function start(r, prepare) {
      const list = read()
      const other = openForRepository(list, r)
      if (other) return other
      for (const old of list.slice(0, 1 - MAX_WITH_DIFF)) {
        if (old.diff && !reviewProto.open(old) && storage.getItem(prefix + old.id + ':' + (old.rev || 0))) persist(withoutDiff(old))
      }
      if (prepare) prepare()
      write(r)
      return null
    }
    return { read, write, start, reconcile }
  }
  const load = function () {
    if (SHARED) return records(localStorage).read()
    try { return JSON.parse(localStorage.getItem(KEY)) || [] } catch (err) { return [] }
  }
  function transferRecord(list, round) {
    if (SHARED) records(localStorage).write(round)
    else localStorage.setItem(KEY, JSON.stringify(list))
  }
  const withoutDiff = function (round) { const copy = Object.assign({}, round); delete copy.diff; return copy }
  // The tab (Doug 2026-12-25). Each tab with GoCoder open has its own copy of the files, so a round belongs to the tab that
  // made it: only that tab changes it. me is this tab's id, which it keeps when it loads again. While the tab is open it
  // holds a lock with that id, which the browser frees however the tab ends: see js/reviewproto.js. A preview with files of
  // its own, and a frame such as that of the tests, are apart from the person's tabs.
  const SHARED = window.top === window && (!location.pathname.startsWith('/preview/') || !!globalThis.gocoderUsesRealFiles)
  const TAB = 'gocoder.tab'
  const LOCK = 'gocoder-tab-'
  let me = Math.random().toString(36).slice(2, 12)
  if (SHARED) try { me = sessionStorage.getItem(TAB) || me; sessionStorage.setItem(TAB, me) } catch (err) {}
  // hold takes the lock of a tab, and resolves to whether it got it within ms.
  function hold(id, ms) {
    return new Promise(function (resolve) {
      const stop = new AbortController()
      const timer = setTimeout(function () { stop.abort() }, ms)
      navigator.locks.request(LOCK + id, { signal: stop.signal }, function () {
        clearTimeout(timer)
        resolve(true)
        return new Promise(function () {}) // until the tab ends
      }).catch(function () { resolve(false) })
    })
  }
  // alive resolves to the ids of the tabs that are open.
  async function alive() {
    if (!SHARED || !navigator.locks) return new Set([me])
    const held = (await navigator.locks.query()).held
    return new Set(held.filter(function (l) { return l.name.startsWith(LOCK) }).map(function (l) { return l.name.slice(LOCK.length) }).concat([me]))
  }
  const RESUME = 'gocoder.resumeRound'
  let recoveryNote = ''
  let holding = false
  function recoverySource() {
    const name = projectBar.active()
    if (!name || !checkout.locked || !checkout.allows(name)) return null
    return checkoutIdentity(name)
  }
  // Hold the former owner's lock through the synchronous read and write, including
  // when that tab is racing to reopen. Never queue behind a live owner.
  async function recover(wanted, reload) {
    if (!holding || !navigator.locks) return 'Cannot check tab ownership. Use a browser with Web Locks.'
    return reviewProto.withClosedOwner(LOCK + wanted.tab, async () => {
      const list = load()
      const problem = reviewProto.resumeProblem(list, wanted, me, recoverySource())
      if (problem) return problem
      if (fileStore.problem()) return 'Resolve the file storage error before resuming.'
      if (reload) {
        // Do not save this tab over files written by the former owner.
        if (!fileStore.readyForRecovery()) return 'This tab has pending changes. Resolve them before resuming.'
        sessionStorage.setItem(RESUME, JSON.stringify(wanted))
        location.reload()
        return ''
      }
      const round = list.find(r => r.id === wanted.id)
      round.tab = me
      round.rev = (round.rev || 0) + 1
      transferRecord(list, round)
      return ''
    })
  }
  // The owner and its file generation are published in one localStorage write.
  function fileVersions(list = load()) {
    const versions = new Map()
    for (const r of list) if (r.fileGeneration) {
      const root = '/' + PROJECTS + '/' + r.fileGeneration.project
      versions.set(root, Math.max(versions.get(root) || 0, r.fileGeneration.number))
    }
    return versions
  }
  let taking = false
  function revoked(name) {
    return load().some(r => r.tab !== me && reviewProto.open(r) && r.revoked?.includes(me) &&
      (r.scope || r.project || r.plan?.project || 'gocoder') === name)
  }
  async function takeOver(wanted) {
    if (!holding || taking) return 'Cannot verify this tab’s ownership.'
    taking = document.body.inert = true
    try {
      await navigator.locks.request('gocoder-left', async () => {
        const validate = () => {
          const list = load()
          const problem = reviewProto.resumeProblem(list, wanted, me, recoverySource())
          if (problem) throw Error(problem)
          if (!fileStore.readyForRecovery()) throw Error('Resolve this tab’s pending changes first.')
          return list
        }
        validate()
        const project = recoverySource().name
        await fileStore.protectProject(project, number => {
          const list = validate()
          const i = list.findIndex(r => r.id === wanted.id)
          list[i] = reviewProto.transfer(list[i], me)
          list[i].fileGeneration = {project, number}
          transferRecord(list, list[i])
        })
        location.reload()
      })
      return 'Reloading saved files…'
    } catch (err) {
      taking = document.body.inert = false
      return err.message
    }
  }
  function resumeControl(card, round) {
    const button = element('button', 'Resume round')
    if (SHARED && navigator.locks) alive().then(ids => {
      if (ids.has(round.tab)) {
        button.textContent = 'Take over round'
        note.textContent = 'This round is open in another tab.'
      }
    })
    const note = element('div', 'Reload saved files and resume if the original tab has closed.', 'rdMeta')
    note.setAttribute('role', 'status')
    byPerson(button, async function () {
      button.disabled = true
      try {
        await settled
        if (current()) { note.textContent = 'Finish this tab’s current round first.'; return }
        const wanted = {id:round.id, tab:round.tab, rev:round.rev}
        if (button.textContent === 'Take over round') {
          note.textContent = 'Continue from the last saved version? Unsaved changes in the other tab may be lost.'
          const proceed = element('button', 'Confirm takeover'), cancel = element('button', 'Cancel')
          button.hidden = true
          byPerson(cancel, () => {
            button.hidden = false
            note.textContent = 'This round is open in another tab.'
          })
          byPerson(proceed, async () => {
            proceed.disabled = cancel.disabled = true
            note.textContent = await takeOver(wanted)
            button.hidden = false
          })
          note.append(proceed, cancel)
        } else note.textContent = await recover(wanted, true) || 'Reloading saved files…'
      } catch { note.textContent = 'Could not verify ownership or saved files. Check browser storage and retry.' }
      finally { button.disabled = false }
    })
    card.append(button, note)
  }
  // settled is once this tab has its id. A tab that the browser made as a copy of another has the other's id, and takes a new
  // one. A tab that opens goes on with a round whose tab was closed: it has just loaded the files.
  const settled = (async function () {
    if (!SHARED || !navigator.locks) return
    if (!await hold(me, 1500)) {
      me = Math.random().toString(36).slice(2, 12)
      try { sessionStorage.setItem(TAB, me) } catch (err) {}
      if (!await hold(me, 1500)) return
    }
    holding = true
    const requested = sessionStorage.getItem(RESUME)
    if (requested) {
      sessionStorage.removeItem(RESUME)
      await engineFirstReady
      try { recoveryNote = await recover(JSON.parse(requested), false) }
      catch { recoveryNote = 'Could not resume. Check browser storage and reopen Rounds.' }
      return
    }
    await engineFirstReady
    await navigator.locks.request('gocoder-left', async function () {
      const live = await alive()
      const list = load()
      const mine = current() ? null : reviewProto.left(list, live)
      if (!mine) return
      await navigator.locks.request(LOCK + mine.tab, {ifAvailable:true}, lock => {
        if (!lock || current()) return
        const fresh = load()
        const next = fresh.find(r => r.id === mine.id)
        if (!next || next.tab !== mine.tab || next.rev !== mine.rev || !reviewProto.open(next)) return
        if (next.state === 'working' && reviewProto.resumeProblem(fresh, mine, me, recoverySource())) return
        next.tab = me
        next.rev = (next.rev || 0) + 1
        transferRecord(fresh, next)
      })
    })
  })().catch(function () {})
  const save = function (list) {
    const kept = list.map(function (round, i) { return i < list.length - MAX_WITH_DIFF && 'diff' in round ? withoutDiff(round) : round })
    try { localStorage.setItem(KEY, JSON.stringify(kept)) } catch (err) {
      // The browser's storage is full: the rounds are kept, without the changes of all but the newest.
      try { localStorage.setItem(KEY, JSON.stringify(kept.map(function (round, i) { return i < kept.length - 1 ? withoutDiff(round) : round }))) } catch (err2) {}
    }
    showDrawer()
    showStrip()
  }
  const current = function () { return reviewProto.current(load(), me) }
  // An older round can become current again. Keep its original start time for history.
  function latest() {
    const list = load()
    return reviewProto.current(list, me) || reviewProto.latest(list.sort((a, b) =>
      (a.resumedAt || a.started) - (b.resumedAt || b.started)), me)
  }
  const update = function (id, change) {
    const list = load()
    const round = list.find(function (r) { return r.id === id })
    if (!round || !reviewProto.isOf(round, me)) return null // that of another tab is not for this one to change
    if (round.state === 'paused' || 'goal' in change || 'objective' in change) return null
    if (change.plan || change.state) lastCall = null
    Object.assign(round, change, { rev: (round.rev || 0) + 1 })
    if (SHARED) {
      records(localStorage).write(round)
      showDrawer()
      showStrip()
    } else save(list)
    return round
  }
  const seconds = function (ms) { return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s' }
  const element = function (tag, text, className) {
    const e = document.createElement(tag)
    if (text !== undefined) e.textContent = text
    if (className) e.className = className
    return e
  }

  const css = document.createElement('style')
  css.textContent = [
    // The strip is beside the name of GoCoder, and ends before the links of the head: see showStrip.
    '#roundStrip { position: fixed; top: 0; left: 220px; z-index: 75; box-sizing: border-box; display: flex; gap: 10px; align-items: center; height: 23px;',
    '  max-width: 92vw; padding: 0 10px; background: #e8f0fe; border: 1px solid #aecbfa; border-top: none; border-radius: 0 0 8px 8px;',
    '  font: 12px system-ui, sans-serif; color: #174ea6 }',
    '#roundStrip span { cursor: pointer } #roundStrip span:hover { text-decoration: underline }',
    '#roundStripMore { position: fixed; top: 25px; left: 220px; z-index: 79; box-sizing: border-box; width: min(460px, calc(100vw - 228px)); max-height: 60vh; overflow-y: auto; padding: 10px 12px; white-space: pre-wrap; overflow-wrap: anywhere;',
    '  background: #fff; border: 1px solid #aecbfa; border-radius: 6px; box-shadow: 0 4px 16px rgba(0,0,0,.18); font: 13px/1.45 system-ui, sans-serif; color: #222 }',
    '#roundStrip.paused { background: #fef7e0; border-color: #f9d977; color: #7a5b00 }',
    '#roundStrip.reviewing { background: #e6f4ea; border-color: #a8dab5; color: #0d652d } #roundStrip [hidden] { display: none }',
    '#roundStrip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap }',
    '#roundStrip button, #roundsDrawer button, .rvBar button { font: inherit; padding: 2px 10px; border-radius: 4px; border: 1px solid #999; background: #fff; cursor: pointer }',
    '#roundStrip button { flex: none; white-space: nowrap; font-size: 11px; line-height: 15px; padding: 0 8px }',
    '#roundsButton { margin-left: 8px; font: 12px system-ui, sans-serif; padding: 1px 8px; border-radius: 10px; border: 1px solid #bbb; background: #fff; cursor: pointer }',
    '#roundsDrawer { position: fixed; top: 100px; right: 8px; bottom: 40px; width: min(420px, 92vw); overflow-y: auto; z-index: 65; background: #fff;',
    '  border: 1px solid #ccc; border-radius: 6px; box-shadow: 0 4px 16px rgba(0,0,0,.18); font: 13px/1.45 system-ui, sans-serif }',
    '#roundsDrawer .rdHead { position: sticky; top: 0; display: flex; align-items:center; gap:6px; padding: 6px 10px; background: #f6f8fa; border-bottom: 1px solid #ddd; font-weight: 600 }',
    '#roundActions { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:8px; padding:8px 10px; border-bottom:1px solid #ddd }',
    '#roundActions button { color:#245898; font:inherit; background:none; border:0; padding:0; text-decoration:none; cursor:pointer }',
    '#roundActions :is(a,button):hover { text-decoration:underline } #roundActions [role=status]:empty { display:none }',
    '#roundActions iframe, #roundActions [role=status] { flex:0 0 100%; border:0 } #roundActions iframe { height:340px; width:100% }',
    '#roundChanges:empty { display:none } #roundChanges button { font:inherit; font-weight:400; cursor:pointer }',
    '#roundsDrawer .rdHead select { font: 12px system-ui, sans-serif; min-width:0; max-width: 60% }',
    '#roundsDrawer .rdBacklog { margin: 10px; font: 14px system-ui; overflow-wrap: anywhere } #roundsDrawer .rdBacklog summary { cursor:pointer } #roundsDrawer .rdBacklog > summary { font-weight:600 }',
      '#roundsDrawer .rdIssue { display:grid; grid-template-columns:auto 1fr auto; align-items:start; gap:8px; border-top:1px solid #ddd; padding:10px 0 } #roundsDrawer .rdIssue p { white-space:pre-wrap; font-size:13px } #roundsDrawer .rdIssue button { white-space:nowrap }',
      '#roundsDrawer .rdCard { margin: 8px; padding: 8px 10px; border: 1px solid #e3e3e3; border-left: 4px solid #999; border-radius: 4px }',
    '#roundsDrawer .rdCard.working { border-left-color: #1a73e8 } #roundsDrawer .rdCard.review { border-left-color: #f9ab00 }',
    '#roundsDrawer .rdCard.committed { border-left-color: #188038 } #roundsDrawer .rdCard.discarded, #roundsDrawer .rdCard.failed { border-left-color: #c5221f }',
    '#roundsDrawer .rdGoal { font-weight: 600 } #roundsDrawer .rdMeta { color: #555; font-size: 12px }',
    '#roundsDrawer .rdState { float: right; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: #555 }',
    '.rvBar { position: sticky; top: 33px; z-index: 1; box-sizing: border-box; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; background: #e6f4ea;',
    '  border-bottom: 2px solid #188038; font: 13px system-ui, sans-serif }',
    '.rvBar textarea { font: 13px/1.4 system-ui, sans-serif; width: 100%; box-sizing: border-box; min-height: 4em; max-height: 40vh; resize: vertical; padding: 4px 6px }',
    '.rvBar .rvButtons { display: flex; flex-wrap: wrap; gap: 6px; align-items: center }',
    '.rvBar button.rvMain { background: #188038; border-color: #188038; color: #fff }',
    '.rvBar a.rvSignIn { align-self: flex-start; background: #24292f; color: white; padding: 5px 10px; border-radius: 5px; font-weight: 600; text-decoration: underline }',
    '.rvBar .rvNote { color: #555 } .rvBar > * { flex: none }',
    // The question of a commit, large, so that it is not taken for the plan (Doug 2026-12-24). Not while a second chat has it.
    '.rvAsk { font-size: 20px; line-height: 1.3; font-weight: 700; color: #0d652d; overflow-wrap: anywhere } .rvAsk div { font-size: 14px; font-weight: 600; color: #333 }',
    '.rvBar.rvTheirs { background: #fffbeb; border-bottom: 1px solid #f2d48a } .rvBar.rvTheirs .rvAsk { display: none }',
    '.rvBar .rvDeploy, #roundsDrawer .rdDeploy { color: #7a5b00; background: #fef7e0; border: 1px solid #f9d977; border-radius: 4px; padding: 2px 6px }',
    '.rvBar button[aria-busy] { display: inline-flex; align-items: center; justify-content: center; gap: 6px; white-space: nowrap }',
    // A faint ring with a quarter of it solid, which turns.
    '.rvBar .rvSpin { flex: none; min-height: 0; box-sizing: border-box; width: 12px; height: 12px; border: 2px solid rgba(127, 127, 127, .35); border-top-color: currentColor; border-radius: 50%; animation: rvSpin .7s linear infinite }',
    '@keyframes rvSpin { to { transform: rotate(360deg) } }',
    '@media (prefers-reduced-motion: reduce) { .rvBar .rvSpin { animation-duration: 2.4s } }',
    // What a second chat does with the review (js/reviewer.js). While it has it, the person's own answer is less loud.
    '.rvSecond { padding: 6px 8px; background: #e8f0fe; border: 1px solid #aecbfa; border-radius: 4px; color: #174ea6 }',
    '.rvSecond .rvHead { font-weight: 600 }',
    '.rvBar.rvTheirs button.rvMain { background: #fff; border-color: #999; color: #333 } .rvBar.rvTheirs .rvButtons button { font-size: 11px; padding: 1px 7px }',
    // A change to the rules of approval has a warning (Doug 2026-12-23), but the question and its button look as always: a
    // red one was not recognized as that of a commit (2026-12-24). See rulesBox.
    '.rvRules { padding: 6px 10px; background: #fef7e0; border: 1px solid #f9ab00; border-radius: 4px; color: #5f4300 }',
    '.rvRules .rvHead { font-weight: 700 } .rvRules ul { margin: 4px 0; padding-left: 18px; font: 12px/1.5 ui-monospace, monospace }',
    '.rvPast { color: #555 } .rvPast summary { cursor: pointer } .rvPast div { white-space: pre-wrap; max-height: 40vh; overflow-y: auto; padding: 4px 0 4px 14px }',
    // The latest notice and its timestamp: see tell.
    '#roundNotices .rnWords { font-weight: 600 } #roundNotices .rnMore { white-space: pre-wrap; overflow-wrap: anywhere; color: #444 }',
    '#roundsDrawer .rnSound { font: inherit; padding: 1px 8px; border-radius: 4px; border: 1px solid #999; background: #fff; cursor: pointer }',
    // The plan of a round, for the person's yes before anything changes: see showPlan.
    '#planPanel { position: fixed; top: 34px; right: 8px; width: min(440px, 92vw); max-height: 70vh; overflow-y: auto; z-index: 76; box-sizing: border-box;',
    '  display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; background: #fffbeb; border: 1px solid #f2d48a; border-radius: 6px;',
    '  box-shadow: 0 4px 16px rgba(0,0,0,.18); font: 13px/1.45 system-ui, sans-serif }',
    '.agLate { padding: 6px 8px; background: #fce8e6; border: 1px solid #f28b82; border-radius: 4px; color: #a50e0e }',
    '#planPanel .plGoal { font-weight: 600 } #planPanel .rvNote { color: #555 }',
    '#planPanel ul { margin: 0; padding-left: 18px; font: 12px/1.5 ui-monospace, monospace } #planPanel .plChanges { white-space: pre-wrap }',
    '#planPanel textarea { font: inherit; min-height: 3em; padding: 4px 6px; box-sizing: border-box; width: 100% }',
    '#planPanel > * { flex: none } #planPanel .rvButtons { position: sticky; bottom: -10px; display: flex; gap: 6px; margin: 0 -12px -10px; padding: 8px 12px; background: #fffbeb; border-top: 1px solid #f2d48a }',
    '#planPanel button { font: inherit; padding: 2px 10px; border-radius: 4px; border: 1px solid #999; background: #fff; cursor: pointer }',
    '#planPanel button.rvMain { background: #188038; border-color: #188038; color: #fff }',
  ].join('\n')
  document.head.appendChild(css)

  // titled puts words in front of the title of the tab, or takes them away with ''.
  const titled = function (words) { tabTitle({ words: words }) }

  // The notices (Doug 2026-12-23): what a second chat did, and when the person is needed. The latest survives
  // a reload, such as that of each commit to GoCoder. The browser
  // pane of the Claude app has no notifications of the system, so they are in the page, with a sound.
  const NOTICES = 'gocoder.notices' // in sessionStorage: this tab's
  const SOUND = 'gocoder.sound'     // in localStorage: 'off', or nothing
  const MOST_NOTICES = 1 // superseded notices belong in Steps
  const TITLES = { start: 'Review started', back: 'Sent back', commit: 'Committed', needed: 'You are needed', live: 'Deployed', failed: 'Deploy failed', alone: 'Tell the agent' }
  const ownTab = window.top === window // a frame, such as that of the tests, has the same sessionStorage
  let notices = []
  if (ownTab) try { notices = JSON.parse(sessionStorage.getItem(NOTICES)) || [] } catch (err) {}
  function setNotices(list) {
    notices = list.slice(-MOST_NOTICES)
    if (ownTab) try { sessionStorage.setItem(NOTICES, JSON.stringify(notices)) } catch (err) {}
    showNotices()
  }
  // What only said that a review waits, or runs, is over once it is answered.
  const lasting = function (n) { return n.kind !== 'start' && n.kind !== 'needed' }
  // tell shows a notice: kind is start, back, commit, needed, live or failed, more is the note, if any, and title is for the tab.
  function tell(kind, words, more, title, project) {
    setNotices(notices.filter(lasting).concat([{ kind: kind, words: words, more: more || '', at: Date.now(), project, round: project ? undefined : latest()?.id }]))
    titled(title || TITLES[kind])
    if (kind === 'needed' || kind === 'failed') after.chime(kind)
  }
  function showNotices() {
    let box = document.querySelector('#roundNotices')
    if (notices.length === 0) {
      window.showAgentNotices(null, null)
      if (box) box.remove()
      return
    }
    if (!box) {
      box = element('li')
      box.id = 'roundNotices'
      box.setAttribute('role', 'status')
    }
    // Older tabs saved up to three notices. Restore them in order.
    notices.forEach(function (notice) { window.showAgentNotices(box, notice) })
    notices = notices.slice(-MOST_NOTICES)
    box.textContent = ''
    notices.slice().reverse().forEach(function (notice) {
      const one = box.appendChild(element('div', undefined, 'rnOne ' + notice.kind))
      const words = element('span', notice.words, 'rnWords')
      if (notice.more) {
        const details = one.appendChild(element('details'))
        details.appendChild(element('summary')).append(words)
        details.appendChild(element('div', notice.more, 'rnMore'))
      } else one.append(words)
      one.prepend(element('span', new Date(notice.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), 'aaAt'))
    })
  }
  // An answer that the person gave while no agent waited for it (Doug 2026-12-24: he approved, and the agent did
  // not see it). While the agent is still to look, the person reads when it does, and has nothing to do (Doug 2026-12-25: he
  // was asked to tell it, between two looks). Only an agent that is late has to be told: a page cannot wake a chat.
  // unheard is kept with the round, as the page loads again after a commit to GoCoder.
  function alone(id) {
    update(id, { unheard: true })
    askToTell()
  }
  let telling = null
  function askToTell() {
    clearTimeout(telling)
    telling = setTimeout(late, after.patience)
    function late() {
      const round = latest()
      const got = round && round.unheard && saved()
      if (!got) return
      const until = due(round) + after.grace
      if (until > Date.now()) {
        setNotices(notices.filter(function (n) { return n.kind !== 'alone' }).concat([{ kind: 'alone', words: 'Your answer is saved. You do not need to do anything.', more: 'The agent looks again by ' + new Date(due(round)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + ', and then goes on.', at: Date.now() }]))
        telling = setTimeout(late, until - Date.now())
        return
      }
      const words = { checkpoint: 'saved locally', approved: 'committed', plan_approved: 'plan approved', changes: 'sent back', plan_changes: 'plan sent back', discarded: 'discarded' }[got.answer]
      setNotices(notices.filter(function (n) { return n.kind !== 'alone' }).concat([{ kind: 'alone', words: 'Your answer is saved, but the agent is late, and did not come for it. To wake it, write in its chat: ' + words, at: Date.now() }]))
      titled(TITLES.alone)
    }
  }
  // heard is for each call with which an agent learns of the answer, or goes on.
  function heard() {
    clearTimeout(telling)
    const round = latest()
    if (round && round.unheard) update(round.id, { unheard: false })
    if (!notices.some(function (n) { return n.kind === 'alone' })) return
    setNotices(notices.filter(function (n) { return n.kind !== 'alone' }))
    if (notices.length === 0) titled('')
  }
  // saved is the person's last answer as the newest round has it, or null: pending is gone after a load, such as
  // the one after each commit to GoCoder itself.
  function saved() {
    const round = latest()
    if (!round) return null
    const last = (round.reviews || []).slice(-1)[0]
    if (round.state === 'submitted') return { id: round.id, answer: 'submitted', url: round.url, commit: round.commit, author: round.author }
    if (round.state === 'recovered' || round.state === 'needs-review') return { id: round.id, answer: round.state, committed: false }
    if (round.state === 'checkpoint') return { id: round.id, answer: 'checkpoint', checkpoint: round.checkpoint, committed: false, error: round.pushError }
    if (round.state === 'committed' && round.commit) return Object.assign({ id: round.id, answer: 'approved', commit: round.commit, url: round.url }, last && last.answer === 'approve' ? { by: 'reviewer', note: last.note } : {})
    if (round.state === 'discarded') return { id: round.id, answer: 'discarded' }
    if (round.state !== 'working') return null
    const plan = round.plan
    if (round.sentBack && !(plan && plan.answered > round.sentBackAt)) return { id: round.id, answer: 'changes', feedback: round.feedback }
    if (plan && plan.state === 'approved' && !plan.small && !plan.ahead) return { id: round.id, answer: 'plan_approved' }
    return plan && plan.state === 'changes' ? { id: round.id, answer: 'plan_changes', feedback: plan.feedback } : null
  }
  // lookAgain says in how many seconds an agent looks again when nothing is there for it yet, as a number of its own and in the
  // first words of the hint (Doug 2026-12-25: an agent looked every 5 minutes, and missed his click by 3 seconds). since is
  // when the wait began.
  // later is for a second chat with nothing to review. An agent whose plan or review waits for an answer looks each minute
  // then, not every 5 (Doug 2026-12-25).
  const LOOK = { soon: 30, waits: 60, later: 300, while: 600000 }
  function lookAgain(since, waits) {
    const seconds = Date.now() - (since || Date.now()) < LOOK.while ? LOOK.soon : waits ? LOOK.waits : LOOK.later
    return { lookAgain: seconds, hint: 'Look again in ' + (seconds < 120 ? seconds + ' seconds' : seconds / 60 + ' minutes') + '.' }
  }
  // What an agent has to know before it stops waiting.
  const NO_WAKE = ' Keep your turn active: do not end your turn to wait, and do not ask the person to tell you that they clicked. Wait outside the browser for the suggested interval, then check gocoder.rounds.answer({ wait: 200 }). Do not schedule developer chat reminders.'
  // Older clients may still supply a wake name.
  const NONE = 'none'
  const wakeOf = function (options) { return options.wake === undefined ? NONE : typeof options.wake === 'string' ? options.wake.trim().slice(0, 200) : '' }
  function noWake(name, options) {
    if (!after.strict || wakeOf(options)) return null
    return { ok: false, error: { kind: 'wake', message: 'gocoder.rounds.' + name + ': invalid wake value' },
      hint: 'Omit wake or supply a nonempty string.' }
  }
  const waits = function (round) { return !!round && (round.state === 'review' || round.state === 'working' && !!round.plan && round.plan.state === 'waiting') }
  function due(round) {
    const shown = round.plan && round.plan.at > (round.shownAt || 0) ? round.plan.at : round.shownAt || 0
    return Math.max(round.looks || 0, shown + LOOK.waits * 1000)
  }
  const lateness = function (round) { return Math.max(0, Date.now() - due(round)) }
  const minutes = function (ms) { const n = Math.max(1, Math.round(ms / 60000)); return n + (n === 1 ? ' minute' : ' minutes') }
  // lookLine puts in a plan or a review what the person has to know of the agent that waits, and keeps it as it is now.
  function lookLine(id) {
    const line = element('div', undefined, 'agLate')
    line.setAttribute('role', 'status')
    const show = function () {
      const round = load().find(function (r) { return r.id === id })
      if (!round) return
      const late = waits(round) && lateness(round) > after.grace
      const words = late ? 'The agent is ' + minutes(lateness(round)) + ' late to look for your answer. Your answer is kept. Write in its chat to resume.' : ''
      if (line.textContent !== words) line.textContent = words
      line.hidden = !words
    }
    show()
    const timer = setInterval(function () { if (line.isConnected) show(); else clearInterval(timer) }, after.shows)
    return line
  }

  const silent = function () { try { return localStorage.getItem(SOUND) === 'off' } catch (err) { return false } }
  function soundButton() {
    const button = element('button', undefined, 'rnSound')
    const show = function () { button.textContent = silent() ? 'Turn the sound on' : 'Turn the sound off' }
    button.type = 'button'
    button.onclick = function () {
      try { if (silent()) localStorage.removeItem(SOUND); else localStorage.setItem(SOUND, 'off') } catch (err) {}
      document.querySelectorAll('.rnSound').forEach(function (b) { b.textContent = silent() ? 'Turn the sound on' : 'Turn the sound off' })
      show()
    }
    show()
    return button
  }

  // showSecond puts above a review what a second chat does with it, second by second. why is why only
  // the person can answer it, or ''.
  function showSecond(bar, round, why) {
    const box = element('div', undefined, 'rvSecond')
    if (why) {
      box.appendChild(element('div', 'This one is for you to answer.', 'rvHead'))
      box.appendChild(element('div', 'The second chat leaves it to you: ' + why + '.'))
      bar.prepend(box)
      return
    }
    theirs = round.id
    bar.classList.add('rvTheirs')
    const heading = () => {
      const latest = current()
      if (latest && reviewer.busy(latest)) return 'Review in progress. No decision recorded yet.'
      if (!latest || !latest.acknowledgedAt) return 'Waiting for the reviewer to acknowledge this round.'
      return 'Picked up. No recent review activity or decision recorded. Check the reviewer chat.'
    }
    const head = box.appendChild(element('div', heading(), 'rvHead'))
    const now = box.appendChild(element('div', reviewer.words(round), 'rvNow'))

    const yours = function () {
      theirs = ''
      if (bar.hidden) { showReview(current()); return }
      bar.classList.remove('rvTheirs')
      box.remove()
      showStrip()
      titled('Review ready')
    }

    bar.prepend(box)
    showStrip()
    let told = false
    const timer = setInterval(function () {
      if (!box.isConnected) return clearInterval(timer)
      if (!reviewer.info().on) return yours()
      const latest = current()
      if (!latest || latest.id !== round.id || latest.state !== 'review' || latest.shownAt !== round.shownAt) return clearInterval(timer)
      const words = reviewer.words(latest)
      if (head.textContent !== heading()) head.textContent = heading()
      if (now.textContent !== words) {
        now.textContent = words
        showStrip()
      }
      if (!told && !reviewer.busy(latest) && reviewer.unreceived(latest)) {
        told = true
        tell('needed', 'No reviewer receipt after 60 seconds for ' + latest.goal, words)
      } else if (!told && reviewer.late(latest)) {
        told = true
        tell('needed', 'The second chat is late with this review: ' + round.goal, words)
      }
    }, 1000)
  }

  // deployFirst says that a review is the person's when its tests cannot be built before a deploy: the
  // browser compiles GoCoder with the packages that the deployed one has, and the change adds another.
  const DEPLOY_FIRST = 'its tests cannot run before a deploy, as the deployed GoCoder does not have '
  async function deployFirst(round, diff) {
    const now = current()
    if (!now || now.forPerson && !String(now.forPerson).startsWith(DEPLOY_FIRST)) return
    try {
      const names = diff.files.map(function (f) { return f.file }).filter(function (f) { return /^[^/]+\.go$/.test(f) })
      const missing = new Set()
      if (names.length > 0) {
        const have = (await compiledStd()).all
        const base = await selfBase()
        const files = selfFiles()
        names.forEach(function (name) {
          const before = goImports(base[name] || '')
          goImports(files[name] || '').forEach(function (path) { if (path !== 'unsafe' && !have.has(path) && !before.includes(path)) missing.add(path) })
        })
      }
      const why = missing.size > 0 ? DEPLOY_FIRST + Array.from(missing).sort().join(', ') : false
      if (why !== (now.forPerson || false)) update(round.id, { forPerson: why })
    } catch (err) {} // it cannot be told: as before
  }

  // rules: start
  // rulesBox warns that a plan or a review changes who may approve and commit, or gives null. found is what the
  // diff says of it. A plan has no diff: then it warns of what is nothing but rules, and showPlan says the rest.
  function rulesBox(files, found, plan) {
    const rules = typeof reviewer === 'undefined' ? [] : reviewer.rules(files, plan ? [] : found)
    if (rules.length === 0) return null
    const box = element('div', undefined, 'rvRules')
    box.setAttribute('role', 'alert')
    box.appendChild(element('div', '\u26a0 This changes the reviewer, or how commits are approved', 'rvHead'))
    box.appendChild(element('div', plan ? 'Only you can approve its commit, too. It will change:' : 'Only you can approve it: the second chat cannot. Before you do, see what it changes about who may commit, in:'))
    const list = box.appendChild(element('ul'))
    rules.forEach(function (rule) { list.appendChild(element('li', rule)) })
    return box
  }
  // rules: end

  // Keep the complete note for the developer. Older reviews may have no short explanation.
  function reviewText(note) {
    const text = (note || '').trim()
    const first = text.split('\n', 1)[0].trim()
    return first.length > 200 ? { summary: '', details: text } : { summary: first, details: text.slice(first.length).trim() }
  }
  function reviewMessage(prefix, note) {
    const { summary, details } = reviewText(note)
    const box = element('div', (prefix + ' ' + summary).trim(), 'rdMeta')
    if (details) {
      const more = box.appendChild(element('details'))
      more.appendChild(element('summary', 'Show technical details'))
      more.appendChild(element('div', details)).style.whiteSpace = 'pre-wrap'
    }
    return box
  }

  function past(round) {
    const back = (round.reviews || []).filter(function (r) { return r.answer === 'send_back' })
    if (back.length === 0) return null
    const box = element('div', 'Try ' + (back.length + 1) + ' of this round. ', 'rvPast')
    back.forEach(function (r) {
      const time = new Date(r.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      box.appendChild(reviewMessage('Sent back at ' + time + '.', r.note))
    })
    return box
  }

  // whereTo names where the commit of a round goes: the repository and the branch, as far as they are
  // known. A person with projects from several repositories must see which one a review commits to.
  function repositoryOf(round) {
    return round.project ? round.repo || round.project : 'gocoderio/gocoder'
  }

  function whereTo(round) {
    if (!round.project) return round.branch ? 'gocoderio/gocoder · ' + round.branch : 'GoCoder'
    return repositoryOf(round) + (round.branch ? ' · ' + round.branch : '')
  }

  // The plan (Doug 2026-12-19): before an agent changes a project from GitHub, or GoCoder, the person
  // sees which files it will change and how, and approves it or sends it back. Until they approve it,
  // those changes are refused (planGate in projects.js).
  // rules: start
  function listView(s) {
    const box = element('div', undefined, 'plChanges')
    box.append(element('strong', s.goal + ' · ' + s.repo + ' · ' + s.branch))
    const items = element('ol')
    s.items.forEach(item => {
      const row = element('li')
      row.append(element('strong', (item.issue ? '#' + item.issue + ' · ' : '') + item.goal),
        element('div', item.changes), element('div', item.files.join(', ')), element('div', 'Tests · ' + item.tests))
      items.append(row)
    })
    box.append(items, element('div', 'Each round needs its own passing checks, independent review and commit.'))
    return box
  }
  function listControls(card, r, list) {
    const s = r.plan?.series
    if (!s || r.plan.state !== 'approved') return
    if (['recovered','needs-review'].includes(r.state)) card.append(element('div', verifyList))
    const details = element('details')
    details.append(element('summary', 'Round ' + (s.index+1) + ' of ' + s.items.length + ' · ' + s.goal), listView(s))
    card.append(details)
    if (s.index+1 === s.items.length || !reviewProto.isOf(r, me) || !['working','review','checkpoint','committed'].includes(r.state) ||
        list.some(other => other.previousRound === r.id)) return
    if (r.listControl === 'stopped') return card.append(element('div', 'List stopped. Submit a new plan to change the remaining work.'))
    const control = (label, value) => {
      const button = element('button', label)
      byPerson(button, () => {
        const saved = load().find(row => row.id === r.id)
        if (saved?.plan?.at === r.plan.at && saved.listControl === r.listControl && button.isConnected)
          update(r.id, {listControl:value})
      })
      card.append(button)
    }
    if (r.listControl) control('Resume list', '')
    else control('Pause list', 'paused')
    control('Stop list', 'stopped')
    card.append(element('div', 'Controls affect future rounds only.', 'rdMeta'))
  }
  // rules: end
  function showPlan() {
    const round = current()
    const plan = round && round.plan
    if (!plan || plan.state !== 'waiting') {
      if (planPanel) {
        planPanel.remove()
        titled('')
      }
      planPanel = null
      return
    }
    if (planPanel && planPanel.dataset.at === String(plan.at)) return // shown already: keep what the person typed
    if (planPanel) planPanel.remove()
    planPanel = element('div')
    planPanel.id = 'planPanel'
    planPanel.dataset.at = String(plan.at)
    planPanel.setAttribute('role', 'group')
    planPanel.setAttribute('aria-label', 'The plan of the agent')
    planPanel.appendChild(element('div', 'The agent\u2019s plan: ' + round.goal, 'plGoal'))
    planPanel.appendChild(lookLine(round.id))
    const paths = plan.series ? plan.series.items.flatMap(item => item.files) : plan.files
    const ruled = paths.some(function (f) { return /^(web|commit)\//.test(f) }) ? rulesBox(paths, null, true) : null
    if (ruled) {
      planPanel.classList.add('rvRuled')
      planPanel.appendChild(ruled)
    }
    if (!plan.series) {
      planPanel.appendChild(element('div', 'Nothing in the project changes until you approve it. It will change:', 'rvNote'))
      const list = element('ul')
      plan.files.forEach(function (file) { list.appendChild(element('li', file)) })
      planPanel.appendChild(list)
    }
    if (!ruled && typeof reviewer !== 'undefined' && paths.some(function (f) { return f.startsWith('web/') }) && reviewer.rules(paths).length > 0) planPanel.appendChild(element('div', 'Some of these files have rules of who approves in them. If one of those changes, the review is red, and only you can answer it.', 'rvNote'))
    planPanel.appendChild(plan.series ? listView(plan.series) : element('div', plan.changes, 'plChanges'))
    planPanel.appendChild(element('div', 'How the program is used: ' + (plan.use || 'the agent did not say.') + ' The reviewer measures its limits against this. If it is wrong, send the plan back.', 'plChanges plUse'))
    const text = element('textarea')
    text.placeholder = 'What to change in the plan, for Send back'
    text.setAttribute('aria-label', 'What to change in the plan')
    planPanel.appendChild(text)
    const buttons = element('div', undefined, 'rvButtons')
    const approve = element('button', plan.series ? 'Approve list' : 'Approve plan', 'rvMain')
    approve.type = 'button'
    const back = element('button', 'Send back')
    back.type = 'button'
    back.title = 'The agent gets what you wrote, and changes its plan. Nothing changes in the project.'
    // rules: start
    const answers = function (answer, words) {
      const there = waiting.length > 0
      if (current()?.plan?.at !== plan.at || current()?.plan?.state !== 'waiting') return
      answerPlan(round.id, answer, words)
      if (!there) alone(round.id)
    }
    approve.dataset.phoneAction = 'approve_plan'
    back.dataset.phoneAction = 'send_back'
    byPerson(approve, function () { answers('approved', '') })
    byPerson(back, function () { answers('changes', text.value.trim() || 'Change the plan.') })
    // rules: end
    buttons.appendChild(approve)
    buttons.appendChild(back)
    planPanel.appendChild(buttons)
    document.body.appendChild(planPanel)
    titled('Plan ready')
  }

  // rules: start
  function answerPlan(id, answer, text) {
    const round = current()
    if (!round || round.id !== id || round.plan?.state !== 'waiting') return
    if (answer === 'approved' && round.plan.series && !listScope(round)) {
      tell('needed', 'Open the original checkout before approving this list.', round.goal)
      return
    }
    update(id, { plan: Object.assign({}, round.plan, { state: answer === 'approved' ? 'approved' : 'changes', feedback: answer === 'approved' ? '' : text, answered: Date.now() }) })
    pending = answer === 'approved' ? { id: id, answer: 'plan_approved' } : { id: id, answer: 'plan_changes', feedback: text }
    waiting.splice(0).forEach(function (resolve) { resolve(Object.assign({ ok: true, error: null, answered: true }, pending)) })
    showPlan()
  }
  // rules: end

  // wholeStory is what the strip says, in full, and showMore shows it under the strip, or takes it away with ''.
  function wholeStory() {
    const round = current()
    if (!round) return ''
    if (round.state === 'review') return 'A second chat reviews this: ' + round.goal + '\n\n' + reviewer.words(round)
    if (round.plan && round.plan.state === 'waiting') return 'The agent has a plan, and changes nothing before you approve it: ' + round.goal
    if (round.sentBack) {
      const reason = round.reviews?.some(r => r.note === round.feedback) ? reviewText(round.feedback).summary : round.feedback
      return 'This was sent back, so nothing was committed. The agent corrects it now: ' + round.goal + (reason ? '\n\nWhy it was sent back:\n' + reason : '')
    }
    return 'The agent works on this: ' + round.goal + '\n\nTake over, in the bar above, stops it until you give the controls back.'
  }
  function showMore(text) {
    let more = document.querySelector('#roundStripMore')
    if (!text) {
      if (more) more.remove()
      return
    }
    if (!more) more = document.body.appendChild(Object.assign(element('div'), { id: 'roundStripMore' }))
    const round = current()
    if (round?.state === 'review') text += '\n\n' + reviewer.details(round)
    if (more.textContent !== text) more.textContent = text
  }

  // The strip: who has the controls.
  function showStrip() {
    showPlan()
    const round = current()
    const reviewing = !!round && round.state === 'review' && theirs === round.id // a second chat has it
    const busy = reviewing && reviewer.busy(round)
    const progress = reviewing ? reviewer.words(round) : ''
    const live = document.querySelector('#agentActivity .aaReviewer')
    if (live) {
      live.hidden = !busy || !!projectBar.active() && (round?.project || round?.plan?.project || 'gocoder') !== projectBar.active()
      const detail = live.querySelector('span')
      const text = busy ? progress : ''
      if (detail.textContent !== text) detail.textContent = text
    }
    if (!round || round.state !== 'working' && !reviewing) {
      showMore('')
      if (strip) strip.remove()
      strip = null
      return
    }
    if (!strip) {
      strip = element('div')
      strip.id = 'roundStrip'
      // The review card can be hidden while the strip is still visible.
      const owner = strip
      const timer = setInterval(() => {
        if (owner !== strip) return clearInterval(timer)
        if (owner.classList.contains('reviewing')) showStrip()
      }, 1000)
      strip.setAttribute('role', 'status')
      const words = strip.appendChild(element('span'))
      words.title = 'Click for live details'
      words.tabIndex = 0
      words.setAttribute('role', 'button')
      words.onclick = function () {
        showMore(document.querySelector('#roundStripMore') ? '' : wholeStory())
        showStrip()
      }
      words.onkeydown = function (event) { if (event.key === 'Enter') words.onclick() }
      const button = element('button')
      button.type = 'button'
      button.onclick = function () {
        const live = current()
        if (live?.state === 'review') return
        lastCall = null
        paused = !paused
        showStrip()
      }
      strip.appendChild(button)
      document.body.appendChild(strip)
      window.addEventListener('resize', function () { if (strip) showStrip() })
    }
    if (strip.classList.contains('reviewing') !== reviewing) showMore('')
    strip.classList.toggle('paused', paused && !reviewing)
    strip.classList.toggle('reviewing', reviewing)
    // Take over is there only once the person opened the whole story: it was in the way (Doug 2026-12-24).
    strip.querySelector('button').hidden = reviewing || (!paused && !document.querySelector('#roundStripMore'))
    strip.querySelector('span').textContent = reviewing
      ? (progress.startsWith('Potentially stalled') ? '' : busy ? 'The reviewer is working: ' : 'Waiting for the reviewer: ') + progress
      : paused
      ? 'You have the controls: the agent waits until you give them back.'
      : round.plan && round.plan.state === 'waiting' ? 'Your yes is needed: ' + round.goal
      : (round.sentBack ? 'Fixing: ' : 'Working on: ') + round.goal
    const owner = round.project || round.plan?.project || (round.plan ? 'gocoder' : round.scope) || 'gocoder'
    if (projectBar.active() && owner !== projectBar.active()) strip.querySelector('span').prepend(owner + ' · ')
    if (document.querySelector('#roundStripMore')) showMore(wholeStory())
    strip.querySelector('button').textContent = paused ? 'Give back' : 'Take over'
    // Its height ends above the links of the head, so it has the width of the window: it ended where they
    // start, and with one more button there only its first word was left (Doug 2026-12-23).
    strip.style.maxWidth = Math.max(160, window.innerWidth - 220 - 12) + 'px'
  }

  // The drawer: all the rounds, the last first.
  let phonePanel
  const countSince = KEY + '.testDeployedAt'
  function sinceTest() {
    try { return Number(localStorage.getItem(countSince)) || 0 } catch (_) { return 0 }
  }
  function roundProject(r) {
    return r.project || r.plan?.project || (r.plan ? 'gocoder' : r.scope) || 'gocoder'
  }
  // roundOfMessage finds the round that a message of the second chat is about. One from before messages had its id has
  // only the goal: then it is the last round with that.
  function roundOfMessage(message) {
    const list = load()
    if (message.round) return list.find(r => r.id === message.round)
    return message.goal ? list.filter(r => r.goal === message.goal).sort((a, b) => b.started - a.started)[0] : undefined
  }
  function roundList(selected) {
    const list = load().filter(r => !selected || roundProject(r) === selected)
    const since = selected && selected !== 'gocoder' ? 0 : sinceTest()
    const counted = list.filter(r => r.state !== 'closed' &&
      (!since || reviewProto.open(r) || r.state === 'paused' || (r.state === 'committed' && r.ended || r.started) > since))
    return { list, since, counted }
  }
  let backlog
  function draftIssue({title = '', body = ''} = {}) {
    const selected = projectBar.active()
    const source = selected && checkoutIdentity(selected)
    if (source?.host !== 'github.com' || !/^[\w.-]+\/[\w.-]+$/.test(source.repo) || document.querySelector('#issueDraft')) return {ok:false, error:'Select a GitHub repository and close any existing draft.'}
    const repo = source.repo
    const dialog = element('dialog')
    dialog.id = 'issueDraft'
    dialog.style.cssText = 'width:min(420px,85vw);border:1px solid #ccc;border-radius:10px;padding:20px;font:14px system-ui'
    const note = element('p', 'GitHub will post under your signed-in GitHub username. Public issues are visible to everyone. Private issues are visible to people with repository access. ')
    const cancel = element('button', 'Cancel')
    const open = element('button', 'Review before posting')
    open.style.marginLeft = '8px'
    cancel.onclick = () => dialog.close()
    dialog.onclose = () => dialog.remove()
    open.onclick = () => {
      const current = checkoutIdentity(selected)
      if (projectBar.active() !== selected || current.host !== 'github.com' || current.repo !== repo) { note.textContent = 'Repository changed. Cancel and try again.'; return }
      if (!subject.value.trim()) { subject.focus(); return }
      const popup = window.open(GITHUB_PAGE + '/issue?origin=' + encodeURIComponent(location.origin), '_blank')
      if (!popup) { note.textContent = 'Allow the confirmation window and try again.'; return }
      let sent
      const receive = event => {
        if (event.origin !== GITHUB_PAGE || event.source !== popup) return
        if (projectBar.active() !== selected || checkoutIdentity(selected).repo !== repo) return stop()
        if (!sent && event.data?.type === 'issueReady') {
          sent = {title:subject.value, body:description.value}
          popup.postMessage({type:'issueDraft',repo,...sent}, GITHUB_PAGE)
          dialog.close()
        } else if (sent && event.data?.type === 'issuePosted' && event.data.repo === repo) {
          const number = event.data.number
          if (!Number.isSafeInteger(number) || number <= 0) return
          stop()
          if (drawer && !drawer.hidden) {
            showDrawer()
            backlog?.showPosted({...sent, number})
          }
        }
      }
      function stop() { window.removeEventListener('message', receive); clearTimeout(timer); open.disabled = false }
      const timer = setTimeout(stop, 300000)
      window.addEventListener('message', receive)
      open.disabled = true
      dialog.onclose = () => { if (!sent) stop(); dialog.remove() }
    }
    dialog.append(element('strong', 'Add issue · ' + repo), note)
    const subject = element('input')
    const description = element('textarea')
    description.rows = 6
    for (const [field, label, value] of [[subject,'Title',title],[description,'Description',body]]) {
      field.placeholder = label
      field.setAttribute('aria-label', label)
      field.style.cssText = 'display:block;width:100%;box-sizing:border-box;margin:8px 0;padding:8px;font:inherit'
      field.value = value
      dialog.append(field)
    }
    dialog.append(element('p', 'Confirm your account and visibility on commit.gocoder.io before posting.'))
    dialog.append(cancel, open)
    document.body.append(dialog)
    dialog.showModal()
    return {ok:true, repo, posted:false, message:'Waiting for the user to continue and submit on GitHub.'}
  }
  function issueBacklog(selected) {
    if (!selected) return null
    let source
    try { source = checkoutIdentity(selected) } catch { return null }
    if (source.host !== 'github.com') return null
    const repo = source.repo
    const box = element('details', undefined, 'rdBacklog')
    const heading = element('summary', 'Backlog')
    const add = element('button', '+ Add issue')
    add.type = 'button'
    add.style.float = 'right'
    add.onclick = event => { event.preventDefault(); if (projectBar.active() === selected && checkoutIdentity(selected).repo === repo) draftIssue() }
    heading.append(add)
    box.append(heading)
    const rows = element('div')
    box.append(rows)
    const shown = new Map()
    const empty = element('div', 'No open issues.', 'rdMeta')
    function showIssue(issue, posted = false) {
      const existing = shown.get(issue.number)
      if (existing) {
        if (posted) rows.prepend(existing)
        return
      }
      const row = element('div', undefined, 'rdIssue')
      const link = element('a', '#' + issue.number)
      link.href = 'https://github.com/' + repo + '/issues/' + issue.number
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      const info = element('details')
      info.append(element('summary', issue.title), element('p', issue.body || 'No description.'))
      const start = element('button', 'Start round')
      start.type = 'button'
      function updateStart() {
        start.disabled = !!current()
        start.title = start.disabled ? 'Please finish the current round before starting this issue.' : ''
      }
      updateStart()
      start.onclick = async function () {
        if (!box.isConnected || start.disabled || current() || projectBar.active() !== selected || checkoutIdentity(selected).repo !== repo) return
        start.disabled = true
        const result = await gocoder.rounds.start('Prepare a plan for GitHub issue ' + repo + '#' + issue.number,
          {repo, number:issue.number, title:issue.title, body:issue.body || ''})
        if (result.ok) {
          drawer.hidden = true
          gocoder.say('Ask your developer chat to read the selected issue with issue_context and propose a plan.')
        }
        else { updateStart(); rows.prepend(element('div', result.error.message, 'rdMeta')) }
      }
      row.append(link, info, start)
      shown.set(issue.number, row)
      empty.remove()
      if (posted) rows.prepend(row)
      else rows.append(row)
    }
    box.showPosted = issue => {
      box.open = true
      if (!rows.children.length) loadPage(1)
      showIssue(issue, true)
    }
    let loading = false
    async function loadPage(page) {
      if (loading) return
      loading = true
      const status = element('div', 'Loading issues…', 'rdMeta')
      rows.append(status)
      try {
        const { issues, more } = await githubBacklog(repo, page)
        if (!box.isConnected || projectBar.active() !== selected || checkoutIdentity(selected).repo !== repo) return
        for (const issue of issues) showIssue(issue)
        status.remove()
        if (more) next('Load more', page + 1)
        else if (!rows.children.length) rows.append(empty)
      } catch {
        status.textContent = 'Issues unavailable. Check GitHub access.'
        next('Retry', page, status)
      } finally { loading = false }
    }
    function next(label, page, status) {
      const button = element('button', label)
      button.onclick = () => { button.remove(); status?.remove(); loadPage(page) }
      rows.append(button)
    }
    box.ontoggle = () => { if (box.open && !rows.children.length) loadPage(1) }
    return box
  }
  async function setPaused(id, resume) {
    await settled
    const round = load().find(r => r.id === id)
    if (!round || round.state !== (resume ? 'paused' : 'working'))
      return fail('changed', 'Check the round ID and state in Rounds.')
    const problem = await switchRound(round)
    if (problem) return fail('blocked', problem)
    return { ok:true, id, goal:round.goal, state:resume ? 'working' : 'paused' }
  }
  async function switchRound(round) {
    const resume = round.state === 'paused'
    const name = roundProject(round)
    const change = async () => {
      // A tracked diff writes to this round and invalidates its own revision check.
      const dirty = name === 'gocoder' ? changedFrom(await selfBase(), selfFiles()).length :
        await repoChanges(name).then(c => c.changed.length + c.added.length + c.deleted.length)
      if (dirty || fileStore.problem() || (SHARED && !fileStore.readyForRecovery()))
        return 'Resolve pending file changes before switching rounds.'
      const list = load(), saved = list.find(r => r.id === round.id)
      if (!saved || saved.rev !== round.rev || saved.state !== round.state || saved.tab !== round.tab ||
          answering || taking || paused || (finishing && !finishing.result) || saved.plan?.state === 'waiting' ||
          (resume ? current() : saved.state !== 'working' || current()?.id !== saved.id) ||
          openForRepository(list.filter(r => r.id !== saved.id), saved)) return 'Check the active round before switching.'
      const source = checkoutIdentity(name)
      if ((projectBar.active() || 'gocoder') !== name || (SHARED && !saved.checkout) ||
          (saved.checkout && ['name','host','repo','ref'].some(k => source[k] !== saved.checkout[k])))
        return 'Open the original project and branch first.'
      saved.state = resume ? 'working' : 'paused'
      saved.tab = me
      saved.rev = (saved.rev || 0) + 1
      if (resume) saved.resumedAt = Date.now()
      if (resume && saved.plan) saved.plan.state = 'draft' // Keep the plan, renew approval after intervening work.
      transferRecord(list, saved)
      pending = null
      showDrawer()
      showStrip()
      return ''
    }
    try { return SHARED ? await navigator.locks.request('gocoder-left', change) : await change() }
    catch { return 'Could not verify the checkout or save the round. Check storage and retry.' }
  }
  let lastClosed = null
  let showingOlder = false
  function showDrawer() {
    const button = document.querySelector('#roundsButton')
    const selected = projectBar.active()
    const { list, since, counted } = roundList(selected)
    const names = new Set(list.map(repositoryOf))
    if (selected || !names.has(only)) only = ''
    const matches = round => !only || repositoryOf(round) === only
    const recent = new Set(counted.filter(matches))
    const count = recent.size
    if (button) button.textContent = 'Rounds' + (since || count ? ' (' + count + ')' : '')
    if (!drawer || drawer.hidden) return
    const body = drawer.querySelector('.rdBody')
    body.textContent = ''
    const actions = drawer.querySelector('#roundActions')
    if (actions && !phonePanel) {
      // rules: start
      if (typeof phonePairing === 'function' && window.top === window) {
        phonePanel ||= phonePairing(() => phoneView(true))
        // Phone pairing stays off until the service is available.
      }
      // rules: end
    }
    if (typeof reviewer !== 'undefined') reviewer.panel(body, showDrawer)
    else body.appendChild(soundButton())
    if (!backlog || backlog.dataset.project !== selected) {
      backlog = issueBacklog(selected)
      if (backlog) backlog.dataset.project = selected
    }
    if (backlog) {
      backlog.querySelectorAll('.rdIssue button').forEach(b => { b.disabled = !!current() })
      body.append(backlog)
    }
    if (list.length === 0) body.appendChild(element('p', 'No rounds yet. An agent starts one with gocoder.rounds.start(goal).', 'rdMeta'))
    // With rounds of more than one repository, the person can choose to see those of one.
    const pick = drawer.querySelector('select')
    pick.hidden = !!selected || names.size < 2
    pick.textContent = ''
    pick.appendChild(Object.assign(element('option', 'All repositories'), { value: '' }))
    names.forEach(function (name) { pick.appendChild(Object.assign(element('option', name), { value: name })) })
    pick.value = only

    const active = reviewProto.current(list, me)
    const priority = round => round === active ? 2 : reviewProto.open(round) || round.state === 'paused' ? 1 : 0
    const visible = list.filter(matches)
    visible.reverse().sort((a, b) => priority(b) - priority(a) || (b.ended || b.started) - (a.ended || a.started))
    const older = visible.filter(round => !recent.has(round))
    const closed = older.find(r => r.state === 'closed' && r.id === lastClosed?.id && r.rev === lastClosed.rev)
    if (closed && !showingOlder) {
      const notice = element('div', 'Round closed · ' + closed.goal + ' ', 'rdClosedNotice')
      notice.setAttribute('role', 'status')
      notice.append(closeButton(closed))
      body.append(notice)
    }
    function closeButton(round) {
      const undo = round.state === 'closed'
      const button = element('button', undo ? 'Undo' : 'Close round', undo ? 'rdUndoClose' : 'rdCloseRound')
      button.type = 'button'
      button.onclick = function () {
        const list = load()
        const saved = list.find(r => r.id === round.id)
        if (saved?.state === round.state && saved.rev === round.rev) {
          saved.state = undo ? 'needs-review' : 'closed'
          saved.rev = (saved.rev || 0) + 1
          transferRecord(list, saved)
          if (!undo) showingOlder = false
          lastClosed = undo ? null : {id: saved.id, rev: saved.rev}
        }
        showDrawer()
      }
      return button
    }
    visible.filter(round => recent.has(round)).forEach(addCard)
    if (showingOlder) older.forEach(addCard)
    else if (older.length) {
      const more = element('button', 'More', 'rdMoreRounds')
      more.type = 'button'
      more.style.cssText = 'background:none;border:0;color:#175aa2;text-decoration:underline;cursor:pointer'
      more.onclick = function () {
        showingOlder = true
        body.querySelector('.rdClosedNotice')?.remove()
        more.remove()
        older.forEach(addCard)
      }
      body.appendChild(more)
    }
    function addCard(round) {
      const card = element('div', undefined, 'rdCard ' + round.state)
      const there = reviewProto.open(round) && !reviewProto.isOf(round, me) ? ', in another tab' : ''
      if (round.state === 'checkpoint') card.appendChild(element('div', round.pushError || 'Saved locally. Check GitHub and sync if the push was interrupted.', 'rdMeta'))
      card.appendChild(element('span', (round.state === 'review' ? 'waits for you' : round.state) + there, 'rdState'))
      if (!active && there && round.state === 'working') resumeControl(card, round)
      const heading = element('div', round.objective || round.goal, 'rdGoal')
      card.appendChild(heading)
      const m = round.estimate
      if (m) {
        const stats = element('div','Estimated · '+m.inputTokens.toLocaleString()+' input tokens · '+m.outputTokens.toLocaleString()+' output tokens · '+(m.agentMs/1000).toFixed(1)+' s agent time · '+m.rejected+' rejected edits'+(m.partial ? ' · Partial coverage' : ''),'rdMeta')
        stats.title = 'GoCoder calls only. About four characters per token. Time between calls excludes waits and gaps over one minute. No billing data.'
        card.append(stats)
      }
      listControls(card, round, list)
      if (round.state === 'working' && reviewProto.isOf(round,me) && round.retry?.paused) {
        const button = element('button','Retry checks')
        card.append(element('div',round.retry.reason+'. Correct the files or retry checks.'),button)
        byPerson(button, () => {
          const live = current()
          if (live?.id === round.id && live.rev === round.rev) update(round.id,{retry:null})
        })
      }
      if (round.issue) {
        showIssueLabel(heading, round.issue)
        const description = element('details')
        const text = element('p', round.issue.body || 'No description.')
        text.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere'
        description.append(element('summary', 'Issue description'), text)
        card.append(description)
        if (round.state === 'working' && !round.plan) card.append(element('div', 'Ask your developer chat to use issue_context and propose a plan.', 'rdMeta'))
      }
      const files = round.files || []
      const added = files.reduce(function (n, f) { return n + (f.added || 0) }, 0)
      const removed = files.reduce(function (n, f) { return n + (f.removed || 0) }, 0)
      const history = element('details')
      const reviews = round.reviews || []
      const approved = round.recommendation || reviews.at(-1)?.answer === 'approve'
      const done = round.state === 'committed' || round.state === 'submitted'
      const summary = (round.summary || '').trim()
      const outcome = summary.split(/(?:^|\s)Tests: /)[0].trim()
      if (done && outcome && outcome.length <= 180 && outcome !== heading.textContent && outcome !== round.goal) card.append(element('div', outcome))
      const checks = []
      if (round.goTest) checks.push('Go: ' + round.goTest.passed + ' passed' + (round.goTest.failed ? ', ' + round.goTest.failed + ' failed' : '') + (round.goTest.skipped ? ', ' + round.goTest.skipped + ' skipped' : ''))
      if (round.tests) checks.push(round.tests.passed + ' tests passed' + (round.tests.failed ? ', ' + round.tests.failed + ' failed' : ''))
      if (round.check && !round.check.ok) checks.push('Check failed')
      if (done && approved) checks.push('Independently approved')
      if (checks.length) card.append(element('div', checks.join(' · '), 'rdMeta'))
      const meta = []
      if (files.length) meta.push(files.length + (files.length === 1 ? ' file' : ' files') + ' · +' + added + ' −' + removed)
      if (round.ended) {
        const s = Math.round((round.ended - round.started) / 1000)
        meta.push(s < 60 ? seconds(round.ended - round.started) : (s >= 3600 ? Math.floor(s / 3600) + 'h ' : '') + Math.floor(s / 60) % 60 + 'm ' + s % 60 + 's')
      }
      if (meta.length) card.append(element('div', meta.join(' · '), 'rdMeta'))
      if (round.state === 'working' && round.sentBack && round.feedback) {
        card.append(reviews.some(r => r.note === round.feedback) ? reviewMessage('The reviewer requested changes.', round.feedback) : element('div', round.feedback, 'rdMeta'))
      }
      history.append(element('summary', 'Review history'))
      const note = text => history.append(element('div', text, 'rdMeta'))
      note(new Date(round.started).toLocaleString() + ' · ' + whereTo(round))
      if (heading.textContent !== round.goal) note(round.goal)
      if (summary) note(summary)
      if (round.feedback && !reviews.some(r => r.note === round.feedback)) note('You asked: ' + round.feedback)
      reviews.forEach(r => history.append(reviewMessage(r.answer === 'approve' ? 'Approved.' : 'Sent back.', r.note)))
      if (round.recommendation) history.append(reviewMessage('Reviewer recommends committing.', round.recommendation.note))
      if (round.late) note('Agent checked ' + minutes(round.late) + ' late.')
      if (round.commit && round.checkpoint && round.ended) note(pushInterval(round.checkpoint, round.ended))
      card.append(history)
      if (round.toDeploy) card.appendChild(Object.assign(element('div', round.toDeploy, 'rdMeta rdDeploy'), { title: round.allToDeploy || '' }))
      const actions = element('div')
      if ((round === active && round.state === 'working' && round.plan?.state !== 'waiting') ||
          (round.state === 'paused' && !current() && !openForRepository(list, round))) {
        const resume = round.state === 'paused'
        const button = element('button', resume ? 'Resume' : 'Pause', resume ? 'rdResumeRound' : 'rdPauseRound')
        button.onclick = async () => {
          button.disabled = true
          const problem = await switchRound(round)
          if (problem) tell('needed', 'Round unchanged', problem)
          button.disabled = false
        }
        actions.append(button)
      }
      if (round.state === 'needs-review' || round.state === 'closed') actions.append(closeButton(round))
      if (round.diff) {
        const show = element('button', 'Show the changes')
        show.type = 'button'
        show.onclick = function () {
          if (round.state === 'review' && current()?.id === round.id) {
            const live = current()
            if (live.state !== 'review' || live.shownAt !== round.shownAt) return
            if (theirs !== round.id) showReview(live)
            else {
              const bar = document.querySelector('.rvBar[hidden]')
              if (bar?.roundId !== live.id || bar.submission !== live.shownAt) return
              window.showDiff(live.goal, bar.reviewDiff)
            }
          }
          else window.showDiff(round.goal, { files: round.files || [], diff: round.diff, truncated: round.truncated })
          drawer.hidden = true
        }
        actions.appendChild(show)
        // rules: start
        if (round.state === 'review' && !round.forPerson && theirs === round.id && document.querySelector('.rvBar.rvTheirs[hidden]')) {
          const mine = element('button', 'Leave this one to me')
          mine.type = 'button'
          byPerson(mine, function () {
            const live = current()
            if (live?.state !== 'review' || live.id !== round.id || live.shownAt !== round.shownAt) return
            update(round.id, { forPerson: true })
            showReview(current())
          })
          actions.appendChild(mine)
        }
        // rules: end
      }
      if (round.url) {
        const link = element('a', round.state === 'submitted' ? ' View pull request' : ' commit ' + String(round.commit).slice(0, 7))
        link.href = round.url
        link.target = '_blank'
        link.rel = 'noopener'
        actions.appendChild(link)
      }
      if (actions.childNodes.length) card.appendChild(actions)
      body.appendChild(card)
    }
  }

  window.addEventListener('projectselected', function () { if (drawer) drawer.hidden = true; showStrip() })
  function toggleDrawer() {
    lastClosed = null
    showingOlder = false
    if (!drawer) {
      drawer = element('div')
      drawer.id = 'roundsDrawer'
      drawer.setAttribute('role', 'region')
      drawer.setAttribute('aria-label', 'Rounds of the agent')
      drawer.innerHTML = '<div class="rdHead"><span>Rounds</span><select aria-label="Show the rounds of" hidden></select><button type="button" aria-label="close">×</button></div><div class="rdBody"></div>'
      const close = drawer.querySelector('button')
      close.onclick = function () { drawer.hidden = true }
      close.before(projectBar.changes, document.querySelector('#deployHome'))
      drawer.querySelector('select').onchange = function () {
        showingOlder = false
        only = this.value
        showDrawer()
      }
      drawer.querySelector('.rdHead').after(document.querySelector('#roundActions'))
      document.body.appendChild(drawer)
    } else {
      drawer.hidden = !drawer.hidden
      if (!drawer.hidden) backlog = null
    }
    showDrawer()
  }

  // A clock belongs to this page only. Reload, handoff and pauses break the interval.
  const emptyEstimate = () => ({inputTokens:0,outputTokens:0,agentMs:0,edits:0,rejected:0,reads:0})
  let lastCall = null, activeCalls = 0
  function measure(project) {
    const r = current()
    if (paused || r?.state !== 'working' || waits(r) || (project && project !== roundProject(r))) return
    const now = Date.now()
    const gap = !activeCalls && lastCall?.id === r.id ? now-lastCall.end : 0
    activeCalls++
    lastCall = null
    return ({input,output,attempts,rejected,read,running,partial}) => {
      activeCalls--
      const live = current()
      if (paused || live?.id !== r.id || live.state !== 'working' || waits(live) || live.tab !== r.tab) return
      const m = live.estimate || emptyEstimate()
      m.inputTokens += Math.ceil(input/4)
      m.outputTokens += Math.ceil(output/4)
      m.edits += attempts
      m.rejected += rejected
      if (read) m.reads++
      if (gap > 0 && gap <= 60000) m.agentMs += gap
      if (partial || gap > 60000 || gap < 0) m.partial = true
      lastCall = running || activeCalls ? null : {id:r.id,end:Date.now()}
      update(r.id,{estimate:m})
    }
  }

  // note takes what a call of a round gave: what it changed, and how its checks went.
  function note(name, result) {
    const round = current()
    if (!round || !result || typeof result !== 'object') return
    const change = {}
    if (name === 'self.try') {
      if (result.diff && result.diff.files) change.files = result.diff.files
      if (result.goTest) change.goTest = { passed: result.goTest.passed, failed: result.goTest.failed.length, skipped: (result.goTest.skipped || []).length }
      if (result.check) change.check = { ok: result.check.ok }
    } else if (name === 'self.goTest' && Array.isArray(result.tests)) {
      change.goTest = { passed: result.tests.filter(function (t) { return t.result === 'pass' }).length, failed: result.tests.filter(function (t) { return t.result === 'fail' }).length, skipped: (result.skipped || []).length }
    } else if (name === 'test' && Array.isArray(result.tests)) {
      change.tests = { passed: result.tests.filter(function (t) { return t.result === 'pass' }).length, failed: result.tests.filter(function (t) { return t.result === 'fail' }).length }
    } else if ((name === 'self.diff' || name === 'repo.diff') && Array.isArray(result.files)) {
      // A reviewer may ask for one file. Keep the submitted totals on its card.
      if (round.state !== 'review') change.files = result.files
    }
    if (Object.keys(change).length) update(round.id, change)
  }

  // unwrap joins the lines of each paragraph of a commit message that were broken to fit a width: not
  // the first line, and not lists, indented lines or blank ones.
  function unwrap(message) {
    const lines = String(message).split('\n')
    const out = []
    lines.forEach(function (line, i) {
      const previous = out[out.length - 1]
      const joins = i > 1 && previous !== undefined && previous !== '' && line !== '' && !/^\s|^[-*\d]/.test(line) && !/^\s/.test(previous)
      if (joins) out[out.length - 1] = previous + ' ' + line
      else out.push(line)
    })
    return out.join('\n')
  }

  // offerSecond puts under a review that waits for the person the way to let a second chat review: that is when they
  // need it (Doug 2026-12-24). The list of rounds has it too. The second chat has the review once it is there, as
  // the person first pastes the text in it.
  function offerSecond(bar, round) {
    const place = bar.appendChild(element('div', undefined, 'rvOffer'))
    const draw = function () {
      place.textContent = ''
      reviewer.panel(place, draw)
    }
    draw()
    const timer = setInterval(function () {
      if (!place.isConnected) return clearInterval(timer)
      if (!reviewer.info().heard) return
      clearInterval(timer)
      place.remove()
      const now = current()
      if (!now || now.id !== round.id || now.state !== 'review' || now.forPerson) return
      showSecond(bar, now, '')
      titled('Second chat reviews')
    }, 1000)
  }

  // The review: the diff, with the person's three answers under its head.
  async function showReview(round, prepared) {
    const self = !round.project
    // All of the diff for the person to read, not the first 20000 characters that a script gets.
    const diff = prepared || (self ? await gocoder.self.diff({ max: 2000000 }) : await gocoder.repo.diff(round.project, { max: 2000000 }))
    if (!diff.ok) return diff
    // What the commit leaves to deploy, such as Supabase functions (js/github.js): said here, where the
    // person decides, and kept with the round.
    const toDeploy = typeof toDeployNote === 'function' ? toDeployNote(diff.toDeploy) : ''
    const allToDeploy = diff.toDeploy ? diff.toDeploy.functions.concat(diff.toDeploy.migrations).join(', ') : '' // all of them, when the sentence only counts them
    update(round.id, { files: diff.files, diff: diff.diff.slice(0, MAX_DIFF), truncated: diff.truncated || diff.diff.length > MAX_DIFF, toDeploy: toDeploy, allToDeploy: allToDeploy, sentBack: false })
    document.querySelector('.rvBar[hidden]')?.remove()
    const bar = element('div', undefined, 'rvBar')
    bar.setAttribute('role', 'group')
    bar.shownVersion = diff.version // Approve commits only these changes
    bar.roundId = round.id // see fromElsewhere
    bar.setAttribute('aria-label', 'Your answer to this round')
    bar.appendChild(element('div', 'Review this round. ' + (round.summary || ''), 'rvNote'))
    if (round.limits?.length || round.limitsRemoved?.length || round.limitsNotRead?.length) {
      const more = bar.appendChild(element('details', undefined, 'rvLimits'))
      const count = round.limits?.length || 0
      more.appendChild(element('summary', (count === 0 ? 'No limit found that this adds or changes' : count === 1 ? '1 limit that this adds or changes' : count + ' limits that this adds or changes') +
        (round.limitsNotRead?.length ? ', ' + round.limitsNotRead.length + ' not looked at' : '')))
      ;(round.limits || []).forEach(function (limit) { more.appendChild(element('div', limits.story(limit))) })
      ;(round.limitsRemoved || []).forEach(function (limit) { more.appendChild(element('div', 'Taken away: ' + limits.story(limit))) })
      ;(round.limitsNotRead || []).forEach(function (one) { more.appendChild(element('div', 'Not looked at: ' + one.file + ', ' + one.why)) })
    }
    if (toDeploy) bar.appendChild(Object.assign(element('div', toDeploy, 'rvDeploy'), { title: allToDeploy }))
    const text = element('textarea')
    // The message's paragraphs as single lines, so that they wrap to the width of the box, which
    // grows with the text, also when the window changes its width.
    text.value = unwrap(round.message || round.goal)
    text.wrap = 'soft'
    const fit = function () {
      text.style.height = 'auto'
      text.style.height = Math.min(text.scrollHeight + 4, window.innerHeight * 0.4) + 'px'
    }
    text.addEventListener('input', fit)
    window.addEventListener('resize', fit)
    setTimeout(fit, 0)
    text.setAttribute('aria-label', 'Commit message, or what to change')
    bar.appendChild(text)
    const buttons = element('div', undefined, 'rvButtons')
    const add = function (label, answer, main, title) {
      const b = element('button', label, main ? 'rvMain' : '')
      b.type = 'button'
      if (title) b.title = title
      // rules: start
      if (answer === 'approved') b.dataset.phoneAction = 'approve_commit'
      if (answer === 'changes') b.dataset.phoneAction = 'send_back'
      byPerson(b, function () { answerReview(round, answer, text.value, bar, b) })
      // rules: end
      buttons.appendChild(b)
    }
    if (self && !round.contribution) await deployFirst(round, diff)
    const ruled = (self && rulesBox(diff.files.map(f => f.file), diff.rules)) ||
      (!round.contribution && reviewer.whyNot(current(), diff) ? element('div', '', 'rvSecond') : null)
    if (round.contribution) {
      await contributionMode.load()
      add('Review public PR', 'submitted', true)
    }
    // rules: start
    else if (ruled && (bar.verdict = reviewer.verdict(round, diff.version))) {
      ruled.prepend(reviewMessage('Reviewer recommends committing.', bar.verdict.note))
      add('Approve & commit to ' + whereTo(round), 'approved', true)
    }
    else if (ruled && !reviewer.info().on) {
      const prompt = element('div', 'Pair a reviewer before you can commit. ')
      const pair = element('button', 'Pair reviewer')
      pair.type = 'button'
      pair.onclick = function () {
        if (!drawer || drawer.hidden) toggleDrawer()
        const setup = drawer.querySelector('.rdSetup')?.closest('details')
        if (setup) setup.open = true
        const target = setup?.querySelector('summary') || drawer.querySelector('.rdHead button[aria-label="close"]')
        target.focus()
        target.scrollIntoView({block:'nearest'})
      }
      prompt.appendChild(pair)
      ruled.prepend(prompt)
    }
    else if (ruled) ruled.prepend(element('div', reviewer.whyNot(current(), diff, true) || 'Waiting for independent review and passing tests before you can commit.'))
    // rules: end
    // It was 'Ask for changes', which a person read as a way to see the changes, and clicked.
    add('Send back to the agent', 'changes', false, 'Not approved yet: the agent gets what you wrote in the box, and changes its work. Nothing is committed.')
    add('Discard', 'discarded')
    bar.prepend(lookLine(round.id))
    bar.prepend(buttons) // above the message, so that they show in a low window too
    const before = past(round)
    if (before) bar.querySelector('.rvNote').after(before)
    const second = typeof reviewer !== 'undefined' && reviewer.info().on
    theirs = ''
    const may = second && reviewer.may(current(), diff)
    if (ruled) {
      bar.classList.add('rvRuled')
      bar.prepend(ruled)
    } else if (second) showSecond(bar, current(), may ? '' : reviewer.whyNot(current(), diff))
    else if (typeof reviewer !== 'undefined' && reviewer.whyNot(current(), diff) === '') offerSecond(bar, current()) // not for one that it may not answer
    const asks = element('div', round.contribution ? 'Propose changes to gocoderio/gocoder · test?' : bar.verdict ? 'Commit this to ' + whereTo(round) + '?' : 'Independent review required', 'rvAsk')
    asks.setAttribute('role', 'heading')
    asks.setAttribute('aria-level', '2')
    asks.appendChild(element('div', round.goal))
    bar.prepend(asks)
    if (ruled && may) theirs = round.id
    if (may) {
      // Reuse this submission's full diff for read-only viewing. History stores only a preview.
      bar.submission = round.shownAt
      bar.reviewDiff = diff
      document.querySelector('#diffView .rvBar')?.closest('#diffView')?.remove()
      bar.hidden = true
      bar.style.display = 'none'
      document.body.appendChild(bar)
      showDrawer()
    } else {
      if (bar.verdict && drawer) drawer.hidden = true
      window.showDiff(round.goal, diff)
      const view = document.querySelector('#diffView')
      view.querySelector('.dvHead').after(bar)
      // The bar stays in view while the person reads the changes, and leaves room for them: with the output open it was higher
      // than the view, so that its buttons and the changes could not be reached (Doug 2026-12-25).
      const room = function () { bar.style.maxHeight = Math.max(110, Math.round((view.clientHeight - 33) * 0.7)) + 'px' }
      room()
      new ResizeObserver(room).observe(view)
    }
    if (ruled) showStrip()
    titled(may ? 'Second chat reviews' : bar.verdict ? 'Commit this?' : 'Review required')
    if (may) reviewer.prepare()
    return { ok: true, why: second && !may ? reviewer.whyNot(current(), diff, true) : '', theirs: may, second: second, ruled: !!ruled, check: round.contribution ? null : await commitCheck(round, bar) }
  }

  // commitCheck asks, as the review opens, whether its commit would be taken (Doug 2026-12-18: a
  // permission found only at Approve cost a round), and says so in the review when not. The permission's
  // card shows itself (js/github.js). It resolves to null when the commit would be taken, or could not be
  // checked, else to the error.
  // Only what the person or the branch must change is said: when commit.gocoder.io is slow or cannot be
  // reached, the commit itself will say, and the review does not wait more than CHECK_WAIT for it.
  const CHECK_WAIT = 8000
  const CHECK_SAYS = ['permission', 'refused', 'signin', 'denied']
  function showSignIn(bar) {
    if (bar.querySelector('.rvSignIn')) return
    const link = element('a', 'Sign in with GitHub', 'rvSignIn')
    link.href = 'https://commit.gocoder.io/signin'
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    bar.querySelector('.rvNote').after(link)
  }
  function commitCheck(round, bar) {
    const asked = (async function () {
      let got
      try {
        got = round.project
          ? await gocoder.repo.check(round.project, { branch: round.branch })
          : { ok: true, checked: await checkCommit('gocoderio/gocoder', 'test') }
      } catch (err) {
        got = { ok: false, error: { kind: err.kind || 'internal', message: err.message }, hint: err.hint }
      }
      if (got.ok || !CHECK_SAYS.includes(got.error.kind)) return null
      if (got.error.kind === 'signin') {
        if (bar.isConnected) showSignIn(bar)
        return got.error
      }
      const words = got.error.kind === 'permission'
        ? 'Allow GoCoder first, in the box at the bottom of the page, or this commit will be refused: ' + got.error.message + '.'
        : 'This commit would not be taken: ' + got.error.message + '.' + (got.hint ? ' ' + got.hint : '')
      if (bar.isConnected) bar.querySelector('.rvNote').after(element('div', words, 'rvDeploy rvCheck'))
      return got.error
    })()
    return Promise.race([asked, new Promise(function (resolve) { setTimeout(function () { resolve(null) }, CHECK_WAIT) })])
  }

  // busy shows on the button that the person clicked that it works, with a spinner, until done is called.
  function busy(button, label) {
    if (!button) return function () {}
    const before = button.textContent
    // The button keeps its height, and does not get narrower, while it spins.
    button.style.height = button.offsetHeight + 'px'
    button.style.minWidth = button.offsetWidth + 'px'
    button.textContent = ''
    button.appendChild(element('i', undefined, 'rvSpin')) // not a span: the diff view makes each span a line
    button.appendChild(document.createTextNode(label))
    button.setAttribute('aria-busy', 'true')
    return function () {
      button.textContent = before
      button.style.height = ''
      button.style.minWidth = ''
      button.removeAttribute('aria-busy')
    }
  }

  // rules: start
  // The first plan is an ordinary round plus an ordered, closed list of future scopes.
  function listPlan(round, options, project, files, changes) {
    const name = project || 'gocoder'
    const source = checkoutIdentity(name)
    const {listGoal, following, tests} = options
    const issue = round.issue?.number
    if (round.issue && round.issue.repo !== source.repo) return null
    const items = [{goal:round.goal, files, changes, tests, issue}, ...following]
    const text = s => typeof s === 'string' && s.trim() && s.length <= 1000
    if (round.contribution || round.scope !== name || source.host !== 'github.com' || !source.ref || !source.repo ||
        !text(listGoal) || items.length < 2 || items.length > 20 || items.some(item => !item ||
          !text(item.goal) || item.goal.length > 200 || item.goal !== item.goal.trim() || !text(item.changes) || !text(item.tests) ||
          (item.issue !== undefined && !(Number.isSafeInteger(item.issue) && item.issue > 0)) ||
          !Array.isArray(item.files) || !item.files.length || item.files.some(f => !text(f) || f !== f.trim() ||
            /[\\*?\x00-\x1f]/.test(f) || f.split('/').some(p => !p || p === '.' || p === '..'))) ||
        items.flatMap(i => i.files).length > 200) return null
    return {goal:listGoal, repo:source.repo, branch:source.ref, index:0,
      items:items.map(({goal,files,changes,tests,issue}) => ({goal, files:[...files], changes, tests, issue}))}
  }
  function listScope(r) {
    const s = r.plan.series, item = s.items[s.index], name = r.plan.project || 'gocoder'
    try {
      const source = checkoutIdentity(name)
      return (projectBar.active() || 'gocoder') === name && r.scope === name && source.host === 'github.com' &&
        source.repo === s.repo && source.ref === s.branch && (!r.branch || r.branch === s.branch) &&
        (!r.repo || r.repo === s.repo) && r.goal === item.goal && r.plan.changes === item.changes &&
        JSON.stringify(r.plan.files) === JSON.stringify(item.files)
    } catch { return false }
  }
  function nextInList(id, issue) {
    const blocked = rounds.gate('next_round')
    if (blocked) return blocked
    const list = load(), prior = list.find(r => r.id === id), series = prior?.plan?.series
    if (series && reviewProto.isOf(prior, me) && ['recovered','needs-review'].includes(prior.state)) return fail('plan', verifyList)
    if (!series || prior.state !== 'committed' || !prior.commit || prior.plan.state !== 'approved' ||
        !(prior.recommendation || prior.reviews?.at(-1)?.answer === 'approve') || !reviewProto.isOf(prior, me) ||
        !listScope(prior) || prior.listControl || list.some(r => r.previousRound === id) ||
        list.slice(list.indexOf(prior)+1).some(r => sameRepository(r, prior)))
      return fail('plan', 'Check the previous commit, list controls and original checkout before continuing.')
    const index = series.index + 1, item = series.items[index]
    if (!item) return fail('plan', 'The list is complete.')
    if (item.issue && !issue) return {lookup:[series.repo, item.issue, prior.scope]}
    if (issue?.number !== item.issue || (issue && issue.repo !== series.repo)) return fail('issue', 'List changed.')
    const plan = {project:prior.plan.project, files:item.files, changes:item.changes, ...(prior.plan.use ? {use:prior.plan.use} : {}), series:{...series,index},
      at:Date.now(), answered:prior.plan.answered, state:'approved'}
    const result = beginRound(item.goal, issue, {previousRound:id, plan})
    return result.ok ? {...result, state:'approved', item, branch:series.branch, index:index+1, total:series.items.length} : result
  }
  // rules: end

  // rules: start
  function beginRound(goal, issue, continuation, limits) {
    const open = current()
    if (open) return { ok: false, error: { kind: 'busy', message: 'A round is already open in this tab: ' + open.goal },
      hint: 'Continue the existing round or finish it first. Use another tab for a different repository.' }
    const round = { id: 'round-' + Date.now().toString(36) + (SHARED ? '-' + me.slice(0, 4) : ''), goal: goal.trim().slice(0, 200), started: Date.now(), state: 'working', tab: me, rev: 1 }
    if (continuation) {
      if (load().some(r => r.id === round.id)) round.id += '-next-' + continuation.plan.series.index
      Object.assign(round, continuation)
    }
    if (limits) {
      const {tokenCap,costCap,usage} = limits
      const blocked = usageCheck({tokenCap,costCap},usage)
      if (blocked) return blocked
      Object.assign(round,{tokenCap,costCap,usage:usage && {tokens:usage.tokens, spend:usage.spend}})
    }
    round.objective = round.goal
    round.scope = projectBar.active() || 'gocoder'
    try { round.checkout = checkoutIdentity(round.scope) } catch {}
    if (issue) {
      const source = checkoutIdentity(round.scope)
      if (source.host !== 'github.com' || source.repo !== issue.repo) return fail('changed', 'Repository changed')
      round.issue = issue
    }
    function prepare() {
      heard()
      if (!continuation && contributionMode.consume()) {
        round.contribution = true
        document.querySelector('#contributeButton').textContent = 'Contribute'
      }
    }
    if (SHARED) {
      try {
        const other = records(localStorage).start(round, prepare)
        if (other) return fail('busy', 'This repository already has an active round. Open Rounds to resume or take it over: ' + other.goal)
      } catch { return fail('storage', 'Unable to save the round. Check browser storage and try again.') }
      showDrawer()
    } else {
      prepare()
      save(load().concat([round]))
    }
    if (current()?.id !== round.id) return fail('storage', 'Unable to save the round. Check browser storage and try again.')
    paused = false
    pending = null
    showStrip()
    return { ok: true, error: null, id: round.id, rules: AGENT_RULES } // each time: an agent forgets them (Doug 2026-12-24)
  }

  function openForRepository(list, round) {
    return list.find(r => reviewProto.open(r) && sameRepository(r, round))
  }
  function sameRepository(a, b) {
    const repoOf = r => (r.repo || (roundProject(r) === 'gocoder' ? 'gocoderio/gocoder' :
      r.scope === roundProject(r) && r.checkout?.host === 'github.com' && r.checkout.repo) || '').toLowerCase()
    const repo = repoOf(a)
    return roundProject(a) === roundProject(b) || !!repo && repo === repoOf(b)
  }
  // A tab can inherit another round's unsaved changes. Never guess which edits to split.
  function reviewConflict(round, paths) {
    if (round.plan?.series && (!listScope(round) || !paths.length)) return 'Check the approved list, checkout and nonempty diff before continuing.'
    if (round.objective && round.goal !== round.objective) return 'The original round goal has changed. Start a separate round.'
    for (const other of rounds.SHARED ? load() : []) {
      if (other.id === round.id || !reviewProto.open(other) || !sameRepository(round, other)) continue
      const file = paths.find(path => other.plan?.files?.includes(path) || other.files?.some(f => f.file === path))
      if (file) return file + ' is also in “' + other.goal + '”. Resolve that round or separate the plans, then sync and retry.'
    }
    const outside = round.plan && paths.filter(path => !round.plan.files.includes(path))
    if (outside?.length) return 'Files outside this plan: ' + outside.join(', ') + '. Keep unrelated edits separate or update the plan before retrying.'
  }

  // answerReview carries out an answer. review is that of a second chat (js/reviewer.js), when it is not the
  // person's: { answer, note, at }.
  async function answerReview(round, answer, text, bar, button, review, version, phoneValid) {
    if (answering) return { ok: false, error: { kind: 'busy', message: 'the round is being answered' } }
    answering = true
    try { return await carryOut(round, answer, text, bar, button, review, version, phoneValid) } finally { answering = false }
  }
  // Only a definite file rejection may start a new review. Never replay the push.
  async function mergeRejected(round, made, version) {
    const saved = localStorage.getItem(SELF_PUSH)
    const packet = JSON.parse(saved)
    if (packet?.id !== round.id || packet.at !== made.checkpoint || packet.version !== version) throw new Error('Checkpoint identity changed')
    function valid() {
      const list = load(), r = list.find(item => item.id === round.id)
      return r?.state === 'checkpoint' && r.checkpoint === packet.at && reviewProto.isOf(r, me) &&
        r.plan?.state === 'approved' && r.plan.at === round.plan.at && !current() && (!SHARED || !openForRepository(list, r)) &&
        localStorage.getItem(SELF_PUSH) === saved && projectBar.active() === 'gocoder'
    }
    if (!valid()) throw new Error('The workspace is no longer available for this round.')
    localStorage.setItem(SELF_PUSH + '.archive.' + round.id, saved)
    const synced = await syncSelfFiles(null, {version, valid})
    if (!synced.saved) throw new Error(synced.hint)
    if (!valid() || !update(round.id, {state:'working', checkpoint:null, pushError:null, recommendation:null, acknowledgedAt:null})) return false
    localStorage.removeItem(SELF_PUSH)
    pending = null
    return true
  }

  // Release the caller after local persistence. Hold the cross-tab lock through confirmation.
  function checkpointRound(round, text, pass, version, paths, decision) {
    return new Promise(resolve => {
      withSelfLock(async () => {
        const conflict = reviewConflict(round, paths)
        if (conflict) return resolve(fail('plan', conflict))
        const made = await gocoder.self.commit({ message: text, pass, version, round: round.id })
        if (!made.ok || !made.checkpoint) return resolve(made)
        // Publish the decision and checkpoint together before any network write.
        const live = current()
        if (live?.id !== round.id || live.state !== 'review' || live.shownAt !== round.shownAt ||
            !update(round.id, { state:'checkpoint', checkpoint:made.checkpoint, revision:version, ...decision }) ||
            !load().some(r => r.id === round.id && r.state === 'checkpoint' && r.checkpoint === made.checkpoint && reviewProto.isOf(r, me))) {
          pushingBase = null
          return resolve(fail('changed', 'Checkpoint not confirmed. Sync before trying again.'))
        }
        resolve(made)
        let remote
        try {
          remote = await made.push()
        } catch (err) {
          const rejected = err.kind === 'conflict' && err.details?.files?.length && round.plan?.state === 'approved'
          if (rejected) {
            pushingBase = null // use the common base, not the pending commit
            try {
              const recover = () => mergeRejected(round, made, version)
              if (await (SHARED ? navigator.locks.request('gocoder-left', {ifAvailable:true}, lock => lock && recover()) : recover())) return true
            } catch (problem) { err = problem }
          }
          const pushError = (rejected ? 'Merge stopped. Sync to resolve. ' : 'Push unconfirmed. Sync before another push. ') + err.message
          update(round.id, { pushError })
          if (pending?.id === round.id) pending = null
          tell('needed', pushError, round.goal)
          return
        } finally { pushingBase = null }
        const ended = Date.now()
        update(round.id, { state: 'committed', commit: remote.commit, url: remote.url, ended })
        if (pending?.id === round.id) pending = null
        const number = roundList(projectBar.active() && roundProject(round)).counted.findIndex(r => r.id === round.id) + 1
        tell('commit', '✓ Round ' + number + ' committed · ' + remote.commit.slice(0, 7), round.goal)
        if (!current() && !round.plan?.series) setTimeout(function () { if (!current()) after.useNewBuild() }, 3000)
      }).then(async merged => {
        if (!merged || current()?.id !== round.id) return
        tell('info', 'Merged changes from test. Checking again.', round.goal)
        const result = await finishRound({message:round.message, summary:'Merged changes from test. Review the updated diff.'})
        if (!result.ok) tell('needed', result.error.message, result.problems?.join('\n') || round.goal)
      }).catch(err => {
        resolve(failure(err))
        tell('needed', err.message, round.goal)
      })
    })
  }

  async function carryOut(round, answer, text, bar, button, review, version, phoneValid) {
    if ((answer === 'submitted' && (!round.contribution || review)) || (round.contribution && answer === 'approved')) {
      return { ok: false, error: { kind: 'refused', message: 'A contribution can only be submitted as a public pull request.' } }
    }
    let paths
    if (answer === 'approved') {
      const diff = round.project ? await gocoder.repo.diff(round.project, { max: 2000000 }) : await gocoder.self.diff({ max: 2000000 })
      const live = current()
      const seen = review ? version : bar.shownVersion
      paths = diff.ok && diff.files.map(f => f.file)
      const conflict = paths && reviewConflict(round, paths)
      if (conflict) {
        bar.querySelector('.rvNote').textContent = conflict
        tell('needed', 'Commit blocked', conflict)
        return fail('plan', conflict)
      }
      if (phoneValid && (!phoneValid(live) || diff.version !== seen || diff.truncated)) {
        return { ok: false, error: { kind: 'changed', message: 'Refresh the phone before deciding.' } }
      }
      if (!diff.ok || !live || live.id !== round.id || live.state !== 'review' || live.shownAt !== round.shownAt ||
          diff.truncated || !seen || seen !== diff.version ||
          (review ? !!reviewer.whyNot(live, diff) : !bar.verdict || reviewer.verdict(live, seen) !== bar.verdict)) {
        if (live && live.state === 'review') await showReview(live)
        return { ok: false, error: { kind: 'changed', message: 'Independent review required for the current changes.' } }
      }
    }
    paused = false // the person answers: the calls that this makes must run
    const note = bar.querySelector('.rvNote')
    // The note keeps its height when its text changes, such as to Committing, so that nothing under it moves.
    note.style.minHeight = note.offsetHeight + 'px'
    bar.querySelectorAll('button').forEach(function (b) { b.disabled = true })
    const done = busy(button, answer === 'approved' ? 'Committing \u2026' : answer === 'discarded' ? 'Putting back \u2026' : 'Sending \u2026')
    let result = { answer: answer }
    if (answer === 'submitted') {
      note.textContent = 'Check the public changes and submit in the contribution window.'
      try {
        result = await contributions.submit(round, text, bar.shownVersion)
        update(round.id, { state: 'submitted', submittedVersion: bar.shownVersion, commit: result.commit, url: result.url, author: result.author, ended: Date.now() })
      } catch (err) {
        bar.querySelectorAll('button').forEach(b => { b.disabled = false })
        done()
        if (err.kind === 'changed') await showReview(current())
        else note.textContent = err.message
        return { ok: false, error: { kind: 'contribution', message: err.message } }
      }
    } else if (answer === 'approved') {
      note.textContent = 'Committing \u2026'
      let made
      const decision = bar.verdict ? { recommendation: bar.verdict } : {}
      if (review) decision.reviews = (round.reviews || []).concat([review])
      const pass = approving = {}
      const seen = review ? version : bar.shownVersion // what the second chat read, or the person saw
      try {
        made = round.project
          ? await gocoder.repo.commit(round.project, { message: text, branch: round.branch, pass: pass, version: seen })
          : await checkpointRound(round, text, pass, seen, paths, decision)
      } finally {
        approving = null
      }
      // rules: end
      if (!made.ok) {
        // The files changed since: the person sees them as they are now, and answers again.
        if (made.error.kind === 'changed' && !review) {
          update(round.id, { message: text })
          const again = await showReview(current())
          if (again.ok) {
            document.querySelector('.rvBar .rvNote').textContent = 'The files changed after you opened this review, so nothing was committed. These are the changes as they are now: look at them, and answer again.'
            return made
          }
        }
        const still = ' You can still discard the round, or send it back to the agent.'
        if (made.error.kind === 'signin') {
          note.textContent = 'Sign in, then return here to approve the commit.'
          showSignIn(bar)
        } else if (made.error.kind === 'refused') note.textContent = made.error.message + '. ' + (made.hint || '') + still // the message says why
        else if (made.error.kind === 'denied') note.textContent = 'GoCoder may not commit there: ' + (made.hint || made.error.message) + still
        else note.textContent = 'The commit did not work: ' + made.error.message + (made.hint ? ' ' + made.hint : '')
        bar.querySelectorAll('button').forEach(function (b) { b.disabled = false })
        done()
        if (review) tell('needed', 'The second chat approved this, but it could not be committed: ' + round.goal, note.textContent)
        return made
      }
      if (made.checkpoint) {
        result = { id: round.id, answer: 'checkpoint', checkpoint: made.checkpoint, committed: false, message: text,
          hint: round.plan?.series ? 'Wait for GitHub confirmation via round_answer before next_round.' : 'Start the next requested round now. GitHub is pushing in the background. Verify the remote commit separately.' }
      } else {
        result = { answer: 'approved', commit: made.commit, url: made.url, message: text }
        update(round.id, { state: 'committed', commit: made.commit, url: made.url, ended: Date.now(), ...decision })
      }
    } else if (answer === 'changes') {
      result = { answer: 'changes', feedback: text }
      if (review) keepReview(round.id, review)
      // sentBack: the review goes away, and the strip says why, until the next one shows.
      update(round.id, { state: 'working', feedback: text, sentBack: true, sentBackAt: Date.now() })
    } else {
      try {
        await undo(round)
      } catch (err) {
        note.textContent = 'The changes could not all be put back, so the round is still open: ' + err.message + (err.hint ? '. ' + err.hint : '')
        bar.querySelectorAll('button').forEach(function (b) { b.disabled = false })
        done()
        return failure(err)
      }
      update(round.id, { state: 'discarded', ended: Date.now() })
    }
    if (review) Object.assign(result, { by: 'reviewer', note: review.note })
    setNotices(notices.filter(lasting))
    titled('')
    if (bar.hidden) bar.remove()
    else document.querySelector('#diffView')?.remove()
    // A project with a page (js/webpage.js): once committed, the page shows again, where the person tries
    // the change, not the code that the review showed over it (Doug 2026-12-16).
    // A page that is not open, such as after a reload, is built and shown, as Run does.
    const pageTab = document.querySelector('#codePageTabs .wpPage')
    if (answer === 'approved' && pageTab) pageTab.click()
    else if (answer === 'approved' && round.project && typeof webPage !== 'undefined') {
      const page = webPage.folderOf(PROJECTS + '/' + round.project + '/index.html')
      if (page) webPage.run(page)
    }
    showStrip()
    if (!review && waiting.length === 0) alone(round.id)
    waiting.splice(0).forEach(function (resolve) { resolve(Object.assign({ ok: true, error: null, answered: true, id: round.id }, result)) })
    pending = { ...result, id: round.id }
    if (result.checkpoint) {
      tell('info', 'Saved locally · pushing to test', round.goal)
    } else if (review) {
      if (answer === 'approved') {
        const number = roundList(projectBar.active() && roundProject(round)).counted.findIndex(r => r.id === round.id) + 1
        tell('commit', '✓ Round ' + number + ' committed · ' + result.commit.slice(0, 7),
          whereTo(round) + ': ' + round.goal + '\n\n' + review.note)
      }
      else tell('back', 'The second chat sent this back, to be corrected: ' + round.goal, review.note)
    }
    // A commit to GoCoder itself shows at once, a moment after the agent has its answer.
    if (answer === 'approved' && !round.project && !round.plan?.series && !result.checkpoint) setTimeout(function () { after.useNewBuild() }, review ? 3000 : 300)
    return Object.assign({ ok: true, error: null }, result)
  }

  const keepReview = function (id, review) {
    const round = load().find(function (r) { return r.id === id })
    update(id, { reviews: (round && round.reviews || []).concat([review]) })
  }

  // rules: start
  // newest gets the newest code of a project from GitHub, unless changes that are not committed are in its way. One
  // that is on main goes to test, when there is such a branch: work starts from the test version, never from the live
  // one (Doug 2026-12-24). It resolves to what gocoder.repo.sync says, with a hint for the agent.
  async function newest(project) {
    const ref = JSON.parse(easyfs.readTextFile('/' + PROJECTS + '/' + project + '/.gocoder/repo.json')).ref
    const live = /^(main|master)$/.test(ref)
    let got = await gocoder.repo.sync(project, live ? { clean: true, ref: 'test' } : { clean: true })
    const none = live && !got.ok && /No commit found/.test(got.error.message)
    if (none) got = await gocoder.repo.sync(project, { clean: true })
    if (!got.ok) return got
    return Object.assign(got, { hint: (live && !none ? ' The project is on the branch test now, not ' + ref + '.' : '') +
      (got.updated.length > 0 ? ' GoCoder got newer code from GitHub: read these files again before you change them, and correct the plan if it no longer fits: ' + got.updated.slice(0, 30).join(', ') + (got.updated.length > 30 ? ' and ' + (got.updated.length - 30) + ' more' : '') + '.' : '') })
  }

  // answerFor carries out the answer of a second chat. reviewer.js has checked that it may give it. version is
  // that of the changes that it read: only those are committed.
  async function answerFor(id, answer, note, version) {
    let round = current()
    if (!round || round.id !== id || round.state !== 'review') return { ok: false, error: { kind: 'missing', message: 'the round was answered already' } }
    if (!document.querySelector('.rvBar')) await showReview(round)
    round = current()
    const bar = document.querySelector('.rvBar')
    if (!round || round.id !== id || !bar) return { ok: false, error: { kind: 'missing', message: 'the review does not show' } }
    if (answer === 'reviewed' && reviewer.signed(round, version)) {
      const result = await showReview(round)
      if (!result.ok || !reviewer.signed(current(), version)) return { ok: false, error: { kind: 'changed', message: 'Review again.' } }
      tell('needed', 'Independent review complete. Only you can decide.', note, 'Commit this?')
      return { ok: true, answer: 'reviewed', committed: false }
    }
    const review = { answer: answer, note: note, at: Date.now() }
    if (answer === 'approve') return answerReview(round, 'approved', unwrap(round.message || round.goal) + '\n\nApproved by a second chat that reviewed it: ' + note, bar, bar.querySelector('.rvMain'), review, version)
    return answerReview(round, 'changes', note, bar, null, review)
  }
  // rules: end

  let finishing = null // { promise, result } of the last gocoder.rounds.finish
  const fail = function (kind, message, hint, more) { return Object.assign({ ok: false, error: { kind: kind, message: message, hint: hint } }, more) }
  // Optional third argument to start: {tokenCap, costCap, usage:{tokens, spend}}.
  // Clients report cumulative round totals on test, finish and review. Never infer cost.
  function usageCheck(r, usage) {
    const totals = {...r.usage}
    for (const [key, cap] of [['tokens',r.tokenCap], ['spend',r.costCap]]) {
      if (cap === undefined && usage?.[key] === undefined) continue
      if (cap !== undefined && !(Number.isFinite(cap) && cap > 0)) return fail('input', 'Invalid '+key+' limit.')
      const value = usage?.[key]
      if (!Number.isFinite(value) || value < (totals[key] || 0) || (key === 'tokens' && !Number.isSafeInteger(value)))
        return fail('meter', 'Report cumulative '+key+' before continuing.')
      totals[key] = value
    }
    if (r.id && JSON.stringify(totals) !== JSON.stringify(r.usage || {})) {
      if (!update(r.id, {usage:totals}) || JSON.stringify(current()?.usage) !== JSON.stringify(totals))
        return fail('storage','Could not save usage. Check browser storage.')
    }
    if (totals.tokens >= r.tokenCap || totals.spend >= r.costCap)
      return fail('budget','Round limit reached. Stop and review usage before starting another round.')
  }

  function retryBlock(r, version) {
    const last = r.retry
    if (!last || last.version !== version) return
    if (last.paused) return fail('paused', last.reason, 'Correct the files or choose Retry checks in Rounds.')
    if (last.after > Date.now()) return fail('backoff',last.reason,'Wait before retrying.',{retryAfterMs:last.after-Date.now()})
  }
  async function checkAttempt(r, wait) {
    const project = r.plan.project || ''
    const version = await reviewer.version(project)
    const live = current()
    if (live?.id !== r.id || live.state !== 'working' || live.plan?.at !== r.plan.at) return {blocked:fail('changed','Round changed.')}
    const blocked = retryBlock(live,version)
    if (blocked) return {blocked}
    let tests
    try {
      tests = await reviewer.tests(project,wait)
      if (tests?.ok && project && easyfs.exists('/' + ownProject(project) + '/tsconfig.json')) {
        const types = await gocoder.web.check({project})
        if (!types.ok) {
          const errors = (types.errors || []).slice(0,20).map(e => typeof e === 'string' ? e : JSON.stringify(e))
          tests = {...tests,ok:false,problems:['type check: '+(errors.join('; ') || types.error?.message || 'it did not run')]}
        }
      }
    } catch (err) { tests = {ok:false,problems:[err.message]} }
    const reason = tests?.problems?.[0] || 'Checks failed'
    if (!tests || (tests.retry && /still running/i.test(reason))) return {tests}
    const now = current()
    if (now?.id !== r.id || now.state !== 'working' || now.plan?.at !== r.plan.at) return {blocked:fail('changed','Round changed.')}
    if (tests.ok) {
      if (now.retry) update(r.id,{retry:null})
      return {tests}
    }
    const temporary = /timeout|timed out|network|temporar|rate limit|\b(429|502|503|504)\b/i.test(reason)
    const last = now.retry
    if (last?.version === version && last.count !== live.retry?.count) return {tests,blocked:retryBlock(now,version)}
    const count = last && (last.version === version || last.error === reason.slice(0,300)) ? last.count+1 : 1
    const paused = count >= (temporary || tests.retry ? 3 : 2)
    const after = temporary && !paused ? Date.now()+1000*2**(count-1) : 0
    const retry = {version,temporary,count,paused,after,error:reason.slice(0,300),reason:count+' failed checks · '+reason.slice(0,300)}
    update(r.id,{retry})
    if (paused) tell('needed',retry.reason,'Correct the files or choose Retry checks in Rounds.')
    return {tests,blocked:retryBlock({retry},version)}
  }
  // Nothing that an agent writes for the person or the reviewer is cut: they would not know that something is missing. The
  // summary was cut after 500 characters, and what a program does not do stood at its end (Alexander 2026-12-31).
  const MOST_SUMMARY = 6000, MOST_CHANGES = 6000, MOST_USE = 600 // characters
  function tooLong(text, name, most) {
    const length = typeof text === 'string' ? text.trim().length : 0
    return length > most ? fail('input', name + ' has ' + length + ' characters, and may have ' + most + ', so nothing was done', 'Make it shorter. It is not cut, as the reviewer would not know what is missing.') : null
  }
  // limitsOf gives the limits that the changes add or change, with what the agent says of each: see js/limits.js.
  function limitsOf(round, diff, told) {
    const found = limits.inDiff(diff.diff || '')
    if (diff.truncated) found.notRead.push({ file: 'the end of the changes', why: 'they are too long to look at all' })
    const made = limits.said(found.changed, told, round.limits)
    if (made.missing.length === 0) return { limits: made.limits, removed: found.removed, notRead: found.notRead }
    return { problem: fail('limits', made.missing.length + (made.missing.length === 1 ? ' limit has' : ' limits have') + ' nothing said about what happens when it is reached, so no review was opened: ' + made.missing.slice(0, 10).map(function (one) { return one.name + ' = ' + one.value }).join(', '),
      'Give limits: [{ name, reached, lost, seen, why }] with the same call. name is that of the limit or its place, or a list of them, and when two have the same name only the place. missing gives what to write. reached: what happens then. lost: what is lost, or nothing. seen: whether the person notices, and how. why: why this value fits the way that the program is used. For a number that is no limit give { name, not: "why" }.', { missing: made.missing }) }
  }
  async function finishRound(options) {
    const round = current()
    if (!round || round.state !== 'working' || !round.plan || round.plan.state !== 'approved') {
      return fail('plan', 'gocoder.rounds.finish: ' + (round && round.state === 'review' ? 'the review is open already' : 'this round has no approved plan') + ', so nothing was changed', 'gocoder.rounds.status() says how the round is.')
    }
    const project = options.project && options.project !== 'gocoder' ? options.project : ''
    const planned = round.plan.project || ''
    if (project !== planned) return fail('input', 'gocoder.rounds.finish: the plan is for ' + (planned || 'GoCoder itself') + ', not for ' + (project || 'GoCoder itself') + ', so nothing was changed', planned ? 'Give project: "' + planned + '".' : 'Leave project out.')
    if (typeof options.message !== 'string' || !options.message.trim()) return fail('input', 'gocoder.rounds.finish: give message, the commit message, so nothing was changed')
    const long = tooLong(options.summary, 'summary', MOST_SUMMARY - 200) // the tests are added to it
    if (long) return long
    const budget = usageCheck(round,options.usage)
    if (budget) return budget
    const name = project || 'gocoder'
    if (options.files !== undefined) {
      const wrote = await gocoder.projects.write(name, options.files)
      if (!wrote.ok) return Object.assign({ step: 'files' }, wrote)
    }
    if (options.edits !== undefined) {
      const edited = await gocoder.projects.edit(name, options.edits)
      if (!edited.ok) return Object.assign({ step: 'edits', wrote: options.files !== undefined }, edited)
    }
    const {tests,blocked} = await checkAttempt(round)
    if (blocked) return blocked
    const problems = tests.problems.slice()
    if (problems.length > 0) {
      return fail('tests', 'the tests or the type check did not pass, so no review was opened', 'The changes are kept. Call gocoder.rounds.finish again with only the correction in edits.',
        { step: 'tests', problems: problems.map(function (one) { return String(one).slice(0, 4000) }) })
    }
    const still = current()
    if (paused || !still || still.id !== round.id || still.state !== 'working') return fail('changed', 'the round changed while the tests ran, so no review was opened', 'gocoder.rounds.status() says how it is now.')
    const words = tests.words || [tests.page ? tests.page + ' tests of the page' : '', tests.go ? tests.go + ' of Go' : ''].filter(Boolean).join(' and ') + ' passed'
    const summary = typeof options.summary === 'string' ? options.summary.trim() : ''
    const shown = await gocoder.rounds.review(Object.assign({ usage:options.usage, wake: options.wake, message: options.message, limits: options.limits, summary: (summary + ' Tests: ' + words.slice(0, 100) + '.').trim() },
      project ? { project: project, branch: options.branch || 'test' } : {}))
    return Object.assign({ tests: words }, shown)
  }

  // after is what happens once the person has answered. useNewBuild: after a commit to GoCoder itself,
  // this tab runs a build with it at once, as the person approved it, in their place: with their files,
  // as gocoder.self.use does. Back to the deployed GoCoder undoes it.
  const after = {
    // The most milliseconds that a call waits for an answer while a second chat reviews. Keep it short: the built-in
    // browser of the Claude app runs the calls of all chats one after the other. The chat that made the changes waited
    // here for 41 seconds, again and again, and the second chat could not get in to review: rounds took many minutes.
    // With short looks, and the browser free in between, an answer came within a minute (Doug 2026-12-24). So no rule,
    // hint or text may tell a chat to wait in the browser either.
    longest: 3000,
    patience: 45000, // milliseconds that an agent has to come for an answer, before the person reads when it does: longer than between two looks
    // strict is whether a plan or a review needs wake: see noWake. The other tests have no agent that waits.
    strict: window.top === window,
    shows: 5000, // milliseconds between two looks of the page at whether the agent is late
    grace: 120000, // and how late it may be, before the person is asked to tell it: a scheduled check starts late at times
    // audio makes the chime. A browser lets a page make sounds only after the person has clicked in it
    // since it loaded: ready, at each click or key, makes it then, so that a review later sounds,
    // also one that comes long after. Before the first click after a load, there is none.
    audio: null,
    ready: function () {
      try {
        if (!after.audio) after.audio = new (window.AudioContext || window.webkitAudioContext)()
        if (after.audio.state === 'suspended') after.audio.resume()
      } catch (err) {}
    },
    // chime is a few short soft tones, so that a person who looks elsewhere hears it: two up when
    // something waits for them, and others for what a second chat does, unless they turned the sound off.
    TONES: { live: [[660, 0], [880, 0.16], [1109, 0.32]], failed: [[494, 0], [392, 0.2]], start: [[660, 0]], back: [[660, 0], [494, 0.16]], commit: [[660, 0], [880, 0.16], [1109, 0.32]], needed: [[660, 0], [880, 0.16], [660, 0.5], [880, 0.66]] },
    chime: function (kind) { if (!silent()) after.play(after.TONES[kind] || [[660, 0], [880, 0.16]]) },
    play: function (tones) {
      try {
        after.ready()
        const audio = after.audio
        tones.forEach(function (tone) {
          const sound = audio.createOscillator()
          const volume = audio.createGain()
          sound.frequency.value = tone[0]
          volume.gain.setValueAtTime(0.0001, audio.currentTime + tone[1])
          volume.gain.exponentialRampToValueAtTime(0.15, audio.currentTime + tone[1] + 0.02)
          volume.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + tone[1] + 0.14)
          sound.connect(volume).connect(audio.destination)
          sound.start(audio.currentTime + tone[1])
          sound.stop(audio.currentTime + tone[1] + 0.15)
        })
      } catch (err) {}
    },
    useNewBuild: async function () {
      const built = await gocoder.self.build({ wait: 300000 })
      if (!built.ok) return
      if (typeof webPage !== 'undefined') webPage.reopen.remember() // it opens again after the reload
      if (IN_PREVIEW && globalThis.gocoderUsesRealFiles) location.reload()
      else await gocoder.self.use({ go: true })
    },
  }

  // undo puts the files of the round's project back as they were before the round's changes.
  async function undo(round) {
    if (round.project) {
      const meta = JSON.parse(easyfs.readTextFile('/' + PROJECTS + '/' + round.project + '/' + REPO_META))
      const opened = await gocoder.repo.open(meta.repo, { ref: meta.commit, project: round.project, replace: true })
      if (!opened.ok) throw new ApiError(opened.error.kind, opened.error.message, opened.hint)
      return
    }
    const base = await selfBase()
    const now = selfFiles()
    const put = {}
    for (const file of changedFrom(base, now)) if (base[file] !== undefined) put[file] = base[file]
    putSelf(put, changedFrom(base, now).filter(function (file) { return base[file] === undefined }))
    await fileStore.save()
  }

  // The rounds button, next to Examples.
  document.addEventListener('pointerdown', function () { after.ready() }, true)
  document.addEventListener('keydown', function () { after.ready() }, true)
  document.addEventListener('DOMContentLoaded', function () {
    const contribute = document.querySelector('#contributeButton')
    if (contribute) {
      const label = () => { contribute.textContent = contributionMode.active() ? 'Cancel contribution' : 'Contribute' }
      label()
      byPerson(contribute, async function () {
        if (contributionMode.consume()) return label()
        if (current()) return alert('Finish the current round first.')
        const popup = window.open('about:blank', '_blank')
        if (!popup) return alert('Allow the GitHub sign-in window to contribute.')
        contribute.disabled = true
        try {
          popup.opener = null
          const tools = await contributionMode.load()
          const previous = latest()
          if (previous?.state === 'submitted' && previous.submittedVersion) {
            const base = await selfBase(), files = selfFiles()
            if (await selfVersion(base, files) === previous.submittedVersion && !current() &&
                confirm('Your submitted edits are saved on GitHub. Restore just this submitted version locally to begin a new contribution?')) {
              const now = selfFiles()
              if (changedFrom(files, now).length || current()) throw Error('Files changed. Your edits were kept.')
              const paths = changedFrom(base, now)
              putSelf(Object.fromEntries(paths.filter(p => p in base).map(p => [p, base[p]])), paths.filter(p => !(p in base)))
              await fileStore.save()
            }
          }
          popup.location.replace((await tools.start()).signin)
          label()
        } catch (err) { popup.close(); alert(err.message) }
        finally { contribute.disabled = false }
      })
    }
    const links = document.querySelector('#roundButtons')
    if (links) {
      const button = element('button', 'Rounds')
      button.id = 'roundsButton'
      button.type = 'button'
      button.title = 'What the agent has done, round by round'
      button.onclick = toggleDrawer
      links.appendChild(button)
    }
    showDrawer()
    showStrip()
    showNotices()
    if (notices.length) titled(TITLES[notices[notices.length - 1].kind])
    // A review that waits for the person is shown again after the page loads again.
    setTimeout(restore, 1000)
    if (ownTab) askToTell()
  })

  // fromElsewhere is for a change of the rounds in another window of GoCoder: a review or plan that was answered
  // there goes away here, and an agent that waits here gets the answer (Doug 2026-12-24).
  let gave = '' // the answer that an agent got so: its window may say later that nobody heard it
  function fromElsewhere() {
    if (answering) return
    const round = current()
    const bar = document.querySelector('.rvBar')
    if (bar && bar.roundId && !(round && round.id === bar.roundId && round.state === 'review')) {
      if (bar.hidden) bar.remove()
      else document.querySelector('#diffView')?.remove()
      setNotices(notices.filter(lasting))
      titled('')
    }
    showPlan()
    showDrawer()
    showStrip()
    const got = saved()
    pending = got
    if (!got) return
    const key = JSON.stringify(got)
    if (waiting.length > 0) gave = key
    waiting.splice(0).forEach(function (resolve) { resolve(Object.assign({ ok: true, error: null, answered: true }, got)) })
    if (gave === key) heard()
  }
  window.addEventListener('storage', function (event) {
    if (event.key === countSince) {
      showingOlder = false
      return showDrawer()
    }
    if (event.key !== KEY && !event.key?.startsWith(prefix)) return
    if (SHARED && event.key === KEY && event.newValue) records(localStorage).reconcile()
    fromElsewhere()
  })
  settled.then(function () { // it may have a round now that was left
    showDrawer()
    showStrip()
    if (recoveryNote) tell('needed', 'Round recovery stopped', recoveryNote)
    restore()
  })

  const verifyList = 'Check the commit in GitHub before continuing. The list stopped because the commit ID is unknown. Start a new list with only unfinished items.'
  function stagedPush(r) {
    if (r.state !== 'review' || r.project || !r.revision) return null
    const packet = JSON.parse(localStorage.getItem(SELF_PUSH))
    return packet?.id === r.id && packet.version === r.revision ? packet.at : null
  }

  // The round is the journal. Derive the next action from persisted facts, never replay a push.
  function session(r) {
    if (!r) return null
    let next = r.state
    if (r.state === 'working') next = r.plan?.state === 'approved' ? 'work' : 'plan'
    if (r.state === 'review') next = 'await-decision'
    const staged = stagedPush(r)
    if (r.state === 'checkpoint' || staged) next = 'verify-push'
    if (r.state === 'committed') next = 'done'
    if (next === 'work' && r.retry?.paused) next = 'correct-or-retry'
    return { estimate:r.estimate, usage:r.usage, tokenCap:r.tokenCap, costCap:r.costCap, retry:r.retry, task:r.id, revision:r.revision, attempt:r.attempt || 0, checkpoint:staged || r.checkpoint,
      pending:next === 'verify-push' ? 'push' : null, next, commit:r.commit,
      hint:r.plan?.series && ['recovered','needs-review'].includes(next) ? verifyList : undefined }
  }

  function restore() {
    const round = current()
    if (!round || round.state !== 'review' || document.querySelector('.rvBar')) return Promise.resolve()
    // A reload can land between packet storage and the checkpoint update.
    const checkpoint = stagedPush(round)
    if (checkpoint) {
      const pushError = 'Push interrupted. Sync before another decision.'
      update(round.id, {state:'checkpoint', checkpoint, pushError})
      tell('needed', pushError, round.goal)
      return Promise.resolve()
    }
    return showReview(round)
  }

  // rules: start
  // The laptop renders the panel once. Send inert elements, text and a small
  // set of presentation properties, never HTML, URLs, event handlers or IDs.
  function phonePanelTree(node) {
    if (node.nodeType === 3) return node.textContent
    const tag = node.localName
    if (node.hidden || !['div','ul','li','span','strong','b','textarea','button','p','br'].includes(tag)) return null
    const action = node.dataset.phoneAction
    if (tag === 'button' && (!action || node.disabled)) return null
    const css = getComputedStyle(node)
    const style = {}
    for (const key of ['color','backgroundColor','fontSize','fontWeight','lineHeight','padding','border','borderRadius','gap','flexDirection','whiteSpace']) style[key] = css[key]
    if (css.display === 'flex') style.display = 'flex'
    const item = { tag, style, action }
    if (tag === 'textarea') item.placeholder = node.placeholder
    else if (tag === 'button') item.label = node.textContent
    else item.children = Array.from(node.childNodes, phonePanelTree).filter(v => v != null)
    return item
  }
  // The independent verdict is issued only after the full page suite passes.
  function phoneReady(round, bar, version) {
    return !!bar && bar.isConnected && bar.roundId === round.id && bar.shownVersion === version &&
      !!bar.verdict && reviewer.verdict(round, version) === bar.verdict &&
      !round.tests?.failed && !round.goTest?.failed && round.check?.ok !== false &&
      !!bar.querySelector('textarea')?.value.trim() && !!bar.querySelector('button.rvMain:enabled')
  }
  function phoneScope(r) {
    if (!r || r.contribution || (r.plan?.series && r.plan.state === 'waiting')) return false
    if (!r.project) return !r.plan?.project
    return r.state === 'review' && r.plan?.state === 'approved' && r.plan.project === r.project &&
      r.repo === 'gocoderio/gocoder' && r.branch === 'test'
  }
  function phoneView(paired = false, render = paired) {
    let pendingView = null
    let revoked = false
    let generation = 0
    async function snapshot() {
      const r = current()
      if (paused || !phoneScope(r)) return null
      const plan = r.plan
      const view = { id: r.id, goal: r.goal, state: r.state, repo: 'gocoderio/gocoder', branch: 'test',
        plan: plan && { at: plan.at, state: plan.state, files: plan.files, changes: plan.changes },
        tests: r.tests, goTest: r.goTest, check: r.check, actions: [] }
      if (r.state === 'working' && plan?.state === 'waiting') view.actions = ['approve_plan', 'send_back']
      if (r.state !== 'review') {
        view.status = wholeStory()
        if (plan?.state === 'waiting' && render) {
          if (!planPanel || planPanel.dataset.at !== String(plan.at)) return null
          view.panel = phonePanelTree(planPanel)
        }
        return view
      }
      const diff = r.project ? await gocoder.repo.diff(r.project, { max: 2000000 }) : await gocoder.self.diff({ max: 2000000 })
      const live = current()
      if (paused || !diff.ok || diff.truncated || !diff.version || !diff.diff || !live ||
          live.id !== r.id || live.state !== 'review' || live.shownAt !== r.shownAt) return null
      // Reading a project's diff advances the activity revision. Compare every other field.
      if (r.project) r.rev = live.rev
      if (JSON.stringify(live) !== JSON.stringify(r)) return null
      const verdict = reviewer.verdict(live, diff.version)
      const bar = document.querySelector('.rvBar')
      const shown = bar?.roundId === live.id && bar.shownVersion === diff.version
      if (render && shown && !bar.hidden && verdict) view.panel = phonePanelTree(bar)
      else if (render) view.status = wholeStory()
      return Object.assign(view, { shownAt: r.shownAt, message: shown ? bar.querySelector('textarea')?.value ?? unwrap(r.message || r.goal) : unwrap(r.message || r.goal), summary: r.summary,
        target: whereTo(r),
        diff: diff.diff, version: diff.version, verdict: verdict,
        actions: verdict && (!render || (view.panel && phoneReady(live, bar, diff.version))) && !r.tests?.failed && !r.goTest?.failed && r.check?.ok !== false ? ['approve_commit', 'send_back'] : [] })
    }
    return {
      async show() {
        const request = ++generation
        pendingView = null
        if (revoked) return null
        const view = await snapshot()
        if (!view || request !== generation) return null
        const nonce = crypto.randomUUID()
        const expires = Date.now() + 120000
        pendingView = { nonce, expires, text: JSON.stringify(view) }
        return { nonce, expires, view }
      },
      async matches(nonce, action) {
        const prior = pendingView
        if (!prior || prior.nonce !== nonce) return false
        pendingView = null
        const request = generation
        const view = await snapshot()
        return !!view && request === generation && Date.now() < prior.expires &&
          view.actions.includes(action) && JSON.stringify(view) === prior.text
      },
      async answer({ nonce, action, feedback }) {
        const prior = pendingView
        if (!paired || !await this.matches(nonce, action) || revoked || paused || answering) return false
        const seen = JSON.parse(prior.text)
        const round = current()
        if (!phoneScope(round) || round.id !== seen.id) return false
        const back = action === 'send_back'
        const note = typeof feedback === 'string' && feedback.trim().slice(0, 4000) || 'Please revise.'
        if (round.state === 'working' && round.plan?.state === 'waiting' && (back || action === 'approve_plan')) {
          answerPlan(round.id, back ? 'changes' : 'approved', note)
          return true
        }
        const bar = document.querySelector('.rvBar')
        const valid = live => !revoked && !paused && Date.now() < prior.expires && phoneScope(live) && live.state === 'review' &&
          live.id === seen.id && live.shownAt === seen.shownAt && phoneReady(live, bar, seen.version) &&
          bar.querySelector('textarea').value === seen.message
        if (!valid(round) || (!back && action !== 'approve_commit')) return false
        const result = await answerReview(round, back ? 'changes' : 'approved',
          back ? note : seen.message, bar, null, null, null, valid)
        return result.ok === true
      },
      revoke() { revoked = true; generation++; pendingView = null }
    }
  }
  return {
    phoneView: (render = false) => phoneView(false, render), // read-only even when testing the paired layout
    // rules: end
    after: after,
    whereTo: whereTo,
    testDeployed: function (at) {
      if (!Number.isFinite(at) || at <= sinceTest()) return
      showingOlder = false
      try { localStorage.setItem(countSince, String(at)) } catch (_) { return }
      showDrawer()
    },
    measure, note: note,
    restore: restore,
    tell: tell,
    reviewStarted: function () {
      setNotices(notices.filter(lasting))
      window.gocoder.say('Reviewer picked up the review')
      showStrip()
    },
    saved: saved,
    soundButton: soundButton,
    // secondHas is whether a second chat has the review of a round, and not only the person.
    secondHas: function (id) { return theirs === id },
    showNotices: showNotices,
    // gate is in front of each call of gocoder: while the person has the controls, it says so instead.
    revoked, fileVersions,
    gate: function (name) {
      if (taking || revoked(projectBar.active())) return {ok:false, error:{kind:'transferred', message:'This round moved to another tab. Continue there.'}}
      if (!paused) return null
      return { ok: false, error: { kind: 'paused', message: 'The person has taken over in the page, so ' + name + ' did not run.',
        hint: 'Wait until gocoder.rounds.status() says paused: false, then go on.' } }
    },
    // rules: start
    // approving tells whether pass is that of the commit that Approve & commit makes now, and takes it, so that
    // it is good for one commit: see personCommits in github.js.
    approving: function (pass) {
      if (!pass || pass !== approving) return false
      approving = null
      return true
    },
    reconcileCheckpoint: function (id, at, state) {
      const r = load().find(item => item.id === id)
      if (!r || r.state !== 'checkpoint' || r.checkpoint !== at) throw new Error('Checkpoint history does not match. Recovery data retained.')
      if (!update(id, { state, checkpoint:at, ended: Date.now(), pushError: null }) || !load().some(item => item.id === id && item.state === state)) throw new Error('Sync from the original tab to update checkpoint history.')
      if (pending?.id === id) pending = null
    },
    answerFor: answerFor,
    // rules: end
    // currentRound is the round that is working or in review, or null: see withRoundHint in projects.js.
    draftIssue,
    currentRound: function () { return current() },
    // isOver and isHere are about the round of a message of the second chat, { round, goal }: whether it has ended, and
    // whether it is of the project of this tab. A message whose round is not kept any more is here, so that none is lost.
    isOver: function (message) {
      const round = roundOfMessage(message)
      return !!round && !reviewProto.open(round)
    },
    isHere: function (message) {
      const round = roundOfMessage(message)
      return !round || roundProject(round) === (projectBar.active() || 'gocoder')
    },
    // turn says which round a question of the second chat is about, and whether this tab answers it: see js/reviewproto.js.
    turn: async function (id) {
      await settled
      return reviewProto.turn(load(), await alive(), me, id)
    },
    isMine: function (round) { return reviewProto.isOf(round, me) },
    // mark keeps why only the person can answer a review, or '', so that the second chat goes on with others.
    mark: function (id, why) { return update(id, { why: why }) },
    // Receipt belongs to this submission only. Re-read after writing to detect storage failure.
    acknowledge: function (id, shownAt, protectedReview) {
      const round = current()
      if (!round || round.id !== id || round.state !== 'review' || round.shownAt !== shownAt || round.why || (round.forPerson && !(protectedReview === true))) return null
      if (!round.acknowledgedAt) update(id, { acknowledgedAt: Date.now() })
      const saved = current()
      return saved && saved.id === id && saved.shownAt === shownAt && saved.acknowledgedAt
    },
    // answered keeps the result of an answer of the second chat, for when it asks again: { id, result }.
    answered: function (id, answer) { return update(id, { answer: answer }) },
    SHARED: SHARED,
    openForRepository, records,
    lookAgain: lookAgain,
    redraw: showDrawer,
    projectMap: () => new Map(load().map(r => [r.id, r.project || r.plan?.project || (r.plan ? 'gocoder' : r.scope) || 'gocoder'])),
    api: function () {
      return {
        pause: id => setPaused(id, false),
        resume: id => setPaused(id, true),
        start: async function (goal, issue, limits) {
          if (typeof goal !== 'string' || goal.trim() === '') return { ok: false, error: { kind: 'input', message: 'gocoder.rounds.start: give the goal of the round, in a few words' } }
          await settled
          if (!SHARED) return beginRound(goal, issue, null, limits)
          if (!navigator.locks) return fail('busy', 'Cannot check other tabs. Use a browser with Web Locks.')
          // Check and create under the same lock as recovery.
          return navigator.locks.request('gocoder-left', () => beginRound(goal, issue, null, limits))
        },
        // rules: start
        next: async function (id) {
          await settled
          if (SHARED && !navigator.locks) return fail('busy', 'Cannot check other tabs.')
          const start = issue => SHARED ? navigator.locks.request('gocoder-left', () => nextInList(id, issue)) : nextInList(id, issue)
          const result = await start()
          if (!result.lookup) return result
          // Release the lock for GitHub, then recheck the list and controls before starting.
          const issue = await lookupRoundIssue(...result.lookup)
          return typeof issue === 'string' ? fail('issue', issue) : start(issue)
        },
        // plan shows the person which files the round will change, and how, for their yes before any
        // change (Doug 2026-12-19). answer() waits for it: plan_approved, or plan_changes with feedback.
        // Reuse the person's approval only within this round and its approved scope.
        plan: async function (options) {
          if (typeof checkout !== 'undefined') checkout.requireProject(options?.project || 'gocoder')
          options = options || {}
          const round = current()
          if (!round || round.state !== 'working') return { ok: false, error: { kind: 'missing', message: 'there is no round at work', hint: 'gocoder.rounds.start(goal) starts one.' } }
          if ((round.objective && round.objective !== round.goal) || ('goal' in options && options.goal !== round.goal))
            return fail('objective', 'Keep the original goal: ' + round.goal + '. Pause this round before starting unrelated work.')
          const files = Array.isArray(options.files) ? options.files.filter(function (f) { return typeof f === 'string' && f.trim() !== '' }).map(function (f) { return f.trim() }) : []
          const changes = typeof options.changes === 'string' ? options.changes.trim() : ''
          const long = tooLong(changes, 'changes', MOST_CHANGES) || tooLong(options.use, 'use', MOST_USE)
          if (long) return long
          const use = typeof options.use === 'string' ? options.use.trim() : round.plan?.use || ''
          if (files.length === 0 || files.length > 200 || !changes) {
            return { ok: false, error: { kind: 'input', message: 'gocoder.rounds.plan: give files, the files that you will change (1 to 200), and changes, in a few lines what you will change in them' } }
          }
          let project = null
          let repo = null
          if (options.project !== undefined && options.project !== 'gocoder') {
            try {
              project = ownProject(options.project).split('/').pop()
              const from = '/' + PROJECTS + '/' + project + '/.gocoder/repo.json'
              if (easyfs.exists(from)) repo = JSON.parse(easyfs.readTextFile(from)).repo || null
            } catch (err) { return failure(err) }
          }
          // The first plan of a round starts from the newest code (Doug 2026-12-24: casereader-pro was old here).
          const fresh = project && repo && !round.plan ? await newest(project) : { ok: true, hint: '' }
          if (!fresh.ok) {
            if (fresh.error.kind === 'behind') tell('needed', project + ' has changes that are not committed, and GitHub has newer code: ' + round.goal, fresh.error.message + '. Nothing was overwritten. Commit or undo them first.')
            return fresh
          }
          const still = current()
          if (!still || still.id !== round.id || still.state !== 'working' || still.plan && !round.plan) return { ok: false, error: { kind: 'missing', message: 'the round changed while GoCoder got the newest code', hint: 'gocoder.rounds.status() says how it is now.' } }
          const plan = still.plan
          let series
          if (options.following !== undefined || options.listGoal !== undefined) {
            if (options.issue !== undefined && options.issue !== still.issue?.number)
              return fail('issue', 'Start the first issue from Backlog and keep its number.')
            try { if (Array.isArray(options.following)) series = listPlan(still, options, project, files, changes) } catch {}
            if (!series) return fail('input', 'Provide a GitHub checkout, listGoal and 2–20 rounds with exact files, changes and tests.')
          }
          const added = files.filter(file => !plan?.files.includes(file))
          if (!series && !plan?.series && plan?.state === 'approved' && !plan.small && !plan.ahead && (plan.project || null) === project &&
              (plan.originalChanges || plan.changes).replace(/\s+/g, ' ') === changes.replace(/\s+/g, ' ') &&
              plan.files.length + added.length <= 200 && added.every(file => reviewer.routineFile(file, plan.files))) {
            if (added.length || changes !== plan.changes) update(round.id, { plan: { ...plan,
              originalFiles: plan.originalFiles || plan.files, originalChanges: plan.originalChanges || plan.changes, changes: changes, files: plan.files.concat(added) } })
            pending = { id: round.id, answer: 'plan_approved' }
            return { ok: true, error: null, id: round.id, state: 'approved', hint: 'Already covered by this round’s approved plan.' }
          }
          const not = noWake('plan', options)
          if (not) return not
          update(round.id, { wake: wakeOf(options), listControl:null, plan: Object.assign(project ? { project: project } : {}, { ...(series ? {series} : {}), ...(use ? { use } : {}), files: files, changes: changes, state: 'waiting', at: Math.max(Date.now(), (round.plan?.at || 0) + 1) }) })
          document.querySelectorAll('#output [data-round-tests], #testActivity[data-round-tests]').forEach(line => line.remove())
          pending = null
          showStrip()
          after.chime()
          return { ok: true, error: null, id: round.id, state: 'plan', hint: 'The person answers in the page: gocoder.rounds.answer({ wait }) waits for it. Until they approve the plan, changes to the project are refused.' +
            (use ? '' : ' The plan does not say how the program is used, such as how long, with how much, and whether anybody watches. Give it again with use, as the reviewer measures its limits against that.') + fresh.hint }
        },
        // rules: end
        // review shows the round's changes to the person with their three answers. For a project
        // from GitHub, give project and branch; without project it is GoCoder itself, on test.
        review: async function (options) {
          if (typeof checkout !== 'undefined') checkout.requireProject(options?.project || 'gocoder')
          options = options || {}
          heard()
          let round = current()
          if (!round) return { ok: false, error: { kind: 'missing', message: 'there is no round', hint: 'gocoder.rounds.start(goal) starts one.' } }
          const budget = usageCheck(round,options.usage)
          if (budget) return budget
          round = current()
          if (round.contribution && (options.project || round.plan?.state !== 'approved' || round.plan.project)) {
            return { ok: false, error: { kind: 'plan', message: 'Contributions require an approved GoCoder self plan.' } }
          }
          if (options.project !== undefined && typeof options.branch !== 'string') {
            return { ok: false, error: { kind: 'input', message: 'gocoder.rounds.review: for a project from GitHub, give branch too, such as "gocoder/fix-tests"' } }
          }
          const not = noWake('review', options)
          if (not) return not
          // The repository of a project from GitHub, which the review names: see whereTo.
          let repo = null
          if (options.project) {
            try { repo = JSON.parse(easyfs.readTextFile('/' + PROJECTS + '/' + options.project + '/.gocoder/repo.json')).repo || null } catch (err) {}
          }
          if (round.plan && (round.plan.small || round.plan.ahead || round.plan.state !== 'approved' || (round.plan.project || null) !== (options.project || null))) return { ok: false, error: { kind: 'plan', message: 'Get approval for this project and goal before review.' } }

          if (round.issue) {
            if (!round.plan) return fail('plan', 'Approve the issue plan before review.')
            const problem = await checkRoundIssue(round.issue, round.scope)
            const active = current()
            if (problem) return fail('issue', problem)
            if (active?.id !== round.id || active.rev !== round.rev || active.state !== 'working') return fail('changed', 'Round changed during issue check.')
          }
          const changes = options.project ? await gocoder.repo.diff(options.project, { max: 2000000 }) : await gocoder.self.diff({ max: 2000000 })
          if (!changes.ok) return changes
          const live = current()
          if (!live || live.id !== round.id || live.tab !== round.tab || live.state !== round.state || live.plan?.at !== round.plan?.at || live.plan?.state !== round.plan?.state) return fail('changed', 'Round changed. Retry review.')
          const long = tooLong(options.summary, 'summary', MOST_SUMMARY)
          if (long) return long
          const bounds = limitsOf(live, changes, options.limits)
          if (bounds.problem) return bounds.problem
          const conflict = reviewConflict({ ...round, project: options.project, repo, branch:options.project ? options.branch : 'test' }, changes.files.map(f => f.file))
          if (conflict) {
            tell('needed', 'Review blocked', conflict)
            return fail('plan', conflict)
          }
          const limit = usageCheck(live,live.usage)
          if (limit) return limit
          const stop = retryBlock(live,changes.version)
          if (stop) return stop
          const estimate = live.estimate || emptyEstimate()
          if (changes.files.length && (!estimate?.reads || estimate.edits === estimate.rejected)) {
            estimate.partial = true
          }
          const submitted = update(round.id, { state: 'review', estimate, retry:null, revision: changes.version, attempt: (round.attempt || 0) + 1, wake: wakeOf(options), project: options.project || null, repo: repo, branch: options.project ? options.branch : 'test',
            message: typeof options.message === 'string' ? options.message : round.goal, summary: ((round.issue ? 'Reviewer: independently verify this issue is still open and reproduce or confirm the gap in the pre-change code. Send back if already fixed, stale or unverifiable. ' : '') + (typeof options.summary === 'string' ? options.summary : '')), limits: bounds.limits, limitsRemoved: bounds.removed, limitsNotRead: bounds.notRead, shownAt: Math.max(Date.now(), (round.shownAt || 0) + 1), acknowledgedAt: null, why: '',
            // rules: start
            // What the person chose for themselves stays so. A reason is of this review.
            forPerson: round.contribution ? 'Public pull requests require the contributor to submit.' : round.forPerson === true || (typeof options.forPerson === 'string' && options.forPerson.trim() ? options.forPerson.trim().slice(0, 300) : false) })
          // rules: end
          pending = null
          const stored = current()
          if (!submitted || !stored || stored.id !== submitted.id || stored.shownAt !== submitted.shownAt || stored.state !== 'review') {
            return { ok: false, error: { kind: 'storage', message: 'Could not confirm the pending review in browser storage. Check available space and round status before retrying.' } }
          }
          const shown = await showReview(stored, changes)
          if (!shown.ok) return shown
          // Not when the page shows it again after a load. A second chat that has it tells the person itself.
          if (shown.ruled && !shown.theirs) tell('needed', 'Independent review required. ' + round.goal, shown.why || 'Pair a reviewer to continue.', 'Review required')
          else if (shown.second && !shown.theirs) tell('needed', 'This review is for you to answer: ' + round.goal)
          else if (!shown.theirs) after.chime()
          if (shown.check) {
            return { ok: true, error: null, id: round.id, state: 'review', commitCheck: shown.check,
              hint: 'Approve would be refused now: ' + shown.check.message + '. Tell the person, in plain words, what to do first; the review says it too. Then gocoder.rounds.answer({ wait }) waits for their answer.' }
          }
          const result = { ok: true, error: null, id: round.id, state: 'review' }
          if (shown.theirs && current()?.id === round.id && current().state === 'review') {
            const posted = await reviewer.notifyReady(round.id)
            result.reviewer = { event: 'review_ready', round: round.id, shownAt: stored.shownAt, wakeRequested: options.browserOnly !== true, posted, reminder: reviewer.REMINDER }
            result.hint = 'The paired reviewer can receive this through review_wait. Check round.acknowledgedAt in rounds.status for receipt and rounds.answer for the decision. Host wake is optional and requires user authorization. Never approve your own work.'
          } else {
            result.hint = (shown.ruled ? 'Independent review required. ' + (shown.why || 'Pair a reviewer.') : 'The person answers in the page.') + ' gocoder.rounds.answer({ wait }) waits for it.' + NO_WAKE
          }
          return result
        },
        test: async function ({ wait = 5000, usage } = {}) {
          const blocked = rounds.gate('test_round')
          if (blocked) return blocked
          if (!Number.isInteger(wait) || wait < 0 || wait > 90000) return { ok: false, error: { kind: 'input', message: 'wait must be 0 to 90000 milliseconds' } }
          const round = current()
          const approved = r => r?.state === 'working' && r.plan?.state === 'approved' && !r.plan.small && !r.plan.ahead
          if (!approved(round)) return { ok: false, error: { kind: 'plan', message: 'An approved working plan is required.' } }
          const budget = usageCheck(round,usage)
          if (budget) return budget
          const result = await checkAttempt(round,wait)
          if (result.blocked) return result.blocked
          const tests = result.tests
          const still = current()
          if (paused || !approved(still) || still.id !== round.id || still.plan.at !== round.plan.at || still.plan.project !== round.plan.project) return { ok: false, error: { kind: 'changed', message: 'The active plan changed.' } }
          if (!tests || tests.retry) return { ok: false, running: true, hint: 'Call test_round again for the result.' }
          return { ok: tests.ok, running: false, tests: tests }
        },
        // finish does the last steps of a round in one call: it writes the changes, runs the tests and the type check,
        // and opens the review when all pass (Doug 2026-12-24). It approves nothing: the plan has its yes before, and the
        // review waits for its answer as always. It goes on after options.wait: finish({ wait }) then gives its result.
        finish: async function (options) {
          options = options || {}
          const work = ['edits', 'files', 'message'].some(function (key) { return options[key] !== undefined })
          if (!work && !finishing) return { ok: false, error: { kind: 'input', message: 'gocoder.rounds.finish: give message, and edits or files when there is something left to change' } }
          const not = work ? noWake('finish', options) : null
          if (not) return not
          if (work) {
            if (finishing && !finishing.result) return { ok: false, error: { kind: 'busy', message: 'the last finish still runs, so nothing was changed', hint: 'gocoder.rounds.finish({ wait }) gives its result.' } }
            const job = finishing = { result: null }
            job.promise = finishRound(options).catch(failure).then(function (result) { job.result = result })
          }
          const job = finishing
          await Promise.race([job.promise, new Promise(function (resolve) { setTimeout(resolve, options.wait === undefined ? 25000 : options.wait) })])
          return job.result || { ok: false, running: true, hint: 'The tests still run: wait outside the browser, then call gocoder.rounds.finish({ wait: 200 }).' }
        },
        // answer waits up to options.wait milliseconds (25000) for the person's answer to the review, and no longer
        // than after.longest while a second chat reviews.
        answer: function (options) {
          const asked = options && options.wait !== undefined ? options.wait : 25000
          const wait = typeof reviewer !== 'undefined' && reviewer.info().on ? Math.min(asked, after.longest) : asked
          // An agent that comes late learns how late it is, also when the answer is there.
          const last = latest()
          const late = last && (last.unheard || waits(last)) && lateness(last) > after.grace ? lateness(last) : 0
          const told = late ? 'You looked ' + minutes(late) + ' late, while the person waited for you, and they saw that. Look every 30 seconds, and never less than once a minute, until there is an answer.' : ''
          if (late) update(last.id, { late: Math.max(last.late || 0, late) })
          const give = function (got) { return Promise.resolve(Object.assign({ ok: true, error: null, answered: true }, got, told ? { hint: told } : {})) }
          heard()
          if (pending && pending.id === last?.id && !waits(last)) return give(pending)
          const round = current()
          const before = waits(round) ? null : saved()
          if (before) return give(before)
          if (!waits(round)) return Promise.resolve({ ok: false, error: { kind: 'missing', message: 'no review or plan waits for an answer' } })
          return new Promise(function (resolve) {
            waiting.push(resolve)
            setTimeout(function () {
              const i = waiting.indexOf(resolve)
              if (i !== -1) {
                waiting.splice(i, 1)
                const again = lookAgain(round.state === 'review' ? round.shownAt : round.plan.at, true)
                update(round.id, { looks: Date.now() + again.lookAgain * 1000 }) // for the person: see alone
                resolve({ ok: true, error: null, answered: false, id: round.id, lookAgain: again.lookAgain, hint: (told ? told + ' ' : '') + again.hint + ' There is no answer yet.' + (wait < asked ? ' This wait was cut short, as a second chat reviews, and cannot while you hold the browser.' : '') + NO_WAKE })
              }
            }, wait)
          })
        },
        end: async function (options) {
          const round = current()
          if (!round) return { ok: false, error: { kind: 'missing', message: 'there is no round' } }
          update(round.id, { state: options && options.state === 'committed' ? 'committed' : 'failed', ended: Date.now(), note: options && options.note || '' })
          showStrip()
          return { ok: true, error: null, id: round.id }
        },
        status: async function () {
          heard()
          return { ok: true, error: null, paused: paused, round: current(), session: session(latest()), reviewer: typeof reviewer === 'undefined' ? { on: false } : reviewer.info() }
        },
        list: async function () {
          return { ok: true, error: null, rounds: load().map(function (r) { const copy = Object.assign({}, r); delete copy.diff; return copy }) }
        },
      }
    },
  }
})()
