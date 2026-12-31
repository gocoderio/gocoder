// How much less code an AI reads with GoCoder, under the logo: "88% less code read". It counts what the calls of
// gocoder give a script against the files that it would have read whole for the same, about 4 characters to a
// token. It is an estimate, on the careful side, and what a click opens says how it comes about. It counts in
// this browser only: numbers, without code or names of files, and it sends nothing.
const savings = (function () {
  const KEPT = 'gocoder.savings'       // in localStorage: { all, today }
  const COUNTED = 'gocoder.savingsRead' // in sessionStorage: a number for each file that counted, as it was then
  const MOST_FILES = 5     // of a search: an AI would not read all the files that it found something in
  const LEAST = 20000      // characters of files: with less, a share says nothing
  const FIND = ['projects.outline', 'projects.where', 'projects.grep', 'code.uses']
  const READ = ['projects.read', 'projects.files', 'file'] // the last two give files whole
  const CHANGE = ['projects.edit', 'projects.patch']
  const RUN = ['run', 'test', 'web.check', 'web.test', 'self.build', 'self.try', 'self.goTest', 'self.jsTest']
  const ownTab = window.top === window // a frame, such as that of the tests, has the same storage

  const zero = function () {
    const way = function () { return { calls: 0, sent: 0, whole: 0 } } // sent is what the AI got or wrote, whole the files
    return { since: new Date().toDateString(), find: way(), read: way(), change: way(), runs: { calls: 0, ms: 0 } }
  }
  // store keeps the numbers: for a frame, only as long as it is there.
  let memory = null
  const store = {
    get: function () { try { return ownTab ? localStorage.getItem(KEPT) : memory } catch (err) { return null } },
    set: function (text) { try { if (ownTab) localStorage.setItem(KEPT, text); else memory = text } catch (err) {} }, // no room: it goes on without
  }
  let counted = new Set()
  if (ownTab) try { counted = new Set(JSON.parse(sessionStorage.getItem(COUNTED)) || []) } catch (err) {}

  // load reads the numbers, as another tab may have changed them. What is not as it should be, such as numbers
  // of another version, is not used.
  const whole = function (n) {
    return !!n && typeof n.since === 'string' && !!n.runs && [n.runs.calls, n.runs.ms].every(Number.isFinite) &&
      ['find', 'read', 'change'].every(function (way) { return !!n[way] && [n[way].calls, n[way].sent, n[way].whole].every(Number.isFinite) })
  }
  function load() {
    let is = null
    try { is = JSON.parse(store.get()) } catch (err) {}
    return is && whole(is.all) && whole(is.today) ? is : { all: zero(), today: zero() }
  }
  let kept = load()

  const both = function (change) {
    kept = load()
    if (kept.today.since !== new Date().toDateString()) kept.today = zero()
    change(kept.all)
    change(kept.today)
  }
  function save() {
    store.set(JSON.stringify(kept))
    if (ownTab) try { sessionStorage.setItem(COUNTED, JSON.stringify(Array.from(counted).slice(-5000))) } catch (err) {}
    show()
  }

  // sizeOf is the length of a file that did not count yet as it is now, and otherwise 0: an AI that has read a
  // file does not read it again.
  function sizeOf(project, file) {
    const path = '/' + PROJECTS + '/' + project + '/' + file
    if (!easyfs.exists(path)) return 0
    const text = easyfs.readTextFile(path)
    let mark = 2166136261
    for (const part of [path, '\n', text]) for (let i = 0; i < part.length; i++) mark = Math.imul(mark ^ part.charCodeAt(i), 16777619)
    if (counted.has(mark >>> 0)) return 0
    counted.add(mark >>> 0)
    return text.length
  }

  // readIn gives the files whose text a call that reads gave. A file that is too large, or not text, is not one.
  function readIn(name, result) {
    if (name === 'projects.files') return Object.keys(result).filter(function (file) { return typeof result[file] === 'string' })
    return name === 'file' ? (typeof result.text === 'string' ? [result.path] : []) : [result.file]
  }

  // filesOf gives the files that the answer of a search came from.
  function filesOf(name, result) {
    const list = name === 'projects.outline' ? Object.keys(result.outline || {})
      : name === 'projects.grep' ? (result.matches || []).map(function (m) { return m.file })
        : name === 'projects.where' ? (result.definitions || []).concat(result.uses || []).map(function (m) { return m.file })
          : (result.found || []).flatMap(function (f) { return [f.file].concat((f.uses || []).map(function (u) { return u.file })) })
    return Array.from(new Set(list)).slice(0, MOST_FILES)
  }

  // note counts one call that worked. What costs more than it saves counts too.
  function note(name, args, result, ms) {
    if (!result || result.ok === false || result.running) return
    if (RUN.includes(name)) {
      both(function (n) { n.runs.calls++; n.runs.ms += ms })
      return save()
    }
    const change = CHANGE.includes(name)
    const project = name === 'file' ? args[1] && args[1].project : args[0] // a file without one is what a program made
    const files = change ? changedIn(args) : READ.includes(name) ? readIn(name, result) : filesOf(name, result)
    if (typeof project !== 'string' || files.some(function (f) { return typeof f !== 'string' })) return
    const sent = JSON.stringify(change ? args.slice(1) : result).length
    const size = files.reduce(function (sum, file) { return sum + (change ? textSize(project, file) : sizeOf(project, file)) }, 0)
    both(function (n) {
      const way = change ? n.change : READ.includes(name) ? n.read : n.find
      way.calls++
      way.sent += sent
      way.whole += size
    })
    save()
  }
  function changedIn(args) {
    const files = Array.isArray(args[1]) ? args[1].map(function (e) { return e && e.file })
      : Array.from(String(args[1]).matchAll(/^\+\+\+ (?:b\/)?(\S+)/gm), function (m) { return m[1] })
    return Array.from(new Set(files)).filter(function (f) { return f !== '/dev/null' })
  }
  function textSize(project, file) {
    const path = '/' + PROJECTS + '/' + project + '/' + file
    return easyfs.exists(path) ? easyfs.readTextFile(path).length : 0
  }

  // sumOf is what all the reading comes to: { less, tokens }, the share of code that was not read, from 0 to 1,
  // and the tokens; or null when it is too little to say, or nothing is saved. Changes are not in it: hardly
  // anybody writes a file again to change a line, so that would only make the number big.
  function sumOf(n) {
    const sent = n.find.sent + n.read.sent
    const whole = n.find.whole + n.read.whole
    return whole < LEAST || sent >= whole ? null : { less: 1 - sent / whole, tokens: Math.round((whole - sent) / 4) }
  }
  const SHARES = [[10, 'A tenth'], [8, 'An eighth'], [6, 'A sixth'], [5, 'A fifth'], [4, 'A quarter'], [3, 'A third'], [2, 'Half']]
  // inWords says the share that was read, never as less than it is, or '' when it is more than half.
  function inWords(less) {
    const found = SHARES.find(function (s) { return (1 - less) * s[0] <= 1 + 1e-9 })
    return found ? found[1] + (found[0] === 2 ? ' the tokens for code' : ' of the tokens for code') : ''
  }
  const about = function (tokens) { // two figures: it is an estimate
    const unit = Math.pow(10, Math.max(0, Math.floor(Math.log10(Math.max(1, Math.abs(tokens)))) - 1))
    return (Math.round(tokens / unit) * unit).toLocaleString('en-US')
  }

  const css = document.createElement('style')
  css.textContent = [
    '#savings { position: absolute; left: 140px; top: 44px; padding: 0; border: none; background: none; text-align: left; font: 11px/1.15 system-ui, sans-serif; color: #555; cursor: pointer; white-space: nowrap; max-width: 44vw; overflow: hidden; text-overflow: ellipsis }',
    '#savings b { display: block; font-size: 12px; color: #137333 } #savings:hover b { text-decoration: underline }',
    '#savingsPanel { position: fixed; left: 12px; top: 74px; z-index: 78; width: min(440px, 92vw); max-height: 75vh; overflow-y: auto; box-sizing: border-box; padding: 10px 14px; background: #fff; border: 1px solid #ccc; border-radius: 6px; box-shadow: 0 4px 16px rgba(0,0,0,.18); font: 13px/1.45 system-ui, sans-serif; color: #222 }',
    '#savingsPanel .svHead { display: flex; justify-content: space-between; font-weight: 600; font-size: 15px } #savingsPanel p { margin: 6px 0 }',
    '#savingsPanel table { border-collapse: collapse; width: 100%; margin: 6px 0 } #savingsPanel th, #savingsPanel td { padding: 3px 6px; border-bottom: 1px solid #eee; text-align: right; font-weight: 400 } #savingsPanel th:first-child, #savingsPanel td:first-child { text-align: left } #savingsPanel thead th { color: #555; font-size: 12px }',
    '#savingsPanel .svSmall { color: #555; font-size: 12px } #savingsPanel button { font: inherit; padding: 1px 9px; border-radius: 4px; border: 1px solid #999; background: #fff; cursor: pointer }',
  ].join('\n')
  document.head.appendChild(css)
  function make(tag, text, parent, more) {
    const e = Object.assign(document.createElement(tag), more)
    if (text) e.textContent = text
    if (parent) parent.appendChild(e)
    return e
  }

  function show() {
    kept = load()
    const head = document.querySelector('#head')
    const today = kept.today.since === new Date().toDateString() ? sumOf(kept.today) : null
    const sum = today || sumOf(kept.all)
    let box = document.querySelector('#savings')
    if (!head || !sum) {
      if (box) box.remove()
      return
    }
    if (!box) {
      box = make('button', '', head, { id: 'savings', type: 'button', title: 'How much less code an AI read here with the calls of gocoder, and how that is counted', onclick: open })
      make('b', '', box)
      make('span', '', box)
    }
    box.querySelector('b').textContent = Math.floor(sum.less * 100) + '% less code read' + (today ? ' today' : '')
    const words = inWords(sum.less)
    box.querySelector('span').textContent = (words ? words + ', about ' : 'About ') + about(sum.tokens) + (words ? ' saved' : ' tokens saved')
  }

  function open() {
    const old = document.querySelector('#savingsPanel')
    if (old) return old.remove()
    kept = load()
    const panel = make('div', '', document.body, { id: 'savingsPanel' })
    panel.setAttribute('role', 'region')
    panel.setAttribute('aria-label', 'Tokens saved')
    const head = make('div', '', panel, { className: 'svHead' })
    make('span', 'Less code read, longer sessions', head)
    make('button', '×', head, { type: 'button', onclick: function () { panel.remove() } }).setAttribute('aria-label', 'close')
    make('p', 'An AI can look up what it needs here, without reading whole files. What it does not read leaves more room in its session, so the session lasts longer.', panel)
    ;[['Today', kept.today], ['In all, since ' + kept.all.since, kept.all]].forEach(function (one) {
      const n = one[1]
      const sum = sumOf(n)
      make('p', one[0] + (sum ? ': ' + Math.floor(sum.less * 100) + '% less code read, about ' + about(sum.tokens) + ' tokens saved' : ': too little to say yet'), panel).style.fontWeight = '600'
      const table = make('table', '', panel)
      const top = make('tr', '', make('thead', '', table))
      ;['Tokens, about', 'Calls', 'The whole files', 'With GoCoder'].forEach(function (text) { make('th', text, top) })
      const body = make('tbody', '', table)
      ;[['Finding code', n.find], ['Reading files', n.read], ['Changing lines (not in the total)', n.change]].forEach(function (row) {
        const tr = make('tr', '', body)
        ;[row[0], String(row[1].calls), about(row[1].whole / 4), about(row[1].sent / 4)].forEach(function (text) { make('td', text, tr) })
      })
      if (n.runs.calls > 0) make('p', n.runs.calls + ' builds, runs and tests here in the browser, ' + Math.round(n.runs.ms / n.runs.calls / 100) / 10 + ' seconds each.', panel, { className: 'svSmall' })
    })
    make('p', 'An estimate, for code only: an AI has other tokens in its session, which GoCoder cannot see. It compares with reading the files whole, at 4 characters to a token. A file counts once until it changes, a search counts at most ' + MOST_FILES + ' of the files that it found, and a call that costs more than it saves counts against the total. Some tools for AI read parts of files too. What an AI reads past the calls of gocoder, such as with easyfs, is not counted, as GoCoder cannot tell it from its own reading: then it saved less than this. It is counted in this browser, and nothing is sent.', panel, { className: 'svSmall' })
    make('button', 'Start again from zero', panel, { type: 'button', onclick: function () { reset(); panel.remove() } })
  }
  function reset() {
    store.set('')
    kept = load()
    counted = new Set()
    save()
  }

  // ownCall is whether GoCoder works for itself: while it carries out the person's answer to a review, a button of
  // the review is busy. To discard a round it reads the files that it puts back, and no AI gets them.
  const ownCall = function () { return !!document.querySelector('.rvBar button[aria-busy]') }

  // Measure the exchange at the shared JS/WebMCP boundary. Keep only totals.
  const writes = CHANGE.concat('projects.write','projects.create','projects.remove')
  const extra = ['projects.write','projects.create','projects.remove','repo.diff','self.diff','web.show','rounds.test','rounds.finish','rounds.review','rounds.plan','self.sync','repo.sync','wait']
  function exchange(name, args, parents) {
    let first = args[0], options = args[1]
    const run = name === 'run' || name === 'test'
    // Match run(files, options) and run({project, files, edits}) in index.html.
    if (run && first && typeof first === 'object' && ('project' in first || 'files' in first) && !Object.keys(first).some(k=>k.endsWith('.go'))) {
      options = {...options,...first}
      first = typeof first.files === 'boolean' ? undefined : first.files
    }
    const web = name.startsWith('web.')
    const project = name.startsWith('projects.') || name.startsWith('repo.') || name === 'code.uses' ? first
      : name.startsWith('self.') ? 'gocoder' : web ? first?.project : options?.project
    const write = writes.includes(name)
    const nestedWrite = write && options !== undefined && parents.some(({input:p})=>p.files === options || p.edits === options || p.patch === options)
    const inside = method => parents.some(p=>p.name === method)
    if (name.endsWith('.diff') && inside('rounds.review') && (options || first)?.max === 2000000) return
    if (['self.jsTest','self.goTest'].includes(name) && first && Object.hasOwn(first,'onTestProgress')) return
    if (name === 'self.build' && inside('self.try') && first?.wait === 300000) return
    if (inside('rounds.test') || inside('rounds.finish')) {
      if (name === 'test' && options?.timeout === 120000 && options.compiled !== undefined && !first && !options.edits) return
      if (['web.check','web.test'].includes(name) && first?.project && Object.keys(first).length === 1) return
    }
    const files = run ? first : web ? first?.files : null
    const edits = run ? options?.edits : web ? first?.edits : null
    const hasFiles = files && Object.keys(files).length > 0
    const submitted = write || hasFiles || edits?.length > 0
    const attempts = write ? (name === 'projects.edit' && Array.isArray(options) ? options.length : 1)
      : (hasFiles ? 1 : 0) + (edits?.length || 0)
    const output = write ? JSON.stringify(options || '').length : (hasFiles ? JSON.stringify(files).length : 0) + (edits?.length ? JSON.stringify(edits).length : 0)
    const finish = rounds.measure(project)
    if (!finish) return
    return result => {
      const read = FIND.includes(name) || READ.includes(name) || name.endsWith('.diff')
      const failed = !result || result.ok === false
      let input = 0
      try { if (!nestedWrite) input = JSON.stringify(result ?? '').length } catch { result = null }
      finish({input, output, attempts, rejected:failed && write ? attempts : 0,
        read:read && !failed, running:result?.running, partial:!result || result.truncated === true || (failed && submitted && !write)})
    }
  }

  // count makes the calls of gocoder that save, or cost, count.
  function count(api) {
    const parents = []
    for (const name of FIND.concat(READ, CHANGE, RUN, extra)) {
      const path = name.split('.')
      const owner = path.length === 1 ? api : api[path[0]]
      const key = path[path.length - 1]
      const fn = owner && owner[key]
      if (typeof fn !== 'function') continue
      owner[key] = async function () {
        const began = performance.now()
        const own = ownCall()
        let finish, result
        if (!own) try { finish = exchange(name, arguments, parents) } catch {}
        const composite = ['rounds.test','rounds.finish','rounds.review','self.try'].includes(name)
        const parent = {name,input:arguments[0] || {}}
        if (composite) parents.push(parent)
        try {
          result = await fn.apply(this, arguments)
          if (!own && !extra.includes(name)) try { note(name, Array.from(arguments), result, performance.now() - began) } catch {}
          return result
        } finally {
          if (composite) parents.splice(parents.indexOf(parent),1)
          try { finish?.(result) } catch {} // estimates must never change a tool result
        }
      }
    }
  }

  document.addEventListener('DOMContentLoaded', show)
  return {
    count: count, reset: reset, store: store, sumOf: sumOf, inWords: inWords, show: show, open: open,
    // now is what gocoder.savings() gives, with tokens as numbers.
    now: function () {
      kept = load()
      const say = function (n) {
        const sum = sumOf(n)
        return Object.assign({ since: n.since, less: sum ? Math.floor(sum.less * 100) / 100 : null, tokensSaved: sum ? sum.tokens : 0, runs: n.runs.calls },
          Object.fromEntries(['find', 'read', 'change'].map(function (way) { return [way, { calls: n[way].calls, whole: Math.round(n[way].whole / 4), sent: Math.round(n[way].sent / 4) }] })))
      }
      return { ok: true, error: null, today: say(kept.today), all: say(kept.all), hint: 'An estimate for code only, against reading the files whole, at 4 characters to a token.' }
    },
  }
})()
