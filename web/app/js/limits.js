// limits.js - finds the limits of a program in its code, so that a reviewer sees them (Alexander 2026-12-31). A program
// kept the latest 20 of something and threw away the rest of a night. It did what the plan said, so nobody objected.
//
// It reads line by line and knows no language well, so it misses a limit that is written in another way, and can take a
// number for one that is none. What it did not look at it says, as an empty list must not mean both. What a round adds or
// changes, its agent has to explain: see said.
// rules: start
const limits = (function () {
  const MOST = 100 // that a reviewer gets at once; more or next says how many are left
  const SOURCE = /\.([cm]?[jt]sx?|go|c|h|cc|cpp|cxx|hh|hpp|hxx)$/
  const NO_CODE = /\.(md|txt|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|pdf|wasm|sum|lock|csv)$|(^|\/)(LICENSE|\.gitignore|package-lock\.json)$/
  const NOT_OURS = /(^|\/)(node_modules|vendor|third_party|dist|build|coverage|\.gocoder)\/|\.min\.js$|\.d\.ts$/
  const TEST = /(^|\/)(tests?|__tests__|testdata)\/|[._-](test|spec)\.\w+$/
  const LONG = 2000 // characters of a line: a longer one was not written by hand, and is counted in notRead
  const NUMBER = '(?:0x[\\da-fA-F_]+|\\d[\\d_\']*(?:\\.\\d+)?(?:e\\d+)?)[uUlLn]*'
  const VALUE = '(?:' + NUMBER + '(?:\\s*(?:\\*|<<)\\s*(?:' + NUMBER + '|time\\.\\w+))*|time\\.(?:Second|Minute|Hour)(?:\\s*\\*\\s*' + NUMBER + ')?)'
  const NAME = '#?[A-Za-z_$][\\w$]*'
  // A name is a limit by one of its words. A constant in capitals of 10 or more is taken too, whatever its name.
  const WORDS = /^(max|maximum|most|min|minimum|limits?|longest|largest|biggest|keep|kept|cap|capacity|size|bytes|room|timeout|ttl|late|wait|delay|idle|retry|retries|tries|attempts|rows|points|levels|lines|buffer|batch|depth|length|age|expiry|expires|interval|window|quota|crowd|deadline|threshold|concurrency|parallel|budget)$/
  const KEYWORDS = /\b(const|constexpr|let|var|static|readonly|private|public|protected|final|inline|export|declare)\b/g
  const GO_TYPE = '(?:\\s+(?:u?int(?:8|16|32|64)?|float64|time\\.Duration))?'
  const ASSIGN = new RegExp('(' + NAME + ')\\??' + GO_TYPE + '(?:\\s*:\\s*[A-Za-z_][\\w<>|\\[\\]. ]{0,60}?)?\\s*(:=|(?:\\?\\?|\\|\\|)?=(?![=>])|:(?!:)|\\{)\\s*\\(?\\s*(' + VALUE + ')(?![\\w.(\\[])', 'g')
  const DEFINE = new RegExp('^\\s*#\\s*define\\s+(\\w+)\\s+\\(?(' + VALUE + ')')
  const OBJECT = /\b(\w*limits?)\w*\s*(?::[^={]+)?[=:]\s*\{/i
  const NOT_TYPES = /^(return|case|else|typeof|in|of|new|await|throw|delete|void|yield|goto|package|import)$/
  const says = function (name) { return wordsOf(name).some(function (word) { return WORDS.test(word) }) }
  // Of these a small number says how many there are, more often than how many there may be.
  const COUNTS = /^(length|size|lines|rows|bytes|levels|points)$/
  // A limit that can be set has its number as a default: const most = options.max || 20. The name is what gets it, or else
  // what it stands for.
  const DEFAULT = new RegExp('(?:(' + NAME + ')\\s*(?::[^=;]{0,60})?=\\s*[^=;,]{0,120}?)?(' + NAME + ')[)\\]]*\\s*(?:\\|\\||\\?\\?)\\s*(' + VALUE + ')(?![\\w.(\\[])', 'g')
  // What has no name of its own: [pattern, the least number that is taken for a limit, what more has to be so]. The last
  // group is the number.
  const WITHIN = [
    ['\\.(?:slice|substring|substr|splice)\\(\\s*(?:0\\s*,\\s*)?-?\\s*(' + VALUE + ')\\s*[,)]', 5], // a list or text that is cut
    ['\\[\\s*:\\s*(' + VALUE + ')\\s*\\]', 5],
    ['\\b(?:length|size|size\\(\\)|count|len\\([^()]*\\))\\s*(?:>=?|<=?|={1,3})\\s*(' + VALUE + ')', 5],
    ['\\blength\\s*-\\s*(' + VALUE + ')', 5], // list.splice(0, list.length - 20) keeps the latest 20
    ['(?:\\+\\+|--)?(' + NAME + ')(?:\\+\\+|--)?\\s*(?:>=?|<=?|===?)\\s*(' + VALUE + ')', 2, function (m) { return says(m[1]) && !COUNTS.test(m[1]) }], // ++tries > 5
    ['>=?\\s*(' + VALUE + ')\\s*\\)*\\s*\\{?\\s*(?:break|return|throw|continue|goto|panic|os\\.Exit)\\b', 2], // i >= 20 { break }
    ['\\bMath\\.(?:min|max)\\((?:[^()]|\\([^()]*\\))*?\\b(' + VALUE + ')\\b', 5],
    ['\\b(?:std::)?min(?:<\\w+>)?\\([^()]*?\\b(' + VALUE + ')\\b', 5],
    ['\\b(?:setTimeout|setInterval|timeout|sleep|usleep|WithTimeout|After|AfterFunc|Sleep|NewTimer|NewTicker|Tick)\\([^;]{0,300}?\\b(' + VALUE + ')\\s*\\)', 100],
    ['^\\s*\\}\\)?\\s*,\\s*(' + VALUE + ')\\s*\\)', 100],
    ['\\b\\w*(?:[lL]imit|[mM]ax)\\w*\\((?:[^()]|\\([^()]*\\))*?\\b(' + VALUE + ')\\s*\\)', 2], // io.LimitReader(r, 1 << 20)
    ['\\bmake\\([^()]*,\\s*(' + VALUE + ')\\s*\\)', 5],
    ['\\barray<.{0,80}?,\\s*(' + VALUE + ')\\s*>', 5],
    ['\\b(\\w+)[\\s*&]+\\w+(?:\\[\\w*\\])*\\[(' + VALUE + ')\\]\\s*(?:[;={,)]|$)', 5, function (m) { return !NOT_TYPES.test(m[1]) }], // char name[64];
    ['[<>]=?\\s*(' + VALUE + ')', 1000],
  ].map(function (one) { return [new RegExp(one[0], 'g'), one[1], one[2]] })

  const valueOf = function (text) {
    const time = /time\.(\w+)/.exec(text)
    const all = text.replace(/\s*\*?\s*time\.\w+\s*\*?\s*/, '').replace(/[_']/g, '')
    const number = all.split(/\s*(?:\*|<<)\s*/).filter(Boolean).reduce(function (sum, part, i) {
      const n = Number(part.replace(/[uUlLn]+$/, ''))
      return !Number.isFinite(n) ? sum : i === 0 ? n : all.includes('<<') ? sum * 2 ** n : sum * n
    }, 1)
    return time ? number * ({ Nanosecond: 1e-6, Microsecond: 1e-3, Millisecond: 1, Second: 1e3, Minute: 6e4, Hour: 36e5 }[time[1]] || 1e3) : number
  }
  function wordsOf(name) { return name.replace(/^#/, '').replace(/([a-z\d])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2').toLowerCase().split('_').filter(Boolean) }

  // bare gives a line without its comment and without what stands in quotes, which are no code, but for a name in quotes
  // before a colon.
  function bare(line) {
    if (/^\s*(\/\/|\*(?!\w)|\/\*)/.test(line)) return ''
    return line.replace(/(["'])([\w$]+)\1(?=\s*:)/g, '$2').replace(/"(?:[^"\\]|\\.)*"|(?<!\d)'(?:[^'\\]|\\.)*'|\u0060(?:[^\u0060\\]|\\.)*\u0060/g, '""').replace(/\/\/.*$/, '').replace(/\/\*.*?\*\//g, '')
  }

  // inLine gives all limits of a line, [{ name, value }], from left to right. name is '' when it has none.
  function inLine(line) {
    const found = new Map() // where the number stands -> limit
    const query = /^\s*(\/\/|\*|\/\*)/.test(line) ? null : /\bLIMIT\s+(\d+)\b/.exec(line)
    if (query) found.set(-1, { name: '', value: query[1] })
    let code = bare(line)
    if (!/\d|time\.(Second|Minute|Hour)/.test(code)) return Array.from(found.values())
    const take = function (m, name, value) {
      const at = m.index + m[0].lastIndexOf(value)
      if (!found.has(at)) found.set(at, { name: name, value: value.trim() })
      // it is not looked at again
      code = code.slice(0, at) + ' '.repeat(value.length) + code.slice(at + value.length)
    }
    const define = DEFINE.exec(code)
    if (define) {
      if (says(define[1]) && valueOf(define[2]) >= 2 || valueOf(define[2]) >= 10) take(define, define[1], define[2])
      return Array.from(found.values())
    }
    code = code.replace(KEYWORDS, function (word) { return ' '.repeat(word.length) })
    const object = OBJECT.exec(code)
    for (const m of code.matchAll(ASSIGN)) {
      const [, name, sign, value] = m
      const inObject = object && m.index > object.index && sign === ':'
      const loud = /^[A-Z][A-Z\d_]+$/.test(name) && sign !== ':' && valueOf(value) >= 10
      if (valueOf(value) >= 2 && says(name) || loud || inObject) take(m, inObject && !says(name) ? object[1] + '.' + name : name, value)
    }
    for (const m of code.matchAll(DEFAULT)) {
      const name = [m[1], m[2]].find(function (one) { return one && says(one) })
      if (name && valueOf(m[3]) >= 2) take(m, name, m[3])
    }
    for (const [pattern, least, also] of WITHIN) {
      for (const m of code.matchAll(pattern)) {
        const value = m[m.length - 1]
        if (valueOf(value) >= least && (!also || also(m))) take(m, '', value)
      }
    }
    return Array.from(found.entries()).sort(function (a, b) { return a[0] - b[0] }).map(function (one) { return one[1] })
  }

  // skip says why a file is not looked at, or ''. One without code, such as a picture, needs no word.
  function skip(file) {
    if (NO_CODE.test(file)) return 'no code'
    if (NOT_OURS.test(file)) return 'made by a tool or by others'
    if (TEST.test(file)) return 'a test'
    return SOURCE.test(file) ? '' : 'a language that GoCoder does not read for limits'
  }
  const at = function (file, line, text, found) {
    text = text.trim()
    return { file: file, line: line, name: found.name, value: found.value, text: text.length > 200 ? text.slice(0, 200) + ' …' : text }
  }
  // look reads lines of files one by one, and keeps account of what it does not read.
  function look() {
    const notRead = new Map() // file -> why
    const long = new Map()
    return {
      line: function (file, text) {
        const why = skip(file)
        if (why) { if (why !== 'no code') notRead.set(file, why); return [] }
        if (text.length <= LONG) return inLine(text)
        long.set(file, (long.get(file) || 0) + 1)
        return []
      },
      not: function (file, why) { notRead.set(file, why) },
      notRead: function () {
        return Array.from(notRead).concat(Array.from(long, function (one) { return [one[0], one[1] + (one[1] === 1 ? ' line' : ' lines') + ' over ' + LONG + ' characters'] })).map(function (one) { return { file: one[0], why: one[1] } })
      },
    }
  }

  // of gives the limits of files, { name: text }, as { limits, notRead }.
  function of(files) {
    const all = [], reader = look()
    Object.keys(files).sort().forEach(function (file) {
      if (typeof files[file] !== 'string') { if (skip(file) !== 'no code') reader.not(file, 'its text could not be read'); return }
      files[file].split('\n').forEach(function (line, i) {
        reader.line(file, line).forEach(function (found) { all.push(at(file, i + 1, line, found)) })
      })
    })
    return { limits: all, notRead: reader.notRead() }
  }

  // inDiff gives the limits that a unified diff adds or changes, those that it takes away, and what it did not look at. was
  // is the value before. A limit is the same one by its name, or without a name by the code around it, so one that only
  // moved, or got another comment, is neither. Where that is not certain it counts as changed: rather one too many than one
  // hidden.
  function inDiff(diff) {
    const added = [], removed = [], reader = look()
    let file = '', before = '', line = 0, old = 0, now = 0 // old and now are how many lines of the hunk are still to come
    const add = function (list, text) {
      const shape = bare(text).replace(new RegExp(VALUE, 'g'), '0').replace(/\s+/g, '')
      reader.line(file, text).forEach(function (found, i) {
        list.push(Object.assign(at(file, line, text, found), { key: found.name || i + ' ' + shape, shape: shape }))
      })
    }
    diff.split('\n').forEach(function (text) {
      if (old <= 0 && now <= 0) {
        const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text)
        if (hunk) { old = Number(hunk[1] ?? 1); line = Number(hunk[2]); now = Number(hunk[3] ?? 1) }
        else if (text.startsWith('--- ')) before = text.slice(4).replace(/^a\//, '')
        else if (text.startsWith('+++ ')) { file = text.slice(4).replace(/^b\//, ''); if (file === '/dev/null') file = before }
        return
      }
      const sign = text[0]
      if (sign === '\\') return // No newline at end of file
      if (sign === '+') add(added, text.slice(1))
      else if (sign === '-') add(removed, text.slice(1))
      if (sign !== '+') old--
      if (sign !== '-') { now--; line++ }
    })
    const take = function (list, same) { const i = list.findIndex(same); return i < 0 ? null : list.splice(i, 1)[0] }
    const here = function (list, one) { return list.filter(function (other) { return other.key === one.key && other.file === one.file }).length }
    const lost = removed.slice() // all that was taken away, before any of it is matched
    // in its own file, with the same code around it
    let changed = added.filter(function (a) { return !take(removed, function (r) { return r.key === a.key && r.file === a.file && r.value === a.value && r.shape === a.shape }) })
    // in its own file, with other code around it, when nothing else there can be meant
    const one = changed.slice()
    changed = changed.filter(function (a) { return here(one, a) !== 1 || here(removed, a) !== 1 || !take(removed, function (r) { return r.key === a.key && r.file === a.file && r.value === a.value }) })
    // moved here from a file that has none of that name any more, when its own file took none away
    const came = changed.slice()
    changed = changed.filter(function (a) { return here(lost, a) > 0 || !take(removed, function (r) { return r.key === a.key && r.value === a.value && here(came, r) === 0 }) })
    ;[true, false].forEach(function (sameShape) {
      changed.forEach(function (a) {
        if (a.was !== undefined) return
        const was = take(removed, function (r) { return r.key === a.key && r.file === a.file && (!sameShape || r.shape === a.shape) })
        if (was) a.was = was.value
      })
    })
    const plain = function (one) { const copy = Object.assign({}, one); delete copy.key; delete copy.shape; return copy }
    return { changed: changed.map(plain), removed: removed.map(plain), notRead: reader.notRead() }
  }

  // said joins the limits that a round adds or changes with what the agent says of them: { limits, missing }. told is a
  // list of { name, reached, lost, seen, why }, or { name, not } for a number that is no limit. name is that of the limit,
  // or its place, such as web/main.ts:145, or a list of them. A name that more than one of the limits has counts for none:
  // then it takes the places. before is what was said in an earlier review of the round: it holds for as long as the value
  // is the same.
  const FIELDS_SAID = ['reached', 'lost', 'seen', 'why']
  const words = function (text) { return typeof text === 'string' ? text.trim() : '' }
  function said(changed, told, before) {
    const missing = []
    const times = function (list, of) { return list.filter(function (one) { return of(one) }).length }
    const found = changed.map(function (limit) {
      const place = limit.file + ':' + limit.line
      const twice = limit.name && times(changed, function (one) { return one.name === limit.name }) > 1
      const sameLine = times(changed, function (one) { return one.file + ':' + one.line === place }) > 1
      const mine = (Array.isArray(told) ? told : []).find(function (one) {
        const names = one && (Array.isArray(one.name) ? one.name : [one.name])
        return names && names.some(function (name) {
          return name === place + ' ' + (limit.name || limit.value) || name === place && !sameLine || limit.name && !twice && name === limit.name
        })
      })
      if (mine && words(mine.not)) return Object.assign({}, limit, { not: words(mine.not) })
      const lacks = FIELDS_SAID.filter(function (field) { return !mine || !words(mine[field]) })
      if (lacks.length === 0) return Object.assign({}, limit, Object.fromEntries(FIELDS_SAID.map(function (field) { return [field, words(mine[field])] })))
      const old = !mine && (before || []).filter(function (one) { return one.file === limit.file && one.name === limit.name && one.value === limit.value && (one.name && !twice || one.text === limit.text) })
      if (old && old.length === 1 && (old[0].not || old[0].why)) return Object.assign({}, old[0], limit)
      missing.push({ name: sameLine && (twice || !limit.name) ? place + ' ' + (limit.name || limit.value) : twice || !limit.name ? place : limit.name, value: limit.value, text: limit.text, lacks: lacks })
      return limit
    })
    return { limits: found, missing: missing }
  }

  // story says a limit in a line, for a person to read.
  function story(limit) {
    const start = (limit.name || limit.text) + ' = '.repeat(limit.name ? 1 : 0) + (limit.name ? limit.value : '') + (limit.was ? ', before ' + limit.was : '') + ' (' + limit.file + ':' + limit.line + ')'
    if (limit.not) return start + ': no limit, ' + limit.not
    return start + (limit.reached ? ': ' + limit.reached + ' Lost: ' + limit.lost + ' Seen: ' + limit.seen + ' Why: ' + limit.why : '')
  }
  // counted says what was not looked at in a program, by reason: { "a test": 12 }.
  function counted(notRead) {
    const all = {}
    notRead.forEach(function (one) { all[one.why] = (all[one.why] || 0) + 1 })
    return all
  }

  return { MOST: MOST, of: of, inDiff: inDiff, said: said, story: story, counted: counted, inLine: inLine }
})()
// rules: end
