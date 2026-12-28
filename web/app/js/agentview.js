// What a script or an AI agent does with window.gocoder, shown in the page as it happens, so the
// person can follow it: each call with how it ended and how long it took. And a diff in the place of
// the editor, for the person to review: gocoder.repo.diff and gocoder.self.diff with { show: true }.

// Display only. The checker owns the verdict and never delegates it to the console.
function roundTestOutput(suites) {
  const output = document.querySelector('#output')
  if (!output) return () => {}
  const busy = output.getAttribute('aria-busy') === 'true'
  document.querySelectorAll('#output [data-round-tests], #testActivity[data-round-tests]').forEach(old => old.remove())
  const line = document.createElement('span')
  const start = performance.now()
  line.dataset.roundTests = 'true'
  line.textContent = suites + ' tests running…'
  if (busy) {
    line.id = 'testActivity'
    line.setAttribute('role', 'status')
    line.style.cssText = 'display:block;white-space:pre-wrap;max-height:5em;overflow:auto'
    output.before(line)
  } else followOutput(el => {
    el.querySelectorAll(':scope > pre:empty').forEach(blank => blank.remove())
    line.style.cssText = 'flex:0 0 100%;min-width:0;overflow-wrap:anywhere'
    if (el.textContent && !el.textContent.endsWith('\n')) line.prepend('\n')
    el.append(line)
  })
  const prefix = line.textContent.startsWith('\n') ? '\n' : ''
  const activity = new Map()
  const finish = (result, failed, error) => {
    if (!line.isConnected) return
    let text = 'Test error · ' + error
    if (result) {
      const counts = [result.failures?.length ? (result.page || 0) + '/' + ((result.page || 0) + result.failures.length) + ' browser passed' : result.page && result.page + ' browser', result.go && result.go + ' Go', failed + ' failed', (result.skipped || 0) + ' skipped'].filter(Boolean).join(', ')
      const label = result.retry ? 'Tests pending' : !result.ok ? (failed ? 'Tests failed' : 'Test error') : result.page || result.go ? 'Tests passed' : 'No tests ran'
      const problems = (result.problems || []).filter(p => !(result.failures?.length && p.startsWith('page tests: ')) && !(result.goFailures?.length && p.startsWith('Go tests: ')))
      text = [label, counts, result.scope, problems.join('\n')].filter(Boolean).join(' · ')
    }
    followOutput(() => {
      line.textContent = prefix + text + ' · ' + Math.round(performance.now() - start) + ' ms'
      for (const failure of [...(result?.failures || []), ...(result?.goFailures || [])]) {
        const details = document.createElement('details')
        details.open = true
        const summary = document.createElement('summary')
        summary.textContent = failure.name
        const source = [failure.file, failure.line].filter(Boolean).join(':')
        details.append(summary, [source, failure.message].filter(Boolean).join('\n'))
        line.append(details)
      }
    })
  }
  finish.progress = (suite, detail) => {
    if (!line.isConnected) return
    activity.set(suite, suite + ' · ' + detail)
    line.textContent = prefix + Array.from(activity.values()).join(' · ')
  }
  return finish
}
function pushInterval(checkpoint, ended) {
  return checkpoint && ended >= checkpoint ? 'GitHub confirmed in ' + (ended - checkpoint) + ' ms' : ''
}

(function () {
  // The calls that are shown. Reading calls, such as status and projects.files, are not: they would
  // fill the list without telling the person anything.
  const SHOWN = ['run', 'test', 'wait', 'projects.write', 'projects.patch', 'projects.edit', 'projects.remove', 'repo.open', 'repo.diff', 'repo.commit', 'repo.sync', 'self.sync',
    'self.open', 'self.build', 'self.try', 'self.goTest', 'self.jsTest', 'self.diff', 'self.commit', 'self.use', 'self.restore', 'web.show', 'github.signIn', 'network.ask']
  // The calls in plain words, as the person reads them. The name of the call is in the title of its line.
  const PLAIN = { run: 'Runs the program', test: 'Runs the tests', wait: 'Waits for the program', 'projects.write': 'Changes files', 'projects.patch': 'Changes files', 'projects.edit': 'Changes files',
    'projects.remove': 'Removes', 'repo.open': 'Opens from GitHub', 'repo.diff': 'Looks at the changes', 'repo.commit': 'Commits to GitHub', 'repo.sync': 'Gets the newest code from GitHub',
    'self.sync': 'Gets the newest code of GoCoder', 'self.open': 'Opens the code of GoCoder', 'self.build': 'Builds GoCoder', 'self.try': 'Changes GoCoder, builds and tries it', 'self.goTest': 'Runs the Go tests of GoCoder',
    'self.jsTest': 'Runs the page tests of GoCoder', 'self.diff': 'Looks at the changes to GoCoder', 'self.commit': 'Commits GoCoder to GitHub', 'self.use': 'Switches to a build of GoCoder', 'self.restore': 'Goes back to the GoCoder of before',
    'web.show': 'Shows the page', 'github.signIn': 'Asks you to sign in to GitHub', 'network.ask': 'Asks you for access to your network' }
  const MAX = 30 // lines in the list
  const HIDE_AFTER = 60000 // milliseconds without a call, after which the list hides itself when no round is open

  let box = null
  let closed = false, lastRound
  let hideTimer = null
  const running = new Map() // name -> how to end the item of a call that resolved while still running

  const style = document.createElement('style')
  style.textContent = [
    '#agentActivity { position: fixed; top: 100px; right: 12px; width: min(380px, 70vw); box-sizing: border-box; max-height: calc(100dvh - 112px); overflow-y: auto; z-index: 60;',
    '  background: rgba(255,255,255,.96); border: 1px solid #ccc; border-radius: 6px; box-shadow: 0 2px 10px rgba(0,0,0,.15);',
    '  font: 12px/1.4 system-ui, sans-serif; color: #222 }',
    '.wpPageShown #agentActivity { top: 124px }', // under the buttons of a page that shows
    '#agentActivity .aaHead { display: flex; justify-content: space-between; padding: 4px 8px; font-weight: 600; border-bottom: 1px solid #eee }',
    '#agentActivity .aaReviewer { padding: 5px 8px; border-bottom: 1px solid #eee; color: #54258a; background: #f6f1ff }',
    '#agentActivity .aaHead button { border: none; background: none; cursor: pointer; font-size: 14px; line-height: 1 }',
    '#agentActivity li.aaCommit { border-left: 4px solid #188038 }',
    '#agentActivity ol { list-style: none; margin: 0; padding: 0 }',
    '#agentActivity li { padding: 4px 8px; border-bottom: 1px solid #f3f3f3 }',
    '#agentActivity .aaMore { color: #666 } #agentActivity .aaAt { float: right; margin-left: 8px; color: #888 } #agentActivity .aaSay { font-weight: 600 }',
    '#stepsButton { margin-left: 8px; font: 12px system-ui, sans-serif; padding: 1px 8px; border-radius: 10px; border: 1px solid #bbb; background: #fff; cursor: pointer }',
    '#agentActivity .aaRun .aaName::before { content: "\\25B6  "; color: #1a73e8 }',
    '#agentActivity .aaOk .aaName::before { content: "\\2713  "; color: #188038 }',
    '#agentActivity .aaFail .aaName::before { content: "\\2717  "; color: #c5221f }',
    '#diffView { position: absolute; inset: 0; z-index: 20; overflow: auto; background: #fff; font: 13px/1.45 ui-monospace, Menlo, monospace }',
    '#diffView .dvHead { position: sticky; top: 0; display: flex; gap: 12px; align-items: center; padding: 6px 10px; background: #f6f8fa;',
    '  border-bottom: 1px solid #ddd; font: 13px system-ui, sans-serif }',
    '#diffView .dvHead b { flex: 1 }',
    '#diffView pre { margin: 0; padding: 6px 10px; tab-size: 4; white-space: pre-wrap }',
    '#diffView span { display: block; min-height: 1.45em }',
    '#diffView .dvAdd { background: #e6ffec } #diffView .dvDel { background: #ffebe9 }',
    '#diffView .dvHunk { color: #6e40c9; margin-top: 6px } #diffView .dvFile { font-weight: 600; margin-top: 12px }',
  ].join('\n')
  document.head.appendChild(style)

  const goalStyle = 'font-weight:600; overflow-wrap:anywhere; margin-bottom:4px; color:#174ea6'
  // Save display data only. Test frames share the tab's storage and must never overwrite it.
  const historyKey = 'gocoder.steps.v1'
  let restoredAt, restoredIndex
  function saveSteps(storage) {
    if (!box) return
    try {
      const ol = box.querySelector('ol')
      const rows = Array.from(ol.children).filter(li => li !== noticePosition).slice(0, MAX).map(function (li) {
        const text = selector => li.querySelector(selector)?.textContent || ''
        const details = li.querySelector('details')
        const body = Array.from(li.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim()
        return { state: li.classList.contains('aaHistory') ? 'aaHistory' : li.className, commit: li.classList.contains('aaCommit'), round: li.dataset.round, project: li.dataset.project, goal: text('.aaGoal'), issue: li.querySelector('.aaGoal')?.dataset.issue, time: text('.aaAt'),
          name: text('.aaName') || body, more: details ? Array.from(details.childNodes).slice(1).map(n => n.textContent).join('') : text('.aaMore'),
          summary: text('summary') }
      })
      storage.setItem(historyKey, JSON.stringify({ rows, at: latestNotice?.at, index: Array.from(ol.childNodes).indexOf(noticePosition) }))
    } catch (err) {} // Storage may be unavailable.
  }
  function restoreSteps(storage) {
    try {
      const saved = JSON.parse(storage.getItem(historyKey))
      if (!Array.isArray(saved?.rows) || !saved.rows.length) return
      restoredAt = saved.at
      restoredIndex = saved.index
      const ol = list()
      for (const row of saved.rows.slice(0, MAX)) {
        const li = document.createElement('li')
        if (row.project) li.dataset.project = row.project
        if (row.round) li.dataset.round = row.round
        const add = function (tag, cls, value) {
          const el = li.appendChild(document.createElement(tag))
          el.className = cls
          el.textContent = value
          return el
        }
        if (row.goal) {
          const goal = add('div', 'aaGoal', row.goal)
          goal.style.cssText = goalStyle
          if (row.issue) showIssueLabel(goal, JSON.parse(row.issue))
        }
        add('span', 'aaAt', row.time)
        if (['aaOk', 'aaFail', 'aaHistory', 'aaSay'].includes(row.state)) li.className = row.state
        if (row.commit && row.state === 'aaHistory') li.classList.add('aaCommit')
        if (row.summary) {
          if (row.state === 'aaHistory') li.append(row.name)
          const details = li.appendChild(document.createElement('details'))
          const heading = details.appendChild(document.createElement('summary'))
          if (row.state !== 'aaHistory') heading.className = 'aaName'
          heading.textContent = row.summary
          details.style.whiteSpace = 'pre-wrap'
          details.append(row.more)
        } else {
          add('span', 'aaName', row.name)
          if (row.more) add('span', 'aaMore', ' ' + row.more)
          if (row.state === 'aaRun') li.querySelector('.aaName').append(' (running at reload)')
        }
        ol.appendChild(li)
      }
    } catch (err) {}
  }

  function filterSteps() {
    if (!box) return
    const name = projectBar.active()
    const byRound = rounds.projectMap()
    box.querySelectorAll('ol > li').forEach(row => {
      row.hidden = !!name && (byRound.get(row.dataset.round) || row.dataset.project || 'gocoder') !== name
    })
  }
  window.addEventListener('projectselected', filterSteps)
  function list() {
    if (!box) {
      box = document.createElement('div')
      box.id = 'agentActivity'
      box.setAttribute('role', 'log')
      box.setAttribute('aria-label', 'What a script or AI agent is doing in GoCoder')
      box.innerHTML = '<div class="aaHead"><span>What the agent is doing</span><button type="button" aria-label="hide">×</button></div><div class="aaReviewer" hidden><strong>Reviewer:</strong> <span></span></div><ol></ol>'
      box.querySelector('button').onclick = function () { closed = true; box.hidden = true }
      document.body.appendChild(box)
      new MutationObserver(filterSteps).observe(box.querySelector('ol'), { childList: true })
      const controls = document.querySelector('#controls')
      const fit = function () {
        const edge = document.querySelector('#controls')?.getBoundingClientRect().top
        const bottom = edge > 0 ? Math.min(innerHeight, edge) : innerHeight
        box.style.maxHeight = Math.max(80, bottom - parseFloat(getComputedStyle(box).top) - 8) + 'px'
      }
      fit()
      window.addEventListener('resize', fit)
      if (controls) {
        const observer = new ResizeObserver(fit)
        for (const part of controls.parentElement.children) observer.observe(part)
        observer.observe(controls.parentElement)
        window.addEventListener('load', fit)
      }
      addButton()
    }
    box.hidden = closed || Boolean(document.querySelector('#diffView')) // not over a diff that the person reads
    clearTimeout(hideTimer)
    hideTimer = setTimeout(hide, HIDE_AFTER)
    return box.querySelector('ol')
  }
  // Keep the saved notices inside Steps, without covering a review or reopening on redraw.
  let latestNotice, noticePosition
  // Reserve the notice's place as steps arrive, even when timestamps tie.
  window.showAgentNotices = function (section, notice) {
    if (latestNotice === notice && notice && !noticePosition) return
    const fresh = latestNotice !== notice || !noticePosition?.isConnected
    if (fresh && noticePosition?.isConnected) {
      const row = document.createElement('li')
      row.className = 'aaHistory'
      if (latestNotice.round) row.dataset.round = latestNotice.round
      if (latestNotice.project) row.dataset.project = latestNotice.project
      row.classList.toggle('aaCommit', latestNotice.kind === 'commit')
      const time = row.appendChild(document.createElement('span'))
      time.className = 'aaAt'
      time.textContent = new Date(latestNotice.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      row.append(latestNotice.words)
      if (latestNotice.more) {
        const details = row.appendChild(document.createElement('details'))
        details.appendChild(document.createElement('summary')).textContent = 'Details'
        details.append(latestNotice.more)
      }
      noticePosition.replaceWith(row)
      const ol = row.parentNode
      while (ol.children.length > MAX) ol.lastElementChild.remove()
    }
    if (!notice) { latestNotice = noticePosition = null; return }
    if (fresh && notice.kind !== 'start') closed = false
    section.classList.toggle('aaCommit', notice.kind === 'commit')
    latestNotice = notice
    section.dataset.round = notice.round || ''
    section.dataset.project = notice.project || ''
    const ol = list()
    if (fresh) {
      noticePosition = section
      if (notice.at === restoredAt && restoredIndex < 0) { noticePosition = null; return }
      if (notice.at === restoredAt && restoredIndex >= 0) ol.insertBefore(noticePosition, ol.children[restoredIndex] || null)
      else ol.prepend(noticePosition)
      while (ol.children.length > MAX) ol.lastElementChild.remove()
      restoredAt = null
      box.scrollTop = 0
    }
  }

  // While a round is open the list stays: the agent may think, or work outside GoCoder (Doug 2026-12-23).
  function hide() {
    if (typeof rounds !== 'undefined' && rounds.currentRound()) hideTimer = setTimeout(hide, HIDE_AFTER)
    else box.hidden = true
  }
  // The button is there from the first line on: who works without an agent does not need it.
  function addButton() {
    const links = document.querySelector('#roundButtons')
    if (!links) return
    const button = document.createElement('button')
    button.id = 'stepsButton'
    button.type = 'button'
    button.textContent = 'Steps'
    button.title = 'What the agent is doing, step by step'
    button.onclick = function () { box.hidden = closed = !box.hidden }
    links.appendChild(button)
  }

  // line puts a new line at the top of the list.
  function line(words, name) {
    const round = typeof rounds === 'undefined' ? null : rounds.currentRound()
    if (round && round.id !== lastRound) {
      lastRound = round.id
      closed = false
    }
    const ol = list()
    const item = document.createElement('li')
    item.innerHTML = '<span class="aaAt"></span><span class="aaName"></span> <span class="aaMore"></span>'
    item.querySelector('.aaAt').textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    item.querySelector('.aaName').textContent = words
    if (name) item.title = 'gocoder.' + name
    if (round && round.goal) {
      const previous = ol.firstElementChild
      item.dataset.round = round.id
      if (previous && previous.dataset.round === round.id) previous.querySelector('.aaGoal')?.remove()
      const goal = document.createElement('div')
      goal.className = 'aaGoal'
      goal.style.cssText = goalStyle
      goal.textContent = 'Goal · ' + round.goal
      if (round.issue) showIssueLabel(goal, round.issue)
      item.prepend(goal)
    }
    item.dataset.project = projectBar.active()
    ol.prepend(item)
    while (ol.children.length > MAX) {
      if (ol.lastChild === noticePosition) noticePosition = null
      ol.lastChild.remove()
    }
    return item
  }

  // say is gocoder.say: the agent tells the person in a few words what it is on, also when that is elsewhere.
  function say(words) {
    if (typeof words !== 'string' || !words.trim()) return { ok: false, error: { kind: 'input', message: 'gocoder.say: give a few words that say what you do now' } }
    line(words.trim().slice(0, 300)).className = 'aaSay'
    return { ok: true, error: null }
  }

  const seconds = function (ms) { return ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s' }

  // label is the call as a person reads it: its name and what it is about.
  function label(name, args) {
    const first = args[0]
    let about = ''
    if (typeof first === 'string' && name !== 'run') about = first
    else if (first && typeof first === 'object' && typeof first.project === 'string') about = first.project
    else if (args[1] && typeof args[1] === 'object' && typeof args[1].project === 'string') about = args[1].project
    const options = args.find(function (a) { return a && typeof a === 'object' && typeof a.args === 'string' })
    const files = name === 'projects.write' && args[1] && typeof args[1] === 'object' ? Object.keys(args[1]) : []
    if (files.length) about += ': ' + files.slice(0, 3).map(function (f) { return f.split('/').pop() }).join(', ') + (files.length > 3 ? ' and ' + (files.length - 3) + ' more' : '')
    return PLAIN[name] + (about ? ' · ' + about : '') + (options && options.args ? ' ' + options.args : '')
  }

  // summary tells how a call ended, in a few words, with the parts of its time that took longest.
  function summary(result, ms) {
    if (!result || typeof result !== 'object') return seconds(ms)
    const parts = []
    if (result.running) parts.push('still running')
    else if (result.ok === false && result.error) parts.push(result.error.kind + ': ' + String(result.error.message).split('\n')[0].slice(0, 90))
    if (Array.isArray(result.tests)) {
      const failed = result.tests.filter(function (t) { return t.result === 'fail' }).length
      parts.push((result.tests.length - failed) + ' passed' + (failed ? ', ' + failed + ' failed' : ''))
    }
    if (Array.isArray(result.skipped) && result.skipped.length) parts.push('skipped ' + result.skipped.map(function (s) { return s.file || s.test }).join(', '))
    if (typeof result.fetched === 'number') parts.push(result.files + ' files, ' + result.fetched + ' fetched')
    if (Array.isArray(result.edited)) parts.push('edited ' + [...new Set(result.edited.map(function (e) { return e.file }).filter(Boolean))].join(', '))
    if (Array.isArray(result.files) && result.diff !== undefined) {
      parts.push(result.files.map(function (f) { return f.file + (f.added !== undefined ? ' +' + f.added + ' −' + f.removed : '') }).join(', ') || 'no changes')
    }
    if (result.check) parts.push(result.check.ok ? 'check ok' : 'check failed')
    if (result.goTest) parts.push('Go tests: ' + result.goTest.passed + ' passed' + (result.goTest.failed.length ? ', ' + result.goTest.failed.length + ' failed' : ''))
    if (result.diff && Array.isArray(result.diff.files)) parts.push(result.diff.files.length + ' files changed in all')
    if (result.commit && typeof result.commit === 'string' && result.url) parts.push('commit ' + result.commit.slice(0, 7))
    const timing = result.timing || {}
    const slow = Object.keys(timing).filter(function (k) { return typeof timing[k] === 'number' && k !== 'total' && timing[k] >= 50 })
      .sort(function (a, b) { return timing[b] - timing[a] }).slice(0, 3).map(function (k) { return k + ' ' + seconds(timing[k]) })
    if (Array.isArray(result.steps)) result.steps.forEach(function (s) { slow.push(s.name + ' ' + seconds(s.ms)) })
    return parts.concat([seconds(ms) + (slow.length ? ' (' + slow.join(', ') + ')' : '')]).join(' · ')
  }

  function watchCall(name, fn) {
    return async function () {
      const args = Array.from(arguments)
      // While the person has taken over (js/rounds.js), the agent's calls do not run.
      const paused = typeof rounds === 'undefined' ? null : rounds.gate(name)
      if (paused) return paused
      const ol = list()
      const words = label(name, args)
      // One line for a program that goes on running, however often it is waited for.
      let item = name === 'wait' ? Array.from(ol.children).find(function (li) { return li.className === 'aaRun' && li.querySelector('.aaName').textContent === words }) : null
      if (!item) item = line(words, name)
      item.className = 'aaRun'
      const began = performance.now()
      const end = function (result, ok) {
        item.className = result && result.running ? 'aaRun' : ok ? 'aaOk' : 'aaFail' // still running is neither
        const more = item.querySelector('.aaMore')
        more.textContent = summary(result, Math.round(performance.now() - began))
        // Count distinct files across adjacent successful checks in the same round and project.
        if (item.className === 'aaOk' && (name === 'self.diff' || name === 'repo.diff')) {
          const previous = item.nextElementSibling
          const key = JSON.stringify([name, words, args, result.version, item.dataset.round, latestNotice?.at, result.files])
          item.dataset.check = key
          if (result.files?.length) {
            const scope = JSON.stringify([name, name === 'repo.diff' ? args[0] : '', result.version, item.dataset.round])
            item.dataset.scope = scope
            const files = new Set(result.files.map(f => f.file))
            if (previous?.dataset.scope === scope) {
              for (const file of previous.checkedFiles) files.add(file)
              previous.remove()
            }
            item.checkedFiles = files
            item.querySelector('.aaName').textContent = 'Checked changes in ' + files.size + (files.size === 1 ? ' file' : ' files')
            more.textContent = ''
          } else if (previous?.dataset.check === key) {
            const count = Number(previous.dataset.count || 1) + 1
            item.dataset.count = count
            item.querySelector('.aaName').textContent += ' ×' + count
            previous.remove()
          }
        }
        if (name === 'run' && item.className === 'aaOk' && item.dataset.round) {
          const details = document.createElement('details')
          const heading = document.createElement('summary')
          heading.style.cursor = 'pointer'
          const label = item.querySelector('.aaName')
          label.textContent = 'Program finished'
          heading.append(label)
          details.append(heading, words + ' ', more)
          item.append(details)
        }
        if (!document.querySelector('#diffView')) list() // not over a diff that the person reads
      }
      try {
        const result = await fn.apply(this, args)
        end(result, !(result && result.ok === false))
        if (result && result.running) running.set(name, end)
        else running.delete(name)
        if (typeof rounds !== 'undefined') rounds.note(name, result)
        if (name === 'test' && typeof projectBar !== 'undefined') projectBar.agentTested(args, result)
        if (typeof projectBar !== 'undefined') projectBar.refresh() // such as after a commit, at once
        return result
      } catch (err) {
        end({ ok: false, error: { kind: 'error', message: err.message } }, false)
        throw err
      }
    }
  }

  // agentCallEnded tells that the call name, which resolved while it was still running, has ended with
  // result, as a call with the option wait does (js/self.js): its item in the list says so.
  window.agentCallEnded = function (name, result) {
    const end = running.get(name)
    if (!end) return
    running.delete(name)
    end(result, !(result && result.ok === false))
  }

  // watchGocoder makes the calls in SHOWN show themselves.
  function watchGocoder(api) {
    for (const name of SHOWN) {
      const path = name.split('.')
      const owner = path.length === 1 ? api : api[path[0]]
      const key = path[path.length - 1]
      if (owner && typeof owner[key] === 'function') owner[key] = watchCall(name, owner[key])
    }
    if (typeof savings !== 'undefined') savings.count(api)
  }

  // showDiff shows a diff of gocoder.repo.diff or gocoder.self.diff in the place of the editor, until
  // the person goes back to the code. The editor and its files stay as they are under it.
  window.showDiff = function (title, result) {
    const editor = document.querySelector('#second > div.CodeMirror')
    if (!editor) return false
    // The page of a project (js/webpage.js) shows in the place of the code, which is hidden under it: the
    // diff is in the code's place, so the code shows again, and the page stays on its tab.
    const code = document.querySelector('#codePageTabs .wpCode')
    if (code && document.body.classList.contains('wpPageShown')) code.click()
    let view = document.querySelector('#diffView')
    if (!view) {
      view = document.createElement('div')
      view.id = 'diffView'
      view.setAttribute('role', 'region')
      editor.appendChild(view)
    }
    const added = result.files.reduce(function (n, f) { return n + (f.added || 0) }, 0)
    const removed = result.files.reduce(function (n, f) { return n + (f.removed || 0) }, 0)
    view.setAttribute('aria-label', 'Changes to review: ' + title)
    view.innerHTML = '<div class="dvHead"><b></b><span></span><button type="button">Back to the code</button></div><pre></pre>'
    view.querySelector('b').textContent = 'Changes to review: ' + title
    view.querySelector('.dvHead span').textContent = result.files.length + ' files, +' + added + ' −' + removed + (result.truncated ? ' (cut: ask for fewer files)' : '')
    if (box) box.hidden = true // it would cover the diff; the next call shows it again
    const pre = view.querySelector('pre')
    for (const line of result.diff.split('\n')) {
      const span = document.createElement('span')
      span.textContent = line
      span.className = /^(\+\+\+|---) /.test(line) ? 'dvFile' : line.startsWith('@@') ? 'dvHunk' : line[0] === '+' ? 'dvAdd' : line[0] === '-' ? 'dvDel' : ''
      pre.appendChild(span)
    }
    const close = function () {
      view.remove()
      document.removeEventListener('keydown', onKey)
    }
    const onKey = function (event) { if (event.key === 'Escape') close() }
    view.querySelector('button').onclick = close
    document.addEventListener('keydown', onKey)
    view.scrollTop = 0
    return true
  }

  if (window === window.top) {
    try {
      restoreSteps(sessionStorage)
      window.addEventListener('pagehide', () => saveSteps(sessionStorage))
    } catch (err) {}
  } else window.reloadTestSteps = function (storage) {
    saveSteps(storage)
    box.querySelector('ol').replaceChildren()
    latestNotice = noticePosition = null
    restoreSteps(storage)
    rounds.showNotices()
  }

  // window.gocoder is made by a script after this one.
  document.addEventListener('DOMContentLoaded', function () {
    if (!window.gocoder) return
    watchGocoder(window.gocoder)
    window.gocoder.say = say
  })
})()
