// The project bar and test results.
//
// The project bar is in the bar of the open file. For a project from GitHub, or GoCoder's own, it shows
// where the project comes from, how many files are changed here, how its last tests or run went, and
// whether GitHub has something newer. Then Get latest takes that in and keeps the changes made here, and
// Changes shows them in the place of the editor.
//
// Test results: after the tests run, the output starts with which passed, failed and were skipped, and
// each file:line in the output opens that line in the editor.

// linkSources makes each file:line in html, the escaped output of a program run in dir, a link that
// opens that line, when there is such a file.
function linkSources(html, dir) {
  dir = trimSlashes(dir || '')
  return html.replace(/(^|[\s\[(])((?:[\w.-]+\/)*(?:go\.(?:mod|work)|[\w.-]+\.(?:go|tsx?|jsx?|[cm][jt]s|css|html|json))):(\d+)(?::(\d+))?/g, function (all, before, file, line, col) {
    const path = sourcePath(file, dir)
    if (!path) return all
    return before + '<a href="#" class="srcLink" data-file="' + path + '" data-line="' + line + '">' + file + ':' + line + (col ? ':' + col : '') + '</a>'
  })
}

// sourcePath finds the file that a program run in dir names, or returns ''.
function sourcePath(file, dir) {
  const tries = file.startsWith('home/') ? [file] : [dir + '/' + file, file]
  for (const path of tries) {
    try { if (easyfs.exists('/' + path)) return path } catch (err) {}
  }
  return ''
}

// openSource opens the file path at line, and shows that line.
function openSource(path, line) {
  if (trimSlashes(document.querySelector('#fileName').title) !== trimSlashes(path)) pathOpen(path)
  setTimeout(function () {
    const at = Math.max(0, Number(line) - 1)
    editor.setCursor({ line: at, ch: 0 })
    editor.scrollIntoView({ line: at, ch: 0 }, editor.getScrollInfo().clientHeight / 3)
    editor.focus()
  }, 50)
}

document.addEventListener('click', function (event) {
  const link = event.target.closest && event.target.closest('.srcLink')
  if (!link) return
  event.preventDefault()
  openSource(link.dataset.file, link.dataset.line)
})

// parseTests reads the output of go test -v: { passed, failed, skipped }, each a list of
// { name, notes }, where notes are the lines that the test logged. With -v they come before the
// --- line of the test, without it after. null when there are no tests in it.
function parseTests(text) {
  const out = { passed: [], failed: [], skipped: [] }
  const kinds = { PASS: out.passed, FAIL: out.failed, SKIP: out.skipped }
  const logged = new Map() // test name -> lines it logged while it ran
  let current = null // the lines that indented lines go to
  for (const line of String(text).split('\n')) {
    const run = /^=== (?:RUN|CONT|PAUSE|NAME)\s+(\S+)/.exec(line)
    if (run) {
      if (!logged.has(run[1])) logged.set(run[1], [])
      current = logged.get(run[1])
      continue
    }
    const done = /^\s*--- (PASS|FAIL|SKIP): (\S+)/.exec(line)
    if (done) {
      const test = { name: done[2], notes: logged.get(done[2]) || [] }
      kinds[done[1]].push(test)
      current = test.notes
      continue
    }
    if (current && /^\s+\S/.test(line)) current.push(line.trim())
    else current = null
  }
  return out.passed.length + out.failed.length + out.skipped.length === 0 ? null : out
}

// testPlace finds the file and line of a test, or of its first logged file:line, in dir.
function testPlace(test, dir) {
  for (const note of test.notes) {
    const m = /^((?:[\w.-]+\/)*[\w.-]+\.go):(\d+)/.exec(note)
    const path = m && sourcePath(m[1], dir)
    if (path) return { path: path, line: m[2] }
  }
  const top = test.name.split('/')[0]
  try {
    for (const path of filesIn('/' + dir)) {
      if (!path.endsWith('_test.go')) continue
      const lines = easyfs.readTextFile(path).split('\n')
      const at = lines.findIndex(function (l) { return l.startsWith('func ' + top + '(') })
      if (at !== -1) return { path: trimSlashes(path), line: at + 1 }
    }
  } catch (err) {}
  return null
}

// showTests puts the summary of the tests at the top of the output box.
function showTests(dir, stdout) {
  dir = trimSlashes(dir || '')
  const tests = parseTests(stdout)
  const output = document.querySelector('#output')
  if (!tests || !output) return null
  const box = document.createElement('div')
  box.className = 'testSummary'
  const head = document.createElement('div')
  head.className = tests.failed.length ? 'tsHead bad' : 'tsHead good'
  head.textContent = (tests.failed.length ? '✗ ' + tests.failed.length + ' failed, ' : '✓ ') + tests.passed.length + ' passed' + (tests.skipped.length ? ', ' + tests.skipped.length + ' skipped' : '')
  box.appendChild(head)
  const item = function (test, kind) {
    const row = document.createElement('div')
    row.className = 'tsRow ' + kind
    const place = testPlace(test, dir)
    const name = document.createElement(place ? 'a' : 'span')
    name.textContent = (kind === 'bad' ? '✗ ' : kind === 'skip' ? '– ' : '✓ ') + test.name
    if (place) {
      name.href = '#'
      name.className = 'srcLink'
      name.dataset.file = place.path
      name.dataset.line = place.line
      name.title = place.path.split('/').pop() + ':' + place.line
    }
    row.appendChild(name)
    if (kind !== 'good' && test.notes.length) {
      const notes = document.createElement('div')
      notes.className = 'tsNotes'
      notes.innerHTML = linkSources(test.notes.slice(0, 12).map(function (n) { return n.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }).join('\n'), dir)
      row.appendChild(notes)
    }
    return row
  }
  tests.failed.forEach(function (t) { box.appendChild(item(t, 'bad')) })
  const rest = tests.passed.map(function (t) { return [t, 'good'] }).concat(tests.skipped.map(function (t) { return [t, 'skip'] }))
  if (rest.length) {
    const more = document.createElement('details')
    if (tests.failed.length === 0 && rest.length <= 8) more.open = true
    const label = document.createElement('summary')
    label.textContent = tests.passed.length + ' passed' + (tests.skipped.length ? ', ' + tests.skipped.length + ' skipped' : '')
    more.appendChild(label)
    rest.forEach(function (r) { more.appendChild(item(r[0], r[1])) })
    box.appendChild(more)
  }
  output.prepend(box)
  output.scrollTop = 0
  const counts = { passed: tests.passed.length, failed: tests.failed.length, skipped: tests.skipped.length }
  projectBar.tested(dir, counts)
  return counts
}

const projectBar = (function () {
  let bar = null
  let shown = '' // the project that the bar is about, and what it showed
  let busy = false
  const heads = new Map() // repo@branch -> { sha, at }: what GitHub has, asked at most once a minute
  const lastTests = new Map() // project folder -> { passed, failed, skipped }, or { error: true }
  const lastRuns = new Map() // project folder -> { ok }: the last Run here

  const css = document.createElement('style')
  css.textContent = [
    '#projectBar { display: inline-flex; gap: 5px; align-items: center; margin: 0 8px; font: 12px system-ui, sans-serif; color: #444; white-space: nowrap; overflow: hidden; min-width: 0; flex: 0 1 auto }',
    '#projectBar:empty { display: none }',
    '#projectBar .pbChip { padding: 1px 7px; border-radius: 9px; background: #f1f3f4; flex: 0 1 auto; min-width: 1.5em; overflow: hidden; text-overflow: ellipsis }',
    '#projectBar .pbRepo { flex-shrink: 4 }',
    '#projectBar .good { background: #e6f4ea; color: #137333 } #projectBar .bad { background: #fce8e6; color: #a50e0e }',
    '#projectBar .new { background: #e8f0fe; color: #174ea6 }',
    '#projectBar button { flex: none; font: inherit; padding: 1px 8px; border-radius: 9px; border: 1px solid #bbb; background: #fff; cursor: pointer }',
    '#projectBar button:disabled { opacity: .5; cursor: default }',
    '.testSummary { flex-basis: 100%; margin: 0 0 8px; padding: 6px 8px; border-radius: 6px; background: #fafafa; border: 1px solid #e3e3e3; font: 13px system-ui, sans-serif; color: #222 }',
    '.testSummary .tsHead { font-weight: 600; margin-bottom: 4px } .testSummary .tsHead.good { color: #137333 } .testSummary .tsHead.bad { color: #a50e0e }',
    '.testSummary .tsRow { margin: 2px 0 2px 4px } .testSummary .tsRow.bad > a, .testSummary .tsRow.bad > span { color: #a50e0e }',
    '.testSummary .tsRow.skip { color: #777 }',
    '.testSummary .tsNotes { white-space: pre-wrap; font: 12px ui-monospace, monospace; color: #444; margin: 2px 0 4px 18px }',
    '.testSummary summary { cursor: pointer; color: #555 }',
    '.srcLink { color: inherit; text-decoration: underline dotted; cursor: pointer }',
  ].join('\n')
  document.head.appendChild(css)

  // which is the project of the open file: { name, dir, self, meta }, or null.
  function which() {
    const el = document.querySelector('#fileName')
    const path = trimSlashes(el?.title || currentPath)
    const m = new RegExp('^' + PROJECTS + '/([^/]+)(?:/|$)').exec(path)
    if (!m) return null
    const dir = PROJECTS + '/' + m[1]
    try {
      if (dir === SELF && isSelf(SELF)) return { name: m[1], dir: dir, self: true }
      if (!easyfs.exists('/' + dir + '/' + REPO_META)) return null
      return { name: m[1], dir: dir, self: false, meta: JSON.parse(easyfs.readTextFile('/' + dir + '/' + REPO_META)) }
    } catch (err) {
      return null
    }
  }

  let active = ''
  function selectPath(path) {
    const name = new RegExp('^' + PROJECTS + '/([^/]+)(?:/|$)').exec(trimSlashes(path || ''))?.[1] || ''
    const pick = document.querySelector('#activeProject')
    if (!pick) return
    if (name && !Array.from(pick.options).some(o => o.value === name)) pick.add(new Option(name, name))
    pick.value = name
    document.body.classList.toggle('noProject', !name)
    document.querySelector('#roundButtons').hidden = !name
    const link = document.querySelector('#repositoryLink')
    const dir = PROJECTS + '/' + name
    let repo = ''
    try {
      if (dir === SELF && isSelf(dir)) repo = 'gocoderio/gocoder'
      else if (name && easyfs.exists('/' + dir + '/' + REPO_META)) repo = JSON.parse(easyfs.readTextFile('/' + dir + '/' + REPO_META)).repo
    } catch (_) {}
    link.textContent = /^[\w.-]+\/[\w.-]+$/.test(repo) ? 'github.com/' + repo : ''
    if (link.textContent) link.href = 'https://' + link.textContent
    else link.removeAttribute('href')
    if (name === active) return
    active = name
    if (bar) bar.replaceChildren()
    window.dispatchEvent(new Event('projectselected'))
    rounds.redraw()
  }
  document.addEventListener('DOMContentLoaded', function () {
    const pick = document.querySelector('#activeProject')
    function populate() {
      const names = easyfs.exists('/' + PROJECTS) ? easyfs.readdir('/' + PROJECTS).map(e => e.name || e).filter(n => goIsdir(PROJECTS + '/' + n)).sort() : []
      pick.replaceChildren(new Option('Select project', ''), ...names.map(name => new Option(name, name)))
      pick.value = active
    }
    pick.addEventListener('focus', populate)
    pick.addEventListener('pointerdown', function () { if (document.activeElement === pick) populate() })
    pick.onchange = function () {
      const dir = pick.value ? PROJECTS + '/' + pick.value : PROJECTS
      if (!easyfs.exists('/' + dir)) { populate(); return }
      pathOpen(dir)
      showFiles()
    }
    selectPath(currentPath)
  })

  // newest resolves to the commit that GitHub has on the branch, or null when it cannot tell.
  // A commit from here changes mine: then GitHub is asked again, not what it said before the commit.
  async function newest(repo, branch, fresh, mine) {
    const key = repo + '@' + branch
    const known = heads.get(key)
    if (!fresh && known && known.mine === mine && Date.now() - known.at < 60000) return known.sha
    try {
      const response = await fetch('https://api.github.com/repos/' + repo + '/commits/' + encodeURIComponent(branch), { headers: { Accept: 'application/vnd.github.sha' }, cache: 'no-store' })
      const sha = response.ok ? (await response.text()).trim() : null
      heads.set(key, { sha: sha, at: Date.now(), mine: mine })
      return sha
    } catch (err) {
      return null
    }
  }

  // newer tells whether head, what GitHub has, has commits that mine does not. Right after a commit
  // from here GitHub can still answer with the commit before it, which is not newer. Without an
  // answer it says false: the bar then offers nothing. Commits that change only files that the project
  // does not have, such as commit/ for GoCoder itself, are not newer for it: wanted(file) says which.
  const compared = new Map() // mine...head -> true or false
  async function newer(repo, mine, head, wanted) {
    const key = repo + ' ' + mine + '...' + head
    if (compared.has(key)) return compared.get(key)
    try {
      const response = await fetch('https://api.github.com/repos/' + repo + '/compare/' + mine + '...' + head, { cache: 'no-store' })
      if (!response.ok) return false
      const answer = await response.json()
      const files = answer.files || []
      // GitHub lists at most 300 files: with that many, some of them are surely the project's.
      const result = (answer.status === 'ahead' || answer.status === 'diverged') && (!wanted || files.length === 0 || files.length >= 300 || files.some(function (f) { return wanted(f.filename) }))
      compared.set(key, result)
      return result
    } catch (err) {
      return false
    }
  }

  const chip = function (text, kind, title) {
    const span = document.createElement('span')
    span.className = 'pbChip' + (kind ? ' ' + kind : '')
    span.textContent = text
    if (title) span.title = title
    return span
  }
  const button = function (text, title, onclick) {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = text
    b.title = title
    b.onclick = onclick
    return b
  }

  // The rules for an agent that works on the project: see rulesFilesOf in js/projects.js. The bar says
  // whether there are any, so that a person who comes from a tool with a rules file knows that an agent
  // here gets them too, and a click opens the person's own rules for this project, which stay in this
  // browser: GoCoder leaves .gocoder/ out of every commit.
  function openRules(dir) {
    const path = dir + '/.gocoder/rules.md'
    if (!easyfs.exists('/' + path)) {
      easyfs.writeFile('/' + path, '# Rules for the agent\n\nWrite here how an agent should work on this project: what to do first, and what never to do.\nGoCoder gives this to an agent with the rules files of the project itself, such as CLAUDE.md.\nIt stays in this browser, and is never committed.\n')
      fileStore.changed()
    }
    pathOpen(path)
  }
  function rulesButton(project) {
    const files = rulesFilesOf(projectFiles(project.dir))
    return button(files.length ? 'Rules' : 'Add rules',
      files.length ? 'What an agent reads before it changes this project: ' + files.join(', ') + '. Click for your own rules, which stay in this browser.'
        : 'This project has no rules for an agent, such as CLAUDE.md. Click to write yours: they stay in this browser, and are never committed.',
      function () { openRules(project.dir) })
  }

  function place() {
    if (bar && bar.isConnected) return true
    const tools = document.querySelector('#fileTools')
    if (!tools) return false
    bar = document.createElement('span')
    bar.id = 'projectBar'
    bar.setAttribute('role', 'status')
    tools.before(bar)
    return true
  }

  async function refresh(fresh) {
    if (!place() || busy) return
    const project = which()
    if (!project) {
      bar.textContent = ''
      shown = ''
      return
    }
    busy = true
    try {
      const repo = project.self ? 'gocoderio/gocoder' : project.meta.repo
      const branch = project.self ? 'test' : project.meta.ref
      let changed = 0
      let mine = null
      let wanted = null // the files that the project has, of all those of the repository
      if (project.self) {
        const base = await selfBase()
        const files = selfFiles()
        changed = changedFrom(base, files).length
        wanted = function (file) { return file in base || file in files }
        try { mine = localStorage.getItem('gocoder.selfCommit') } catch (err) {}
      } else {
        const status = await repoChanges(project.name)
        changed = status.changed.length + status.added.length + status.deleted.length
        mine = project.meta.commit
      }
      const head = await newest(repo, branch, fresh, mine)
      const parts = []
      parts.push(chip(repo + ' · ' + branch, 'pbRepo', project.self ? 'GoCoder itself: its source, from the branch ' + branch : 'Opened from GitHub: ' + repo + ', branch ' + branch))
      parts.push(chip(changed === 0 ? 'no changes' : changed + (changed === 1 ? ' file changed' : ' files changed'), '', 'Changed here, not yet committed'))
      const tests = lastTests.get(project.dir)
      const run = lastRuns.get(project.dir) || fileStore.lastRun('/' + project.dir)
      if (tests && tests.error) {
        parts.push(chip('\u2717 tests did not run', 'bad', 'The tests here could not load or run: the output says why'))
      } else if (tests) {
        parts.push(chip((tests.failed ? '✗ ' + tests.failed + ' failed, ' : '✓ ') + tests.passed + ' passed', tests.failed ? 'bad' : 'good', 'The last tests here'))
      } else if (run) {
        parts.push(chip(run.ok ? '✓ last run' : '✗ last run', run.ok ? 'good' : 'bad', 'How the last run or tests here ended'))
      }
      // Get latest only when there is something to get. Without an answer from GitHub, nothing is shown:
      // scripts can still call gocoder.self.sync() or gocoder.repo.sync(name).
      if (head && mine && head !== mine && await newer(repo, mine, head, wanted)) {
        parts.push(chip('newer on GitHub', 'new', branch + ' has commits that are not here yet: Get latest takes them'))
        parts.push(button('Get latest', 'Take what is newer on ' + branch + ', and keep the changes made here', getLatest))
      }
      if (changed > 0) {
        parts.push(button('Changes', 'Show what is changed here, in the place of the editor', function () {
          if (project.self) diffSelf({ show: true, max: 2000000 })
          else repoApi().diff(project.name, { show: true, max: 2000000 })
        }))
      }
      parts.push(rulesButton(project))
      // Secrets from Supabase (js/supasecrets.js): for a project with Supabase functions.
      if (projectFiles(project.dir).some(function (name) { return name.startsWith('supabase/functions/') })) {
        const on = !!supaSecretsSetting(project.dir)
        parts.push(button(on ? 'Secrets ✓' : 'Secrets',
          on ? 'The Supabase functions run here get their secrets from the project\'s Supabase. Click to change.'
            : 'Give the Supabase functions run here the secrets of the project\'s Supabase, in place of supabase/functions/.env. Click to set it up: it stays in this browser.',
          function () { openSupaSecrets(project.dir) }))
      }
      if (which()?.dir !== project.dir) return
      bar.replaceChildren.apply(bar, parts)
      shown = project.dir
    } catch (err) {
      bar.textContent = ''
      shown = project.dir
    } finally {
      busy = false
    }
  }

  async function getLatest(event) {
    const project = which()
    if (!project) return
    const b = event.currentTarget
    b.disabled = true
    b.textContent = 'Getting …'
    const result = project.self ? await apiCall(syncSelf)() : await repoApi().sync(project.name)
    if (project.self && result.ok && result.updated.length) {
      const open = trimSlashes(document.querySelector('#fileName').title)
      if (result.updated.some(function (f) { return SELF + '/' + f === open })) pathOpen(open)
    }
    await refresh(true)
    say(!result.ok ? result.error.message
      : result.conflicts.length ? 'Kept your version of ' + result.conflicts.join(', ') + ': it changed on GitHub too.'
        : result.updated.length ? 'Took ' + result.updated.length + (result.updated.length === 1 ? ' file' : ' files') + ' from GitHub.' : 'Nothing was newer on GitHub.', result.ok && !result.conflicts.length ? 'good' : 'bad')
  }

  // say shows a short message at the start of the bar for a while.
  function say(text, kind) {
    if (!bar) return
    const note = chip(text, kind)
    note.setAttribute('role', 'alert')
    bar.prepend(note)
    setTimeout(function () { note.remove() }, 8000)
  }

  // The bar follows the open file, and what scripts and agents change.
  let lastChange = 0
  setInterval(function () {
    const project = which()
    if ((project ? project.dir : '') !== shown) refresh()
    else if (project && Date.now() - lastChange > 10000) { lastChange = Date.now(); refresh() }
  }, 1500)

  return {
    selectPath, active: () => active,
    refresh: function () { setTimeout(refresh, 0) },
    // ran notes how a run with the Run or Test button ended in dir, for the bar.
    ran: function (dir, button, stdout, stderr) {
      const m = new RegExp('^' + PROJECTS + '/[^/]+').exec(trimSlashes(dir || ''))
      if (!m) return
      const failed = /^Program (compile|runtime) error=/.test(stderr) || /^panic: /m.test(stderr)
      if (button === 'test') {
        // No tests in the output: they did not load, or there are none, which is not a pass.
        if (!parseTests(stdout)) {
          if (failed) lastTests.set(m[0], { error: true })
          else lastTests.delete(m[0])
        }
      } else {
        lastRuns.set(m[0], { ok: !failed })
      }
      setTimeout(refresh, 0)
    },
    // tested notes the last tests in a project folder, for the bar.
    newer: newer, // for its tests
    rulesButton: rulesButton, // for its tests
    lastTests: function (dir) { return lastTests.get(dir) }, // for its tests
    tested: function (dir, counts) {
      const m = new RegExp('^' + PROJECTS + '/[^/]+').exec(trimSlashes(dir))
      if (!m) return
      lastTests.set(m[0], counts)
      setTimeout(refresh, 0)
    },
  }
})()

// agentTested notes, for the bar, the tests that a script ran with gocoder.test in a project.
projectBar.agentTested = function (args, result) {
  if (!result || typeof result.stdout !== 'string') return
  const options = args.find(function (a, i) { return i > 0 && a && typeof a === 'object' && typeof a.project === 'string' })
  if (!options) return
  const tests = parseTests(result.stdout)
  if (tests) projectBar.tested(PROJECTS + '/' + options.project, { passed: tests.passed.length, failed: tests.failed.length, skipped: tests.skipped.length })
}
