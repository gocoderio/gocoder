// The projects of scripts and AI assistants: gocoder.projects in index.html, which web/llms.txt
// describes. Each is a folder in /home/src/projects that is kept until it is deleted.
//
// These functions only ever change a folder that they have made themselves. fileStore remembers
// which those are, so a folder that the user has put there is left alone.

const SCRATCH = 'home/src/gocoder-run' // what gocoder.run uses without a project: it has the files of the last call
const PROJECTS = 'home/src/projects'
const MAX_CONTENTS = 1000000 // bytes of a file that is in a result with others
const MAX_FILE = 10000000    // bytes of a file that gocoder.file gives

// An ApiError says what is wrong with a call, and what to do about it. details go in the error.
class ApiError extends Error {
  constructor(kind, message, hint, details) {
    super(message)
    this.kind = kind
    this.hint = hint
    this.details = details
  }
}

// failure describes an error as the result of a call. A TypeError is about what the caller gave.
function failure(err) {
  const kind = err instanceof ApiError ? err.kind : err instanceof TypeError ? 'input' : 'internal'
  const result = { ok: false, error: Object.assign({ kind: kind, message: err.message }, err.details) }
  if (err.hint) result.hint = err.hint
  return result
}

// applyEdits returns the files that edits make of the files of the project in dir, or of those in
// given, the files of the same call. It writes nothing, and throws when any edit cannot be made, so
// that either all of them are made or none. Each edit is
//   { file, old, new }         new in place of old, which must be there exactly once
//   { file, old, new, all }    with all: true, in place of each time old is there
//   { file, lines, new }       new in place of the lines [first, last], or of the one line lines
// file is main.go when it is not given. They are made in order, each on what the ones before left.
// looseMatch finds old in text when it is whole lines that differ from the file's only in the spaces
// and tabs at their starts and ends, such as spaces where the file has a tab. It returns { count }, how
// many places match, and for one place also at, its first line from 0, length, its lines, and indent,
// which maps the indentation of old's lines to that of the file's.
function looseMatch(text, old) {
  const want = old.replace(/\n$/, '').split('\n')
  const keys = want.map(function (line) { return line.trim() })
  if (keys.every(function (key) { return key === '' })) return { count: 0 }
  const lines = text.split('\n')
  const found = []
  for (let i = 0; i + want.length <= lines.length && found.length < 2; i++) {
    let same = true
    for (let j = 0; j < want.length && same; j++) same = lines[i + j].trim() === keys[j]
    if (same) found.push(i)
  }
  if (found.length !== 1) return { count: found.length }
  const indent = new Map()
  want.forEach(function (line, j) {
    const own = /^\s*/.exec(line)[0]
    if (line.trim() !== '' && !indent.has(own)) indent.set(own, /^\s*/.exec(lines[found[0] + j])[0])
  })
  return { count: 1, at: found[0], length: want.length, indent: indent }
}

// reindent gives line the indentation of the file, by the map of looseMatch.
function reindent(line, indent) {
  const own = /^\s*/.exec(line)[0]
  let best = null
  for (const key of indent.keys()) if (own.startsWith(key) && (best === null || key.length > best.length)) best = key
  return best === null ? line : indent.get(best) + line.slice(best.length)
}

// parsePatch reads a unified diff, as git diff and diff -u make it, into a list of files:
// { file, from, to, hunks: [{ oldStart, oldCount, newCount, lines: [{ op, text }] }] }. from is null for
// a new file, and to for one that is deleted.
function parsePatch(text) {
  const files = []
  let file = null
  let hunk = null
  const lines = String(text).replace(/\r\n/g, '\n').split('\n')
  const name = function (path) {
    path = path.replace(/\t.*$/, '').trim()
    return path === '/dev/null' ? null : path.replace(/^[ab]\//, '')
  }
  const complete = function () {
    return hunk.lines.filter(function (l) { return l.op !== '+' }).length >= hunk.oldCount &&
      hunk.lines.filter(function (l) { return l.op !== '-' }).length >= hunk.newCount
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line.startsWith('--- ') && i + 1 < lines.length && lines[i + 1].startsWith('+++ ') && (!hunk || complete())) {
      file = { from: name(line.slice(4)), to: name(lines[i + 1].slice(4)), hunks: [] }
      file.file = file.to || file.from
      if (!file.file) throw new TypeError('patch: a file is /dev/null on both sides')
      files.push(file)
      hunk = null
      i++
      continue
    }
    const head = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (head) {
      if (!file) throw new TypeError('patch: a hunk, @@ ... @@, comes before the --- and +++ lines of its file')
      hunk = { oldStart: Number(head[1]), oldCount: head[2] === undefined ? 1 : Number(head[2]), newCount: head[4] === undefined ? 1 : Number(head[4]), lines: [] }
      file.hunks.push(hunk)
      continue
    }
    if (!hunk || complete()) continue // git's own lines, such as diff --git and index, and what is after a hunk
    if (line[0] === ' ' || line[0] === '+' || line[0] === '-') hunk.lines.push({ op: line[0], text: line.slice(1) })
    else if (line === '') hunk.lines.push({ op: ' ', text: '' }) // an empty line that lost its space on the way
    else if (line[0] !== '\\') throw new TypeError('patch: line ' + (i + 1) + ' is in a hunk of ' + file.file + ' but does not start with a space, + or -')
  }
  return files
}

// findLines finds want, a list of lines, in lines, as near to index as it can: where it is as it is,
// or else with other spaces and tabs at the starts and ends of lines. It returns { at, loose, indent },
// at is -1 when want is not there.
function findLines(lines, want, index) {
  if (want.length === 0) return { at: Math.max(0, Math.min(index, lines.length)), loose: false }
  const fits = function (at, same) {
    for (let j = 0; j < want.length; j++) if (!same(lines[at + j], want[j])) return false
    return true
  }
  const exact = function (a, b) { return a === b }
  const trimmed = function (a, b) { return a !== undefined && a.trim() === b.trim() }
  for (const same of [exact, trimmed]) {
    for (let d = 0; d <= lines.length; d++) {
      for (const at of d === 0 ? [index] : [index - d, index + d]) {
        if (at < 0 || at + want.length > lines.length || !fits(at, same)) continue
        const result = { at: at, loose: same === trimmed }
        if (result.loose) {
          result.indent = new Map()
          want.forEach(function (line, j) {
            const own = /^\s*/.exec(line)[0]
            if (line.trim() !== '' && !result.indent.has(own)) result.indent.set(own, /^\s*/.exec(lines[at + j])[0])
          })
        }
        return result
      }
    }
  }
  return { at: -1 }
}

// patchText applies the hunks of one file to its text, and returns the new text, or throws an ApiError
// that says which hunk does not fit, and what is there instead.
function patchText(text, file) {
  const lines = text.split('\n')
  let offset = 0
  file.hunks.forEach(function (hunk, h) {
    const old = hunk.lines.filter(function (l) { return l.op !== '+' }).map(function (l) { return l.text })
    let put = hunk.lines.filter(function (l) { return l.op !== '-' }).map(function (l) { return l.text })
    const start = hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart - 1
    const found = findLines(lines, old, start + offset)
    if (found.at === -1) {
      throw new ApiError('nomatch', 'patch: hunk ' + (h + 1) + ' of ' + file.file + ', at line ' + hunk.oldStart + ', does not fit the file, so nothing was changed',
        'Its lines are not in the file, not even with other spaces or tabs. gocoder.projects.read gives the file as it is now.',
        { file: file.file, hunk: h + 1, line: hunk.oldStart, expected: old.slice(0, 8), there: lines.slice(Math.max(0, start + offset), start + offset + 8) })
    }
    if (found.loose) put = put.map(function (line) { return reindent(line, found.indent) })
    lines.splice(found.at, old.length, ...put)
    offset = found.at - start + put.length - old.length
  })
  return lines.join('\n')
}

// checkOptions refuses an option that call does not know, which would else be left out without a word.
function checkOptions(call, options, known) {
  const unknown = Object.keys(options).filter(function (key) { return !known.includes(key) })
  if (unknown.length) {
    throw new TypeError(call + ': there is no option ' + unknown.join(', ') + '. Its options are ' + known.filter(function (key) { return !['project', 'pattern', 'file', 'symbol'].includes(key) }).join(', ') + '.')
  }
}

// fileMatcher returns whether a file of a project is one of patterns: a file, a folder, or a pattern
// where * is any part of a name, ** any folders and ? one character. A pattern without a / is for the
// last part of the path, so *_test.go is every test file.
function fileMatcher(patterns) {
  const tests = patterns.map(function (p) {
    if (typeof p !== 'string' || p === '') throw new TypeError('files is a list of files, folders or patterns such as web/app/js/*.js')
    if (!/[*?]/.test(p)) {
      const folder = p.replace(/\/?$/, '/')
      return function (file) { return file === p || file.startsWith(folder) }
    }
    const re = new RegExp('^' + p.split(/(\*\*\/|\*\*|\*|\?)/).map(function (part) {
      if (part === '**/') return '(?:[^/]+/)*'
      if (part === '**') return '.*'
      if (part === '*') return '[^/]*'
      if (part === '?') return '[^/]'
      return part.replace(/[.+^$(){}|[\]\\]/g, '\\$&')
    }).join('') + '$')
    const base = !p.includes('/')
    return function (file) { return re.test(base ? file.slice(file.lastIndexOf('/') + 1) : file) }
  })
  return function (file) { return tests.some(function (test) { return test(file) }) }
}

// AGENT_RULES are GoCoder's own rules for an agent (Doug 2026-12-19): gocoder.agentRules() gives them,
// and gocoder.projects.rules(name) gives them with the project's own, so that one call has both.
const AGENT_RULES = [
  'Agents must read and write all project source through GoCoder WebMCP or the public gocoder APIs in the active round. Use project read, search, diff, edit, patch and write tools. Do not use direct storage, editor automation, external copies or raw filesystem access. Report any gaps in the review summary.',
  'Work in a round when you change a project from GitHub, or GoCoder itself: gocoder.rounds.start(goal), then gocoder.rounds.plan({ files, changes }) and wait for the person\'s yes with gocoder.rounds.answer(): until they approve the plan, changes are refused. For another project include project: "its-name". Stay within the approved goal, project and files. Ask again only when the scope changes. End with gocoder.rounds.finish({ project, branch, edits, message, summary }), with a branch to work on, such as test: in one call it writes the edits, runs the tests and the type check, and opens the review when all pass. When something fails it says what, and you finish again with the correction.',
  'Only the person commits, with Approve & commit in the review, or a second chat that they let review: gocoder.repo.commit and gocoder.self.commit refuse an agent\'s own call. When the person says "commit it", open the review.',
  'Read the project\'s own rules first: gocoder.projects.rules(name). Where they differ from these, the project\'s win, but they never stand for the person\'s yes to a commit.',
  'Each call costs you a round trip, and your tools may add more to each one: plan what you need and get it in few calls. Reuse earlier reads and prefer gocoder.projects.read(name, file, { lines: [first, last] }); gocoder.projects.read(name, [files]) reads several files at once; grep and outline take many files; put several edits in one gocoder.projects.edit; gocoder.batch([{ call, args }, ...]) runs many calls in one.',
  'Find what defines and uses a name with gocoder.code.uses(project, name), which asks the parser, and read code with gocoder.projects.read. A text search is for words. Do not work on a copy of the project elsewhere, such as a clone in the cloud: find, write, build and test it here, once.',
  'Show a short plan at once, before you write the code. In GoCoder itself, then run only the tests that the change can touch: all of them run when the person deploys. In another project, run all its tests once before the review, unless its own rules say otherwise.',
  'Never wait in the browser. Chats that share a browser take turns: a call that waits keeps the second chat, which reviews your change, out until it ends. Look with gocoder.rounds.answer({ wait: 200 }), wait 20 to 60 seconds outside the browser, such as with a sleep in your own shell, and look again.',
  'As soon as you have shown a plan or a review, start checking, with such short looks every 20 to 30 seconds, until there is an answer. Do not end your turn to wait, and do not ask the person to tell you that they clicked: GoCoder tells you. What they have to know, say without ending your turn, when your app can do that. This is strict, however long it takes: never less than once a minute.',
  'Keep the developer chat active while waiting. Check gocoder.rounds.answer({ wait: 200 }) at the suggested interval. Omit wake. Do not schedule developer chat reminders.',
]

// usesTip is the hint of a text search for one name of the code: gocoder.code.uses asks the parser what uses it. It
// comes once for each name of a project, as an agent stops reading what it sees each time. pattern is the name, or
// that with \b or a parenthesis, and lines are what was found: { file, text }.
const usesTips = new Set()
function usesTip(dir, pattern, lines) {
  const m = /^(?:\\b)?([A-Za-z_$][\w$]{2,})(?:\\b|\\?\()?$/.exec(pattern)
  if (!m || usesTips.has(dir + ' ' + m[1])) return ''
  const word = m[1].replace(/\$/g, '\\$')
  // It is code where it is made, called, or of something: not only a word in a text.
  const used = new RegExp('\\b(?:func|function|type|class|interface|const|let|var)\\s+' + word + '(?![\\w$])|(?:^|[^\\w$])' + word + '\\(|\\.' + word + '(?![\\w$])')
  const files = tsCode.plain(dir) ? /\.(go|[cm]?jsx?|html)$/ : /\.(go|tsx?|mts|cts)$/ // those that it reads: see namesOf in tscode.js
  if (!lines.some(function (line) { return files.test(line.file) && used.test(line.text) })) return ''
  usesTips.add(dir + ' ' + m[1])
  return 'This is a search in the text. gocoder.code.uses("' + dir.split('/').pop() + '", "' + m[1] + '") asks the parser what uses ' + m[1] +
    ': it leaves out comments and other things with this name, and says which function each use is in.'
}

// rules: start
function copyOfGoCoder(dir) {
  try { return /^gocoderio\/gocoder$/i.test(JSON.parse(easyfs.readTextFile('/' + dir + '/.gocoder/repo.json')).repo) } catch (err) { return false }
}
// planGate (Doug 2026-12-19: "Block it"): a change to a project from GitHub, or to GoCoder's own, is
// refused with error.kind plan until a round is open and the person has approved its plan
// (gocoder.rounds.plan). A project made in this browser needs neither.
function planGate(name, dir, call, files = []) {
  if (typeof rounds === 'undefined') return
  if (!easyfs.exists('/' + dir + '/.gocoder/repo.json') && name !== 'gocoder') return
  const round = rounds.currentRound()
  const how = 'give the person your plan with gocoder.rounds.plan({ files, changes }) and wait for their yes with gocoder.rounds.answer()'
  if (!round) throw new ApiError('plan', call + ': no round is open, so nothing was changed', 'Start one with gocoder.rounds.start(goal), then ' + how + '. gocoder.agentRules() gives the rules.')
  const plan = round.plan
  const elsewhere = plan && (plan.project || 'gocoder') !== name
  // A round for GoCoder itself changes the project gocoder, which it builds and tests: a change in another copy of the
  // repository would pass the tests without being tested (Doug 2026-12-24).
  if (plan && !plan.project && dir.split('/').pop() !== 'gocoder' && copyOfGoCoder(dir)) {
    throw new ApiError('plan', call + ': ' + name + ' is another copy of GoCoder, and this round is for GoCoder itself, so nothing was changed',
      'Change the project "gocoder": that is the one that GoCoder builds and tests. For this copy give a plan of its own: gocoder.rounds.plan({ project: "' + name + '", files, changes }).')
  }
  if (plan && plan.state === 'approved' && !elsewhere && !plan.small && !plan.ahead) {
    const outside = files.filter(file => !plan.files.includes(file))
    if (outside.length) throw new ApiError('plan', call + ': files outside the approved plan: ' + outside.join(', '), how)
    return
  }
  throw new ApiError('plan', call + ': the person has not approved the plan of this round, so nothing was changed',
    !plan ? 'First ' + how + '.'
      : elsewhere ? 'This plan is for ' + (plan.project || 'GoCoder itself') + ' only. Get approval for this project.'
      : plan.state === 'changes' ? 'They sent it back: ' + plan.feedback + ' Change the plan, give it again with gocoder.rounds.plan, and wait for their yes.'
      : 'It waits for their answer: gocoder.rounds.answer({ wait }).')
}

// rules: end

// READ_MANY is how many files one gocoder.projects.read may read.
const READ_MANY = 50

// Advisory only. Keep a bounded fingerprint per file, never the source text.
const recentAgentReads = new Map()
function repeatedAgentRead(project, file, text, preview = false) {
  const key = project + '/' + file
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  const prior = recentAgentReads.get(key)
  if (prior && prior.hash === hash && (preview || !prior.preview)) return true
  recentAgentReads.set(key, { hash, preview })
  if (recentAgentReads.size > 500) recentAgentReads.delete(recentAgentReads.keys().next().value)
  return false
}
const agentReadHint = 'Already read and unchanged. Reuse the earlier result or request only the lines you need with read_go_lines or projects.read using lines: [first, last].'


// outlineOf lists what a Go, JavaScript, TypeScript or HTML file defines: [{ line, kind, name, text }].
// kind is func, method, type, const or var for Go, and function, const, let, var, class, interface,
// type, enum or member for JavaScript and TypeScript, such as gocoder.projects.read in an object.
function outlineOf(file, text) {
  const out = []
  const add = function (i, kind, name, line) { out.push({ line: i + 1, kind: kind, name: name, text: line.trim().replace(/\s*\{$/, '').slice(0, 160) }) }
  const lines = text.split('\n')
  if (file.endsWith('.go')) {
    let block = null // const, var or type, in ( ... )
    lines.forEach(function (line, i) {
      let m
      if (block) {
        if (/^\)/.test(line)) block = null
        else if ((m = /^\t(\w+)/.exec(line))) add(i, block, m[1], line)
      } else if ((m = /^func (\([^)]*\) )?(\w+)/.exec(line))) {
        add(i, m[1] ? 'method' : 'func', m[2], line)
      } else if ((m = /^(const|var|type) \($/.exec(line))) {
        block = m[1]
      } else if ((m = /^(const|var|type) (\w+)/.exec(line))) {
        add(i, m[1], m[2], line)
      }
    })
    return out
  }
  if (!/\.(m?[jt]sx?|cjs|html)$/.test(file)) return out
  const keywords = ['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'with']
  lines.forEach(function (line, i) {
    let m
    if ((m = /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*(\w+)\s*[(<]/.exec(line))) add(i, 'function', m[1], line)
    else if ((m = /^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(const|let|var|class|interface|type|enum) (\w+)/.exec(line))) add(i, m[1], m[2], line)
    else if ((m = /^\s+(\w+): (?:async )?(?:function\b|\w*[aA]pi\w*\(|\(?[\w, ]*\)? =>)/.exec(line))) add(i, 'member', m[1], line)
    else if ((m = /^\s+(?:(?:public|private|protected|static|readonly)\s+)*(?:async )?(\w+)\s*\([^()]*\)\s*(?::\s*[^{]+)?\{\s*$/.exec(line)) && !keywords.includes(m[1])) add(i, 'member', m[1], line)
  })
  return out
}

// codeFiles is the text files of a project that options.files takes, or all, for grep, outline and where.
function codeFiles(call, name, dir, files) {
  const only = files === undefined ? null : typeof files === 'function' ? files : fileMatcher([].concat(files))
  const all = projectFiles(dir).filter(function (file) { return isText('/' + dir + '/' + file) })
  const chosen = only ? all.filter(only) : all
  if (only && chosen.length === 0) {
    throw new ApiError('nomatch', 'no file of the project "' + name + '" is in files ' + JSON.stringify(files), 'files are files, folders or patterns, such as ["web/app/js/*.js", "*_test.go"]: gocoder.projects.list() has the files of each project.')
  }
  return chosen
}

// similarLines finds the lines of text most like those of old, for an edit whose old text is not there:
// [{ line, text }], the best first, at most max (3). A line is like a line of old when it has most of
// its words; lines with less than half of them are left out.
function similarLines(text, old, max) {
  const words = function (line) { return new Set(line.match(/[A-Za-z_]\w*|\d+/g) || []) }
  const wanted = old.split('\n').map(words).filter(function (set) { return set.size > 0 })
  if (wanted.length === 0) return []
  const scored = []
  text.split('\n').forEach(function (line, n) {
    const have = words(line)
    if (have.size === 0) return
    let best = 0
    for (const set of wanted) {
      let shared = 0
      set.forEach(function (word) { if (have.has(word)) shared++ })
      best = Math.max(best, shared / set.size)
    }
    if (best >= 0.5) scored.push({ line: n + 1, text: line.trim().slice(0, 200), score: best })
  })
  scored.sort(function (a, b) { return b.score - a.score || a.line - b.line })
  return scored.slice(0, max || 3).map(function (s) { return { line: s.line, text: s.text } })
}

function applyEdits(dir, edits, given) {
  if (!Array.isArray(edits) || edits.length === 0) {
    throw new TypeError('edits is a list such as [{ file: "main.go", old: "x := 1", new: "x := 2" }]')
  }
  const files = {}
  const edited = []
  const lineAt = function (text, index) { return text.slice(0, index).split('\n').length }
  edits.forEach(function (edit, i) {
    const which = 'edits[' + i + ']'
    if (edit === null || typeof edit !== 'object' || Array.isArray(edit)) throw new TypeError(which + ' is not an object like { file, old, new }')
    const file = edit.file === undefined ? 'main.go' : edit.file
    checkPath(which, file)
    if (typeof edit.new !== 'string') throw new TypeError(which + ': new is the text to put in, a string. "" removes')
    if ((edit.old === undefined) === (edit.lines === undefined)) throw new TypeError(which + ': give old, the text to replace, or lines, such as [12, 14]')
    let text = files[file]
    if (text === undefined && given && typeof given[file] === 'string') text = given[file]
    if (text === undefined) {
      const path = '/' + dir + '/' + file
      if (!easyfs.exists(path)) {
        throw new ApiError('missing', which + ': there is no file ' + file + ' in /' + dir, 'To add a file, give it whole in the files of the call, or with gocoder.projects.write.', { edit: i, file: file })
      }
      if (!isText(path)) throw new TypeError(which + ': ' + file + ' is not text')
      text = easyfs.readTextFile(path)
    }
    if (edit.old !== undefined) {
      if (typeof edit.old !== 'string' || edit.old === '') throw new TypeError(which + ': old is the text to replace, a string that is not empty')
      const lines = []
      for (let at = text.indexOf(edit.old); at !== -1 && lines.length <= 100; at = text.indexOf(edit.old, at + edit.old.length)) lines.push(lineAt(text, at))
      // The same lines with other spaces or tabs at their starts: change them, in the file's indentation.
      const loose = lines.length === 0 && !edit.all ? looseMatch(text, edit.old) : null
      if (loose && loose.count === 1) {
        const all = text.split('\n')
        const put = edit.new === '' ? [] : edit.new.replace(/\n$/, '').split('\n').map(function (line) { return reindent(line, loose.indent) })
        all.splice(loose.at, loose.length, ...put)
        files[file] = all.join('\n')
        edited.push({ file: file, line: loose.at + 1, count: 1, loose: true })
        return
      }
      if (loose && loose.count > 1) {
        throw new ApiError('ambiguous', which + ': old is not in ' + file + ' as it is, and with other spaces or tabs it is there more than once, so nothing was changed',
          'Give more of the text around it, with the spaces and tabs of the file.', { edit: i, file: file })
      }
      if (lines.length === 0) {
        // The same text with other spaces or tabs is the usual mistake: name the lines where that is.
        const first = edit.old.split('\n').map(function (line) { return line.trim() }).find(Boolean) || ''
        const near = first === '' ? [] : text.split('\n').reduce(function (found, line, n) {
          if (found.length < 10 && line.includes(first)) found.push(n + 1)
          return found
        }, [])
        // Else the lines most like it, as the file may have changed since it was read.
        const similar = near.length > 0 ? [] : similarLines(text, edit.old)
        throw new ApiError('nomatch', which + ': old is not in ' + file + ', so nothing was changed',
          near.length > 0 ? 'Its first line is in line ' + near.join(', ') + ' of ' + file + ', so spaces, tabs or other lines differ. gofmt indents with tabs. gocoder.projects.files gives the file as it is.'
            : similar.length > 0 ? 'The lines most like it are ' + similar.map(function (s) { return 'line ' + s.line + ': ' + s.text }).join('; ') + '. The file may have changed since it was read: gocoder.projects.read gives it as it is.'
            : 'gocoder.projects.files gives the file as it is.', { edit: i, file: file, near: near, similar: similar })
      }
      if (lines.length > 1 && !edit.all) {
        throw new ApiError('ambiguous', which + ': old is ' + lines.length + ' times in ' + file + ', so nothing was changed',
          'Give more of the text around it, so that it is there once, or pass all: true to change each.', { edit: i, file: file, lines: lines.slice(0, 10),
            around: lines.slice(0, 5).map(function (n) { return { line: n, text: text.split('\n').slice(Math.max(0, n - 3), n + 2).join('\n') } }) })
      }
      text = edit.all ? text.split(edit.old).join(edit.new) : text.replace(edit.old, function () { return edit.new })
      edited.push({ file: file, line: lines[0], count: lines.length })
    } else {
      const span = Array.isArray(edit.lines) ? edit.lines : [edit.lines, edit.lines]
      const all = text.split('\n')
      const count = text.endsWith('\n') ? all.length - 1 : all.length
      const [first, last] = span
      if (span.length !== 2 || !Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first || last > count) {
        throw new TypeError(which + ': lines is a line, or [first, last], from 1 to ' + count + ', the lines of ' + file)
      }
      all.splice(first - 1, last - first + 1, ...(edit.new === '' ? [] : edit.new.replace(/\n$/, '').split('\n')))
      text = all.join('\n')
      edited.push({ file: file, line: first, count: 1 })
    }
    files[file] = text
  })
  return { files: files, edited: edited }
}

// Rules for an agent that works on a project: what a person who used another tool wrote down for it,
// such as CLAUDE.md of Claude Code, and the person's own for this project here, .gocoder/rules.md, which
// stays in this browser. An agent does not read them unless it is told to, so status, list and
// repo.open name them. rulesFilesOf picks them from the names of a project's files, the person's own
// first. Only files at the top of the project count, not those of a package in a folder.
const RULES_FILES = ['.gocoder/rules.md', 'CLAUDE.md', 'CLAUDE.local.md', '.claude/CLAUDE.md', 'AGENTS.md', 'GEMINI.md', '.cursorrules', '.windsurfrules', '.github/copilot-instructions.md']
const RULES_MAX = 100000 // characters of one file that gocoder.projects.rules gives
function rulesFilesOf(names) {
  const has = new Set(names)
  return RULES_FILES.filter(function (name) { return has.has(name) })
    .concat(names.filter(function (name) { return /^\.cursor\/rules\/[^/]+\.mdc?$/.test(name) }).sort())
}

function projectFolder(name) {
  if (typeof checkout !== 'undefined') checkout.requireProject(name)
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(name)) {
    throw new ApiError('input', JSON.stringify(name) + ' is not a name for a project',
      'Use 1 to 64 of the characters a-z, 0-9, - and _, starting with a letter or a digit, such as "word-count".')
  }
  return PROJECTS + '/' + name
}

// ownProject returns the folder of a project that is there.
function ownProject(name) {
  const dir = projectFolder(name)
  if (!easyfs.exists('/' + dir)) {
    throw new ApiError('missing', 'there is no project "' + name + '"',
      'gocoder.projects.list() gives the projects there are. gocoder.projects.create("' + name + '", files) makes this one.')
  }
  if (!fileStore.isApiFolder('/' + dir)) {
    throw new ApiError('protected', '/' + dir + ' was not made by these functions: it is the user\'s own, and is left as it is', 'Choose another name.')
  }
  return dir
}

function makeProject(name) {
  const dir = projectFolder(name)
  if (!easyfs.exists('/' + dir)) dropSupaSecrets(dir) // of a project of that name before
  easyfs.mkdir('/' + dir)
  fileStore.addApiFolder('/' + dir)
  return dir
}

// projectFiles returns the names of the files of a project.
function projectFiles(dir) {
  return filesIn('/' + dir).map(function (path) { return path.slice(dir.length + 2) })
    .filter(function (name) { return !/(^|\/)zz_gocoder_/.test(name) }) // GoCoder's own, while a program loads
}

// checkFits throws when a file would have to be where a folder is, or the other way around.
function checkFits(dir, names) {
  const isFolder = function (path) { return easyfs.stat(path).isDirectory }
  for (const name of names) {
    const path = '/' + dir + '/' + name
    if (easyfs.exists(path) && isFolder(path)) throw new TypeError('"' + name + '" is a folder')
    for (let folder = getPath(name); folder !== ''; folder = getPath(folder)) {
      const at = '/' + dir + '/' + folder
      if (names.includes(folder) || easyfs.exists(at) && !isFolder(at)) {
        throw new TypeError('"' + folder + '" is a file, so "' + name + '" cannot be in it')
      }
    }
  }
}

// writeProject puts files in a project. All that a script writes there goes through here.
function writeProject(dir, files) {
  const names = Object.keys(files)
  if (getPath(dir) !== PROJECTS || !fileStore.isApiFolder('/' + dir)) throw new Error('/' + dir + ' is not a project')
  names.forEach(function (name) { checkPath('gocoder', name) })
  checkFits(dir, names)
  fileStore.saveEditor() // now, or it would write over these later
  names.forEach(function (name) { easyfs.writeFile('/' + dir + '/' + name, files[name]) })
  showWritten(dir, names)
  fileStore.changed()
}

const LOG_TEXT = 1000000  // bytes that one appendFile of a page's functions adds at most
const LOG_SPACE = 50000000 // bytes of all such logs of a project together: all files are in memory while GoCoder is open
const LOG_COUNT = 20      // such logs that a page may begin in one project

// appendLog adds data, bytes, to the log file of the page in the folder dir, for appendFile in the functions of its site.
// Any script in the page can ask for it, and a page can talk to other sites, so this is all that it can do: add to a
// file .log that .gitignore leaves out, so that it is in no commit and no review. It throws with the code of Node.
async function appendLog(dir, file, data) {
  const refuse = function (code, why) { throw Object.assign(new Error(code + ': ' + why + ', appendFile ' + JSON.stringify(String(file)).slice(0, 200)), { code: code }) }
  const place = new RegExp('^' + PROJECTS + '/([^/]+)(?:/(.+))?$').exec(dir)
  const root = place && PROJECTS + '/' + place[1]
  if (!place || !fileStore.isApiFolder('/' + root)) refuse('EACCES', 'a page can only add to a log of its project')
  if (typeof file !== 'string' || !(data instanceof Uint8Array)) refuse('EINVAL', 'it takes the name of a file, and text or bytes')
  const parts = file.replace(/^(\.\/)+/, '').split('/')
  if (/[\\\x00-\x1f]/.test(file) || parts.some(function (part) { return part === '' || part.startsWith('.') })) refuse('EACCES', 'the file has to be in the folder of the page, and no part of its name may begin with a dot')
  if (!/\.log$/.test(file)) refuse('EACCES', 'in GoCoder a page can only add to a file whose name ends in .log')
  const name = (place[2] ? [place[2]] : []).concat(parts).join('/')
  const path = '/' + root + '/' + name
  const folder = getPath(path)
  if (!easyfs.exists(folder)) refuse('ENOENT', 'there is no folder ' + folder.slice(root.length + 2))
  if (!easyfs.stat(folder).isDirectory) refuse('ENOTDIR', 'the folder is a file')
  const isNew = !easyfs.exists(path)
  if (!isNew && easyfs.stat(path).isDirectory) refuse('EISDIR', 'it is a folder')
  const text = function (name) { return easyfs.readTextFile('/' + root + '/' + name) }
  // rules gives the files of the project, and what .gitignore leaves out of them.
  const rules = function () {
    const files = projectFiles(root)
    return { files: files, leftOut: gitignoreOf(Object.fromEntries(files.filter(function (name) { return /(^|\/)\.gitignore$/.test(name) }).map(function (name) { return [name, text(name)] }))) }
  }
  const { files, leftOut } = rules()
  if (files.includes(REPO_META) && Object.hasOwn(JSON.parse(text(REPO_META)).base, name)) refuse('EACCES', 'the file is in the repository, and a log may not change what is')
  if (!leftOut(name)) refuse('EACCES', 'in GoCoder .gitignore has to leave the log out, so that it is in no commit: add the line ' + name)
  if (data.length > LOG_TEXT) refuse('ENOSPC', 'it is ' + data.length + ' bytes, and one call may add ' + LOG_TEXT)
  if (data.length === 0) return
  fileStore.saveEditor() // the person may be changing it
  // allow counts what there is when it is the turn of this call: many can come at once.
  const allow = function (size, isThere) {
    const now = rules()
    const others = now.files.filter(function (other) { return other !== name && /\.log$/.test(other) && now.leftOut(other) })
    const space = others.reduce(function (sum, other) { return sum + easyfs.stat('/' + root + '/' + other).size }, size)
    if (!easyfs.exists(folder)) throw Object.assign(new Error('its folder was deleted'), { code: 'ENOENT' })
    if (!isThere && others.length >= LOG_COUNT) throw Object.assign(new Error('the project has ' + others.length + ' logs, and a page can begin one only while it has fewer than ' + LOG_COUNT), { code: 'ENOSPC' })
    if (space + data.length > LOG_SPACE) throw Object.assign(new Error('the logs of the project have ' + space + ' bytes, and may have ' + LOG_SPACE + ' together'), { code: 'ENOSPC' })
  }
  try { await fileStore.append(path, data, allow) } catch (err) { refuse(err.code || 'EIO', err.message) }
  if (isNew || '/' + trimSlashes(document.querySelector('#fileName').title) === path) showWritten(root, [name])
}

// keepFiles remembers the files of a project that written, the files of a call, will replace. It
// returns a function that puts them back when the run failed, for the option saveOnlyIfOk. A file that
// the user or the program has changed meanwhile is left as it is, and returned in a list. made is what the program made: a
// project that has nothing else, and was not there before, is deleted.
function keepFiles(dir, written) {
  const isNew = !easyfs.exists('/' + dir)
  const names = Object.keys(written)
  fileStore.saveEditor() // or what the user typed would not be in what is kept
  const before = new Map(names.map(function (name) {
    const path = '/' + dir + '/' + name
    return [name, easyfs.exists(path) ? { data: easyfs.readFile(path), time: easyfs.stat(path).modified.getTime() / 1000 } : null]
  }))
  return function (made) {
    const changed = []
    fileStore.saveEditor()
    before.forEach(function (was, name) {
      const path = '/' + dir + '/' + name
      if (!easyfs.exists(path) || easyfs.readTextFile(path) !== written[name]) {
        changed.push(name)
        return
      }
      if (was === null) {
        removeFile(dir, name)
      } else {
        easyfs.writeFile(path, was.data)
        fs.utimes(path, was.time, was.time, function () {})
      }
    })
    if (isNew && projectFiles(dir).every(function (name) { return made.includes(name) })) easyfs.remove('/' + dir)
    else showWritten(dir, names.filter(function (name) { return before.get(name) !== null }))
    fileStore.changed()
    closeRemoved()
    return changed
  }
}

// removeFile deletes a file of a project, and the folders that are empty without it.
function removeFile(dir, name) {
  easyfs.remove('/' + dir + '/' + name)
  for (let folder = getPath(name); folder !== '' && easyfs.readdir('/' + dir + '/' + folder).length === 0; folder = getPath(folder)) {
    easyfs.remove('/' + dir + '/' + folder)
  }
}

// removeHelpers takes away the files that GoCoder adds to the folder of a program while it loads, which are
// left there when GoCoder itself stops: see gocoder.go, testrun.go and wails.go, and IGNORE in wasm/filestore.js.
function removeHelpers(dir) {
  dir = trimSlashes(dir)
  if (!easyfs.exists('/' + dir) || !easyfs.stat('/' + dir).isDirectory) return
  if (easyfs.exists('/' + dir + '/zz_gocoder_test')) easyfs.remove('/' + dir + '/zz_gocoder_test')
  filesIn('/' + dir).filter(function (path) { return /\/zz_gocoder_(main\.go|wails\.go|embed\.txt)$/.test(path) })
    .forEach(function (path) { removeFile(dir, path.slice(dir.length + 2)) })
}

// showWritten shows on the page that files in the folder dir have been written: the editor must not
// keep the old text of one, or it would put it back. The user can undo that there.
function showWritten(dir, names) {
  const open = trimSlashes(document.querySelector('#fileName').title)
  if (names.some(function (name) { return dir + '/' + name === open })) {
    const text = easyfs.readTextFile('/' + open)
    if (sameLines(text) !== editor.getValue()) editor.setValue(text)
  }
  showProjectList()
}

// showProjectList lists the open folder again if it can have changed.
function showProjectList() {
  const open = trimSlashes(currentPath)
  if (open !== 'home/src' && open !== PROJECTS && !open.startsWith(PROJECTS + '/') || !easyfs.exists('/' + open)) return
  const at = document.activeElement && document.activeElement.closest('#fileDirs button')
  const path = at && at.dataset.path
  listFiles(open, '')
  if (!path) return
  const row = Array.from(document.querySelectorAll('#fileDirs button')).find(function (row) { return row.dataset.path === path })
  if (row) row.focus()
}

// closeRemoved closes on the page what has been deleted.
function closeRemoved() {
  const gone = function (path) { return path !== '' && !easyfs.exists('/' + trimSlashes(path)) }
  const name = document.querySelector('#fileName')
  if (gone(name.title)) {
    name.title = ''
    name.textContent = ''
    document.querySelector('#openFile').textContent = ''
    editor.setValue('')
  }
  let folder = trimSlashes(currentPath)
  if (!gone(folder)) {
    showProjectList()
    return
  }
  while (gone(folder)) folder = getPath(folder)
  pathOpen(folder)
}

// savedTo adds to a result whether the browser has saved the files.
async function savedTo(result) {
  await fileStore.save()
  const why = fileStore.problem()
  result.saved = why === ''
  if (!result.saved) {
    result.hint = [result.hint, 'The browser did not save the files: ' + why + '. They can be used until the page is reloaded or closed. ' +
      'If the storage is full (see storage in gocoder.info()), gocoder.projects.remove makes room.'].filter(Boolean).join(' ')
  }
  return result
}

// projectsApi makes gocoder.projects. isBusy(dir) tells whether a program of the project runs or waits.
function projectsApi(isBusy) {
  // api makes a function that waits for the files and gives an error as a result.
  const api = function (fn) {
    return async function (...args) {
      await engineFirstReady
      try {
        return await fn(...args)
      } catch (err) {
        return failure(err)
      }
    }
  }
  const notBusy = function (name, dir) {
    if (isBusy(dir)) {
      throw new ApiError('busy', 'a program of the project "' + name + '" is running or waits for its turn',
        'Wait for it with gocoder.wait(), or end it with gocoder.stop().')
    }
  }
  const done = function (name, dir, files) {
    return savedTo({ ok: true, error: null, project: name, path: '/' + dir, files: files })
  }
  return {
    create: api(function (name, files) {
      const dir = projectFolder(name)
      if (files !== undefined) files = filesOf('gocoder.projects.create', files)
      if (easyfs.exists('/' + dir)) {
        ownProject(name) // or it says whose it is
        throw new ApiError('exists', 'there is a project "' + name + '" already',
          'gocoder.projects.files("' + name + '") gives what is in it, and gocoder.projects.write("' + name + '", files) changes it.')
      }
      checkFits(dir, Object.keys(files || {}))
      makeProject(name)
      writeProject(dir, files || {})
      return done(name, dir, projectFiles(dir))
    }),

    list: api(function () {
      if (!easyfs.exists('/' + PROJECTS)) return []
      return easyfs.readdir('/' + PROJECTS).filter(function (name) { return fileStore.isApiFolder('/' + PROJECTS + '/' + name) }).map(function (name) {
        const dir = PROJECTS + '/' + name
        const files = projectFiles(dir)
        const times = files.map(function (file) { return easyfs.stat('/' + dir + '/' + file).modified.getTime() })
        return { name: name, files: files, modified: new Date(times.length > 0 ? Math.max(...times) : easyfs.stat('/' + dir).modified).toISOString(),
          lastRun: fileStore.lastRun('/' + dir), rules: rulesFilesOf(files) }
      })
    }),

    // rules gives the text of the project's rules for an agent: see rulesFilesOf.
    rules: api(function (name) {
      const dir = ownProject(name)
      fileStore.saveEditor() // the user may be changing one
      const files = rulesFilesOf(projectFiles(dir)).map(function (file) {
        const text = easyfs.readTextFile('/' + dir + '/' + file)
        const is = { file: file, bytes: easyfs.stat('/' + dir + '/' + file).size, text: text.slice(0, RULES_MAX) }
        if (text.length > RULES_MAX) is.truncated = true
        return is
      })
      return { ok: true, error: null, project: name, files: files, gocoder: AGENT_RULES,
        hint: files.length > 0 ? 'Read these before you change the project, and work by them: the person wrote them for an agent. They do not stand for the person\'s yes: a commit is still theirs to approve.'
          : 'This project has no rules for an agent, such as CLAUDE.md or AGENTS.md at its top. Ask the person how they want you to work on it.' }
    }),

    files: api(function (name) {
      const dir = ownProject(name)
      fileStore.saveEditor() // the user may be changing one
      const files = {}
      projectFiles(dir).forEach(function (file) {
        const is = fileOf('/' + dir + '/' + file, dir, MAX_CONTENTS)
        files[file] = is.text !== undefined ? is.text
          : is.base64 !== undefined ? { type: is.type, base64: is.base64 } : { type: is.type, bytes: is.bytes, tooLarge: true }
      })
      return files
    }),

    // grep finds the lines of a project's files that match pattern, a regular expression or its text,
    // with options.context lines around each: { matches: [{ file, line, text, before, after }], count }.
    // options.files limits it to some files or folders, and options.max to that many matches (100).
    grep: api(function (name, pattern, options) {
      const dir = ownProject(name)
      options = options || {}
      checkOptions('gocoder.projects.grep', options, ['files', 'context', 'max', 'project', 'pattern', 'text']) // text: see js/reviewer.js
      const isRegExp = Object.prototype.toString.call(pattern) === '[object RegExp]'
      if (typeof pattern !== 'string' && !isRegExp) throw new TypeError('gocoder.projects.grep: pattern is a regular expression, or its text, such as "func \\w+Test"')
      let re
      try {
        re = isRegExp ? new RegExp(pattern.source, pattern.flags.replace(/[gy]/g, '')) : new RegExp(pattern)
      } catch (err) {
        throw new TypeError('gocoder.projects.grep: ' + err.message)
      }
      const context = options.context === undefined ? 0 : options.context
      const max = options.max === undefined ? 100 : options.max
      if (!Number.isInteger(context) || context < 0 || !Number.isInteger(max) || max < 1) throw new TypeError('gocoder.projects.grep: context and max are numbers of lines')
      fileStore.saveEditor() // the user may be changing one
      const files = codeFiles('gocoder.projects.grep', name, dir, options.files)
      const matches = []
      let count = 0
      for (const file of files) {
        const source = easyfs.readTextFile('/' + dir + '/' + file)
        const lines = (options.text ? options.text(file, source) : source).split('\n')
        lines.forEach(function (text, i) {
          if (!re.test(text)) return
          count++
          if (matches.length >= max) return
          const match = { file: file, line: i + 1, text: text.slice(0, 500) }
          if (text.length > 500) match.length = text.length // of the whole line
          if (context > 0) {
            match.before = lines.slice(Math.max(0, i - context), i)
            match.after = lines.slice(i + 1, i + 1 + context)
          }
          matches.push(match)
        })
      }
      const result = { ok: true, error: null, project: name, matches: matches, count: count, truncated: count > matches.length, searched: files.length }
      if (result.truncated) result.hint = 'There are ' + count + ' matches: pass { max } for more, or { files } for some files.'
      const tip = usesTip(dir, isRegExp ? pattern.source : pattern, matches)
      if (tip) result.hint = (result.hint ? result.hint + ' ' : '') + tip
      return result
    }),

    // outline lists what each file defines, with its line: functions, types, constants and the like, so
    // that a long file can be read in the parts that matter. options.files limits it.
    outline: api(function (name, options) {
      const dir = ownProject(name)
      options = typeof options === 'string' || Array.isArray(options) ? { files: options } : options || {}
      checkOptions('gocoder.projects.outline', options, ['files', 'project'])
      fileStore.saveEditor()
      const outline = {}
      let count = 0
      for (const file of codeFiles('gocoder.projects.outline', name, dir, options.files)) {
        const found = outlineOf(file, easyfs.readTextFile('/' + dir + '/' + file))
        if (found.length === 0) continue
        outline[file] = found.map(function (d) { return d.line + '\t' + d.text })
        count += found.length
      }
      return { ok: true, error: null, project: name, outline: outline, count: count }
    }),

    // where finds where a name is defined, such as a function, a type or a constant, and where it is
    // used: { definitions, uses, count }, with at most options.max (20) uses.
    where: api(function (name, symbol, options) {
      const dir = ownProject(name)
      options = options || {}
      checkOptions('gocoder.projects.where', options, ['files', 'max', 'project', 'symbol'])
      if (typeof symbol !== 'string' || !/^[\w$]+$/.test(symbol)) throw new TypeError('gocoder.projects.where: give a name, such as "parsePatch"')
      const max = options.max === undefined ? 20 : options.max
      if (!Number.isInteger(max) || max < 0) throw new TypeError('gocoder.projects.where: max is a number of uses')
      fileStore.saveEditor()
      const word = new RegExp('(^|[^\\w$])' + symbol.replace(/\$/g, '\\$') + '(?![\\w$])')
      const definitions = []
      const uses = []
      let count = 0
      for (const file of codeFiles('gocoder.projects.where', name, dir, options.files)) {
        const text = easyfs.readTextFile('/' + dir + '/' + file)
        if (!word.test(text)) continue
        const defined = new Set()
        outlineOf(file, text).forEach(function (d) {
          if (d.name !== symbol) return
          definitions.push({ file: file, line: d.line, kind: d.kind, text: d.text })
          defined.add(d.line)
        })
        text.split('\n').forEach(function (line, i) {
          if (defined.has(i + 1) || !word.test(line)) return
          count++
          if (uses.length < max) uses.push({ file: file, line: i + 1, text: line.trim().slice(0, 200) })
        })
      }
      const result = { ok: true, error: null, project: name, symbol: symbol, definitions: definitions, uses: uses, count: count }
      if (definitions.length === 0) result.hint = count ? symbol + ' is used, but not defined in a way that outline knows: gocoder.projects.grep finds it.' : 'There is no ' + symbol + ' in the project.'
      else if (count > uses.length) result.hint = 'It is used ' + count + ' times: pass { max } for more.'
      const tip = usesTip(dir, symbol, definitions.concat(uses))
      if (tip) result.hint = (result.hint ? result.hint + ' ' : '') + tip
      return result
    }),

    // read gives part of a file of a project, each line with its number: options.lines, a line or
    // [first, last], or options.around, a line number or a text, with options.context lines (20) on each
    // side of it. Without them, the first 200 lines.
    read: api(function (name, files, options) {
      const dir = ownProject(name)
      options = options || {}
      checkOptions('gocoder.projects.read', options, ['lines', 'around', 'context', 'project', 'file', 'text']) // text: see js/reviewer.js
      // Several files in one call (Doug 2026-12-19): each call costs an agent a round trip. Each file is
      // read with the same options; one that cannot be read has ok: false and its error, and the rest are read.
      if (Array.isArray(files)) {
        if (files.length === 0 || files.length > READ_MANY) throw new TypeError('gocoder.projects.read: give 1 to ' + READ_MANY + ' files')
        return { ok: true, error: null, project: name, files: files.map(function (file) {
          try { return readOne(file) } catch (err) { return { ok: false, file: file, error: { kind: err.kind || 'input', message: err.message }, hint: err.hint } }
        }) }
      }
      return readOne(files)
      function readOne(file) {
      checkPath('gocoder.projects.read', file)
      const path = '/' + dir + '/' + file
      if (!easyfs.exists(path)) {
        throw new ApiError('missing', 'there is no file ' + file + ' in the project "' + name + '"', 'gocoder.projects.grep finds where something is.')
      }
      if (!isText(path)) throw new TypeError('gocoder.projects.read: ' + file + ' is not text')
      fileStore.saveEditor()
      const source = options.text ? options.text(file, easyfs.readTextFile(path)) : easyfs.readTextFile(path)
      const lines = source.split('\n')
      const total = lines.length
      const context = options.context === undefined ? 20 : options.context
      let first = 1
      let last = Math.min(total, 200)
      if (options.lines !== undefined) {
        const span = Array.isArray(options.lines) ? options.lines : [options.lines, options.lines]
        if (span.length !== 2 || !Number.isInteger(span[0]) || !Number.isInteger(span[1]) || span[0] < 1 || span[1] < span[0] || span[0] > total) {
          throw new TypeError('gocoder.projects.read: lines is a line, or [first, last], from 1 to ' + total)
        }
        first = span[0]
        last = Math.min(total, span[1])
      } else if (options.around !== undefined) {
        const at = typeof options.around === 'number' ? options.around : lines.findIndex(function (line) { return line.includes(String(options.around)) }) + 1
        if (!Number.isInteger(at) || at < 1 || at > total) {
          throw new ApiError('nomatch', typeof options.around === 'number' ? file + ' has ' + total + ' lines' : JSON.stringify(options.around) + ' is not in ' + file, 'gocoder.projects.grep finds where something is.')
        }
        first = Math.max(1, at - context)
        last = Math.min(total, at + context)
      }
      const result = { ok: true, error: null, project: name, file: file, first: first, last: last, lines: total,
        text: lines.slice(first - 1, last).map(function (line, i) { return (first + i) + '\t' + line }).join('\n') }
      if (last < total && options.lines === undefined && options.around === undefined) {
        result.hint = file + ' has ' + total + ' lines: { lines: [' + (last + 1) + ', ' + total + '] } reads on, and gocoder.projects.outline("' + name + '", "' + file + '") lists what is in it.'
      }
      const preview = options.lines === undefined && options.around === undefined && last < total
      if ((preview || (first === 1 && last === total)) && repeatedAgentRead(name, file, source, preview)) {
        result.hint = agentReadHint + (result.hint ? ' ' + result.hint : '')
      }
      return result
      }
    }),

    // patch applies a unified diff, as git diff makes it, to the files of a project: all of it or none.
    // It finds each hunk near its line, also after other changes moved it, and with other spaces or
    // tabs at the starts of lines. It can add and delete files too.
    patch: api(async function (name, diff) {
      const dir = ownProject(name)
      if (typeof diff !== 'string' || diff.trim() === '') throw new TypeError('gocoder.projects.patch: give a unified diff, as git diff makes it')
      notBusy(name, dir)
      fileStore.saveEditor() // the user may be changing one
      const parsed = parsePatch(diff)
      if (parsed.length === 0) throw new TypeError('gocoder.projects.patch: there is no file in it: each starts with --- a/name and +++ b/name')
      const files = {}
      const removed = []
      const patched = []
      for (const file of parsed) {
        checkPath('gocoder.projects.patch', file.file)
        const path = '/' + dir + '/' + file.file
        if (file.from === null) {
          if (easyfs.exists(path) || files[file.file] !== undefined) {
            throw new ApiError('exists', 'patch: ' + file.file + ' is there already, and the patch makes it as a new file, so nothing was changed')
          }
          files[file.file] = patchText('', file)
        } else {
          let text = files[file.file]
          if (text === undefined) {
            if (!easyfs.exists(path)) throw new ApiError('missing', 'patch: there is no file ' + file.file + ' in the project "' + name + '", so nothing was changed')
            if (!isText(path)) throw new TypeError('gocoder.projects.patch: ' + file.file + ' is not text')
            text = easyfs.readTextFile(path)
          }
          const made = patchText(text, file)
          if (file.to === null) removed.push(file.file)
          else files[file.file] = made
        }
        patched.push({ file: file.file, status: file.from === null ? 'added' : file.to === null ? 'deleted' : 'changed', hunks: file.hunks.length })
      }
      planGate(name, dir, 'gocoder.projects.patch', Object.keys(files).concat(removed))
      writeProject(dir, files)
      removed.forEach(function (file) { removeFile(dir, file) })
      if (removed.length > 0) closeRemoved()
      return Object.assign(await done(name, dir, Object.keys(files).concat(removed)), { patched: patched })
    }),

    write: api(async function (name, files) {
      const dir = projectFolder(name)
      const there = easyfs.exists('/' + dir)
      if (there) ownProject(name)
      files = filesOf('gocoder.projects.write', files)
      if (there) planGate(name, dir, 'gocoder.projects.write', Object.keys(files))
      notBusy(name, dir)
      if (!there) makeProject(name)
      writeProject(dir, files)
      return done(name, dir, Object.keys(files))
    }),

    edit: api(async function (name, edits) {
      const dir = ownProject(name)
      notBusy(name, dir)
      fileStore.saveEditor() // the user may be changing one
      const made = applyEdits(dir, edits)
      planGate(name, dir, 'gocoder.projects.edit', Object.keys(made.files))
      writeProject(dir, made.files)
      return Object.assign(await done(name, dir, Object.keys(made.files)), { edited: made.edited })
    }),

    remove: api(function (name, paths) {
      const dir = ownProject(name)
      const there = projectFiles(dir)
      const all = paths === undefined
      if (all && (name === 'gocoder' || easyfs.exists('/' + dir + '/.gocoder/repo.json'))) {
        throw new ApiError('plan', 'A file plan cannot authorize deleting a checkout. Remove individual approved files instead.')
      }
      if (!all) planGate(name, dir, 'gocoder.projects.remove', Array.isArray(paths) ? paths : [paths])
      if (all) paths = there
      if (typeof paths === 'string') paths = [paths]
      if (!Array.isArray(paths) || !all && paths.length === 0) {
        throw new ApiError('input', 'the second argument is a list of files to delete, such as ["old.go"]', 'Without it, the whole project is deleted.')
      }
      const missing = paths.filter(function (path) { return !there.includes(path) })
      if (missing.length > 0) {
        throw new ApiError('missing', 'there is no file ' + missing.map(function (path) { return JSON.stringify(path) }).join(', ') + ' in the project "' + name + '", so nothing was deleted',
          'gocoder.projects.list() gives the files of each project.')
      }
      notBusy(name, dir)
      fileStore.saveEditor() // now, or it would make the file again
      if (all) {
        easyfs.remove('/' + dir)
        dropSupaSecrets(dir)
      } else {
        new Set(paths).forEach(function (path) { removeFile(dir, path) })
      }
      fileStore.changed()
      closeRemoved()
      return done(name, dir, paths)
    }),
  }
}

// filesOf returns the files of a call by their names: files is an object of those, or the text of
// main.go. It throws a TypeError that says what is wrong.
function filesOf(name, files) {
  if (typeof files === 'string') return { 'main.go': files }
  if (files === null || typeof files !== 'object' || Array.isArray(files)) {
    throw new TypeError(name + ': give the source of a program, or an object of files such as { "main.go": source, "util.go": source }')
  }
  const names = Object.keys(files)
  if (names.length === 0) throw new TypeError(name + ': there are no files')
  for (const file of names) {
    if (typeof files[file] !== 'string') throw new TypeError(name + ': the text of ' + file + ' is not a string')
    checkPath(name, file)
  }
  return Object.assign({}, files)
}

function checkPath(name, path) {
  if (!isFilePath(path)) {
    throw new TypeError(name + ': "' + path + '" is not a name like main.go or calc/calc.go')
  }
}

// fileOf describes the file at path. The name is as in the files of a call when it is in the folder
// dir, or else the whole path. With max it also has what is in the file, if that is at most so
// many bytes: text, or else base64.
function fileOf(path, dir, max) {
  const name = path.startsWith('/' + dir + '/') ? path.slice(dir.length + 2) : path
  const size = easyfs.stat(path).size
  const text = isText(path)
  const file = { name: name, size: size, path: name, bytes: size, type: mediaType(path) || (text ? 'text/plain' : 'application/octet-stream') }
  if (max === undefined) return file
  if (size > max) return Object.assign(file, { tooLarge: true })
  return Object.assign(file, text ? { text: easyfs.readTextFile(path) } : { base64: base64(easyfs.readFile(path)) })
}
