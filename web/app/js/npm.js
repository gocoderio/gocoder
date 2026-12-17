// npm packages in the browser, for the types and the tests of TypeScript projects: see js/tscheck.js and
// js/tstest.js. A package comes from the npm registry when something looks inside it, in the version of
// package-lock.json, or else the one that npm would choose for package.json. It has to have the
// checksum that the lock file or the registry gives, and the browser keeps it for the next visit.
// Nothing of a package runs here: npm's install scripts are never run.
//
// The page and the worker of js/typecheck.worker.js both load this file.

const NPM_SITE = 'https://registry.npmjs.org/'
const NPM_KEPT = 'gocoder-npm' // the cache of packages
const NPM_MOST = 1500 // how many it keeps

// versionParts gives the parts of a version such as 1.2.3-beta.1, or of a part of one such as 1.x:
// { numbers, before }, where a number that is not given is null. It is null when text is something else.
function versionParts(text) {
  const m = /^[v=\s]*(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text)
  if (!m) return null
  const numbers = [m[1], m[2], m[3]].map(function (n) { return n === undefined || /[xX*]/.test(n) ? null : Number(n) })
  if (numbers[0] === null) numbers[1] = null
  if (numbers[1] === null) numbers[2] = null
  return { numbers: numbers, before: m[4] ? m[4].split('.') : [] }
}

function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) if (a.numbers[i] !== b.numbers[i]) return a.numbers[i] - b.numbers[i]
  if (a.before.length === 0 || b.before.length === 0) return b.before.length - a.before.length // 1.0.0-beta is before 1.0.0
  for (let i = 0; i < Math.max(a.before.length, b.before.length); i++) {
    const x = a.before[i], y = b.before[i]
    if (x === y) continue
    if (x === undefined) return -1
    if (y === undefined) return 1
    const numbers = [/^\d+$/.test(x), /^\d+$/.test(y)]
    if (numbers[0] && numbers[1]) return Number(x) - Number(y)
    if (numbers[0] !== numbers[1]) return numbers[0] ? -1 : 1
    return x < y ? -1 : 1
  }
  return 0
}

// rangeLimits gives the limits that one part of a range means, such as ^1.2 : each [operator, version].
function rangeLimits(operator, version) {
  const [major, minor, patch] = version.numbers
  const at = function (a, b, c) { return { numbers: [a, b || 0, c || 0], before: [] } }
  const from = { numbers: [major || 0, minor || 0, patch || 0], before: version.before }
  if (major === null) return operator === '<' || operator === '>' ? [['<', at(0)]] : []
  const next = minor === null ? at(major + 1) : at(major, minor + 1) // the first one that version, such as 1.2, does not mean
  if (operator === '^') {
    const end = major > 0 || minor === null ? at(major + 1) : minor > 0 || patch === null ? at(0, minor + 1) : at(0, 0, patch + 1)
    return [['>=', from], ['<', end]]
  }
  if (operator === '~') return [['>=', from], ['<', next]]
  if (patch !== null) return [[operator || '=', from]]
  if (operator === '>') return [['>=', next]]
  if (operator === '<=') return [['<', next]]
  if (operator === '>=' || operator === '<') return [[operator, from]]
  return [['>=', from], ['<', next]]
}

// versionFits tells whether version is in range, as npm does it: "^1.2.0 || >=3 <5", "1.x", "1.2 - 1.4".
function versionFits(version, range) {
  const v = versionParts(version)
  if (!v) return false
  return range.split('||').some(function (part) {
    const text = part.trim().replace(/^(\S+)\s+-\s+(\S+)$/, '>=$1 <=$2').replace(/([<>=~^])\s+/g, '$1')
    const limits = []
    for (const word of text.split(/\s+/).filter(Boolean)) {
      const m = /^(>=|<=|>|<|=|\^|~>?)?(.*)$/.exec(word)
      const parts = versionParts(m[2])
      if (!parts) return false
      limits.push.apply(limits, rangeLimits(m[1] === '~>' ? '~' : m[1] === '=' ? '' : m[1] || '', parts))
    }
    // 2.0.0-beta is only in a range that names a 2.0.0 of that kind.
    if (v.before.length > 0 && !limits.some(function (l) { return l[1].before.length > 0 && l[1].numbers.join() === v.numbers.join() })) return false
    return limits.every(function (l) {
      const c = compareVersions(v, l[1])
      return l[0] === '>=' ? c >= 0 : l[0] === '<=' ? c <= 0 : l[0] === '>' ? c > 0 : l[0] === '<' ? c < 0 : c === 0
    })
  })
}

// untar gives the files of an npm package, by their names in it. keep(name) says which ones: true, or
// 'name' for a file whose name is enough, which is then empty.
function untar(tar, keep) {
  const decoder = new TextDecoder()
  const files = new Map()
  const text = function (at, length) { return decoder.decode(tar.subarray(at, at + length)).replace(/\0[^]*$/, '') }
  let long = ''
  for (let at = 0; at + 512 <= tar.length && tar[at] !== 0;) {
    const size = parseInt(text(at + 124, 12).trim() || '0', 8)
    const type = String.fromCharCode(tar[at + 156])
    const data = tar.subarray(at + 512, at + 512 + size)
    if (type === 'L') {
      long = decoder.decode(data).replace(/\0[^]*$/, '')
    } else if (type === 'x') {
      long = (/(?:^|\n)\d+ path=([^\n]*)\n/.exec(decoder.decode(data)) || [])[1] || ''
    } else {
      const folder = text(at + 345, 155)
      const name = (long || (folder ? folder + '/' : '') + text(at, 100)).replace(/^[^/]+\//, '')
      long = ''
      const wanted = (type === '0' || type === '\0') && (name === 'package.json' || !keep || keep(name))
      if (wanted) files.set(name, wanted === 'name' ? new Uint8Array(0) : data.slice())
    }
    at += 512 + Math.ceil(size / 512) * 512
  }
  return files
}

// npmFile gets the file of a package from the registry, or from what the browser keeps, and checks it.
async function npmFile(name, version, integrity) {
  const address = NPM_SITE + name + '/-/' + name.split('/').pop() + '-' + version + '.tgz'
  const m = /(sha512|sha1)-(\S+)/.exec(/sha512-\S+/.exec(integrity || '') || integrity || '')
  if (!m) throw new Error('there is no checksum for ' + name + '@' + version)
  const right = async function (data) {
    const sum = new Uint8Array(await crypto.subtle.digest(m[1] === 'sha1' ? 'SHA-1' : 'SHA-512', data))
    return btoa(String.fromCharCode.apply(null, sum)) === m[2]
  }
  const cache = await caches.open(NPM_KEPT).catch(function () { return null }) // none in a private window of some browsers
  const kept = cache && await cache.match(address)
  if (kept) {
    const data = await kept.arrayBuffer()
    if (await right(data)) return data
  }
  const response = await fetch(address)
  if (!response.ok) throw new Error('the npm registry has no ' + name + '@' + version + ' (HTTP ' + response.status + ')')
  const data = await response.arrayBuffer()
  if (!await right(data)) throw new Error(name + '@' + version + ' from the npm registry does not have the checksum it should have')
  if (cache) {
    try {
      await cache.put(address, new Response(data))
      const all = await cache.keys() // the oldest first
      await Promise.all(all.slice(0, Math.max(0, all.length - NPM_MOST)).map(function (request) { return cache.delete(request) }))
    } catch (err) {} // no room: it is got again the next time
  }
  return data
}

// npmChoice gives the version of a package that npm would take for range: { version, integrity }.
async function npmChoice(name, range) {
  const get = async function (path, type) {
    const response = await fetch(NPM_SITE + name.replace('/', '%2f') + path, type ? { headers: { Accept: type } } : {})
    if (!response.ok) throw new Error(response.status === 404 ? 'the npm registry has no package "' + name + '"' : 'the npm registry answered HTTP ' + response.status + ' for ' + name)
    return response.json()
  }
  const of = function (found) { return { version: found.version, integrity: found.dist.integrity || 'sha1-' + btoa(found.dist.shasum.replace(/../g, function (x) { return String.fromCharCode(parseInt(x, 16)) })) } }
  const latest = await get('/latest')
  if (range === '' || range === 'latest' || versionFits(latest.version, range)) return of(latest)
  const all = await get('', 'application/vnd.npm.install-v1+json') // every version: much more to get
  if (Object.prototype.hasOwnProperty.call(all['dist-tags'], range)) return of(all.versions[all['dist-tags'][range]])
  const best = Object.keys(all.versions).filter(function (v) { return versionFits(v, range) })
    .sort(function (a, b) { return compareVersions(versionParts(b), versionParts(a)) })[0]
  if (best === undefined) throw new Error('the npm registry has no ' + name + '@' + range)
  return of(all.versions[best])
}

// npmStore is the node_modules of a project. files are the texts of its package.json and
// package-lock.json, if it has them. keep(name) says which files of the packages are wanted. A folder
// in it is written as in the lock file: node_modules/a/node_modules/b.
function npmStore(files, keep) {
  const places = new Map() // the folder -> { name, range, version, integrity, problem, failed, files, json, loading }
  const stats = { packages: 0, bytes: 0 }
  let locked = false
  const parse = function (name) {
    if (files[name] === undefined) return {}
    try { return JSON.parse(files[name]) } catch (err) { throw new ApiError('compile', name + ': ' + err.message) }
  }
  const project = parse('package.json')
  const lock = parse('package-lock.json').packages

  // place notes a package that package.json, or another package, asks for. spec is a range, or what
  // npm takes in its place, such as file:../a or a/b for GitHub.
  function place(dir, name, spec) {
    const alias = /^npm:((?:@[^/]+\/)?[^@]+)(?:@(.*))?$/.exec(spec)
    const at = { name: alias ? alias[1] : name, range: alias ? alias[2] || '' : spec.trim() }
    if (/[:/]/.test(at.range)) at.problem = '"' + name + '" is "' + spec + '" in package.json, and only packages of the npm registry can be used here'
    places.set(dir, at)
    return at
  }

  if (lock) {
    locked = true
    for (const dir in lock) {
      const is = lock[dir]
      if (!dir.startsWith('node_modules/') && !dir.includes('/node_modules/')) continue
      const name = is.name || dir.slice(dir.lastIndexOf('node_modules/') + 13)
      places.set(dir, is.version && is.integrity && /\/-\/[^/]+\.tgz$/.test(is.resolved || '')
        ? { name: name, version: is.version, integrity: is.integrity }
        : { name: name, problem: '"' + name + '" does not come from the npm registry in package-lock.json' })
    }
  } else {
    const wanted = Object.assign({}, project.optionalDependencies, project.devDependencies, project.dependencies)
    for (const name in wanted) place('node_modules/' + name, name, String(wanted[name]))
  }

  async function choose(at) {
    if (at.problem) throw new Error(at.problem)
    if (!at.version) {
      if (!at.choosing) {
        at.choosing = npmChoice(at.name, at.range)
        at.choosing.catch(function () { at.failed = true })
      }
      Object.assign(at, await at.choosing)
    }
    return at.version
  }

  // above gives the folder of the package name as code in the folder dir finds it: the nearest one.
  function above(dir, name) {
    for (;; dir = dir.slice(0, Math.max(0, dir.lastIndexOf('/node_modules/')))) {
      const at = (dir ? dir + '/' : '') + 'node_modules/' + name
      if (places.has(at)) return at
      if (dir === '') return null
    }
  }

  // placeFor puts what the package in the folder dir needs where npm does: at the top, or inside dir
  // when the top has another version.
  async function placeFor(dir, json) {
    const optional = json.peerDependenciesMeta || {}
    const needs = Object.assign({}, json.peerDependencies, json.dependencies)
    for (const name in needs) {
      if (!(json.dependencies || {})[name] && optional[name] && optional[name].optional) continue
      const found = above(dir, name)
      if (found === null) { place('node_modules/' + name, name, needs[name]); continue }
      const at = places.get(found)
      if (at.problem || at.range === needs[name]) continue
      let version = ''
      try { version = await choose(at) } catch (err) { places.get(dir).failed = true; continue } // see again
      if (!versionFits(version, needs[name].replace(/^npm:(@?[^@]+)@/, '')) && !(json.peerDependencies || {})[name] && found !== dir + '/node_modules/' + name) {
        place(dir + '/node_modules/' + name, name, needs[name])
      }
    }
  }

  // load resolves to the package in a folder, with its files.
  function load(dir) {
    const at = places.get(dir)
    if (!at.loading) {
      at.loading = (async function () {
        const version = await choose(at)
        const packed = await npmFile(at.name, version, at.integrity)
        const tar = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
        at.files = untar(new Uint8Array(tar), keep)
        at.json = JSON.parse(new TextDecoder().decode(at.files.get('package.json')))
        stats.packages++
        stats.bytes += packed.byteLength
        if (!locked) await placeFor(dir, at.json)
        return at
      })()
      at.loading.catch(function (err) {
        if (at.problem) return // it cannot be had here at all
        at.problem = err.message
        at.failed = true
      })
    }
    return at.loading
  }

  // again lets the packages that could not be had, such as while the network was down, be asked for once
  // more, and tells whether there were any. A run asks for each only once, so the next run starts with this.
  function again() {
    let any = false
    places.forEach(function (at) {
      if (!at.failed) return
      any = true
      delete at.problem
      delete at.failed
      delete at.loading
      delete at.choosing
    })
    return any
  }

  // split gives the package and the rest of a path such as @a/b/c: ['@a/b', '/c'].
  const split = function (path) { return /^((?:@[^/]+\/)?[^/]+)(.*)$/.exec(path).slice(1) }

  return { places: places, stats: stats, project: project, load: load, again: again, above: above, split: split, resolve: function (path, from, kind, where) { return npmResolve({ places: places, load: load, above: above, split: split }, path, from, kind, where) } }
}

// npmResolve finds the file that an import of path means: in a package, from = { dir, path }, or in the
// project, when from is null. where is browser, for a page, or worker, for code without one. It resolves
// to { dir, path, json }, to { empty: true } for what a package leaves out in a browser, or to null.
async function npmResolve(store, path, from, kind, where) {
  const on = new Set([where, 'module', 'development', 'default', kind.startsWith('require') ? 'require' : 'import'])
  const ends = ['', '.mjs', '.js', '.cjs', '.json', '/index.mjs', '/index.js', '/index.cjs']
  const clean = function (p) { return joinPath('', p) || '' }
  const file = function (files, p) {
    const end = ends.find(function (end) { return files.has(clean(p) + end) })
    return end === undefined ? null : clean(p) + end
  }
  const condition = function (value) {
    if (typeof value === 'string' || value === null || value === undefined) return value
    if (Array.isArray(value)) return value.map(condition).find(Boolean)
    for (const key in value) {
      const got = on.has(key) ? condition(value[key]) : undefined
      if (got !== undefined) return got
    }
  }
  const exported = function (map, sub) {
    const first = typeof map === 'object' && map && !Array.isArray(map) ? Object.keys(map)[0] || '' : ''
    if (!/^[.#]/.test(first)) map = { '.': map }
    if (Object.prototype.hasOwnProperty.call(map, sub)) return condition(map[sub])
    const found = Object.keys(map).filter(function (key) {
      const [start, end] = key.split('*')
      return end !== undefined && sub.startsWith(start) && sub.endsWith(end) && sub.length >= key.length
    }).sort(function (a, b) { return b.indexOf('*') - a.indexOf('*') })[0]
    if (!found) return undefined
    const star = sub.slice(found.indexOf('*'), sub.length - (found.length - found.indexOf('*') - 1))
    const to = condition(map[found])
    return to && to.replaceAll('*', star)
  }
  const local = async function (dir, p) {
    const at = await store.load(dir)
    const found = file(at.files, p)
    if (found === null) return null
    if (at.json.browser && typeof at.json.browser === 'object') {
      const other = at.json.browser['./' + found]
      if (other === false) return { empty: true }
      if (other) return { dir: dir, path: file(at.files, other), json: at.json }
    }
    return { dir: dir, path: found, json: at.json }
  }
  if (from && /^\.\.?(\/|$)/.test(path)) return local(from.dir, getPath(from.path) + '/' + path)
  if (from) {
    const json = (await store.load(from.dir)).json
    if (json.browser && typeof json.browser === 'object' && path in json.browser) {
      if (json.browser[path] === false) return { empty: true }
      path = json.browser[path]
      if (path.startsWith('.')) return local(from.dir, path)
    }
    if (path.startsWith('#')) {
      path = exported(json.imports || {}, path)
      if (!path) return null
      if (path.startsWith('.')) return local(from.dir, path)
    }
  }
  const [name, rest] = store.split(path)
  const dir = store.above(from ? from.dir : '', name)
  if (dir === null) return null
  const at = await store.load(dir)
  if (at.json.exports !== undefined) {
    const to = exported(at.json.exports, '.' + rest)
    return to ? local(dir, to) : null
  }
  if (rest === '') return local(dir, typeof at.json.browser === 'string' ? at.json.browser : at.json.module || at.json.main || 'index.js')
  const inner = at.files.get(clean(rest) + '/package.json') // a folder with one of its own
  if (inner) {
    const json = JSON.parse(new TextDecoder().decode(inner))
    return local(dir, rest + '/' + (json.module || json.main || 'index.js'))
  }
  return local(dir, rest)
}
