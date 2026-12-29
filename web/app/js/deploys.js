// The button Deploy, for a project from GitHub that says itself how it is deployed: it has a GitHub
// Actions workflow that starts when a branch deploy/<name> is pushed, such as deploy/test. The button shows
// how things are, and opens commit.gocoder.io/deploy, where the person moves that branch with a click:
// GoCoder cannot do it, and so no program or agent in it can. GitHub does the rest, for any host. How a
// project sets it up is in commit/README.md and web/llms.txt.
const deploys = (function () {
  const WATCH = 'gocoder.deploy' // in sessionStorage: the deploy that runs, as this tab can load again
  const EVERY = 65000            // milliseconds between two questions to GitHub, which takes 60 an hour from a page
  const MISSES = 10              // so many questions in a row without an answer, and it is not asked again
  const LONGEST = 45 * 60000     // then nothing more is asked
  const ownTab = window.top === window
  let groups = [] // { repo, targets } of the open project, and of GoCoder itself
  let panel = null
  let visibility = null
  // Only choose where to ask. The trusted page checks its own buttons independently.
  const visibleDeploys = new WeakSet()
  let watched = null
  let timer = null
  let misses = 0 // the questions about the deploy without an answer, in a row
  let asking = null // the frame of commit.gocoder.io that asks the person, while it shows
  let selfTexts = null // the promise of GoCoder's own workflow: its project here does not have it

  // targetsOf reads from the texts of workflows where a project can be deployed: { name, to, from, site, file }. A
  // workflow can say more in a comment, "# deploy/test https://test.example.com, from the branch dev". Without
  // one, what goes out is the branch ref.
  function targetsOf(texts, ref) {
    const targets = new Map()
    texts.forEach(function (one) {
      const text = typeof one === 'string' ? one : one.text
      const code = text.replace(/(^|\s)#.*$/gm, '')
      if (!/\bpush\b/.test(code)) return
      const names = Array.from(code.matchAll(/(?:^|[\s'"[,]|heads\/)deploy\/([A-Za-z0-9][A-Za-z0-9_-]*|\*{1,2})(?![\w/])/gm), function (m) { return m[1] })
      const said = new Map()
      for (const m of text.matchAll(/^\s*#\s*deploy\/([A-Za-z0-9][A-Za-z0-9_-]*)\b(.*)$/gm)) {
        const from = /\bfrom (?:the )?(?:branch )?([A-Za-z0-9][\w./-]*[\w])/.exec(m[2])
        const site = /https:\/\/[^\s,;)]*[^\s,;).]/.exec(m[2])
        said.set(m[1], { from: from && from[1], site: site && site[0] })
      }
      const all = names.filter(function (name) { return !name.startsWith('*') })
      if (all.length < names.length) all.push.apply(all, said.size > 0 ? Array.from(said.keys()) : ['production']) // deploy/*
      all.forEach(function (name) {
        const more = said.get(name) || {}
        const files = targets.get(name)?.files || []
        if (one.file && !files.includes(one.file)) files.push(one.file)
        targets.set(name, { name: name, to: 'deploy/' + name, from: more.from || ref, site: more.site || '', file: one.file || '', files })
      })
    })
    return Array.from(targets.values())
  }

  function workflowsOf(dir) {
    const folder = '/' + dir + '/.github/workflows'
    if (!easyfs.exists(folder)) return []
    return easyfs.readdir(folder).map(function (e) { return e.name || e }).filter(function (name) { return /\.ya?ml$/.test(name) })
      .map(function (name) { return { file: '.github/workflows/' + name, text: easyfs.readTextFile(folder + '/' + name) } })
  }

  async function groupsNow() {
    if (typeof checkout !== 'undefined' && checkout.locked && !checkout.allows(projectBar.active())) return []
    const list = []
    const el = document.querySelector('#fileName')
    const m = new RegExp('^' + PROJECTS + '/([^/]+)(?:/|$)').exec(trimSlashes(el?.title || currentPath))
    if (projectBar.active() && m?.[1] !== projectBar.active()) return []
    const meta = m && '/' + PROJECTS + '/' + m[1] + '/' + REPO_META
    if (meta && easyfs.exists(meta)) {
      const is = JSON.parse(easyfs.readTextFile(meta))
      list.push({ repo: is.repo, targets: targetsOf(workflowsOf(PROJECTS + '/' + m[1]), is.ref) })
    }
    if (ownTab && m && PROJECTS + '/' + m[1] === SELF && isSelf(SELF) && !list.some(function (g) { return g.repo === 'gocoderio/gocoder' })) {
      const file = '.github/workflows/deploy.yml'
      if (!selfTexts) {
        selfTexts = github('read', { repo: 'gocoderio/gocoder', ref: 'test', only: [file] }, 60000)
          .then(function (got) { return got.files[file] && got.files[file].text ? [{ file: file, text: got.files[file].text }] : [] })
        selfTexts.catch(function () { selfTexts = null }) // the next time asks again
      }
      list.push({ repo: 'gocoderio/gocoder', targets: targetsOf(await selfTexts.catch(function () { return [] }), 'test') })
    }
    return list.filter(function (g) { return g.targets.length > 0 })
  }

  const asked = async function (path) {
    try {
      const response = await fetch('https://api.github.com/repos/' + path, { cache: 'no-store' })
      return response.ok ? await response.json() : null
    } catch (err) { return null }
  }
  // runsOf gives the runs of a deploy: { runs }, or { hidden: true } when GitHub does not show them, as of a private
  // repository, or {} when there was no answer this time, such as without a network.
  async function runsOf(deploy) {
    try {
      const response = await fetch('https://api.github.com/repos/' + deploy.repo + '/actions/runs?per_page=10&branch=' + encodeURIComponent(deploy.to), { cache: 'no-store' })
      if (response.ok) {
        const runs = await response.json()
        if (deploy.repo === 'gocoderio/gocoder' && deploy.to === 'deploy/test') {
          const since = Math.floor(deploy.at / 1000) * 1000
          runs.workflow_runs = runs.workflow_runs.filter(run => run.path === '.github/workflows/deploy.yml' &&
            run.event === 'push' && run.head_branch === deploy.to && Date.parse(run.created_at) >= since &&
            (!deploy.runURL || run.html_url === deploy.runURL))
        }
        return { runs }
      }
      return { hidden: response.status === 404 || response.status === 401 }
    } catch (err) { return {} }
  }
  const commitOf = function (repo, branch) {
    return github('read', { repo: repo, ref: branch, only: ['.none'] }, 30000).then(function (got) { return got.commit }, function () { return null })
  }

  // sourceOf gives the newest commit of the branch that goes out, and whether that has the workflow: without it the
  // deploy does nothing.
  function sourceOf(repo, target) {
    return github('read', { repo: repo, ref: target.from, only: [target.file || '.none'] }, 30000).then(function (got) {
      const file = target.file && got.files ? got.files[target.file] : null
      const ready = !target.file || !got.files ? null : !!file && targetsOf([file.text || ''], target.from).some(function (t) { return t.to === target.to })
      return { commit: got.commit, ready: ready }
    }, function () { return { commit: null, ready: null } })
  }

  // stateOf asks GitHub how a target is: { live, head, ready, waiting, run }, with null for what it does not say. Of a
  // private repository it tells the runs of workflows only to an app with a permission that GoCoder's has not.
  async function stateOf(repo, target) {
    const [live, source, runs] = await Promise.all([commitOf(repo, target.to), sourceOf(repo, target), asked(repo + '/actions/runs?per_page=10&branch=' + encodeURIComponent(target.to))])
    const head = source.commit
    const run = together(runs, live)
    const base = target.file && (!run?.ok || target.files?.length > 1) ? await lastSuccessful(repo, target) : live
    const between = base && head && base !== head ? await asked(repo + '/compare/' + base + '...' + head) : null
    return { live, head, ready: source.ready, waiting: between ? between.ahead_by : null, files: between && between.files ? between.files.map(function (f) { return f.filename }) : [], run }
  }
  // together is how a deploy of a commit goes, when more than one workflow has a part in it: it runs while one of
  // them runs, and is good when all are. Of a workflow that ran more than once, the newest run counts.
  function together(answer, commit, since) {
    const newest = new Map()
    ;(answer && answer.workflow_runs || []).forEach(function (run) {
      if (run.head_sha === commit && !newest.has(run.workflow_id) && !(runOf(run).at < since)) newest.set(run.workflow_id, runOf(run))
    })
    const all = Array.from(newest.values())
    return all.find(function (run) { return run.running }) || all.find(function (run) { return !run.ok }) || all[0] || null
  }
  const runOf = function (run) {
    return { commit: run.head_sha, url: run.html_url, at: Date.parse(run.run_started_at || run.created_at), running: run.status !== 'completed', ok: run.conclusion === 'success' }
  }

  // whyNot says why there is nothing to deploy, or ''. A deploy that failed can be done again.
  function whyNot(target, state) {
    if (state.ready === false) return 'Nothing to deploy yet: the branch ' + target.from + ' does not have the workflow for it. Merge that first.'
    const run = state.run && state.run.commit === state.live ? state.run : null
    if (state.live && state.live === state.head && run && (run.running || run.ok)) return 'Nothing new to deploy.'
    return ''
  }
  // A target that everybody uses must not look like the one for trying things (Doug 2026-12-23).
  const forAll = function (target) { return /^(production|prod|live|release)$/i.test(target.name) }

  // testAll runs all page tests of GoCoder when commits were made with only some of them (reviewer.owes), and says
  // in line how that goes. The person can deploy meanwhile: GitHub runs the Go tests in each deploy.
  let testRun = null // the promise of the result, while the tests run
  let testSaid = ''
  async function testAll(line) {
    if (!testRun) {
      if (!reviewer.owes()) { line.textContent = testSaid; return }
      if ((await gocoder.self.diff()).files.length > 0) { line.textContent = 'All page tests run here once the open change is committed.'; return }
      if (!testRun) testRun = self.runAll().catch(function (err) { return { ok: false, error: { message: err.message } } })
    }
    const mine = testRun
    const say = function () { line.textContent = 'All tests run now, and you need not wait: ' + (testsSay() || 'they start') + '.' }
    say()
    const ticking = setInterval(say, 500)
    const result = await mine
    clearInterval(ticking)
    if (testRun === mine) testRun = null
    if (result.ok) reviewer.owes(false)
    testSaid = result.ok ? '✓ All ' + result.passed + ' page tests pass.' : '✗ ' + (result.error && result.error.message || 'The page tests did not run.')
    line.textContent = testSaid
    line.style.color = result.ok ? '#188038' : '#c5221f'
  }

  // mergeLink puts into the box of a target for everybody the way to bring to its branch what the branch before it,
  // which is tried first, has more: a button that shows the question of commit.gocoder.io, where the person merges.
  let merged = null // { key, at }: a merge of a moment ago, which GitHub may not say yet
  const mergeKey = function (repo, from, to) { return repo + ' ' + from + ' ' + to }
  async function mergeLink(repo, target, before, link) {
    if (merged && merged.key === mergeKey(repo, before, target.from) && Date.now() - merged.at < 120000) return
    const between = await asked(repo + '/compare/' + encodeURIComponent(target.from) + '...' + encodeURIComponent(before))
    const key = mergeKey(repo, before, target.from)
    if (between) known.set(key, between.ahead_by)
    if (asking && asking.go === link) return // the person is at its question
    sayMerge(target, before, link, between ? between.ahead_by : known.get(key) || null)
  }
  // known is what the panel said last, for when it opens again: the words of a target, and how many commits a merge has.
  const known = new Map()
  // sayMerge shows the button for a merge of many commits, or of null, when that is not known. Nothing is said yet with undefined.
  function sayMerge(target, before, link, many) {
    link.hidden = many === undefined || many === 0
    if (link.hidden) return
    link.textContent = 'Merge ' + before + ' into ' + target.from + (many ? ' (' + many + (many === 1 ? ' commit waits)' : ' commits wait)') : '') + ' …'
  }

  // sayState is stateOf in words.
  function sayState(target, state) {
    const time = function (at) { return new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }
    if (!state.live) return 'Not deployed with this button yet.'
    const run = state.run && state.run.commit === state.live ? state.run : null
    if (run && run.running) return 'It is being deployed, since ' + time(run.at) + '.'
    if (run && !run.ok) return 'The last deploy failed, ' + time(run.at) + '. What was live before is live still.' + (state.waiting ? ' ' + state.waiting + (state.waiting === 1 ? ' commit waits.' : ' commits wait.') : '')
    const newer = state.live === state.head ? 'That is the newest commit of ' + target.from + '.'
      : state.waiting ? state.waiting + (state.waiting === 1 ? ' commit' : ' commits') + ' of ' + target.from + ' wait.' : 'It is not the newest commit of ' + target.from + '.'
    return (run ? 'Live since ' + time(run.at) : 'Last sent') + ': ' + state.live.slice(0, 7) + '. ' + newer
  }

  function make(tag, text, parent, attributes) {
    const e = Object.assign(document.createElement(tag), attributes)
    if (text) e.textContent = text
    if (parent) parent.appendChild(e)
    return e
  }
  const css = make('style')
  css.textContent = [
    '#roundsDrawer #deployButton { font: 12px system-ui, sans-serif; padding: 1px 8px; border-radius: 10px; border: 1px solid #bbb; background: #fff; cursor: pointer }',
    '#deployButton.running { background: #e8f0fe; border-color: #aecbfa; color: #174ea6 }',
    '#deployPanel { position: fixed; top: 48px; right: 8px; z-index: 74; width: min(380px, 92vw); max-height: 70vh; overflow-y: auto; box-sizing: border-box; padding: 10px 12px; background: #fff; border: 1px solid #ccc; border-radius: 6px; box-shadow: 0 4px 16px rgba(0,0,0,.18); font: 13px/1.45 system-ui, sans-serif }',
    '#deployPanel .dpHead { display: flex; justify-content: space-between; font-weight: 600 } #deployPanel .dpRepo { margin-top: 8px; color: #555 }',
    '#deployPanel .dpOne { margin-top: 6px; padding: 8px 10px; border: 1px solid #e3e3e3; border-radius: 4px } #deployPanel .dpName { font-weight: 600 }',
    '#deployPanel button { font: inherit; padding: 2px 10px; border-radius: 4px; border: 1px solid #999; background: #fff; cursor: pointer } #deployPanel .dpGo { margin-top: 6px; background: #1a73e8; border-color: #1a73e8; color: #fff }',
    '#deployPanel .dpAll { border-color: #e6a19b; background: #fff8f7 } #deployPanel .dpAll .dpGo { background: #c5221f; border-color: #c5221f } #deployPanel .dpWarn { color: #a50e0e; font-weight: 600 }',
    '#deployPanel .dpGo.dpOpen, #deployPanel .dpAll .dpGo.dpOpen { background: #fff; color: #444; border-color: #999; box-shadow: inset 0 1px 3px rgba(0,0,0,.25) }', // the button to click is in the question now
    '#deployPanel .dpMerge:not([hidden]) { display: block; margin-top: 6px } #deployPanel .dpMerge.dpOpen { box-shadow: inset 0 1px 3px rgba(0,0,0,.25) }',
    '#deployPanel .dpGo:disabled { background: #e8eaed; border-color: #dadce0; color: #5f6368; cursor: default }',
    '#deployPanel iframe { display: block; box-sizing: border-box; width: 100%; height: 200px; margin-top: 8px; border: 1px solid #dadce0; border-radius: 6px; background: #fff } #deployPanel .dpOther { font-size: 12px }',
  ].join('\n')
  document.head.appendChild(css)

  const address = function (repo, target, page) {
    return GITHUB_PAGE + (page || '/deploy') + '?repo=' + encodeURIComponent(repo) + '&from=' + encodeURIComponent(target.from) + '&to=' + encodeURIComponent(target.to)
  }
  // A secure tab has no opener. Follow only a fresh GitHub run for this target and SHA.
  // Opening or cancelling a confirmation alone must never announce a deploy.
  let pendingTab = null
  function followTab(deploy) {
    if (pendingTab) pendingTab()
    if (!deploy || !deploy.commit) return
    const start = Date.now()
    let busy = false
    const stop = function () {
      clearInterval(interval)
      window.removeEventListener('focus', check)
      pendingTab = null
    }
    async function check() {
      if (Date.now() - start > 180000) return stop()
      if (busy) return
      busy = true
      const answer = await runsOf({ ...deploy, at: start })
      busy = false
      if (pendingTab !== stop) return
      const run = together(answer.runs, deploy.commit, Math.floor(start / 1000) * 1000)
      if (!run || !Number.isFinite(run.at)) return
      stop()
      if (panel && asking && asking.go === deploy.go) show()
      watch({ project: deploy.project, repo: deploy.repo, to: deploy.to, site: deploy.site, commit: deploy.commit, at: start, runURL: run.url })
    }
    const interval = setInterval(check, 15000)
    pendingTab = stop
    window.addEventListener('focus', check)
  }

  // Prefer the trusted frame. A separate tab can stay open or go behind the editor,
  // so use it for Deploy only when the browser cannot verify the menu button.
  const confirmations = new WeakMap()
  function invalidateConfirmation() {
    if (asking?.repo !== 'gocoderio/gocoder') return
    const frame = asking.querySelector('iframe')
    if (frame) confirmations.delete(frame.contentWindow)
    done()
  }
  window.addEventListener('gocoder-checkpoint', invalidateConfirmation)
  window.addEventListener('storage', e => { if (e.key === SELF_PUSH && e.newValue) invalidateConfirmation() })
  function ask(go, question, src, deploy) {
    if (localStorage.getItem(SELF_PUSH) !== null && new URL(src).searchParams.get('repo') === 'gocoderio/gocoder') {
      go.title = 'Wait for the GoCoder push or sync to reconcile it.'
      return
    }
    const open = asking && asking.go === go
    done()
    if (open) return // a second click closes it
    asking = make('div', '')
    go.after(asking)
    asking.repo = new URL(src).searchParams.get('repo')
    asking.go = go
    const words = go.textContent.replace(/ …$/, '')
    go.classList.add('dpOpen')
    go.textContent = words + ' ▾'
    go.setAttribute('aria-expanded', 'true')
    asking.close = function () {
      go.classList.remove('dpOpen')
      go.textContent = words + ' …'
      go.setAttribute('aria-expanded', 'false')
    }
    if (go.classList.contains('dpGo') && !visibleDeploys.has(go)) {
      // Use the original click. Waiting for the iframe's timeout can lose user activation.
      make('div', 'Review in a secure tab. If it did not open, use this link.', asking)
      make('a', 'Open secure confirmation', asking, { className: 'dpOther', href: src, target: '_blank', rel: 'noopener noreferrer' })
      followTab({ ...deploy, project: projectBar.active() })
      window.open(src, '_blank', 'noopener,noreferrer')
      return
    }
    const frame = make('iframe', '', asking, { src: src, title: question })
    if (deploy) confirmations.set(frame.contentWindow, { project: projectBar.active(), repo: deploy.repo, to: deploy.to, commit: deploy.commit, site: deploy.site })
    make('a', 'Open it in a tab of its own instead', asking, { className: 'dpOther', href: src, target: '_blank', rel: 'noopener' })
  }
  function done() {
    if (asking) {
      asking.close()
      asking.remove()
    }
    asking = null
  }

  function show() {
    done()
    if (panel) {
      if (visibility) visibility.disconnect()
      visibility = null
      document.querySelector('#contributionHome').appendChild(document.querySelector('#contributeButton'))
      panel.remove()
      panel = null
      return
    }
    try {
      visibility = new IntersectionObserver(function (entries) {
        for (const entry of entries) {
          if (entry.isVisible && entry.intersectionRatio >= 0.99) visibleDeploys.add(entry.target)
          else visibleDeploys.delete(entry.target)
        }
      }, { trackVisibility: true, delay: 100, threshold: [0, 0.99, 1] })
    } catch (_) { /* No visibility tracking: ask in a secure tab. */ }
    panel = make('div', '', document.body, { id: 'deployPanel' })
    panel.setAttribute('role', 'region')
    panel.setAttribute('aria-label', 'Deploy')
    const head = make('div', '', panel, { className: 'dpHead' })
    make('span', 'Deploy', head)
    make('button', '×', head, { type: 'button', onclick: show }).setAttribute('aria-label', 'close')
    const contribution = make('div', '', panel, { className: 'dpRepo' })
    contribution.appendChild(document.querySelector('#contributeButton'))
    contribution.append(' to GoCoder on GitHub')
    groups.forEach(function (group) {
      make('div', group.repo, panel, { className: 'dpRepo' })
      group.targets.forEach(function (target) {
        const one = make('div', '', panel, { className: forAll(target) ? 'dpOne dpAll' : 'dpOne' })
        make('div', target.name, one, { className: 'dpName' })
        const where = make('div', 'The branch ' + target.from + ' goes to ' + (target.site ? '' : target.name + '.'), one)
        if (target.site) make('a', target.site, where, { href: target.site, target: '_blank', rel: 'noopener' })
        if (forAll(target)) make('div', 'This changes ' + (target.site ? target.site.replace(/^https:\/\//, '') : target.name) + ' for everyone.', one, { className: 'dpWarn' })
        const key = group.repo + ' ' + target.to
        const says = make('div', known.get(key) || 'Asking GitHub …', one)
        if (group.repo === 'gocoderio/gocoder' && !forAll(target)) testAll(make('div', '', one, { className: 'dpTests' })).catch(function () {})
        const log = make('a', 'On GitHub', one, { href: 'https://github.com/' + group.repo + '/actions', target: '_blank', rel: 'noopener' })
        make('br', '', one)
        const before = forAll(target) && group.targets.find(function (t) { return !forAll(t) && t.from !== target.from })
        if (before) {
          const merge = make('button', '', one, { type: 'button', hidden: true, className: 'dpMerge', title: 'Shows what goes in, and asks you',
            onclick: function () { ask(merge, 'Merge ' + before.from + ' into ' + target.from, address(group.repo, { from: before.from, to: target.from }, '/merge')) } })
          sayMerge(target, before.from, merge, known.get(mergeKey(group.repo, before.from, target.from)))
          mergeLink(group.repo, target, before.from, merge)
        }
        // Off until GitHub has said that it can be used: it was red first, and grey some seconds later (Doug 2026-12-24).
        const go = make('button', 'Deploy to ' + target.name + ' …', one, { type: 'button', disabled: true, className: 'dpGo', title: 'Shows what goes out, and asks you', onclick: function () { ask(go, 'Deploy to ' + target.name, address(group.repo, target), { repo: group.repo, to: target.to, site: target.site, commit: go.deployHead, go: go }) } })
        if (visibility) visibility.observe(go)
        stateOf(group.repo, target).then(function (state) {
          const no = whyNot(target, state)
          // GoCoder's own sign-in page goes out with test (.github/workflows/deploy-signin.yml), and everybody uses it.
          const signIn = group.repo === 'gocoderio/gocoder' && !forAll(target) && state.files.some(function (f) { return f.startsWith('commit/') })
          says.textContent = sayState(target, state) + (no ? ' ' + no : '') + (signIn ? ' This also updates the sign-in page commit.gocoder.io, which gocoder.io uses too.' : '')
          known.set(key, says.textContent)
          go.deployHead = state.head
          go.disabled = no !== ''
          if (state.run) log.href = state.run.url
        })
      })
    })
  }

  // The button says how many commits wait to go out (Doug 2026-12-24: he did not see that some did). It counts for
  // the place where things are tried, or for the only one. An answer of GitHub is good for some minutes, as a page has
  // few questions, which look needs too: a commit, and the end of a deploy, ask at once.
  const FRESH = 5 * 60000
  const AGAIN = 60000 // after no answer
  const counts = new Map() // of each repo and target: { at, commits }, with null for what is not known
  const counted = function () {
    return groups.map(function (g) {
      const target = g.targets.find(function (t) { return !forAll(t) }) || g.targets[0]
      return target && { repo: g.repo, target: target, key: g.repo + ' ' + target.to + ' ' + target.from }
    }).filter(Boolean)
  }
  // The deploy branch advances even when the workflow fails. Only a successful push went live.
  async function lastSuccessful(repo, target) {
    const files = target.files?.length ? target.files : [target.file]
    const successes = await Promise.all(files.map(async file => {
      const workflow = encodeURIComponent(file.split('/').pop())
      const result = await asked(repo + '/actions/workflows/' + workflow + '/runs?branch=' + encodeURIComponent(target.to) + '&event=push&status=success&per_page=' + (files.length === 1 ? 1 : 100))
      return result?.workflow_runs?.map(run => run.head_sha)
    }))
    if (successes.some(list => !list)) return null
    return successes[0].find(sha => successes.every(list => list.includes(sha))) || ''
  }
  async function count(again) {
    await Promise.all(counted().map(async function (one) {
      const had = counts.get(one.key) || { at: 0, commits: null }
      if (!again && Date.now() - had.at < FRESH) return
      const mine = { at: Date.now(), commits: had.commits }
      counts.set(one.key, mine)
      const base = await lastSuccessful(one.repo, one.target)
      if (counts.get(one.key) !== mine) return
      if (base === '') { mine.commits = null; return }
      const found = base && await asked(one.repo + '/compare/' + encodeURIComponent(base) + '...' + encodeURIComponent(one.target.from))
      if (counts.get(one.key) !== mine) return // asked again meanwhile
      if (found && Number.isFinite(found.ahead_by)) mine.commits = found.ahead_by
      else mine.at = Date.now() - FRESH + AGAIN // the number of before stays
    }))
    label()
  }
  function label() {
    const button = document.querySelector('#deployButton')
    if (!button) return
    let all = 0
    const tips = counted().map(function (one) {
      const commits = counts.has(one.key) ? counts.get(one.key).commits : null
      if (commits === null) return 'How many commits of ' + one.repo + ' wait for ' + one.target.name + ' is not known'
      all += commits
      return commits === 0 ? '' : commits + (commits === 1 ? ' commit' : ' commits') + ' of ' + one.repo + ' not yet on ' + one.target.name
    }).filter(Boolean)
    button.textContent = watched ? 'Deploying ' + watched.to.slice(7) + ' \u2026' : 'Deploy' + (all ? ' \u00b7 ' + all : '')
    button.title = ['Put this project live, or see how a deploy goes'].concat(tips).join('\n')
  }
  // seeCommit counts again after a commit, also one of another window: the rounds have it, so it asks nobody.
  let newest = null
  function seeCommit() {
    const got = rounds.saved()
    const commit = got && got.commit || ''
    const is = newest !== null && commit !== '' && commit !== newest
    if (commit !== '' || newest === null) newest = commit
    return is ? count(true).catch(function () {}) : Promise.resolve()
  }

  let generation = 0
  window.addEventListener('projectselected', function () {
    if (panel) show()
    groups = []
    refresh()
  })
  async function refresh() {
    const id = ++generation
    const next = await groupsNow().catch(() => [])
    if (id !== generation) return
    groups = next
    let button = document.querySelector('#deployButton')
    if (!button) {
      const links = document.querySelector('#deployHome')
      if (!links) return
      button = make('button', '', links, { id: 'deployButton', type: 'button', title: 'Put this project live, or see how a deploy goes', onclick: show })
    }
    button.classList.toggle('running', !!watched)
    label()
    count().catch(function () {})
  }

  // watch follows a deploy that the person started, and says how it ended.
  function watch(deploy) {
    if (deploy && pendingTab) pendingTab()
    watched = deploy
    known.clear()
    misses = 0
    if (ownTab) try { if (deploy) sessionStorage.setItem(WATCH, JSON.stringify(deploy)); else sessionStorage.removeItem(WATCH) } catch (err) {}
    clearTimeout(timer)
    if (deploy) timer = setTimeout(look, self.first)
    else counts.forEach(function (one) { one.at = 0 }) // what waited may be live now
    return refresh()
  }
  async function look() {
    const deploy = watched
    if (!deploy) return
    const answer = await runsOf(deploy)
    if (watched !== deploy) return
    misses = answer.runs ? 0 : misses + 1
    const name = deploy.to.slice(7)
    const page = 'https://github.com/' + deploy.repo + '/actions'
    const found = together(answer.runs, deploy.commit, deploy.at - 120000)
    if (found && !found.running) {
      if (found.ok && deploy.repo === 'gocoderio/gocoder' && deploy.to === 'deploy/test') rounds.testDeployed(deploy.at)
      if (found.ok) rounds.tell('live', deploy.repo + ' is live on ' + name + '.', 'Commit ' + deploy.commit.slice(0, 7) + (deploy.site ? ': ' + deploy.site : ''), undefined, deploy.project)
      else rounds.tell('failed', 'The deploy of ' + deploy.repo + ' to ' + name + ' failed. What was live before is live still.', 'The log says why: ' + found.url, undefined, deploy.project)
      return watch(null)
    }
    if (answer.hidden || misses >= MISSES || Date.now() - deploy.at > LONGEST) {
      rounds.tell('needed', 'The deploy of ' + deploy.repo + ' to ' + name + ' was started, and GoCoder cannot see how it goes.', 'GitHub shows it: ' + page, undefined, deploy.project)
      return watch(null)
    }
    timer = setTimeout(look, EVERY)
  }

  window.addEventListener('message', function (event) {
    if (event.origin !== GITHUB_PAGE || !event.data) return
    const frame = asking && asking.querySelector('iframe')
    if (frame && event.source === frame.contentWindow) {
      if (Number.isFinite(event.data.gocoderDeployHeight)) frame.style.height = Math.min(420, Math.max(120, event.data.gocoderDeployHeight)) + 'px'
      if (event.data.gocoderDeployNot) { confirmations.delete(event.source); return done() }
    }
    const merge = event.data.gocoderMerge
    if (merge && frame && event.source === frame.contentWindow && typeof merge.repo === 'string' && typeof merge.from === 'string' && typeof merge.to === 'string') {
      merged = { key: mergeKey(merge.repo, merge.from, merge.to), at: Date.now() }
      known.clear() // it is another state now
      known.set(merged.key, 0)
      if (panel) { show(); show() } // as things are now: what was merged can be deployed
      rounds.tell('commit', merge.from + ' is merged into ' + merge.to + '.', 'Nothing went live. Deploy puts it live.', 'Merged')
      return
    }
    const told = event.data.gocoderDeploy
    if (!told || typeof told.repo !== 'string' || !/^deploy\/[\w-]+$/.test(told.to) || !/^[0-9a-f]{7,64}$/.test(told.commit)) return
    const request = confirmations.get(event.source)
    if (!request || request.repo !== told.repo || request.to !== told.to || request.commit !== told.commit) return
    confirmations.delete(event.source)
    if (panel && frame && event.source === frame.contentWindow) show()
    watch({ project: request.project, repo: told.repo, to: told.to, commit: told.commit, at: Date.now(), site: request.site })
  })
  document.addEventListener('DOMContentLoaded', function () {
    const name = document.querySelector('#fileName')
    if (name) new MutationObserver(function () { refresh() }).observe(name, { attributes: true, attributeFilter: ['title'] })
    let kept = null
    if (ownTab) try { kept = JSON.parse(sessionStorage.getItem(WATCH)) } catch (err) {}
    if (kept) watch(kept)
    else refresh() // after what the page needs first
    seeCommit()
    if (ownTab) setInterval(seeCommit, 3000)
  })

  // Only this public repository is queried. No local round data leaves the browser.
  function history() {
    return asked('gocoderio/gocoder/actions/workflows/deploy.yml/runs?event=push&per_page=100')
  }
  const self = { history, first: 15000, targetsOf: targetsOf, stateOf: stateOf, sayState: sayState, whyNot: whyNot, testAll: testAll, runAll: function () { return jsTestSelf({}) }, refresh: refresh, count: count, seeCommit: seeCommit, show: show, watch: watch, look: look, address: address }
  return self
})()
