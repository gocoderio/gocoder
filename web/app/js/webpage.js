// Web pages in TypeScript. A folder with an index.html, and scripts in TypeScript, React (TSX) or
// JavaScript, is a page: Run builds it and shows it beside the editor, and so does
// gocoder.web.show({ project }) for scripts and agents. esbuild, which is written in Go and compiled to
// WebAssembly, makes one script of its files, here in the browser: see scripts/esbuild.sh. npm packages
// are not installed: the page gets them from esm.sh, in the versions of package.json.
//
// The page is in a frame with an origin of its own, so it cannot reach GoCoder, its files, or what
// GoCoder's site keeps in the browser. esbuild only leaves the types out. js/tscheck.js checks them,
// after the page shows.

const PACKAGE_SITE = 'https://esm.sh/'
// What an import of a file gives, by the end of its name. Pictures and fonts are put in the page.
const WEB_LOADERS = { ts: 'ts', tsx: 'tsx', js: 'jsx', jsx: 'jsx', mjs: 'js', css: 'css', json: 'json', txt: 'text', md: 'text',
  svg: 'dataurl', png: 'dataurl', jpg: 'dataurl', jpeg: 'dataurl', gif: 'dataurl', webp: 'dataurl', ico: 'dataurl', woff: 'dataurl', woff2: 'dataurl', mp3: 'dataurl' }
const WEB_SOURCE = /\.(tsx?|jsx?|mjs|css|html)$/ // files in the editor for which Run shows the page

let esbuildReady = null

// loadEsbuild resolves to esbuild, which the page gets only when somebody uses it.
function loadEsbuild() {
  if (!esbuildReady) {
    esbuildReady = (async function () {
      await new Promise(function (resolve, reject) {
        const script = document.createElement('script')
        script.src = '/esbuild/browser.min.js'
        script.onload = resolve
        script.onerror = function () { reject(new ApiError('internal', 'could not load esbuild, which compiles TypeScript')) }
        document.head.appendChild(script)
      })
      const response = await fetch('/esbuild/esbuild.wasm.gz')
      if (!response.ok) throw new ApiError('internal', 'could not load esbuild: HTTP ' + response.status)
      const bytes = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
      await esbuild.initialize({ wasmModule: await WebAssembly.compile(bytes) })
      return esbuild
    })()
    esbuildReady.catch(function () { esbuildReady = null }) // the next call tries again
  }
  return esbuildReady
}

// joinPath gives the path of to, as written in a file of the folder dir, or null when it is outside
// the project.
function joinPath(dir, to) {
  const parts = to.startsWith('/') || dir === '' ? [] : dir.split('/')
  for (const part of to.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) return null
  }
  return parts.join('/')
}

// findModule gives the file that an import of path means: with or without its extension, or a folder's index.
function findModule(files, path) {
  if (path === null) return null
  const has = function (name) { return Object.prototype.hasOwnProperty.call(files, name) }
  const ends = ['', '.tsx', '.ts', '.jsx', '.js', '.mjs', '.json', '/index.tsx', '/index.ts', '/index.jsx', '/index.js']
  const end = ends.find(function (end) { return has(path + end) })
  if (end !== undefined) return path + end
  // TypeScript's way to import x.ts is also x.js.
  const other = /\.jsx?$/.test(path) ? [path.replace(/\.js(x?)$/, '.ts$1'), path.replace(/\.js$/, '.tsx')].find(has) : undefined
  return other === undefined ? null : other
}

// looseJson parses JSON with comments and commas at the ends, as in tsconfig.json.
function looseJson(text) {
  const plain = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, function (all, string) { return string || '' })
  return JSON.parse(plain.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, function (all, string) { return string || '' }))
}

// aliasesOf gives the short names for folders, such as @/ for src/, of a project's tsconfig files.
function aliasesOf(files) {
  for (const name of ['tsconfig.json', 'tsconfig.app.json']) {
    if (files[name] === undefined) continue
    let options
    try { options = looseJson(files[name]).compilerOptions } catch (err) { throw new ApiError('compile', name + ': ' + err.message) }
    if (!options || !options.paths) continue
    return Object.entries(options.paths).filter(function (entry) { return entry[0].endsWith('/*') }).map(function (entry) {
      return { start: entry[0].slice(0, -1), folder: joinPath(joinPath('', options.baseUrl || '.'), entry[1][0].slice(0, -1)) }
    })
  }
  return []
}

// packageOf gives the package that package.json means by name, { name, version }, or null. With npm: it is
// another one than its name says: "foo": "npm:bar@^1.2.0" is bar.
function packageOf(name, versions) {
  if (!Object.prototype.hasOwnProperty.call(versions, name)) return null
  const alias = /^npm:((?:@[^/]+\/)?[^@/]+)(?:@(.*))?$/.exec(versions[name])
  return alias ? { name: alias[1], version: alias[2] || 'latest' } : { name: name, version: versions[name] }
}

// packageAddress gives where the page gets an npm package, such as react-dom/client, in the version of
// package.json. All packages must use the same React, or its hooks fail, so each is asked to use the project's.
// bundled are the names of packages that esm.sh gives bundled, as they need require otherwise: see showFolder.
// pins, from lockedVersionsOf, are the versions that npm installed of the package's own dependencies.
function packageAddress(path, versions, bundled, pins) {
  const m = /^((?:@[^/]+\/)?[^/]+)(\/.*)?$/.exec(path)
  const is = m && packageOf(m[1], versions)
  if (!is) return null
  const start = PACKAGE_SITE + is.name + '@' + encodeURIComponent(is.version) + (m[2] || '')
  const own = pins && pins[m[1]] ? pins[m[1]] : {}
  const pinned = Object.keys(own).map(function (name) { return name + '@' + encodeURIComponent(own[name]) })
  if (bundled && bundled.has(is.name)) return start + '?bundle'
  const shared = ['react', 'react-dom'].filter(function (name) { return name !== m[1] && m[1] !== 'react' && versions[name] })
  // React and React DOM stay last, so a package with no pins keeps the address it had.
  const reacts = shared.map(function (name) { return Object.assign({ as: name }, packageOf(name, versions)) })
  const deps = pinned.sort().concat(reacts.map(function (p) { return p.name + '@' + encodeURIComponent(p.version) }))
  const others = reacts.filter(function (p) { return p.as !== p.name }).map(function (p) { return p.as + ':' + p.name }) // such as Preact for React
  return start + (others.length > 0 ? '?alias=' + others.join(',') + '&deps=' + deps.join(',') : deps.length > 0 ? '?deps=' + deps.join(',') : '')
}

// browserEntry gives the file for browsers of the entry of a package, such as "browser.js", as Vite
// takes it: the browser condition of the exports of its package.json, or else its browser field. null
// when it has none, or package.json cannot be had. esm.sh would give the file for Node, which can need
// require. The package.json of each version is asked once, and again after the network failed.
const packageManifests = new Map() // address of package.json -> promise of it, or null
function packageManifest(name, version) {
  const address = PACKAGE_SITE + name + '@' + encodeURIComponent(version) + '/package.json'
  if (!packageManifests.has(address)) {
    const again = function () { packageManifests.delete(address); return null }
    packageManifests.set(address, fetch(address).then(function (r) { return r.ok ? r.json() : r.status >= 500 || r.status === 429 ? again() : null }).catch(again))
  }
  return packageManifests.get(address)
}

// oldStyle tells whether a package is written only for require (CommonJS), such as pdfjs-dist 3: its
// package.json has no exports, module or type module. esm.sh gives such a package as one default, so
// that import * as pdfjs, or import { getDocument }, finds nothing, where Vite gives its names.
async function oldStyle(name, version) {
  const manifest = await packageManifest(name, version)
  return Boolean(manifest) && !manifest.exports && !manifest.module && manifest.type !== 'module'
}

async function browserEntry(name, version) {
  const manifest = await packageManifest(name, version)
  if (!manifest) return null
  const pick = function (value) {
    if (typeof value === 'string') return value
    if (value && typeof value === 'object' && !Array.isArray(value)) return pick(value.import) || pick(value.default) || null
    return null
  }
  let file = null
  const exports = manifest.exports
  if (exports && typeof exports === 'object' && !Array.isArray(exports)) {
    const dot = Object.keys(exports).some(function (key) { return key.startsWith('.') }) ? exports['.'] : exports
    if (dot && typeof dot === 'object' && !Array.isArray(dot) && dot.browser !== undefined) file = pick(dot.browser)
  } else if (typeof manifest.browser === 'string') {
    file = manifest.browser
  }
  return file ? file.replace(/^\.\//, '') : null
}

// envLines gives the lines NAME=value of a settings file, as the tools that read it do. A value in quotes
// can go over several lines, and in double quotes \n is a new line. Without quotes a comment ends the
// value: at any #, as Vite and wrangler read .env and .dev.vars, or with spaced only at a # after a space,
// as Supabase reads the secrets of its functions.
function envLines(text, spaced) {
  const lines = {}
  const line = /^[ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)[ \t]*=(?:[ \t]*('(?:\\'|[^'])*'|"(?:\\"|[^"])*"|`(?:\\`|[^`])*`)(?=[ \t]*(?:#.*)?$)|(.*)$)/gm
  for (const m of String(text || '').replace(/\r\n?/g, '\n').matchAll(line)) {
    if (m[2] === undefined) lines[m[1]] = m[3].replace(spaced ? /[ \t]#.*$/ : /#.*$/, '').trim()
    else lines[m[1]] = m[2][0] === '"' ? m[2].slice(1, -1).replace(/\\n/g, '\n').replace(/\\r/g, '\r') : m[2].slice(1, -1)
  }
  return lines
}

// envOf gives the settings for import.meta.env in the files .env and .env.local: those that start with
// VITE_, as with Vite, since whoever opens the page can read them.
function envOf(files) {
  const all = Object.assign(envLines(files['.env']), envLines(files['.env.local']))
  return Object.fromEntries(Object.entries(all).filter(function (line) { return /^VITE_\w/.test(line[0]) }))
}

// A site's own functions, as Cloudflare Pages has them in the folder functions: a page here has no site
// to ask, so GoCoder builds them with the page, and they answer the page's requests to its own site in
// the page itself, with the code as it is in the project. Nothing leaves the page for them, and they
// run where the page runs, without a key of GoCoder's.
//
// siteRoutesOf gives the functions, the exact addresses first: functions/api/hello.ts is /api/hello, an
// index file its folder, [id] one part of the path and [[path]] the rest of it. Files and folders that
// start with _ are helpers, as for Pages, and tests are left out: siteMiddlewareOf has functions/_middleware.ts.
function siteRoutesOf(files) {
  const routes = []
  Object.keys(files).forEach(function (name) {
    const m = /^functions\/(.+)\.(?:ts|tsx|js|jsx|mjs)$/.exec(name)
    if (!m || /\.(?:test|spec|d)$/.test(m[1])) return
    const parts = m[1].split('/')
    if (parts.some(function (part) { return part.startsWith('_') })) return
    if (parts[parts.length - 1] === 'index') parts.pop()
    let rank = 0
    const shown = parts.map(function (part) {
      if (/^\[\[\w+\]\]$/.test(part)) { rank = 2; return '*' }
      if (/^\[\w+\]$/.test(part)) { rank = Math.max(rank, 1); return ':' + part.slice(1, -1) }
      return part
    })
    routes.push({ file: name, path: '/' + shown.join('/'), parts: parts, rank: rank })
  })
  return routes.sort(function (a, b) { return a.rank - b.rank || b.parts.length - a.parts.length || (a.path < b.path ? -1 : 1) })
}

// siteMiddlewareOf gives the files _middleware of the functions, which run before those of their folder and of
// the folders in it, the outermost first.
function siteMiddlewareOf(files) {
  return Object.keys(files).map(function (name) {
    const m = /^functions\/((?:.+\/)?)_middleware\.(?:ts|tsx|js|jsx|mjs)$/.exec(name)
    return m && { file: name, path: '/' + m[1].replace(/\/$/, ''), parts: m[1].split('/').filter(Boolean) }
  }).filter(Boolean).sort(function (a, b) { return a.parts.length - b.parts.length })
}

// siteEnvOf is the env of the functions: the lines of .dev.vars, as for wrangler, and what the page
// itself has from .env, by its name without VITE_ (VITE_SUPABASE_URL is also SUPABASE_URL). Nothing
// else of .env: what is not VITE_ there is not for a page. The values are in the page, as the
// functions run there, so .dev.vars is for values of a test site, not for keys that must stay secret.
function siteEnvOf(files) {
  const env = {}
  const page = envOf(files)
  Object.keys(page).forEach(function (name) { env[name.slice('VITE_'.length)] = page[name] })
  return Object.assign(env, envLines(files['.dev.vars']))
}

// inSite runs in the page, with the functions as modules: it gives inPage's fetch gocoderSite, which
// answers a request to the page's own site with the function for its path. It gives null when there is none, or
// a promise of null when only middleware ran, which did not answer itself.
function inSite(routes, middleware, env) {
  const tell = function (err) { console.error(String(err && err.stack || err)) }
  // match gives the parameters of a path that parts fits, or null. With inside, parts is a folder above it.
  const match = function (parts, segments, inside) {
    const params = {}
    let at = 0
    for (const part of parts) {
      if (/^\[\[\w+\]\]$/.test(part)) { params[part.slice(2, -2)] = segments.slice(at); at = segments.length; continue }
      if (at >= segments.length) return null
      if (/^\[\w+\]$/.test(part)) params[part.slice(1, -1)] = segments[at]
      else if (part !== segments[at]) return null
      at++
    }
    return inside || at === segments.length ? params : null
  }
  // handlersOf gives the functions of a module for a method: one, or a list that runs in order.
  const handlersOf = function (module, method) {
    const found = module['onRequest' + method[0] + method.slice(1).toLowerCase()] || module.onRequest
    return [].concat(found || []).filter(function (f) { return typeof f === 'function' })
  }
  window.gocoderSite = function (request) {
    const segments = new URL(request.url).pathname.split('/').filter(Boolean).map(function (s) { try { return decodeURIComponent(s) } catch (err) { return s } })
    const method = request.method.toUpperCase()
    const steps = []
    const add = function (from, params) { handlersOf(from.module, method).forEach(function (run) { steps.push({ run: run, from: from, params: params }) }) }
    middleware.forEach(function (one) { const params = match(one.parts, segments, true); if (params) add(one, params) })
    const route = routes.find(function (one) { return match(one.parts, segments) })
    const before = steps.length
    if (route) add(route, match(route.parts, segments))
    if (!route && before === 0) return null
    const nothing = route && steps.length === before ? new Response('Method Not Allowed', { status: 405 }) : new Response('Not Found', { status: 404 })
    let data = {} // one for all of them: middleware puts there what the function needs, such as who signed in
    const own = Object.assign({}, env)
    let failed = '' // the file that threw first
    const step = async function (i, request) {
      if (i === steps.length) return nothing
      const one = steps[i]
      const context = {
        request: request, env: own, params: one.params, functionPath: one.from.path,
        get data() { return data }, set data(value) { data = value },
        // What a function does after it has returned, such as the rest of a slow answer.
        waitUntil: function (promise) { Promise.resolve(promise).catch(function (err) { tell(one.from.file + ' failed after its answer: ' + (err && err.stack || err)) }) },
        passThroughOnException: function () {},
        next: function (input, init) { return step(i + 1, input === undefined ? request : new Request(typeof input === 'string' ? new URL(input, request.url).href : input, init)) },
      }
      try { return await one.run(context) } catch (err) { failed = failed || one.from.file; throw err }
    }
    return step(0, request).then(function (response) { return !route && response === nothing ? null : response }, function (err) {
      tell(failed + ' threw: ' + (err && err.stack || err))
      return new Response(String(err && err.message || err), { status: 500 })
    })
  }
}

// A project's Supabase functions, the Deno ones in supabase/functions: GoCoder can run them here too, so
// that a change to one shows without a deploy. They need secrets, such as the key that passes the
// rules of the database, so they run only when the person gives those, in supabase/functions/.env (as
// for supabase functions serve), and not in the page: in a sealed frame of their own beside it, which
// the page and its scripts cannot look into. The page's requests to <the Supabase project>/functions/v1/
// <name> go there, when the project has that function, and so do those of the site's functions and of
// the functions themselves. Everything else still goes to Supabase. See inBackend and serveEdge.
//
// edgeFunctionsOf gives their names: the folders with an index file, not those that start with _.
function edgeFunctionsOf(files) {
  const names = new Set()
  Object.keys(files).forEach(function (name) {
    const m = /^supabase\/functions\/([^/_.][^/]*)\/index\.(?:ts|tsx|js|mjs)$/.exec(name)
    if (m) names.add(m[1])
  })
  return Array.from(names).sort()
}

// edgeChosenOf gives those of them that run here: the ones that the person names in the line
// GOCODER_FUNCTIONS of supabase/functions/.env, with commas or spaces between them, or * for all. None
// without the line: with all of them here, one whose key was not in the file, or whose key Supabase
// refuses from a browser, broke a page that worked with the deployed ones (Doug 2026-12-14).
// Without the line, the project's Secrets from Supabase setting names them (see js/supasecrets.js).
function edgeChosenOf(files, remote) {
  const line = /^[ \t]*GOCODER_FUNCTIONS[ \t]*=[ \t]*(.*?)[ \t]*$/m.exec(files['supabase/functions/.env'] || '')
  const asked = line ? line[1].replace(/^(["'])(.*)\1$/, '$2').split(/[\s,]+/).filter(Boolean)
    : remote && remote.functions ? String(remote.functions).split(/[\s,]+/).filter(Boolean) : []
  const all = edgeFunctionsOf(files)
  return asked.indexOf('*') !== -1 ? all : all.filter(function (name) { return asked.indexOf(name) !== -1 })
}

// edgeHereOf says which of the chosen functions run here: those whose own code, the files of their
// folder, reads nothing with Deno.env.get that the env does not have. The others stay at Supabase,
// which has their keys: here they would fail, and break a page that works with the deployed ones.
// What shared code reads does not count, as only some of its paths need it; and a name that the file
// gives with no value counts as given, which is how the person says that a function may run without it.
function edgeHereOf(files, env, chosen) {
  const here = []
  const away = []
  chosen.forEach(function (name) {
    const reads = new Set()
    Object.keys(files).forEach(function (file) {
      if (!file.startsWith('supabase/functions/' + name + '/') || /\.(?:test|spec)\.\w+$/.test(file) || typeof files[file] !== 'string') return
      for (const m of files[file].matchAll(/Deno\.env\.get\(\s*["'`]([A-Za-z_]\w*)["'`]\s*\)/g)) reads.add(m[1])
    })
    const missing = Array.from(reads).filter(function (key) { return !(key in env) }).sort()
    if (missing.length > 0) away.push({ name: name, missing: missing })
    else here.push(name)
  })
  return { here: here, away: away }
}

// edgeNoteOf says it to the person: how many run here, and what the others lack, the most wanted first.
function edgeNoteOf(here, away) {
  if (away.length === 0) return ''
  const counts = {}
  away.forEach(function (a) { a.missing.forEach(function (key) { counts[key] = (counts[key] || 0) + 1 }) })
  const keys = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || (a < b ? -1 : 1) })
  return here.length + ' of the project\'s Supabase functions ' + (here.length === 1 ? 'runs' : 'run') + ' here. ' + away.length + (away.length === 1 ? ' stays' : ' stay') +
    ' at Supabase, as ' + (away.length === 1 ? 'its' : 'their') + ' own code reads what supabase/functions/.env does not have: ' +
    keys.slice(0, 12).map(function (key) { return key + ' (' + counts[key] + ')' }).join(', ') + (keys.length > 12 ? ', and ' + (keys.length - 12) + ' more' : '') +
    '. A name with no value there, such as ' + keys[0] + '=, lets a function that reads it run here without it.'
}

// edgeEnvOf is what Deno.env gives them: the address and the public key of the Supabase project as the
// page has them, the secrets of that project when its Secrets from Supabase setting gave them (remote, see
// js/supasecrets.js), and the lines of supabase/functions/.env. A line with a value wins over Supabase's;
// an empty line does not wipe Supabase's value, and for a name Supabase lacks it still counts as given.
// null when the functions are not to run here: with neither the file nor Supabase's secrets, or without
// the address, which says which requests are theirs.
function edgeEnvOf(files, remote) {
  const text = files['supabase/functions/.env']
  const remoteEnv = remote && remote.env && typeof remote.env === 'object' ? remote.env : null
  const page = siteEnvOf(Object.assign({}, files, { '.dev.vars': '' }))
  if ((text === undefined && !remoteEnv) || !page.SUPABASE_URL) return null
  const env = { SUPABASE_URL: page.SUPABASE_URL.replace(/\/+$/, '') }
  if (page.SUPABASE_ANON_KEY) env.SUPABASE_ANON_KEY = page.SUPABASE_ANON_KEY
  if (remoteEnv) {
    Object.keys(remoteEnv).forEach(function (name) {
      if (name !== 'GOCODER_FUNCTIONS' && typeof remoteEnv[name] === 'string') env[name] = remoteEnv[name]
    })
    // The page's own address and public key stay theirs, as without the setting; a line of the file may still change them.
    env.SUPABASE_URL = page.SUPABASE_URL.replace(/\/+$/, '')
    if (page.SUPABASE_ANON_KEY) env.SUPABASE_ANON_KEY = page.SUPABASE_ANON_KEY
  }
  const lines = envLines(text, true)
  // A value that is $NAME or ${NAME}, and nothing else, is the value of that line of the file: for a
  // person who keeps the keys of a test and a production project under names of their own, and points
  // the name that the functions ask for at one of them. A pointer at no line, or at another pointer,
  // gives no value, so that the function says that its key is missing.
  const pointer = /^\$\{?([A-Za-z_]\w*)\}?$/
  Object.keys(lines).forEach(function (name) {
    if (name === 'GOCODER_FUNCTIONS') return // for GoCoder: see edgeChosenOf
    const to = pointer.exec(lines[name])
    const value = !to ? lines[name] : lines[to[1]] !== undefined && !pointer.test(lines[to[1]]) ? lines[to[1]] : undefined
    if (value === undefined) return
    if (value === '' && remoteEnv && name in remoteEnv) return
    env[name] = value
  })
  // The file may give the functions another address for Supabase than the page has: a relay that has
  // the real key, as Supabase refuses a secret key from a browser. See edgeBaseOf.
  env.SUPABASE_URL = String(env.SUPABASE_URL).replace(/\/+$/, '')
  return env
}

// edgeBaseOf is the start of the addresses of the project's Supabase functions, as the page asks for
// them: by the address of Supabase that the page has, whatever the functions are given as theirs.
function edgeBaseOf(files) {
  return String(siteEnvOf(Object.assign({}, files, { '.dev.vars': '' })).SUPABASE_URL || '').replace(/\/+$/, '') + '/functions/v1/'
}

// edgeImport says where a browser gets what a Deno function imports: { address }, or { serve: true }
// for the standard library's serve, which is Deno.serve here, { empty: true } for what a browser does not
// need, or null for a file of the project.
function edgeImport(path) {
  // Types only, such as jsr:@supabase/functions-js/edge-runtime.d.ts, which Supabase's own template
  // for a function imports: there is nothing in them to run.
  if (/\.d\.[cm]?ts$/.test(path)) return { empty: true }
  // The standard library of deno.land, as it is on GitHub: jsr has only its versions from 0.196 on, and
  // not by the same names. Without a version, deno.land gives its last one.
  const std = /^https:\/\/deno\.land\/std(?:@v?([^/]+))?\/(.+)$/.exec(path)
  if (std) return std[2] === 'http/server.ts' ? { serve: true } : { address: 'https://esm.sh/gh/denoland/std@' + (std[1] || '0.224.0') + '/' + std[2] }
  // XMLHttpRequest for Deno: a browser has it. Other packages of deno.land/x are TypeScript, which a
  // browser does not load: the package of that name, as esm.sh has it.
  if (/^https:\/\/deno\.land\/x\/xhr@/.test(path)) return { empty: true }
  const x = /^https:\/\/deno\.land\/x\/([^@/]+)@v?([^/]+)\/mod\.ts$/.exec(path)
  if (x) return { address: 'https://esm.sh/' + x[1] + '@' + x[2] }
  if (path.startsWith('npm:')) return { address: 'https://esm.sh/' + path.slice(4) }
  if (path.startsWith('jsr:')) return { address: 'https://esm.sh/jsr/' + path.slice(4) }
  if (path.startsWith('node:')) return { address: 'https://esm.sh/node/' + path.slice(5) + '.mjs' }
  if (/^https?:/.test(path)) return { address: path }
  return null
}

// edgeSource gives the code of a function with the place of each package that it asks for with
// import.meta.resolve("npm:...") or ("jsr:..."): its folder at esm.sh, so that a file of the package,
// such as new URL("magick.wasm", import.meta.resolve("npm:@imagemagick/magick-wasm@0.0.30")), has an
// address. Deno gives the main file of the package on its disk; a browser gives "npm:..." back, which
// is no address. esm.sh serves the files that a package exports at its folder.
function edgeSource(text) {
  return text.replace(/import\.meta\.resolve\(\s*(["'])((?:npm|jsr):[^"']+)\1\s*\)/g, function (all, quote, name) {
    return JSON.stringify(edgeImport(name).address + '/')
  })
}

// denoRead is Deno.readFile and Deno.readTextFile for a function in GoCoder: the file at an address,
// which is how a function reads a file of a package (see edgeSource). There is no disk here. It runs in
// the frame of the functions.
async function denoRead(fetchIt, path, asText) {
  const address = String(path)
  if (!/^https?:/.test(address)) throw new Error('Deno.readFile("' + address + '"): there are no files on a disk for a function in GoCoder, only files at an address')
  const answer = await fetchIt(address)
  if (!answer.ok) throw new Error('Deno.readFile: ' + answer.status + ' for ' + address)
  return asText ? answer.text() : new Uint8Array(await answer.arrayBuffer())
}

// siteRequest tells whether a request of a Supabase function, to address, is for the site of its own
// project, at SITE_URL of the functions' .env. GoCoder answers it with the project's site functions
// (see inSite), not the deployed site, which answers no request from the sealed frame of the functions.
function siteRequest(address, siteUrl) {
  if (!siteUrl) return false
  let site, to
  try { site = new URL(String(siteUrl)); to = new URL(String(address)) } catch (err) { return false }
  if (to.origin !== site.origin) return false
  const base = site.pathname.replace(/\/+$/, '')
  return base === '' || to.pathname === base || to.pathname.startsWith(base + '/')
}

// edgeAsksFirst tells whether a browser asks a service leave before it sends this request (a CORS
// preflight): for a method other than GET, HEAD and POST, and for headers such as a key or JSON. When
// the service refuses, such a request never left the browser.
function edgeAsksFirst(method, headers) {
  if (!/^(GET|HEAD|POST)$/i.test(method)) return true
  let asks = false
  new Headers(headers).forEach(function (value, name) {
    if (name === 'content-type') { if (!/^(application\/x-www-form-urlencoded|multipart\/form-data|text\/plain)\b/i.test(value)) asks = true }
    else if (['accept', 'accept-language', 'content-language'].indexOf(name) === -1) asks = true
  })
  return asks
}

// edgeOutside sends a request of a function to a service outside the project. Some, such as Resend for
// email and OpenAI, answer no request from a browser, as their keys do not belong in one: the request
// then goes through GoCoder's proxy, and so do the next ones to that host: hosts has 'proxy' or 'direct'
// for each. A request that failed may have arrived all the same, when only its answer was refused. So a
// POST or PATCH, such as an email or a payment, is never sent twice: a HEAD request with the same headers
// first finds out whether the host answers browsers. The others do no more when they are sent again, and
// are when the browser asked leave for them. The proxy passes the request on and keeps no record of it. It runs in the frame of the functions.
async function edgeOutside(fetchIt, proxy, hosts, input, init, askPage) {
  const request = new Request(input, init)
  let host = ''
  try { host = new URL(request.url).host } catch (err) { host = '' }
  const can = !!proxy && /^https:/.test(request.url) && !request.url.startsWith(proxy)
  const through = async function (from) {
    const body = /^(GET|HEAD)$/i.test(from.method) ? undefined : await from.arrayBuffer()
    return new Request(proxy + from.url, { method: from.method, headers: from.headers, body: body, redirect: from.redirect, signal: from.signal })
  }
  // The proxy answers GoCoder's page, not a sealed frame: there askPage hands the request to the page.
  const send = async function (from) { return askPage ? askPage(from) : fetchIt(await through(from)) }
  const viaProxy = async function (from) {
    const answer = await send(from)
    hosts.set(host, 'proxy')
    console.warn(host + ' answers no request from a browser: GoCoder sent this one through its proxy, ' + proxy + ', and sends the next ones to ' + host + ' that way too')
    return answer
  }
  if (can && hosts.get(host) === 'proxy') return send(request)
  const asks = can && edgeAsksFirst(request.method, request.headers)
  const once = /^(POST|PATCH)$/i.test(request.method)
  if (asks && once && !hosts.has(host)) {
    try {
      await fetchIt(new Request(request.url, { method: 'HEAD', headers: request.headers, signal: request.signal }))
      hosts.set(host, 'direct')
    } catch (err) {
      if (!(err instanceof TypeError)) throw err
      return viaProxy(request)
    }
  }
  const spare = asks && !once ? request.clone() : null
  try {
    return await fetchIt(request)
  } catch (err) {
    if (!spare || !(err instanceof TypeError)) throw err
    return viaProxy(spare)
  }
}

// proxyAnswer asks the proxy for a request that the frame of the functions handed to the page (see
// edgeOutside), and gives its answer for the frame, or { failed }. Only https addresses, and without
// the cookies of GoCoder. It runs in GoCoder's page.
async function proxyAnswer(fetchIt, proxy, req) {
  try {
    if (!proxy || !/^https:\/\//.test(String(req.url))) throw new Error('only an https address goes through the proxy')
    const response = await fetchIt(proxy + req.url, { method: req.method, headers: req.headers, body: /^(GET|HEAD)$/i.test(req.method) ? undefined : req.body, credentials: 'omit' })
    return { id: req.id, status: response.status, statusText: response.statusText, headers: Array.from(response.headers), body: await response.arrayBuffer() }
  } catch (err) {
    return { id: req.id, failed: String(err && err.message || err) }
  }
}

// buildEdge gives the script of one Supabase function, with the files of the project that it imports.
async function buildEdge(files, name) {
  const entry = ['ts', 'tsx', 'js', 'mjs'].map(function (end) { return 'supabase/functions/' + name + '/index.' + end }).find(function (path) { return files[path] !== undefined })
  const loaders = { ts: 'ts', tsx: 'tsx', js: 'js', jsx: 'jsx', mjs: 'js', json: 'json', txt: 'text', md: 'text' }
  const plugin = {
    name: 'edge',
    setup: function (build) {
      build.onResolve({ filter: /.*/ }, function (args) {
        if (args.kind === 'entry-point') return { path: args.path, namespace: 'edge' }
        const from = edgeImport(args.path)
        if (from && from.serve) return { path: 'serve', namespace: 'edge-serve' }
        if (from && from.empty) return { path: 'empty', namespace: 'edge-empty' }
        if (from) return { path: from.address, external: true }
        const path = joinPath(getPath(args.importer), args.path)
        const found = path === null ? null : files[path] !== undefined ? path : findModule(files, path)
        if (found === null) return { errors: [{ text: 'there is no file "' + args.path + '"' }] }
        return { path: found, namespace: 'edge' }
      })
      build.onLoad({ filter: /.*/, namespace: 'edge-empty' }, function () { return { contents: '', loader: 'js' } })
      build.onLoad({ filter: /.*/, namespace: 'edge-serve' }, function () {
        return { contents: 'export function serve(handler, options) { return Deno.serve(options || {}, handler) }\nexport const serveTls = serve\n', loader: 'js' }
      })
      build.onLoad({ filter: /.*/, namespace: 'edge' }, function (args) {
        const loader = loaders[args.path.split('.').pop().toLowerCase()]
        if (!loader) return { errors: [{ text: 'GoCoder cannot put a file such as ' + args.path + ' in a function' }] }
        return { contents: loader === 'json' || loader === 'text' ? files[args.path] : edgeSource(files[args.path]), loader: loader }
      })
    },
  }
  const tool = await loadEsbuild()
  try {
    const made = await tool.build({ entryPoints: [entry], bundle: true, write: false, outdir: '/', format: 'esm', target: 'es2022', logLevel: 'silent', charset: 'utf8', plugins: [plugin] })
    return made.outputFiles.filter(function (file) { return file.path.endsWith('.js') }).map(function (file) { return file.text }).join('\n')
  } catch (err) {
    if (!err.errors) throw err
    const errors = err.errors.map(problem)
    throw new ApiError('compile', problemText(errors[0]), undefined, { errors: errors })
  }
}

// giveLocks runs in the page, and in the frame of the functions, before anything else: it gives them
// the Locks API. A browser denies it to a page without an address of its own, as these are ("Access to
// the Locks API is denied in this context"), and Supabase's client takes a lock before each of its
// requests, to read the sign-in, so all of them failed. These locks hold in the one page, which is all
// that a page here shares its storage with: one holder of a name at a time, in the order they asked.
function giveLocks() {
  const tails = new Map() // name -> what ends when its last holder is done
  const locks = {
    request: function (name, options, callback) {
      if (typeof options === 'function') { callback = options; options = {} }
      options = options || {}
      name = String(name)
      const before = tails.get(name)
      if (options.ifAvailable && before) return Promise.resolve().then(function () { return callback(null) })
      let done
      const tail = new Promise(function (resolve) { done = resolve })
      tails.set(name, tail)
      const held = (before || Promise.resolve()).then(function () { return callback({ name: name, mode: options.mode || 'exclusive' }) })
      // The name is free the moment its holder is done, before whoever waited for the holder goes on.
      const release = function () { if (tails.get(name) === tail) tails.delete(name); done() }
      held.then(release, release)
      return held
    },
    query: function () { return Promise.resolve({ held: Array.from(tails.keys(), function (name) { return { name: name, mode: 'exclusive' } }), pending: [] }) },
  }
  try { Object.defineProperty(navigator, 'locks', { configurable: true, value: locks }) } catch (err) {}
}

// supabaseAddress says where a request of a function goes when the functions reach Supabase through a
// relay (see edgeEnvOf): to Supabase itself, at site, when it carries the public key, as a request that
// a function makes as the signed-in person does; null for what goes as it was asked, to the relay with
// its token, or anywhere else. The relay serves only its token, so a request as the person failed there,
// and a function said that the person's matter was not found. It runs in the frame of the functions.
function supabaseAddress(address, key, env, site) {
  const relay = env.SUPABASE_URL
  if (!relay || !site || relay === site || !env.SUPABASE_ANON_KEY || key !== env.SUPABASE_ANON_KEY) return null
  return address.startsWith(relay + '/') ? site + address.slice(relay.length) : null
}

// inBackend runs in the frame of the Supabase functions. GoCoder sends it a request with the script of
// its function, the first time; the script calls serve, as it does at Supabase, which here keeps its
// handler; the handler's answer goes back whole. Deno.env has the secrets, which are nowhere else.
function inBackend(config) {
  const env = config.env
  const tell = function (message) { parent.postMessage(Object.assign({ gocoderBackend: true }, message), '*') }
  const show = function (value) {
    if (value instanceof Error) return value.stack || String(value)
    if (typeof value === 'string') return value
    try { return JSON.stringify(value) || String(value) } catch (err) { return String(value) }
  }
  gocoderConsole(tell, show)
  addEventListener('unhandledrejection', function (event) { console.error(event.reason) })
  // An answer that comes in parts (stream) is a body that grows with each part: see the run below.
  const streams = new Map()
  const respond = function (a) {
    const body = a.stream ? new ReadableStream({ start: function (c) { streams.set(a.id, c) } }) : a.body
    return new Response([101, 204, 205, 304].indexOf(a.status) === -1 ? body : null, { status: a.status, statusText: a.statusText, headers: a.headers })
  }
  const fed = function (part) {
    const c = streams.get(part.id)
    if ('chunk' in part) c.enqueue(part.chunk)
    if (part.end) { streams.delete(part.id); if (part.failed) c.error(new TypeError(part.failed)); else c.close() }
  }
  const handlers = {}
  let loading = null // the function whose script runs now: its serve gives its handler
  globalThis.Deno = {
    env: { get: function (key) { return env[key] }, has: function (key) { return key in env }, toObject: function () { return Object.assign({}, env) } },
    serve: function (a, b) {
      const handler = typeof a === 'function' ? a : typeof b === 'function' ? b : a && a.handler
      if (loading) handlers[loading] = handler
      return { finished: new Promise(function () {}), shutdown: function () { return Promise.resolve() }, ref: function () {}, unref: function () {}, addr: { transport: 'tcp', hostname: 'localhost', port: 0 } }
    },
    readFile: function (path) { return denoRead(realFetch, path, false) },
    readTextFile: function (path) { return denoRead(realFetch, path, true) },
    version: { deno: '0.0.0' }, build: { os: 'linux' },
  }
  globalThis.EdgeRuntime = { waitUntil: function (promise) { Promise.resolve(promise).catch(function (err) { console.error('a function failed after its answer: ' + show(err)) }) } }
  // A function that asks another function of the project gets it from here too.
  const asks = new Map()
  const proxied = new Map() // which hosts answer requests from a browser: see edgeOutside
  const handed = new Map() // the requests that the page asks the proxy for
  const sites = new Map() // the requests for the project's own site, which the page answers: see siteRequest
  const askSite = function (request) {
    const copy = request.clone()
    return (/^(GET|HEAD)$/i.test(request.method) ? Promise.resolve(null) : request.arrayBuffer()).then(function (body) {
      return new Promise(function (resolve, reject) {
        const id = String(Math.random())
        sites.set(id, { resolve: resolve, reject: reject, request: copy })
        tell({ site: { id: id, url: request.url, method: request.method, headers: Array.from(request.headers), body: body } })
      })
    })
  }
  const askPage = function (request) {
    return (/^(GET|HEAD)$/i.test(request.method) ? Promise.resolve(null) : request.arrayBuffer()).then(function (body) {
      return new Promise(function (resolve, reject) {
        const id = String(Math.random())
        handed.set(id, { resolve: resolve, reject: reject })
        tell({ outside: { id: id, url: request.url, method: request.method, headers: Array.from(request.headers), body: body } })
      })
    })
  }
  const realFetch = globalThis.fetch
  globalThis.fetch = function (input, init) {
    const address = input && input.url !== undefined ? input.url : String(input)
    // As the person, with the public key: to Supabase itself, not to a relay. See supabaseAddress.
    if (config.site) {
      const key = input instanceof Request ? input.headers.get('apikey') : new Headers(init && init.headers || {}).get('apikey')
      const to = supabaseAddress(address, key, env, config.site)
      if (to) return realFetch(new Request(to, new Request(input, init)))
    }
    // By the address that the page has for Supabase, or by the one that the functions have, such as a relay.
    const own = env.SUPABASE_URL + '/functions/v1/'
    const start = address.startsWith(config.base) ? config.base : address.startsWith(own) ? own : ''
    const name = start ? address.slice(start.length).split(/[/?#]/)[0] : ''
    if (siteRequest(address, env.SITE_URL)) { try { return askSite(new Request(input, init)) } catch (err) { return Promise.reject(err) } }
    if (!name || config.names.indexOf(name) === -1) return edgeOutside(realFetch, config.proxy, proxied, input, init, askPage)
    const request = new Request(input, init)
    return (/^(GET|HEAD)$/i.test(request.method) ? Promise.resolve(null) : request.arrayBuffer()).then(function (body) {
      return new Promise(function (resolve) {
        const id = String(Math.random())
        asks.set(id, resolve)
        tell({ edge: { id: id, name: name, url: request.url, method: request.method, headers: Array.from(request.headers), body: body } })
      })
    })
  }
  let chain = Promise.resolve()
  const load = function (name, code) {
    chain = chain.catch(function () {}).then(async function () {
      const address = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
      loading = name
      try { await import(address) } finally { loading = null; URL.revokeObjectURL(address) }
    })
    return chain
  }
  addEventListener('message', async function (event) {
    if (event.source !== parent || !event.data) return
    const got = event.data.edgeAnswer
    if (got && ('chunk' in got || got.end) && streams.has(got.id)) { fed(got); return }
    if (got && asks.has(got.id)) { const done = asks.get(got.id); asks.delete(got.id); done(respond(got)); return }
    const out = event.data.outsideAnswer
    if (out && handed.has(out.id)) { const ask = handed.get(out.id); handed.delete(out.id); if (out.failed) ask.reject(new TypeError(out.failed)); else ask.resolve(respond(out)); return }
    // The site has no function for the path: the request goes out, as any other.
    const site = event.data.siteAnswer
    if (site && sites.has(site.id)) { const ask = sites.get(site.id); sites.delete(site.id); if (site.failed) ask.reject(new TypeError(site.failed)); else if (site.none) ask.resolve(edgeOutside(realFetch, config.proxy, proxied, ask.request, undefined, askPage)); else ask.resolve(respond(site)); return }
    const run = event.data.run
    if (!run) return
    let answer
    let loaded = false
    try {
      if (run.code) await load(run.name, run.code)
      else await chain.catch(function () {})
      const handler = handlers[run.name]
      if (typeof handler !== 'function') throw new Error('its script did not call serve, or did not load')
      loaded = true
      const response = await handler(new Request(run.url, { method: run.method, headers: run.headers, body: /^(GET|HEAD)$/i.test(run.method) ? undefined : run.body }), { remoteAddr: { transport: 'tcp', hostname: '127.0.0.1', port: 0 } })
      // A stream of events, such as a function that says how far it is, goes on in parts as it comes: it was
      // held until its end, so a search said "Searching the matter…" for a minute (Doug 2026-12-16).
      if (response.body && /^text\/event-stream\b/i.test(response.headers.get('content-type') || '')) {
        tell({ answer: { id: run.id, status: response.status, statusText: response.statusText, headers: Array.from(response.headers), stream: true } })
        const reader = response.body.getReader()
        try {
          for (;;) {
            const part = await reader.read()
            if (part.done) break
            tell({ answerPart: { id: run.id, chunk: part.value } })
          }
          tell({ answerPart: { id: run.id, end: true } })
        } catch (err) {
          tell({ answerPart: { id: run.id, end: true, failed: String(err && err.message || err) } })
        }
        return
      }
      answer = { status: response.status, statusText: response.statusText, headers: Array.from(response.headers), body: await response.arrayBuffer() }
    } catch (err) {
      console.error('supabase/functions/' + run.name + ' threw: ' + show(err))
      answer = { status: 500, statusText: '', headers: [['content-type', 'text/plain; charset=utf-8']], body: new TextEncoder().encode(String(err && err.message || err)).buffer }
    }
    tell({ answer: Object.assign({ id: run.id, unloaded: !loaded }, answer) })
  })
  tell({ ready: true })
}

// Tailwind 3 builds the styles of a page in the page itself, with its script for that, as GoCoder has
// no PostCSS: the script makes the styles of the classes that the page uses, and of what the project's
// stylesheets say with @tailwind, @layer and @apply, with the settings of tailwind.config. tailwindOf
// gives { address, config }, the script's address and the file of the settings (or null), or null when
// the styles are not for Tailwind 3.
const TAILWIND_SITE = 'https://cdn.tailwindcss.com/'
function tailwindOf(files, versions, styles) {
  if (!/@(tailwind|apply)\b/.test(styles)) return null
  const version = /^[\^~]?(\d+)(?:\.(\d+)\.(\d+))?/.exec(versions.tailwindcss || '')
  if (version && version[1] !== '3') return null
  const config = ['tailwind.config.ts', 'tailwind.config.js', 'tailwind.config.mjs'].find(function (name) { return files[name] !== undefined }) || null
  return { address: TAILWIND_SITE + (version && version[2] !== undefined ? version.slice(1).join('.') : '3.4.17'), config: config }
}

// readMap gives a function that finds the place in the project for a line and column (from 1) of a
// script, with the source map that esbuild made: { file, line, column }, or null when it is not from a file.
function readMap(text) {
  const map = JSON.parse(text)
  const CODES = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let source = 0, line = 0, column = 0
  const lines = map.mappings.split(';').map(function (part) {
    let at = 0
    return part === '' ? [] : part.split(',').map(function (code) {
      const numbers = []
      let value = 0, shift = 0
      for (const c of code) {
        const bits = CODES.indexOf(c)
        value += (bits & 31) << shift
        shift += 5
        if (bits & 32) continue
        numbers.push(value & 1 ? -(value >> 1) : value >> 1)
        value = shift = 0
      }
      at += numbers[0]
      if (numbers.length < 4) return { at: at }
      source += numbers[1]
      line += numbers[2]
      column += numbers[3]
      return { at: at, source: source, line: line, column: column }
    })
  })
  return function (atLine, atColumn) {
    const found = (lines[atLine - 1] || []).filter(function (m) { return m.at <= atColumn - 1 }).pop()
    if (!found || found.source === undefined) return null
    const file = /project:(.*)$/.exec(map.sources[found.source])
    return file ? { file: file[1], line: found.line + 1, column: found.column + 1 } : null
  }
}

// lockedVersionsOf gives the versions to ask esm.sh for: the exact one that package-lock.json has for each
// package of package.json, as npm ci installs it, when it still fits package.json's range; else the range,
// as before, and the package is in unlocked. Only the project's own packages (node_modules/<name>) count,
// not copies nested under another package. Without a lock, or one that does not parse (problem says why),
// the ranges stay. A page built with ranges took whatever esm.sh served that day: on 2026-12-17 a release of
// @radix-ui/react-dropdown-menu broke a page that npm, from its lock, still built with the version it had.
//
// pins gives, for each package, the exact versions that npm installed of its own dependencies, all the way
// down (a copy nested under a package first, as Node finds it), which esm.sh is asked to use with ?deps=:
// esm.sh resolves a package's dependencies by their ranges otherwise, and served a newer motion-dom than
// the one framer-motion was installed with. React and React DOM are left to packageAddress.
function lockedVersionsOf(files, versions) {
  const out = { versions: Object.assign({}, versions), unlocked: [], problem: null, pins: {} }
  const text = files['package-lock.json']
  if (text === undefined) return out
  let lock
  try { lock = JSON.parse(typeof text === 'string' ? text : new TextDecoder().decode(text)) } catch (err) {
    out.problem = 'package-lock.json does not parse (' + err.message + '): the ranges of package.json are used'
    return out
  }
  const lockedOf = function (name) {
    const entry = (lock.packages && lock.packages['node_modules/' + name]) || (lock.dependencies && lock.dependencies[name])
    return entry && typeof entry.version === 'string' && /^\d+\.\d+\.\d+/.test(entry.version) ? entry.version : null
  }
  const at = function (path) { return lock.packages ? lock.packages[path] : undefined }
  const exact = function (entry) { return entry && typeof entry.version === 'string' && /^\d+\.\d+\.\d+/.test(entry.version) }
  // esm.sh answers "Invalid deps query" to more than 64 pins; React and React DOM take two of them. Type
  // packages are never loaded, and the nearest dependencies are kept first (breadth first).
  const MAX_PINS = 62
  const pinsOf = function (name) {
    const pins = {}
    // Every package imports React at its plain address, so React and React DOM keep it: one React for all.
    if (name === 'react' || name === 'react-dom') return pins
    const seen = new Set(['node_modules/' + name])
    const queue = ['node_modules/' + name]
    const walk = function (path) {
      const entry = at(path)
      if (!entry) return
      Object.keys(Object.assign({}, entry.dependencies, entry.optionalDependencies)).forEach(function (dep) {
        if (dep.indexOf('@types/') === 0 || dep === 'react' || dep === 'react-dom' || dep === name) return
        // Node's lookup: node_modules/<dep> under the package, then under each folder above it, then the top.
        let from = path
        let found = null
        for (;;) {
          if (at(from + '/node_modules/' + dep)) { found = from + '/node_modules/' + dep; break }
          const up = from.lastIndexOf('/node_modules/')
          if (up === -1) break
          from = from.slice(0, up)
        }
        if (!found && at('node_modules/' + dep)) found = 'node_modules/' + dep
        if (!found || !exact(at(found)) || at(found).name && at(found).name !== dep) return // an npm: alias cannot be pinned by its name
        if (!(dep in pins) && Object.keys(pins).length < MAX_PINS) pins[dep] = at(found).version
        if (!seen.has(found)) { seen.add(found); queue.push(found) }
      })
    }
    while (queue.length > 0) walk(queue.shift())
    return pins
  }
  Object.keys(versions).forEach(function (name) {
    const locked = lockedOf(name)
    const is = packageOf(name, versions)
    if (locked && lockFits(is.version, locked)) {
      out.versions[name] = is.name === name ? locked : 'npm:' + is.name + '@' + locked
      out.pins[name] = pinsOf(name)
    } else out.unlocked.push(name)
  })
  return out
}

// lockFits tells whether a locked version is one that npm would keep for a range of package.json: exact,
// x, ~ and ^ ranges are read as npm reads them; a range or tag it does not read (>=, ||, latest) takes the
// lock as it is, as npm ci does.
function lockFits(range, version) {
  const v = /^(\d+)\.(\d+)\.(\d+)/.exec(version)
  if (!v) return false
  const have = [Number(v[1]), Number(v[2]), Number(v[3])]
  const r = /^([\^~]?)v?(\d+|x|\*)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?(?:-[\w.]+)?$/.exec(String(range).trim())
  if (!r) return true
  const want = [r[2], r[3], r[4]].map(function (x) { return x === undefined || x === 'x' || x === '*' ? null : Number(x) })
  const atLeast = function () {
    for (let i = 0; i < 3; i++) {
      const w = want[i] === null ? 0 : want[i]
      if (have[i] !== w) return have[i] > w
    }
    return true
  }
  if (r[1] === '') return want.every(function (w, i) { return w === null || have[i] === w })
  if (r[1] === '~') return have[0] === want[0] && (want[1] === null || have[1] === want[1]) && atLeast()
  // ^: the left-most part that is not 0 stays.
  if (want[0] !== 0 || want[1] === null) return have[0] === want[0] && atLeast()
  if (want[1] !== 0 || want[2] === null) return have[0] === 0 && have[1] === want[1] && atLeast()
  return have[0] === 0 && have[1] === 0 && have[2] === want[2]
}

// buildPage makes one HTML text of the files of a page, by their names: each a text, or a Uint8Array. It
// starts at index.html. It resolves to { html, packages, warnings, find }, where find(text) puts the
// names and lines of the files in an error of the page. first is a script that runs before the page's own.
// program(file) gives a C or C++ file of the page compiled: see ccode.forPage.
async function buildPage(files, env, bundled, path, remote, first, app, program) {
  path = path || '/'
  let router = false // whether the page has React Router, which then runs in memory
  if (files['index.html'] === undefined) {
    throw new ApiError('missing', 'there is no index.html', 'A page starts there, with a script such as <script type="module" src="/src/main.tsx"></script>.')
  }
  const page = new DOMParser().parseFromString(files['index.html'], 'text/html')
  page.querySelectorAll('img[src]').forEach(function (image) {
    const src = image.getAttribute('src')
    if (/^(?:[a-z]+:|\/\/)/i.test(src)) return
    const path = joinPath('', src.split(/[?#]/)[0])
    const bytes = files[path]
    const ext = path.split('.').pop().toLowerCase()
    if (bytes instanceof Uint8Array && /^(png|jpe?g|gif|webp|svg|ico)$/.test(ext)) {
      const type = { jpg: 'jpeg', svg: 'svg+xml', ico: 'x-icon' }[ext] || ext
      image.setAttribute('src', 'data:image/' + type + ';base64,' + base64(bytes))
    }
  })
  const entries = []
  page.querySelectorAll('script[src], link[rel="stylesheet"][href]').forEach(function (element) {
    const address = element.getAttribute('src') || element.getAttribute('href')
    if (/^(https?:)?\/\//.test(address)) return
    entries.push('/' + joinPath('', address))
    element.remove()
  })
  let versions = {}
  if (files['package.json'] !== undefined) {
    let config
    try { config = JSON.parse(files['package.json']) } catch (err) { throw new ApiError('compile', 'package.json: ' + err.message) }
    versions = Object.assign({}, config.devDependencies, config.dependencies)
  }
  // The exact versions of package-lock.json, as npm ci installs them: see lockedVersionsOf.
  const locked = lockedVersionsOf(files, versions)
  versions = locked.versions
  const aliases = aliasesOf(files)
  const packages = new Set()
  let inFunctions = false // whether the functions of the site are built, and not the page
  // outside is what is not in the project: the page gets it from its address, and that of an app has it in itself.
  const outside = function (address) { return app ? { path: address, namespace: 'web' } : { path: address, external: true } }
  const plugin = {
    name: 'project',
    setup: function (build) {
      build.onResolve({ filter: /.*/ }, async function (args) {
        if (args.path.startsWith('gocoder-default:')) return { path: args.path.slice('gocoder-default:'.length), namespace: 'package-default' }
        // React Router comes through routerModule, which imports the package itself with gocoder-real:.
        if (app && args.namespace === 'web' && !/^data:/.test(args.path)) return { path: new URL(args.path, args.importer).href, namespace: 'web' }
        const real = args.path.startsWith('gocoder-real:')
        if (real) args = Object.assign({}, args, { path: args.path.slice('gocoder-real:'.length) })
        else if (!app && ROUTER_PACKAGES.has(args.path) && args.kind !== 'import-rule') {
          router = true
          return { path: args.path, namespace: 'router-memory' }
        }
        if (/^data:/.test(args.path)) return { path: args.path, external: true }
        if (/^https?:/.test(args.path)) return outside(args.path)
        // Vite's endings of an import of a file of the project: ?raw is its text, ?url and ?inline its
        // address, here a data: one, and ?inline of a stylesheet its text.
        // ?wasm of a C or C++ file is what it compiles to, as a Uint8Array.
        const ending = (/\?(raw|url|inline|wasm)$/.exec(args.path) || [])[1]
        const wanted = ending ? args.path.slice(0, -ending.length - 1) : args.path
        const alias = aliases.find(function (a) { return wanted.startsWith(a.start) })
        const local = alias || /^[./]/.test(wanted)
        const node = /^(?:node:)?fs(\/promises)?$/.exec(wanted)
        if (inFunctions && node) return { path: node[1] ? 'promises' : 'fs', namespace: 'node-fs' }
        if (!local) {
          let address = packageAddress(wanted, versions, bundled, locked.pins)
          // A package's entry for browsers, when it has one: "rehype-mathjax" is rehype-mathjax/browser.js.
          const bare = /^(?:@[^/]+\/)?[^/@]+$/.test(wanted)
          const is = bare ? packageOf(wanted, versions) : null
          const entry = address !== null && bare && args.kind !== 'import-rule' ? await browserEntry(is.name, is.version) : null
          if (entry) address = packageAddress(wanted + '/' + entry, versions, bundled, locked.pins)
          // An old-style package comes through a module of require, whose names esbuild gives to imports, as Vite.
          if (address !== null && bare && args.kind !== 'import-rule' && await oldStyle(is.name, is.version)) {
            packages.add(address)
            return { path: address, namespace: 'package-require' }
          }
          if (address === null) return { errors: [{ text: 'the package "' + args.path + '" is not in package.json' }] }
          if (args.kind === 'import-rule') return outside(address) // of a stylesheet
          // A stylesheet of a package that a script imports, such as "katex/dist/katex.min.css": a link to it.
          if (/\.css$/.test(wanted)) return app ? outside(address) : { path: address, namespace: 'package-css' }
          packages.add(address)
          return outside(address)
        }
        const path = alias ? joinPath(alias.folder, wanted.slice(alias.start.length)) : joinPath(getPath(args.importer), wanted)
        if (ending === 'wasm') {
          if (path === null || !/\.(c|cc|cpp|cxx)$/.test(path)) return { errors: [{ text: '?wasm is for a C or C++ file of the project, and "' + args.path + '" is not one' }] }
          return { path: path, namespace: 'program' }
        }
        const found = findModule(files, path)
        if (found === null) return { errors: [{ text: 'there is no file "' + args.path + '"' + (path ? ' (' + path + ')' : '') }] }
        if (ending === 'raw' || ending === 'inline' && found.endsWith('.css')) return { path: found, namespace: 'raw' }
        if (ending) return { path: found, namespace: 'asset' }
        return { path: found, namespace: 'project' }
      })
      build.onLoad({ filter: /.*/, namespace: 'web' }, function (args) { return webFile(args.path) })
      build.onLoad({ filter: /.*/, namespace: 'node-fs' }, function (args) { return { contents: nodeFs(args.path === 'promises'), loader: 'js' } })
      build.onLoad({ filter: /.*/, namespace: 'raw' }, function (args) { return { contents: files[args.path], loader: 'text' } })
      build.onLoad({ filter: /.*/, namespace: 'package-require' }, function (args) {
        return { contents: 'module.exports = require(' + JSON.stringify('gocoder-default:' + args.path) + ').default\n', loader: 'js' }
      })
      build.onLoad({ filter: /.*/, namespace: 'router-memory' }, function (args) { return { contents: routerModule(args.path, path), loader: 'js' } })
      build.onLoad({ filter: /.*/, namespace: 'package-default' }, function (args) {
        return { contents: 'export { default } from ' + JSON.stringify(args.path) + '\n', loader: 'js' }
      })
      build.onLoad({ filter: /.*/, namespace: 'package-css' }, function (args) {
        return { contents: 'const link = document.createElement("link")\nlink.rel = "stylesheet"\nlink.href = ' + JSON.stringify(args.path) + '\ndocument.head.append(link)\n', loader: 'js' }
      })
      build.onLoad({ filter: /.*/, namespace: 'program' }, async function (args) {
        const said = function (p) { return { text: p.message, location: p.file && p.line ? { file: p.file, line: p.line, column: Math.max(0, (p.column || 1) - 1) } : null } }
        try {
          if (!program) throw new ApiError('input', 'a C or C++ file works only in a page of the project')
          const made = await program(args.path)
          return { contents: made.wasm, loader: 'binary', warnings: made.problems.map(said) }
        } catch (err) {
          const problems = (err.problems || []).map(said)
          return { errors: problems.length > 0 ? problems : [{ text: args.path + ': ' + err.message + (err.hint ? '. ' + err.hint : '') }] }
        }
      })
      build.onLoad({ filter: /.*/, namespace: 'asset' }, function (args) { return { contents: files[args.path], loader: 'dataurl' } })
      build.onLoad({ filter: /.*/, namespace: 'project' }, function (args) {
        const loader = WEB_LOADERS[args.path.split('.').pop().toLowerCase()]
        if (!loader) return { errors: [{ text: 'GoCoder cannot put a file such as ' + args.path + ' in a page' }] }
        return { contents: files[args.path], loader: loader }
      })
    },
  }
  let made
  const tool = await loadEsbuild()
  try {
    made = await tool.build({
      stdin: { contents: entries.map(function (path) { return 'import ' + JSON.stringify(path) }).join('\n'), sourcefile: 'index.html', loader: 'js' },
      bundle: true, write: false, outdir: '/', sourcemap: app ? false : 'external', minify: !!app, format: 'esm', target: 'es2022', jsx: 'automatic', logLevel: 'silent', charset: 'utf8',
      define: { 'import.meta.env': JSON.stringify(Object.assign({ MODE: app ? 'production' : 'development', DEV: !app, PROD: !!app, BASE_URL: '/' }, envOf(files), env)), 'process.env.NODE_ENV': app ? '"production"' : '"development"' },
      plugins: [plugin],
    })
  } catch (err) {
    if (!err.errors) throw err
    const errors = err.errors.map(problem)
    throw new ApiError('compile', problemText(errors[0]), undefined, { errors: errors })
  }
  const output = function (end) {
    return made.outputFiles.filter(function (file) { return file.path.endsWith(end) }).map(function (file) { return file.text }).join('\n')
  }
  const styles = output('.css')
  const warnings = made.warnings.map(problem)
  // Packages not built with the lock's version say so: their page may differ from what npm builds.
  if (locked.problem) warnings.push({ file: 'package-lock.json', line: null, column: null, message: locked.problem })
  const loose = locked.unlocked.filter(function (name) { return packages.has(packageAddress(name, versions, bundled)) || Array.from(packages).some(function (a) { return a.indexOf('/' + packageOf(name, versions).name + '@') !== -1 }) })
  if (files['package-lock.json'] !== undefined && loose.length > 0) {
    warnings.push({ file: 'package-lock.json', line: null, column: null, message: loose.length + (loose.length === 1 ? ' package is' : ' packages are') + ' not built with the version of package-lock.json, which is missing or no longer fits package.json (run npm install): ' + loose.join(', ') })
  }
  const tailwind = tailwindOf(files, versions, styles)
  if (tailwind && tailwind.config) {
    // The settings are a script of the page, with the packages that they import, such as plugins.
    try {
      const settings = await tool.build({
        stdin: { contents: 'import config from ' + JSON.stringify('/' + tailwind.config) + '\ntailwind.config = config\n', sourcefile: 'index.html', loader: 'js' },
        bundle: true, write: false, outdir: '/', format: 'esm', target: 'es2022', logLevel: 'silent', charset: 'utf8', plugins: [plugin],
      })
      tailwind.script = settings.outputFiles.filter(function (file) { return file.path.endsWith('.js') }).map(function (file) { return file.text }).join('\n')
    } catch (err) {
      if (!err.errors) throw err
      const first = problem(err.errors[0])
      warnings.push(Object.assign(first, { message: 'Tailwind builds the styles without the settings of ' + tailwind.config + ': ' + first.message }))
    }
  } else if (!tailwind && (/@(tailwind|apply)\b/.test(styles) || /@import\s+["'][^"']*tailwindcss/.test(styles))) {
    const major = /^[\^~]?(\d+)/.exec(versions.tailwindcss || '')
    warnings.push({ file: null, line: null, column: null, message: 'the styles use Tailwind' + (major ? ' ' + major[1] : '') + ', which GoCoder does not make, only Tailwind 3: the page shows without them' })
  }
  if (app) return { files: await appPage(page, output('.js'), styles, tailwind), packages: Array.from(packages), warnings: warnings }
  if (router) {
    warnings.push({ file: null, line: null, column: null, message: 'React Router runs in memory here, from "' + path + '": the page has no address of its own, so code that reads location, or moves the page with it, does not see the route' })
  }
  // The site's own functions, when the project has them: see siteRoutesOf. They are a script of the page.
  let site = ''
  const routes = siteRoutesOf(files)
  const middleware = siteMiddlewareOf(files)
  if (routes.length + middleware.length > 0) {
    const all = routes.concat(middleware)
    const listed = function (from) { return '[' + from.map(function (one) { return '{ file: ' + JSON.stringify(one.file) + ', path: ' + JSON.stringify(one.path) + ', parts: ' + JSON.stringify(one.parts) + ', module: f' + all.indexOf(one) + ' }' }).join(', ') + ']' }
    inFunctions = true
    try {
      const made = await tool.build({
        stdin: {
          contents: all.map(function (one, i) { return 'import * as f' + i + ' from ' + JSON.stringify('/' + one.file) }).join('\n') + '\n(' + inSite + ')(' +
            listed(routes) + ', ' + listed(middleware) + ', ' + JSON.stringify(siteEnvOf(files)) + ')\n',
          sourcefile: 'index.html', loader: 'js',
        },
        bundle: true, write: false, outdir: '/', format: 'esm', target: 'es2022', logLevel: 'silent', charset: 'utf8', plugins: [plugin],
      })
      site = made.outputFiles.filter(function (file) { return file.path.endsWith('.js') }).map(function (file) { return file.text }).join('\n')
    } catch (err) {
      if (!err.errors) throw err
      const first = problem(err.errors[0])
      warnings.push(Object.assign(first, { message: 'the functions of the site do not run here, so its own addresses, such as ' + all[0].path + ', fail: ' + first.message }))
    }
  }
  // The project's Supabase functions, when it runs them here: the page is told which requests are theirs.
  if (remote && remote.error) {
    warnings.push({ file: null, line: null, column: null, message: 'Secrets from Supabase: ' + remote.error + '. ' +
      (files['supabase/functions/.env'] !== undefined ? 'The functions run here with supabase/functions/.env only.' : 'The project\'s Supabase functions are not run here.') })
  }
  const edgeEnv = edgeEnvOf(files, remote)
  const edgeWhere = edgeEnv ? edgeHereOf(files, edgeEnv, edgeChosenOf(files, remote)) : { here: [], away: [] }
  const edgeNames = edgeWhere.here
  if (edgeWhere.away.length > 0) warnings.push({ file: null, line: null, column: null, message: edgeNoteOf(edgeWhere.here, edgeWhere.away) })
  const edge = edgeNames.length > 0 ? { env: edgeEnv, base: edgeBaseOf(files), names: edgeNames } : null
  const html = pageText(page, output('.js'), styles, tailwind, site, edge ? { edge: { base: edge.base, names: edge.names }, wails: !!first } : { wails: !!first }, first)
  const before = html.slice(0, html.indexOf(PAGE_SCRIPT)).split('\n').length // the line of the script's first line
  const place = readMap(output('.js.map') || '{"mappings":"","sources":[]}')
  const find = function (text) {
    // The lines of a stack that are in packages say nothing about the person's files.
    return text.replace(/\n[^\n]*https:\/\/esm\.sh\/[^\n]*:\d+:\d+\)?(?=\n|$)/g, '').replace(/about:srcdoc:(\d+):(\d+)/g, function (all, line, column) {
      const at = place(Number(line) - before, Number(column))
      return at ? at.file + ':' + at.line + ':' + at.column : all
    })
  }
  return { html: html, packages: Array.from(packages), warnings: warnings, find: find, edge: edge }
}

// webFile gives esbuild a file from the web, which goes into the page of an app: a Mac app has to work offline.
async function webFile(address) {
  const response = await fetch(address).catch(function () { return null })
  if (!response || !response.ok) return { errors: [{ text: 'could not get ' + address + (response ? ': the server answered ' + response.status : '. Are you online?') }] }
  const type = response.headers.get('Content-Type') || ''
  const loader = /javascript|typescript/.test(type) ? 'js' : /css/.test(type) ? 'css' : /json/.test(type) ? 'json' : 'dataurl'
  return { contents: new Uint8Array(await response.arrayBuffer()), loader: loader }
}

// appPage makes the files of the page of an app, as npm run build does: { name: text }.
async function appPage(page, script, styles, tailwind) {
  const made = {}
  const add = function (tag, set) { page.head.append(Object.assign(page.createElement(tag), set)) }
  if (tailwind) {
    const got = await webFile(tailwind.address)
    if (got.errors) throw new ApiError('network', got.errors[0].text)
    made['assets/tailwind.js'] = new TextDecoder().decode(got.contents)
    add('script', { src: '/assets/tailwind.js' })
    if (tailwind.script) add('script', { type: 'module', textContent: tailwind.script.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '\\x3C!--') })
    if (styles) add('style', { type: 'text/tailwindcss', textContent: styles.replace(/<\/style/gi, '<\\/style') })
  } else if (styles) {
    made['assets/index.css'] = styles
    page.head.append(Object.assign(page.createElement('link'), { rel: 'stylesheet', href: '/assets/index.css' }))
  }
  made['assets/index.js'] = script
  add('script', { type: 'module', src: '/assets/index.js' })
  made['index.html'] = '<!DOCTYPE html>\n' + page.documentElement.outerHTML
  return made
}

// ROUTER_PACKAGES are those of React Router. Its browser routers need the address of the page, and a
// page here has none (about:srcdoc), so they are its memory routers instead, from web.show's path.
const ROUTER_PACKAGES = new Set(['react-router-dom', 'react-router'])

// routerModule is a module that stands for the React Router package name: all of it, but with its
// memory routers for createBrowserRouter and BrowserRouter, which start at path (in basename, if any).
function routerModule(name, path) {
  const real = JSON.stringify('gocoder-real:' + name)
  return 'import * as real from ' + real + '\nexport * from ' + real + '\n' +
    'const path = ' + JSON.stringify(path) + '\n' +
    'function start(basename) { return [basename && basename !== "/" && !path.startsWith(basename) ? basename.replace(/\\/$/, "") + path : path] }\n' +
    'export function createBrowserRouter(routes, options) { return real.createMemoryRouter(routes, Object.assign({}, options, { initialEntries: start(options && options.basename) })) }\n' +
    'export function BrowserRouter(props) { return real.MemoryRouter({ basename: props.basename, children: props.children, future: props.future, initialEntries: start(props.basename) }) }\n'
}

// nodeFs is node:fs, or node:fs/promises, for the functions of a site: as in Node, but only appendFile works, and only
// for a log. See appendLog. The rest is there, so that a function that has it still builds, and says so when it is called.
function nodeFs(promises) {
  const names = ['access', 'chmod', 'copyFile', 'cp', 'lstat', 'mkdir', 'mkdtemp', 'open', 'readdir', 'readFile', 'readlink', 'realpath', 'rename', 'rm', 'rmdir', 'stat', 'truncate', 'unlink', 'utimes', 'watch', 'writeFile']
  const others = promises ? names : names.concat(names.map(function (name) { return name + 'Sync' }), ['appendFileSync', 'existsSync', 'createReadStream', 'createWriteStream'])
  const all = others.concat('appendFile', promises ? [] : 'promises')
  return 'const no = (name) => ' + (promises ? 'async ' : '') + '() => { throw Object.assign(new Error("ENOSYS: in GoCoder the functions of a page have only appendFile of node:fs, to add to a log, and not " + name), { code: "ENOSYS" }) }\n' +
    'const add = async (file, data, options) => {\n' +
    '  const encoding = typeof options === "string" ? options : options && options.encoding, flag = options && options.flag\n' +
    '  if (encoding && !/^utf-?8$/i.test(encoding) || flag && flag !== "a") throw new TypeError("appendFile in GoCoder writes UTF-8, with the flag a")\n' +
    '  if (typeof data !== "string" && !ArrayBuffer.isView(data)) throw new TypeError("appendFile takes text or bytes")\n' +
    '  return window.gocoderAppend(file, typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice())\n}\n' +
    others.map(function (name) { return 'export const ' + name + ' = no("' + name + '")\n' }).join('') +
    (promises ? 'export const appendFile = add\n'
      : 'export const appendFile = (file, data, options, done) => { if (typeof options === "function") done = options, options = undefined; if (typeof done !== "function") throw new TypeError("appendFile takes a callback: node:fs/promises gives a promise"); add(file, data, options).then(() => done(null), done) }\n' +
        'import * as promises from "node:fs/promises"\nexport { promises }\n') +
    'export default { ' + all.join(', ') + ' }\n'
}

// problem describes an error or warning of esbuild, as the errors of gocoder.run are.
function problem(e) {
  const at = e.location
  return { file: at ? at.file.replace(/^project:/, '') : null, line: at ? at.line : null, column: at ? at.column + 1 : null, message: e.text }
}
function problemText(p) {
  return (p.file ? p.file + ':' + p.line + ':' + p.column + ': ' : '') + p.message
}

const PAGE_SCRIPT = '/* the scripts of the page, by GoCoder */'

// pageText puts the script and the styles in the page, and before them what GoCoder needs there.
function pageText(page, script, styles, tailwind, site, config, before) {
  const add = function (parent, tag, set, first) {
    const element = Object.assign(page.createElement(tag), set)
    if (first) parent.prepend(element)
    else parent.append(element)
  }
  if (before) add(page.head, 'script', { textContent: before.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '\\x3C!--') }, true)
  add(page.head, 'script', { textContent: '(' + giveLocks + ')();\n' + gocoderConsole + '\n(' + inPage + ')(' + JSON.stringify(config || {}).replace(/</g, '\\x3c') + ')' }, true)
  // Requests go only to https addresses: not to this computer, as for Go programs (wasm/network.js).
  const policy = page.createElement('meta')
  policy.httpEquiv = 'Content-Security-Policy'
  policy.content = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https:; style-src 'unsafe-inline' https:; img-src https: data: blob:; font-src https: data:; connect-src https: wss:; frame-src https:; worker-src https: blob:; form-action 'none'"
  page.head.prepend(policy)
  // In a script or style element, its end tag would end it.
  // Tailwind's script builds the styles in the page, from a style element of its own type: see tailwindOf.
  if (tailwind) {
    add(page.head, 'script', { src: tailwind.address })
    if (tailwind.script) add(page.head, 'script', { type: 'module', textContent: tailwind.script.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '\\x3C!--') })
  }
  if (styles) add(page.head, 'style', Object.assign({ textContent: styles.replace(/<\/style/gi, '<\\/style') }, tailwind ? { type: 'text/tailwindcss' } : {}))
  // The site's functions come before the page's own script, which may ask them at once: see inSite.
  if (site) add(page.body, 'script', { type: 'module', textContent: site.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '\\x3C!--') })
  add(page.body, 'script', { type: 'module', textContent: PAGE_SCRIPT + ' await gocoderPageReady // its storage: see inPage\n' + script.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '\\x3C!--') })
  return '<!DOCTYPE html>\n' + page.documentElement.outerHTML
}

// gocoderConsole runs in the page, and in the frame of its Supabase functions: it tells GoCoder all that the console prints.
// show makes a text of a value.
function gocoderConsole(tell, show) {
  const counts = new Map(), times = new Map()
  const words = function (values) { return Array.from(values, show).join(' ') }
  const took = function (label, rest) { return times.has(label) ? [label + ': ' + (performance.now() - times.get(label)).toFixed(1) + ' ms'].concat(rest ? [rest] : []).join(' ') : 'there is no timer ' + label }
  // What each prints: [level, text], or null when it prints nothing.
  const prints = {
    table: function (value) { return ['log', show(value)] },
    dir: function (value) { return ['log', show(value)] },
    dirxml: function () { return ['log', words(arguments)] },
    group: function () { return arguments.length > 0 ? ['log', words(arguments)] : null },
    groupCollapsed: function () { return arguments.length > 0 ? ['log', words(arguments)] : null },
    trace: function () { return ['log', ('Trace: ' + words(arguments)).trim() + '\n' + String(new Error().stack).split('\n').slice(1).join('\n')] },
    assert: function (holds) { return holds ? null : ['error', ('Assertion failed: ' + words(Array.from(arguments).slice(1))).trim().replace(/:$/, '')] },
    count: function (label) { label = label === undefined ? 'default' : String(label); counts.set(label, (counts.get(label) || 0) + 1); return ['log', label + ': ' + counts.get(label)] },
    countReset: function (label) { counts.delete(label === undefined ? 'default' : String(label)); return null },
    time: function (label) { label = label === undefined ? 'default' : String(label); if (!times.has(label)) times.set(label, performance.now()); return null },
    timeLog: function (label) { return ['log', took(label === undefined ? 'default' : String(label), words(Array.from(arguments).slice(1)))] },
    timeEnd: function (label) { label = label === undefined ? 'default' : String(label); const text = took(label); times.delete(label); return ['log', text] },
  }
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) prints[level] = function () { return [level, words(arguments)] }
  Object.keys(prints).forEach(function (name) {
    const was = console[name]
    console[name] = function () {
      if (was) was.apply(console, arguments)
      const said = prints[name].apply(null, arguments)
      if (said) tell({ console: { level: said[0], text: said[1] } })
    }
  })
}

// inPage runs in the page, before its own scripts: it tells GoCoder of errors and the console, and runs
// the checks that GoCoder asks for. The page has no storage, as its origin is its own, so it gets one
// that lasts until it is built again.
function inPage(config) {
  const tell = function (message) { parent.postMessage(Object.assign({ gocoderPage: true }, message), '*') }
  const show = function (value) {
    if (value instanceof Error) return value.stack || String(value)
    if (typeof value === 'string') return value
    try { return JSON.stringify(value) || String(value) } catch (err) { return String(value) }
  }
  gocoderConsole(tell, show)
  addEventListener('error', function (event) {
    if (event.target && event.target !== window) {
      const from = event.target.src || event.target.href
      if (from) return tell({ error: 'could not load ' + from })
      // The page's script did not load, as one of its packages did not, and the browser does not say which:
      // each is loaded by itself, which tells which, and why.
      const addresses = Array.from(new Set((event.target.textContent || '').match(/https:\/\/esm\.sh\/[^"'\s`]+/g) || []))
      Promise.all(addresses.map(function (address) {
        return import(address).then(function () { return null }, function (err) {
          return decodeURIComponent(address.replace('https://esm.sh/', '').split('?')[0]) + ' (' + String(err && err.message || err) + ')'
        })
      })).then(function (failed) {
        failed = failed.filter(Boolean)
        tell({ error: failed.length ? 'could not load ' + failed.join('; ') : 'could not load one of the packages: is its version in package.json right?' })
      })
      return
    }
    tell({ error: event.error ? show(event.error) : event.message })
  }, true)
  addEventListener('unhandledrejection', function (event) { tell({ error: show(event.reason) }) })
  // A page here has no address of its own, and one that goes to another address would leave its frame
  // blank. A link to another address is not followed: the page says where it goes, without what is after
  // the ?, which often holds a key. A script that sends the page away, as for a sign-in at another site,
  // cannot be stopped, nor asked where to: the page tells GoCoder that it leaves, which then says so
  // in its place.
  addEventListener('click', function (event) {
    const link = event.target && event.target.closest && event.target.closest('a[href]')
    if (!link || event.defaultPrevented || link.hasAttribute('download') || !/^https?:$/.test(link.protocol)) return
    event.preventDefault()
    // A link to a place in the page, such as #pricing, would leave too, as the page has no address: it scrolls there.
    const place = link.getAttribute('href')
    if (place.startsWith('#')) {
      let to = null
      try { to = document.getElementById(decodeURIComponent(place.slice(1))) } catch (err) {}
      if (to) to.scrollIntoView()
      return
    }
    tell({ error: 'the page tried to go to ' + link.origin + link.pathname + ': a page here has no address of its own and cannot leave, so a link to another site does not work here' })
  })
  addEventListener('beforeunload', function () { tell({ leaving: true }) })
  addEventListener('securitypolicyviolation', function (event) { tell({ error: 'the page may not load ' + event.blockedURI + ' (' + event.effectiveDirective + ')' + (/^(https:|blob)/.test(event.blockedURI) ? '' : ': only https addresses') }) })
  // An address of the page's own site, such as /api/where, has no site to go to: the browser would ask
  // GoCoder's site for it, and get a page of GoCoder. Such a request fails, and the page says why,
  // without what is after the ?, which often holds a key.
  const home = new URL(document.baseURI).origin
  // location.origin is "null" here, so an address built from it, such as `${location.origin}/api/where`,
  // is null/api/where: it means the page's own site, /api/where (Doug 2026-12-16).
  const fromOrigin = function (address) { return /^null(\/|$)/.test(address) ? '/' + address.slice(5) : address }
  const ownPath = function (address) {
    try {
      const to = new URL(fromOrigin(address), document.baseURI)
      return to.origin === home ? to.pathname : null
    } catch (err) { return null }
  }
  const refuse = function (path) {
    const text = 'the page asked for ' + path + ', an address of its own site: ' + (window.gocoderSite
      ? 'there is no function of the site for it in the folder functions, and a page here has no other site, so the request fails'
      : 'a page here has no site of its own, so the request fails')
    tell({ console: { level: 'warn', text: text } })
    return text
  }
  // Requests to the Supabase functions that the project runs here go to GoCoder, which has them
  // answered in their own frame: see inBackend. config.edge is { base, names }, or nothing.
  const edge = config && config.edge
  const edgeAsks = new Map()
  const edgeStreams = new Map() // the answers that come in parts, as their parts come
  addEventListener('message', function (event) {
    const got = event.source === parent && event.data && event.data.edgeAnswer
    if (!got) return
    if (('chunk' in got || got.end) && edgeStreams.has(got.id)) {
      const c = edgeStreams.get(got.id)
      if ('chunk' in got) c.enqueue(got.chunk)
      if (got.end) { edgeStreams.delete(got.id); if (got.failed) c.error(new TypeError(got.failed)); else c.close() }
      return
    }
    if (!edgeAsks.has(got.id)) return
    const done = edgeAsks.get(got.id)
    edgeAsks.delete(got.id)
    const body = got.stream ? new ReadableStream({ start: function (c) { edgeStreams.set(got.id, c) } }) : got.body
    done(new Response([101, 204, 205, 304].indexOf(got.status) === -1 ? body : null, { status: got.status, statusText: got.statusText, headers: got.headers }))
  })
  // A Supabase function of the project that asks the project's own site gets the site functions, from
  // here: see siteRequest. none says that the site has no function for the path.
  addEventListener('message', async function (event) {
    const ask = event.source === parent && event.data && event.data.siteAsk
    if (!ask) return
    try {
      const served = window.gocoderSite ? await window.gocoderSite(new Request(ask.url, { method: ask.method, headers: ask.headers, body: /^(GET|HEAD)$/i.test(ask.method) ? undefined : ask.body })) : null
      if (!served) { tell({ siteAnswer: { id: ask.id, none: true } }); return }
      tell({ siteAnswer: { id: ask.id, status: served.status, statusText: served.statusText, headers: Array.from(served.headers), body: await served.arrayBuffer() } })
    } catch (err) { tell({ siteAnswer: { id: ask.id, failed: String(err && err.message || err) } }) }
  })
  const askEdge = function (name, request) {
    return (/^(GET|HEAD)$/i.test(request.method) ? Promise.resolve(null) : request.arrayBuffer()).then(function (body) {
      return new Promise(function (resolve) {
        const id = String(Math.random())
        edgeAsks.set(id, resolve)
        tell({ edge: { id: id, name: name, url: request.url, method: request.method, headers: Array.from(request.headers), body: body } })
      })
    })
  }
  const realFetch = window.fetch
  window.fetch = function (input, init) {
    if (!(input && input.url !== undefined)) input = fromOrigin(String(input))
    const address = input && input.url !== undefined ? input.url : String(input)
    if (edge && address.startsWith(edge.base)) {
      const name = address.slice(edge.base.length).split(/[/?#]/)[0]
      if (edge.names.indexOf(name) !== -1) { try { return askEdge(name, new Request(input, init)) } catch (err) { return Promise.reject(err) } }
    }
    const path = ownPath(address)
    if (path === null) return realFetch.apply(this, arguments)
    // The site's own functions answer, when the project has one for the path: see inSite.
    if (window.gocoderSite) {
      let served = null
      try { served = window.gocoderSite(input instanceof Request ? new Request(input, init) : new Request(new URL(address, document.baseURI).href, init)) } catch (err) { return Promise.reject(err) }
      if (served) return served.then(function (answer) { if (answer) return answer; throw new TypeError(refuse(path)) })
    }
    return Promise.reject(new TypeError(refuse(path)))
  }
  const realOpen = XMLHttpRequest.prototype.open
  XMLHttpRequest.prototype.open = function (method, address) {
    const path = ownPath(String(address))
    if (path !== null) throw new TypeError(refuse(path))
    return realOpen.apply(this, [method, fromOrigin(String(address))].concat(Array.prototype.slice.call(arguments, 2)))
  }
  // appendFile of the functions of the site: GoCoder adds to the file, and answers. See nodeFs and appendLog.
  const appends = new Map()
  window.gocoderAppend = function (file, data) {
    return new Promise(function (resolve, reject) {
      const id = String(Math.random())
      appends.set(id, { resolve: resolve, reject: reject })
      tell({ append: { id: id, file: file, data: data } })
    })
  }
  addEventListener('message', function (event) {
    const got = event.source === parent && event.data && event.data.appended
    const waits = got && appends.get(got.id)
    if (!waits) return
    appends.delete(got.id)
    if (got.failed) waits.reject(Object.assign(new Error(got.failed), { code: got.code }))
    else waits.resolve()
  })
  // The storage of the page: GoCoder keeps what the page puts in it while the page is open, and gives
  // it back when the page is built again, so that it shows as it was, such as signed in. The page's
  // own scripts wait for that: see gocoderPageReady in pageText.
  const stores = {}
  for (const name of ['localStorage', 'sessionStorage']) {
    const kept = stores[name] = new Map()
    const note = function (key, value) { tell({ store: { name: name, key: key, value: value } }) }
    Object.defineProperty(window, name, { configurable: true, value: {
      getItem: function (key) { return kept.has(String(key)) ? kept.get(String(key)) : null },
      setItem: function (key, value) { kept.set(String(key), String(value)); note(String(key), String(value)) },
      removeItem: function (key) { kept.delete(String(key)); note(String(key), null) },
      clear: function () { kept.clear(); note(null, null) },
      key: function (i) { return Array.from(kept.keys())[i] || null },
      get length() { return kept.size },
    } })
  }
  addEventListener('message', async function (event) {
    if (event.source !== parent || !event.data || event.data.check === undefined) return
    const answer = { id: event.data.id }
    try {
      const value = await new (async function () {}.constructor)(event.data.check)()
      answer.value = value === undefined ? null : JSON.parse(JSON.stringify(value))
    } catch (err) { answer.failed = String(err && err.message || err) }
    setTimeout(function () { tell({ answer: answer }) }, 50) // after the errors that the check caused, which come a moment later
  })
  // IndexedDB: a browser denies it to a page without an address of its own ("access to the Indexed Database
  // API is denied in this context"), and CaseReader keeps a recording not yet sent in it (Doug 2026-12-16).
  // The page gets one that lives in its memory, from fake-indexeddb: it holds while the page is open.
  // 6.2.2 bundled: 6.0.0 and 5 fail from esm.sh with "Class extends value undefined".
  const givenIndexedDB = import('https://esm.sh/fake-indexeddb@6.2.2?bundle').then(function (idb) {
    for (const name of ['indexedDB', 'IDBFactory', 'IDBDatabase', 'IDBTransaction', 'IDBObjectStore', 'IDBIndex', 'IDBCursor', 'IDBCursorWithValue',
      'IDBKeyRange', 'IDBRequest', 'IDBOpenDBRequest', 'IDBVersionChangeEvent']) {
      if (idb[name]) try { Object.defineProperty(window, name, { configurable: true, writable: true, value: idb[name] }) } catch (err) {}
    }
  }, function (err) { tell({ console: { level: 'warn', text: 'the page has no IndexedDB here: ' + String(err && err.message || err) } }) })
  // The scripts have run by then; React shows its first page shortly after.
  const givenStorage = new Promise(function (resolve) {
    const timer = setTimeout(resolve, 1000) // without GoCoder's answer the page starts with empty storage
    addEventListener('message', function (event) {
      if (event.source !== parent || !event.data || !event.data.stored) return
      for (const name in stores) for (const pair of event.data.stored[name] || []) stores[name].set(pair[0], pair[1])
      clearTimeout(timer)
      resolve()
    })
    tell({ hello: true })
  })
  window.gocoderPageReady = Promise.all([givenStorage, givenIndexedDB]).then(function () {})
  // The page of a Wails app, for its Go program: see wails.js.
  if (config.wails) {
    window.webkit = { messageHandlers: { external: { postMessage: function (text) { tell({ wails: String(text) }) } } } }
    addEventListener('message', function (event) {
      if (event.source === parent && event.data && typeof event.data.exec === 'string') (0, eval)(event.data.exec)
    })
  }
  addEventListener('load', function () { gocoderPageReady.then(function () { setTimeout(function () { tell({ loaded: true }) }, 100) }) })
}


// ---- What a page prints ----

const PAGE_LOG = 20000000   // characters that GoCoder keeps of what one page prints; each line counts for 100 more, for its place
const PAGE_LINES = 200      // lines that an answer has when it is not said from where, the newest
const PAGE_ANSWER = 100000  // characters in one answer
const PAGE_LEVELS = ['log', 'info', 'warn', 'error', 'debug']

// pageLog keeps all that a page prints, and its errors, whole and with their times. Over most characters the oldest lines
// go, and it says how many. A line is { n, at, level, text, thrown }: n counts up from 1, and thrown is of an error that
// nothing caught.
function pageLog(most) {
  let lines = [], head = 0 // the first that is still there
  let size = 0, made = 0, thrown = 0, firstError = ''
  const gone = { lines: 0, errors: 0, until: 0 }
  const isError = function (line) { return line.level === 'error' || !!line.thrown }
  const told = function (line, whole, from, to) {
    const text = from > 0 || to < whole.length ? whole.slice(from, to) : whole
    return Object.assign({ n: line.n, time: new Date(line.at).toISOString(), level: line.level, text: text }, line.thrown ? { thrown: true } : {},
      text.length < whole.length ? { from: from, length: whole.length } : {}, line.cut ? { cut: line.cut } : {})
  }
  return {
    add: function (level, text, isThrown) {
      // The level comes from the page, which can send any.
      const line = { n: ++made, at: Date.now(), level: PAGE_LEVELS.includes(level) ? level : 'log', text: text }
      if (text.length > most) { line.text = text.slice(0, most); line.cut = text.length }
      if (isThrown) { line.thrown = true; thrown++; if (thrown === 1) firstError = line.text }
      lines.push(line)
      size += line.text.length + 100
      while (size > most && lines.length - head > 1) {
        const old = lines[head]
        lines[head++] = undefined
        size -= old.text.length + 100
        gone.lines++
        if (isError(old)) gone.errors++
        gone.until = old.at
      }
      if (head > 1000 && head > lines.length / 2) { lines = lines.slice(head); head = 0 }
      return line
    },
    get count() { return made },
    get thrown() { return thrown },
    get firstError() { return firstError },
    someThrown: function (test) { for (let i = head; i < lines.length; i++) if (lines[i].thrown && test(lines[i].text)) return true; return false },
    // read gives { count, found, lines, gone, next }: the lines that fit options.level, options.grep and options.fit, from the
    // line options.from on, or else the newest. next is where to go on: { from, at }, with at the place in a long line.
    // options.hide changes the text of each line before anything is searched or cut: from, at and length are of that text.
    read: function (options) {
      const hidden = new Map()
      const textOf = function (line) {
        if (!options.hide) return line.text
        if (!hidden.has(line)) hidden.set(line, options.hide(line.text))
        return hidden.get(line)
      }
      const fits = function (line) { return (!options.level || (options.level === 'error' ? isError(line) : line.level === options.level)) && (!options.grep || options.grep.test(textOf(line))) && (!options.fit || options.fit(line)) }
      const result = { count: made, found: 0, lines: [] }
      if (gone.lines > 0) result.gone = { lines: gone.lines, errors: gone.errors, until: new Date(gone.until).toISOString() }
      const newest = options.from === undefined
      const found = []
      for (let i = head; i < lines.length; i++) if ((newest || lines[i].n >= options.from) && fits(lines[i])) found.push(lines[i])
      result.found = found.length
      let room = options.room || PAGE_ANSWER
      if (newest) {
        const list = []
        for (let i = found.length - 1; i >= 0 && list.length < PAGE_LINES; i--) {
          const text = textOf(found[i])
          if (text.length > room && list.length > 0) break
          list.unshift(told(found[i], text, 0, room))
          if (text.length > room) { result.next = { from: found[i].n, at: room }; break }
          room -= text.length
        }
        result.lines = list
        return result
      }
      for (let i = 0; i < found.length; i++) {
        const start = found[i].n === options.from ? options.at || 0 : 0
        const text = textOf(found[i]), left = text.length - start
        if (i > 0 && left > room || result.lines.length >= 1000) { result.next = { from: found[i].n, at: 0 }; break }
        result.lines.push(told(found[i], text, start, start + room))
        if (left > room) { result.next = { from: found[i].n, at: start + room }; break }
        room -= left
      }
      return result
    },
  }
}

// noteLines shows what a page prints in the output box with line, of outputLines: many at once, and the newest 1000. It
// says how many came before. now shows those that wait.
const NOTES_SHOWN = 1000, NOTE_LONG = 2000 // lines, and characters of one: all of it is in the log
function noteLines(line) {
  const output = document.querySelector('#output')
  let waiting = [], shown = [], before = 0, banner = null, timer = null
  const now = function () {
    clearTimeout(timer)
    timer = null
    if (!line.current()) { waiting = []; return }
    if (waiting.length > NOTES_SHOWN) { before += waiting.length - NOTES_SHOWN; waiting = waiting.slice(-NOTES_SHOWN) }
    for (const note of waiting) {
      line(note.text.length > NOTE_LONG ? note.text.slice(0, NOTE_LONG) + ' … (' + note.text.length + ' characters)' : note.text, note.level === 'error' ? '#b00020' : note.level === 'warn' ? '#8a6100' : '')
      shown.push(output.lastElementChild)
    }
    waiting = []
    while (shown.length > NOTES_SHOWN) { shown.shift().remove(); before++ }
    if (before === 0) return
    if (!banner) { banner = document.createElement('div'); banner.style.cssText = 'flex-basis: 100%; color: #8a6100' }
    banner.textContent = before.toLocaleString('en-US') + ' earlier lines of the page are not shown here. Agents can read them with gocoder.web.console.'
    if (banner.nextSibling !== shown[0]) output.insertBefore(banner, shown[0])
  }
  return {
    add: function (text, level) { waiting.push({ text: text, level: level }); if (timer === null) timer = setTimeout(now, 100) },
    clear: function () { waiting = []; shown = []; before = 0; banner = null; output.textContent = '' },
    now: now,
  }
}

// What GoCoder says of a page whose script sent it to another address: see inPage.
const LEFT_PAGE = 'the page went to another address, which a page here cannot do, as it has no address of its own: a sign-in at another site, such as with Apple or Google, does not work here'

// Only bare public GitHub repository links opt in. Versioned Go modules and shares keep their handlers.
function linkedRepo(hash) {
  const match = /^#github\.com\/([a-z0-9][a-z0-9-]{0,38}\/[\w.-]{1,100})$/i.exec(hash)
  return match && !/\/(\.|\.\.)$|\.zip$/i.test(match[1]) ? match[1] : ''
}

function trustRepo(repo) {
  return new Promise(function (resolve) {
    const dialog = document.createElement('dialog')
    dialog.innerHTML = '<form method="dialog"><h2>Do you trust this project?</h2><strong></strong><p>GoCoder will download this project. Web pages run automatically<br>in a sandbox and can contact other sites. Go projects open for editing.</p><button autofocus>Cancel</button> <button value="open">Trust and open</button></form>'
    dialog.querySelector('strong').textContent = 'github.com/' + repo
    dialog.onclose = function () { dialog.remove(); resolve(dialog.returnValue === 'open') }
    document.body.append(dialog)
    dialog.showModal()
  })
}

async function linkedFiles(repo, request) {
  const api = 'https://api.github.com/repos/' + repo
  const options = { credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' }
  const response = await request(api + '/git/trees/HEAD?recursive=1', options)
  if (!response.ok) throw new Error('GitHub returned ' + response.status + (response.status === 403 || response.status === 429 ? ' (access denied or rate limit)' : ''))
  const tree = await response.json()
  const blobs = tree.tree.filter(f => f.type === 'blob' && /^100(644|755)$/.test(f.mode))
  const names = new Set(blobs.map(f => f.path))
  if (names.has('go.mod') || names.has('main.go')) return null
  const script = ['index.js', 'main.js', 'app.js', 'index.mjs', 'main.mjs'].find(name => names.has(name))
  if (!names.has('index.html') && !script) return null
  const list = blobs.filter(f => !/(^|\/)(\.|node_modules\/)/.test(f.path) &&
    (f.path === 'index.html' || Object.hasOwn(WEB_LOADERS, f.path.split('.').pop().toLowerCase())))
  if (tree.truncated || list.length > 150 || list.reduce((sum, f) => sum + f.size, 0) > 10000000) throw new Error('This web project exceeds 150 files or 10 MB.')
  for (const f of list) checkPath('GitHub', f.path)
  const files = Object.create(null)
  // Blob URLs pin every file to the tree we inspected, even if HEAD moves during download.
  async function download() {
    while (list.length) {
      const f = list.pop()
      const result = await request(api + '/git/blobs/' + f.sha, { ...options, headers: { Accept: 'application/vnd.github.raw+json' } })
      if (!result.ok) throw new Error('Could not fetch ' + f.path + ' (GitHub ' + result.status + ')')
      const bytes = new Uint8Array(await result.arrayBuffer())
      if (bytes.length !== f.size) throw new Error('Incomplete download of ' + f.path)
      files[f.path] = WEB_LOADERS[f.path.split('.').pop().toLowerCase()] === 'dataurl' ? bytes : new TextDecoder().decode(bytes)
    }
  }
  await Promise.all(Array.from({ length: 6 }, download))
  if (!names.has('index.html')) files['index.html'] = '<!doctype html><body><script type="module" src="./' + script + '"></script>'
  return files
}

let linkAttempt = 0
async function openLinkedRepo(repo, openGo, ask = trustRepo, request = fetch) {
  const attempt = ++linkAttempt
  const hash = location.hash
  const current = () => attempt === linkAttempt && location.hash === hash
  const output = document.querySelector('#output')
  try {
    if (!await ask(repo)) {
      if (current()) history.replaceState(history.state, '', location.pathname + location.search)
      return
    }
    if (!current()) return
    output.textContent = 'Opening ' + repo + ' …'
    const files = await linkedFiles(repo, request)
    if (!current()) return
    if (!files) return openGo()
    const name = 'web-' + repo.split('/')[1].replace(/[^a-z0-9_-]/gi, '-').slice(0, 36).toLowerCase() + '-' + crypto.randomUUID().slice(0, 8)
    if (easyfs.exists('/' + projectFolder(name))) throw new Error('Project already exists.')
    const dir = makeProject(name)
    addressFolder = dir
    writeProject(dir, files)
    if (typeof goLs === 'function') { // lightweight tests have no Go file browser
      showFiles()
      pathOpen(dir + '/index.html')
    }
    output.textContent = ''
    await webPage.run(dir)
    return name
  } catch (err) {
    if (current()) {
      output.textContent = 'Could not open ' + repo + '. ' + err.message + '. Open the link again to retry.'
      history.replaceState(history.state, '', location.pathname + location.search)
    }
  }
}

// Handle these before the general module hash listener in share.js.
window.addEventListener('hashchange', function (event) {
  const repo = linkedRepo(location.hash)
  if (!repo) return
  event.stopImmediatePropagation()
  engineFirstReady.then(function () {
    openLinkedRepo(repo, function () {
      addressFolder = 'home/src/github.com/' + repo
      if (easyfs.exists('/' + addressFolder)) openModule(addressFolder)
      else importModule('github.com/' + repo, openModule)
    })
  })
}, true)

const webPage = (function () {
  let panel = null
  let tabs = null // the tabs Code and Page, while a page shows
  let sizer = null
  // What the pages put in their localStorage and sessionStorage, by their folders, while they are open:
  // it can hold the sign-in of a page. It is kept in memory, and in the session storage of this tab, so
  // that it outlasts a reload of GoCoder, such as the one after a commit of GoCoder's own is approved, and
  // goes when the tab is closed. Not in localStorage, which would keep a sign-in for good.
  const STORED = 'gocoder.pageStorage'
  const keptStorage = new Map()
  let keepTimer = null
  let lastKept = 0, notKept = 0 // when it was last saved, and since then how many characters did not fit, or 0
  // sayFull tells the page that shows, once, that its storage does not outlast a load of GoCoder.
  function sayFull() {
    if (!notKept || !shown || shown.toldFull) return
    shown.toldFull = true
    noteOf(shown, 'GoCoder: the storage of the pages of this tab has ' + notKept + ' characters, and the browser has no room for it. This page has all of its storage now. When GoCoder loads again, the page goes on with ' +
      (lastKept ? 'what was saved at ' + new Date(lastKept).toISOString() + ', which is older.' : 'none of it, or with what was saved before GoCoder last loaded.'), 'warn')
  }
  function loadKept() {
    keptStorage.clear()
    try {
      const all = JSON.parse(sessionStorage.getItem(STORED)) || {}
      for (const dir in all) keptStorage.set(dir, { localStorage: new Map(all[dir].localStorage), sessionStorage: new Map(all[dir].sessionStorage) })
    } catch (err) {} // nothing kept, or the browser does not give the storage
  }
  function saveKept() {
    clearTimeout(keepTimer)
    keepTimer = null
    try {
      const all = {}
      keptStorage.forEach(function (store, dir) { all[dir] = { localStorage: Array.from(store.localStorage), sessionStorage: Array.from(store.sessionStorage) } })
      const text = keptStorage.size > 0 ? JSON.stringify(all) : ''
      try {
        if (text) sessionStorage.setItem(STORED, text)
        else sessionStorage.removeItem(STORED)
        lastKept = Date.now()
        notKept = 0
        if (shown) shown.toldFull = false
      } catch (err) { // too much for the browser: it stays in memory
        notKept = text.length
        sayFull()
      }
    } catch (err) {}
  }
  function keepSoon() {
    if (keepTimer === null) keepTimer = setTimeout(saveKept, 200)
  }
  window.addEventListener('pagehide', saveKept)
  loadKept()
  // The page that was open, when GoCoder reloads for a commit of its own, opens again once it has loaded:
  // the reload closed it, and the person had to press Run (Doug 2026-12-16). Once only, in this tab.
  const REOPEN = 'gocoder.pageToReopen'
  const reopen = {
    remember: function () {
      try { if (panel) sessionStorage.setItem(REOPEN, panel.dataset.dir); else sessionStorage.removeItem(REOPEN) } catch (err) {}
    },
    restore: function (session, hash) {
      if (!session.locked || hash) return ''
      return this.open(session)
    },
    open: function (session = checkout) {
      let dir = null
      try { dir = sessionStorage.getItem(REOPEN); sessionStorage.removeItem(REOPEN) } catch (err) {}
      if (!dir || !session.contains(dir) || wailsAppOf(dir) || !easyfs.exists('/' + dir + '/index.html')) return '' // the program of a Wails app has ended
      runPage(dir)
      return dir
    },
  }
  const windows = new Map() // the windows of Wails apps, by the folder of their page: { title, script, receive }
  let shown = null // the page that shows: { frame, find, log, loaded, answers, onNote }
  let pageBefore = null // { dir, log } of the one that showed before it, or was closed

  const style = document.createElement('style')
  style.textContent = [
    // The page shows in the place of the code, under the tabs Code and Page, as there is no room beside it.
    '#codePageTabs { display: flex; gap: 4px; align-items: flex-end; padding: 3px 6px 0; background: #eee; border-bottom: 1px solid #ccc; font: 13px system-ui, sans-serif }',
    '#codePageTabs [role="tab"] { font: inherit; padding: 2px 12px; border: 1px solid #bbb; border-bottom: 0; border-radius: 5px 5px 0 0; background: #e2e2e2; cursor: pointer; margin-bottom: -1px; max-width: 40%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }',
    '#codePageTabs [role="tab"][aria-selected="true"] { background: #fff; font-weight: 600 }',
    '#codePageTabs .wpSpace { flex: 1 }',
    '#codePageTabs .wpTool { font: inherit; padding: 1px 8px; margin-bottom: 3px; border: 1px solid #999; border-radius: 4px; background: #fff; cursor: pointer }',
    '#webPage { position: absolute; z-index: 5; display: flex; flex-direction: column; background: #fff }',
    '#webPage iframe { flex: 1; width: 100%; min-height: 0; border: 0 }',
    'body.wpPageShown .CodeMirror { visibility: hidden }',
    'body:not(.wpPageShown) #webPage { display: none }',
  ].join('\n')
  document.head.appendChild(style)

  // The Supabase functions of the page's project, when it runs them here: see inBackend. Their frame is
  // made at the first request, beside the page's, and each function is built at its first request.
  const BACKEND_POLICY = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https: blob:; connect-src https: wss:; worker-src https: blob:"
  function noteOf(page, text, level) {
    const line = page.log.add(level, page.find(String(text)))
    if (page.onNote) page.onNote(line.text, line.level)
  }
  // failedOf notes an error of the page that nothing caught.
  function failedOf(page, text) {
    page.log.add('error', text, true)
    if (page.onNote) page.onNote(text, 'error')
  }
  function startBackend(page) {
    const edge = page.edge
    const frame = document.createElement('iframe')
    frame.title = 'The Supabase functions of the page'
    frame.className = 'wpBackend'
    frame.setAttribute('sandbox', 'allow-scripts') // without allow-same-origin, as the page: it cannot reach GoCoder
    frame.setAttribute('aria-hidden', 'true')
    frame.tabIndex = -1
    // In view, though not seen: the timers of a frame out of view are slowed.
    frame.style.cssText = 'position: absolute; left: 0; top: 0; width: 10px; height: 10px; flex: none; border: 0; opacity: 0; pointer-events: none'
    edge.ready = new Promise(function (resolve) { edge.isReady = resolve })
    frame.srcdoc = '<!DOCTYPE html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + BACKEND_POLICY + '"><script>(' + giveLocks + ')();\n' + gocoderConsole + '\n' + supabaseAddress + '\n' + denoRead + '\n' + edgeAsksFirst + '\n' + edgeOutside + '\n' + siteRequest + '\n(' + inBackend + ')(' +
      JSON.stringify({ env: edge.env, base: edge.base, names: edge.names, site: edge.base.slice(0, -'/functions/v1/'.length), proxy: typeof PROXY === 'string' ? PROXY : '' }).replace(/</g, '\\x3c') + ')</' + 'script>'
    edge.frame = frame
    panel.appendChild(frame)
  }
  // serveEdge has the function name of the page's project answer the request req, and gives reply its answer.
  async function serveEdge(page, req, reply) {
    const edge = page.edge
    const name = String(req.name)
    try {
      if (!edge || edge.names.indexOf(name) === -1) throw new Error('the project has no such function')
      if (!edge.frame) startBackend(page)
      await edge.ready
      if (!edge.built.has(name)) edge.built.set(name, buildEdge(edge.files, name))
      const code = await edge.built.get(name)
      if (shown !== page) return
      const id = String(Math.random())
      // The parts of an answer that comes in parts, with the id of the request they answer.
      edge.parts.set(id, function (part) { reply(Object.assign({}, part, { id: req.id })) })
      const answer = await new Promise(function (resolve) {
        edge.waiting.set(id, resolve)
        edge.frame.contentWindow.postMessage({ run: { id: id, name: name, code: edge.sent.has(name) ? null : code, url: req.url, method: req.method, headers: req.headers, body: req.body } }, '*')
        edge.sent.add(name)
      })
      if (!answer.stream) edge.parts.delete(id)
      // It did not load, such as when a package could not be had: the next request loads it again. A browser
      // keeps that a module failed for as long as the frame is there, so that gets a new one, once no other
      // function is at work in it.
      if (answer.unloaded) {
        edge.sent.delete(name)
        if (edge.waiting.size === 0 && edge.parts.size === 0 && edge.frame) {
          edge.frame.remove()
          edge.frame = null
          edge.sent.clear()
        }
      }
      reply(Object.assign({}, answer, { id: req.id }))
    } catch (err) {
      const text = 'supabase/functions/' + name + ' does not run here: ' + err.message
      noteOf(page, text, 'error')
      reply({ id: req.id, status: 500, statusText: '', headers: [['content-type', 'text/plain; charset=utf-8']], body: new TextEncoder().encode(text).buffer })
    }
  }
  addEventListener('message', function (event) {
    const page = shown
    const edge = page && page.edge
    if (!edge || !edge.frame || event.source !== edge.frame.contentWindow || !event.data || !event.data.gocoderBackend) return
    const data = event.data
    if (data.ready) edge.isReady()
    if (data.console) noteOf(page, data.console.text, String(data.console.level))
    if (data.answer && edge.waiting.has(data.answer.id)) { const done = edge.waiting.get(data.answer.id); edge.waiting.delete(data.answer.id); done(data.answer) }
    if (data.answerPart && edge.parts.has(data.answerPart.id)) { const pass = edge.parts.get(data.answerPart.id); if (data.answerPart.end) edge.parts.delete(data.answerPart.id); pass(data.answerPart) }
    if (data.edge) serveEdge(page, data.edge, function (answer) { if (shown === page && edge.frame) edge.frame.contentWindow.postMessage({ edgeAnswer: answer }, '*') })
    if (data.outside) proxyAnswer(function (url, options) { return fetch(url, options) }, typeof PROXY === 'string' ? PROXY : '', data.outside).then(function (answer) { if (shown === page && edge.frame) edge.frame.contentWindow.postMessage({ outsideAnswer: answer }, '*') })
    // A function asks the project's own site: the page has its site functions (see siteRequest).
    if (data.site) {
      if (page.frame && !page.left) page.frame.contentWindow.postMessage({ siteAsk: data.site }, '*')
      else edge.frame.contentWindow.postMessage({ siteAnswer: { id: data.site.id, none: true } }, '*')
    }
  })

  addEventListener('message', function (event) {
    if (!shown || event.source !== shown.frame.contentWindow || !event.data || !event.data.gocoderPage) return
    const data = event.data
    if (data.siteAnswer && shown.edge && shown.edge.frame) shown.edge.frame.contentWindow.postMessage({ siteAnswer: data.siteAnswer }, '*')
    if (data.edge && !shown.left) { const page = shown; serveEdge(page, data.edge, function (answer) { if (shown === page && !page.left) page.frame.contentWindow.postMessage({ edgeAnswer: answer }, '*') }) }
    if (data.append && !shown.left) {
      const page = shown, ask = data.append
      appendLog(page.dir, ask.file, ask.data).then(function () { return { id: ask.id } }, function (err) { return { id: ask.id, failed: err.message, code: err.code } })
        .then(function (answer) { if (shown === page && !page.left) page.frame.contentWindow.postMessage({ appended: answer }, '*') })
    }
    if (data.error !== undefined) failedOf(shown, shown.find(String(data.error)) || 'an error without a text')
    // Tailwind's script (see tailwindOf) warns that it is not for production, which a page here is not.
    if (data.console && /^cdn\.tailwindcss\.com should not be used in production/.test(String(data.console.text))) return
    if (data.console) noteOf(shown, data.console.text, String(data.console.level))
    if (data.loaded) shown.loaded()
    if (shown.window && !shown.left) {
      if (data.loaded) shown.window.receive('DomReady')
      if (typeof data.wails === 'string') shown.window.receive(data.wails)
    }
    // The page starts, and gets the storage that GoCoder kept for it: once for each time GoCoder puts
    // the page in the frame, so that another site, should the frame get there, is not given it.
    if (data.hello && !shown.greeted && !shown.left) {
      shown.greeted = true
      shown.frame.contentWindow.postMessage({ stored: { localStorage: Array.from(shown.store.localStorage), sessionStorage: Array.from(shown.store.sessionStorage) } }, '*')
    }
    if (data.store && shown.store[data.store.name] instanceof Map && !shown.left) {
      const store = shown.store[data.store.name]
      if (data.store.key === null) store.clear()
      else if (data.store.value === null) store.delete(String(data.store.key))
      else store.set(String(data.store.key), String(data.store.value))
      keepSoon()
    }
    if (data.leaving && !shown.left) {
      // Its frame would be blank, or show what another site answers: it says what happened instead.
      shown.left = true
      failedOf(shown, LEFT_PAGE)
      Array.from(shown.answers.values()).forEach(function (answer) { answer({ failed: LEFT_PAGE }) })
      shown.frame.srcdoc = '<!DOCTYPE html><meta charset="utf-8"><body style="font: 15px/1.5 system-ui, sans-serif; padding: 2em; color: #333; max-width: 34em">' +
        '<p><b>The page went to another address.</b></p><p>A page in GoCoder has no address of its own, so it cannot go to another site and come back: a sign-in at another site, such as with Apple or Google, does not work here.</p>' +
        '<button type="button" style="font: inherit; padding: 4px 12px" onclick="parent.postMessage({ gocoderPage: true, again: true }, \'*\')">Show the page again</button>'
    }
    if (data.again && shown.left) {
      shown.left = false
      shown.greeted = false
      shown.frame.srcdoc = shown.html
    }
    if (data.answer && shown.answers.has(data.answer.id)) shown.answers.get(data.answer.id)(data.answer)
  })

  // openPanel shows the page of dir in the place of the code: the tabs Code and Page go above the
  // editor, and the page over it, as large as it, while the code stays where it is under it.
  function openPanel(dir) {
    if (!panel) {
      const code = editor.getWrapperElement()
      const box = code.parentElement
      tabs = document.createElement('div')
      tabs.id = 'codePageTabs'
      tabs.setAttribute('role', 'tablist')
      tabs.innerHTML = '<button type="button" role="tab" class="wpCode">Code</button><button type="button" role="tab" class="wpPage" title="The page of the project">Page: <b></b></button>' +
        '<span class="wpSpace"></span><button type="button" class="wpTool wpAgain" title="Build the page again">Build again</button>' +
        '<button type="button" class="wpTool wpClose" aria-label="Close the page" title="Close the page">✕</button>'
      tabs.querySelector('.wpCode').onclick = function () { showPage(false) }
      tabs.querySelector('.wpPage').onclick = function () { showPage(true) }
      tabs.querySelector('.wpAgain').onclick = function () { runPage(panel.dataset.dir) }
      tabs.querySelector('.wpClose').onclick = close
      panel = document.createElement('div')
      panel.id = 'webPage'
      panel.setAttribute('role', 'region')
      panel.setAttribute('aria-label', 'The page of the project')
      if (getComputedStyle(box).position === 'static') box.style.position = 'relative'
      box.insertBefore(tabs, code)
      box.appendChild(panel)
      sizer = new ResizeObserver(place)
      sizer.observe(code)
      window.addEventListener('resize', place)
    }
    panel.dataset.dir = dir
    tabs.querySelector('b').textContent = windows.has(dir) ? windows.get(dir).title : dir.split('/').pop()
    showPage(true)
  }

  // place puts the page where the code is, as large as it.
  function place() {
    if (!panel) return
    const code = editor.getWrapperElement()
    const box = code.parentElement.getBoundingClientRect()
    const at = code.getBoundingClientRect()
    Object.assign(panel.style, { left: at.left - box.left + 'px', top: at.top - box.top + 'px', width: at.width + 'px', height: at.height + 'px' })
  }

  // showPage shows the page (on) or the code; the page runs on while the code shows.
  function showPage(on) {
    if (!panel) return
    document.body.classList.toggle('wpPageShown', on)
    tabs.querySelector('.wpCode').setAttribute('aria-selected', String(!on))
    tabs.querySelector('.wpPage').setAttribute('aria-selected', String(on))
    if (on) place()
    else editor.refresh()
  }

  // A file, or the place of an error in the output, is in the code: it shows again.
  document.addEventListener('click', function (event) {
    if (panel && event.target.closest && event.target.closest('#output a, #fileDirs button[data-path]:not([data-folder])')) showPage(false)
  }, true)

  // close takes the page away. That of a Wails app that runs is asked first, as its OnBeforeClose can say no:
  // the program closes it when it ends (appWindow.close).
  function close() {
    if (!panel) return
    if (shown && shown.window && running > 0) {
      shown.window.receive('Close')
      return
    }
    keptStorage.delete(panel.dataset.dir) // a page that is closed starts anew, such as signed out
    saveKept()
    sizer.disconnect()
    window.removeEventListener('resize', place)
    tabs.remove()
    panel.remove()
    const win = shown && shown.window
    if (shown) pageBefore = { dir: shown.dir, log: shown.log, built: shown.built }
    panel = tabs = shown = null
    if (win) leaveWindow(win)
    document.body.classList.remove('wpPageShown')
    editor.refresh()
  }

  // leaveWindow tells a Wails app that its window is closed, which ends its program.
  function leaveWindow(win) {
    for (const [dir, w] of windows) if (w === win) windows.delete(dir)
    win.receive('Close')
  }

  // windowGone asks the Wails app whose window shows to close it, for another page in its place, and waits for that.
  async function windowGone(win) {
    const isThere = function () { return shown && shown.window && shown.window !== win }
    if (!isThere()) return
    if (running === 0) return leaveWindow(shown.window)
    const title = shown.window.title
    shown.window.receive('Close')
    for (const end = Date.now() + 5000; isThere() && Date.now() < end;) await new Promise(function (resolve) { setTimeout(resolve, 50) })
    if (isThere()) throw new ApiError('busy', 'the window of "' + title + '" is still open', 'Close it, or end the program with Stop, and show the page again.')
  }

  // What wails.js does with the window of an app, whose page is in the folder dir.
  const isShown = function (dir) { return shown !== null && shown.window !== null && shown.window === windows.get(dir) }
  const appWindow = {
    open: async function (dir, win) {
      if (isShown(dir)) leaveWindow(shown.window)
      windows.set(dir, win)
      try {
        return await showFolder(dir, {})
      } catch (err) {
        if (windows.get(dir) === win) windows.delete(dir)
        throw err
      }
    },
    exec: function (dir, script) { if (isShown(dir) && !shown.left) shown.frame.contentWindow.postMessage({ exec: script }, '*') },
    reload: function (dir) { if (isShown(dir)) showFolder(dir, {}).catch(function (err) { console.error(err) }) },
    title: function (dir, text) {
      if (!windows.has(dir)) return
      windows.get(dir).title = text
      if (isShown(dir)) tabs.querySelector('b').textContent = text
    },
    size: function (dir) { return isShown(dir) ? [shown.frame.clientWidth, shown.frame.clientHeight] : [0, 0] },
    close: function (dir) {
      const there = isShown(dir)
      windows.delete(dir) // also when its page is still being built, which then does not show: see showFolder
      if (there) { shown.window = null; close() }
    },
  }

  // ask runs the text of a function's body in the page, and resolves to its answer.
  function ask(page, check, ms) {
    const id = String(Math.random())
    if (page.left) return Promise.resolve({ failed: LEFT_PAGE }) // nothing is there to answer
    return new Promise(function (resolve) {
      const timer = setTimeout(function () { resolve({ failed: 'the page gave no answer in ' + ms / 1000 + ' s' }) }, ms)
      page.answers.set(id, function (answer) { clearTimeout(timer); resolve(answer) })
      page.frame.contentWindow.postMessage({ check: check, id: id }, '*')
    }).finally(function () { page.answers.delete(id) })
  }

  function readFiles(dir) {
    const files = {}
    projectFiles(dir).forEach(function (name) {
      const path = '/' + dir + '/' + name
      const loader = WEB_LOADERS[name.split('.').pop().toLowerCase()]
      if (loader === 'dataurl') files[name] = easyfs.readFile(path)
      else if (loader || name === 'index.html' || name.startsWith('.env') || name === '.dev.vars' || name === 'supabase/functions/.env') files[name] = easyfs.readTextFile(path)
    })
    return files
  }

  // programOf compiles the C and C++ files that the page of the folder dir imports.
  const programOf = function (dir) { return function (file) { return ccode.forPage(dir + '/' + file) } }

  // Packages that need require as esm.sh gives them, which it then gives bundled, by the folder of the page.
  const bundledPackages = new Map()

  // showFolder builds the page of the folder dir and shows it. onNote(text, level) gets the errors and
  // the lines of the console as they come.
  async function showFolder(dir, options, onNote, again) {
    const began = performance.now()
    fileStore.saveEditor()
    if (!bundledPackages.has(dir)) bundledPackages.set(dir, new Set())
    const bundled = bundledPackages.get(dir)
    const files = readFiles(dir)
    const win = windows.get(dir)
    // The project's Secrets from Supabase setting, when it has one: asked once while this page is open.
    const remote = typeof supaSecretsOf === 'function' ? await supaSecretsOf(dir, !!options.freshSecrets) : null
    const built = await buildPage(files, options.env, bundled, options.path, remote, win && win.script, false, programOf(dir)) // when it fails, the page of the last good build stays
    const timing = { build: Math.round(performance.now() - began) }
    await windowGone(win)
    if (win && windows.get(dir) !== win) throw new ApiError('stopped', 'the program ended before its page was built')
    openPanel(dir)
    const frame = document.createElement('iframe')
    frame.title = 'The page of ' + dir.split('/').pop()
    frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals') // without allow-same-origin: see above
    if (!keptStorage.has(dir)) keptStorage.set(dir, { localStorage: new Map(), sessionStorage: new Map() })
    if (shown && !again) pageBefore = { dir: shown.dir, log: shown.log, built: shown.built }
    const page = shown = { dir: dir, built: Date.now(), frame: frame, html: built.html, left: false, greeted: false, store: keptStorage.get(dir), find: built.find, log: pageLog(PAGE_LOG), answers: new Map(), onNote: onNote, window: win || null,
      edge: built.edge ? Object.assign({ files: files, frame: null, built: new Map(), sent: new Set(), waiting: new Map(), parts: new Map() }, built.edge) : null }
    sayFull() // it is still so for a page that was built again
    const loaded = new Promise(function (resolve) {
      const timer = setTimeout(function () { resolve(false) }, 30000)
      page.loaded = function () { clearTimeout(timer); resolve(true) }
    })
    frame.srcdoc = built.html
    panel.querySelectorAll('iframe').forEach(function (old) { old.remove() }) // the page before, and the frame of its functions
    panel.appendChild(frame)
    const result = { ok: false, error: null, packages: built.packages, warnings: built.warnings, errors: [], console: [], timing: timing }
    const inTime = await loaded
    if (shown !== page) throw new ApiError('stopped', 'the page was closed, or built again, while it loaded')
    if (!inTime) failedOf(page, 'the page did not load in 30 s')
    timing.load = Math.round(performance.now() - began) - timing.build
    // A package written for Node needs require, which esm.sh leaves in unless it bundles it, as Vite
    // would. Each package is loaded by itself in the page to find those, which are then bundled.
    if (!again && page.log.someThrown(function (e) { return /require is not defined/.test(e) })) {
      const addresses = built.packages.filter(function (a) { return !a.includes('?bundle') })
      const found = await ask(page, 'const out = []\nfor (const a of ' + JSON.stringify(addresses) + ') { try { await import(a) } catch (e) { if (/require is not defined/.test(String(e && e.message))) out.push(a) } }\nreturn out', 60000)
      const names = (found.value || []).map(function (a) { return decodeURIComponent(a.slice(PACKAGE_SITE.length)).replace(/^((?:@[^/]+\/)?[^@/]+)@.*$/, '$1') })
      if (names.length > 0) {
        names.forEach(function (name) { bundled.add(name) })
        // What the first page said is gone with it: Run shows only the new one's.
        if (onNote) onNote(names.join(', ') + (names.length > 1 ? ' need' : ' needs') + ' require: GoCoder gets ' + (names.length > 1 ? 'them' : 'it') + ' bundled, as Vite would, and builds the page again.', 'again')
        return showFolder(dir, options, onNote, true)
      }
    }
    if (bundled.size > 0) result.bundled = Array.from(bundled).sort()
    // While the panel is not in front, the browser draws it about once a second. A page that is not drawn
    // yet has no boxes, and its text then is all that is in it, with its scripts: so wait for its boxes.
    result.text = (await ask(page, 'const drawn = function () { return document.body.getClientRects().length > 0 || getComputedStyle(document.body).display === "none" }\n' +
      'for (let i = 0; i < 60 && !drawn(); i++) await new Promise(function (resolve) { setTimeout(resolve, 50) })\nreturn document.body.innerText', 5000)).value
    if (options.check !== undefined) {
      const body = typeof options.check === 'function' ? 'return (' + options.check + ')()' : options.check
      const answer = await ask(page, body, options.timeout === undefined ? 10000 : options.timeout)
      result.check = answer.failed === undefined ? { ok: true, value: answer.value } : { ok: false, error: { kind: 'check', message: answer.failed } }
    }
    timing.total = Math.round(performance.now() - began)
    // The newest of each, and how many there are: read gives the rest, also those that come later.
    const printed = page.log.read({ fit: function (line) { return !line.thrown } }), failed = page.log.read({ fit: function (line) { return !!line.thrown } })
    result.console = printed.lines
    result.consoleCount = page.log.count - page.log.thrown
    result.errors = failed.lines.map(function (line) { return line.text })
    result.errorCount = page.log.thrown
    if (result.consoleCount > printed.lines.length || result.errorCount > failed.lines.length || printed.next || failed.next) result.hint = 'console and errors have the newest ones only: gocoder.web.console({ from: 1 }) reads all of them.'
    if (page.log.thrown > 0) result.error = { kind: 'page', message: page.log.firstError.slice(0, 2000) }
    else if (result.check && !result.check.ok) result.error = result.check.error
    result.ok = result.error === null
    return result
  }

  // show is gocoder.web.show: it builds the page of a project and shows it. files and edits change the
  // project first. check is a function, or the text of its body, that runs in the page, such as one
  // that clicks a button and returns what the page then says.
  async function show(options) {
    if (!options || typeof options !== 'object') throw new TypeError('gocoder.web.show: give { project: name }')
    checkOptions('gocoder.web.show', options, ['project', 'files', 'edits', 'check', 'env', 'timeout', 'path'])
    if (options.path !== undefined && !(typeof options.path === 'string' && options.path.startsWith('/'))) throw new TypeError('gocoder.web.show: path is an address in the page, such as "/about"')
    if (options.check !== undefined && typeof options.check !== 'function' && typeof options.check !== 'string') {
      throw new TypeError('gocoder.web.show: check is a function, or the text of its body')
    }
    if (options.timeout !== undefined && !(options.timeout > 0 && options.timeout <= 600000)) throw new TypeError('gocoder.web.show: timeout is a number of milliseconds, at most 600000')
    const changed = await changeProject(options)
    if (changed) return changed
    const dir = ownProject(options.project)
    const appPage = easyfs.exists('/' + dir + '/index.html') ? '' : wailsFolder(dir)
    if (appPage && !windows.has(appPage)) throw new ApiError('input', 'the project is a Wails app, and its program does not run', 'gocoder.run({ project: "' + options.project + '" }) runs it and shows its window. gocoder.web.show then builds its page again, such as with a check.')
    return showFolder(appPage || dir, options)
  }

  // consoleOf is gocoder.web.console: what the page printed that shows now, or, with before, the one before it, or that was
  // closed. It is there for as long as the page is, however long ago it was printed.
  // For the second chat (js/reviewer.js): room is how many characters an answer has, PAGE_ANSWER without it, and hide
  // changes the text of each line, to cover keys.
  async function consoleOf(options, room, hide) {
    options = options || {}
    checkOptions('gocoder.web.console', options, ['project', 'from', 'at', 'grep', 'level', 'before'])
    const whole = function (value, least) { return value === undefined || Number.isSafeInteger(value) && value >= least }
    if (!whole(options.from, 1) || !whole(options.at, 0) || options.at !== undefined && options.from === undefined) throw new TypeError('gocoder.web.console: from is the number of a line, from 1, and at a place in that line')
    if (options.level !== undefined && !PAGE_LEVELS.includes(options.level)) throw new TypeError('gocoder.web.console: level is log, info, warn, error or debug')
    if (options.grep !== undefined && typeof options.grep !== 'string') throw new TypeError('gocoder.web.console: grep is the text of a regular expression')
    let grep
    try { grep = options.grep === undefined ? undefined : new RegExp(options.grep) } catch (err) { throw new TypeError('gocoder.web.console: ' + err.message) }
    const isOpen = !options.before && shown !== null
    const page = isOpen ? shown : pageBefore
    if (!page) throw new ApiError('missing', options.before ? 'there was no page before this one' : 'no page shows, and none was closed', 'gocoder.web.show({ project }) shows one.')
    const project = page.dir.startsWith(PROJECTS + '/') ? page.dir.slice(PROJECTS.length + 1).split('/')[0] : null
    if (options.project !== undefined && options.project !== project) throw new ApiError('missing', 'the page is of ' + (project || '/' + page.dir) + ', and not of ' + options.project, options.before ? undefined : 'before: true gives the page before it.')
    return Object.assign({ ok: true, error: null, project: project, open: isOpen, built: new Date(page.built).toISOString() }, page.log.read({ room: room, hide: hide, from: options.from, at: options.at, grep: grep, level: options.level }))
  }

  // folderOf gives the folder of the page that the file path belongs to: the nearest one with an
  // index.html, for any file under it, also one that is no script of the page, such as its settings
  // or a function of its site: Run then shows the page, where it said "no main.go file found". It
  // is '' when there is none, and for what is of a Go program: a Go file, and a file that is no
  // script beside a main.go.
  function folderOf(path) {
    path = trimSlashes(path)
    if (/\.go$|(^|\/)go\.(mod|sum|work)$/.test(path)) return ''
    if (!WEB_SOURCE.test(path) && easyfs.exists('/' + getPath(path) + '/main.go')) return ''
    for (let dir = getPath(path); dir.startsWith('home/src/'); dir = getPath(dir)) {
      if (easyfs.exists('/' + dir + '/index.html')) return dir
    }
    return ''
  }

  // runPage is what Run does for a page: what it and esbuild say goes to the output box.
  async function runPage(dir) {
    const output = document.querySelector('#output')
    const status = document.querySelector('#status')
    const line = outputLines(dir)
    const notes = noteLines(line)
    status.textContent = esbuildReady ? '' : 'Getting the TypeScript compiler, about 4 MB …'
    const began = performance.now()
    try {
      const result = await showFolder(dir, {}, function (text, level) {
        if (level === 'again') notes.clear() // a page that was built again: not the first one's errors
        notes.add(text, level)
      })
      notes.now()
      result.warnings.forEach(function (w) { line(problemText(w), '#8a6100') })
      if (output.textContent === '') line('The page is at the right.')
    } catch (err) {
      notes.now()
      if (err.kind === 'stopped') return // a newer one shows
      const errors = err.details && err.details.errors
      if (errors) errors.forEach(function (e) { line(problemText(e), '#b00020') })
      else line(err.message + (err.hint ? '. ' + err.hint : ''), '#b00020')
    }
    status.textContent = ((performance.now() - began) / 1000).toFixed(1) + ' s'
    if (Object.keys(projectTexts(dir, /\.(tsx?|mts|cts)$/)).length > 0) await typeCheck.report(dir, line)
  }

  // forApp builds the page of the folder dir for an app: { files, warnings }. What is in its folder public goes along.
  async function forApp(dir) {
    const built = await buildPage(readFiles(dir), {}, bundledPackages.get(dir) || new Set(), '/', null, null, true, programOf(dir))
    projectFiles(dir).forEach(function (name) { if (name.startsWith('public/')) built.files[name.slice('public/'.length)] = easyfs.readFile('/' + dir + '/' + name) })
    return { files: built.files, warnings: built.warnings }
  }

  return { api: function () { return { show: apiCall(show), close: close, console: apiCall(function (options) { return consoleOf(options) }) } }, forApp: forApp, folderOf: folderOf, run: runPage, reopen: reopen, window: appWindow,
    // what the second chat sees of a page: what it printed, and its text as it is now, or null. It cannot do anything there.
    printed: apiCall(consoleOf), text: async function () { return shown && !shown.left ? (await ask(shown, 'return document.body.innerText', 5000)).value : null },
    storage: { load: loadKept, save: saveKept } } // for its tests
})()

// editorMode sets the colors of the editor for the file path. Go has its own from the start. The others
// are got when a file needs them.
const editorMode = (function () {
  const script = { files: ['javascript'] }
  const C = { files: ['clike'], mode: 'text/x-csrc' }
  const CPP = { files: ['clike'], mode: 'text/x-c++src' }
  const MODES = {
    ts: Object.assign({ mode: { name: 'javascript', typescript: true } }, script),
    tsx: { files: ['xml', 'javascript', 'jsx'], mode: { name: 'jsx', base: { name: 'javascript', typescript: true } } },
    jsx: { files: ['xml', 'javascript', 'jsx'], mode: 'jsx' },
    js: Object.assign({ mode: 'javascript' }, script),
    mjs: Object.assign({ mode: 'javascript' }, script),
    json: Object.assign({ mode: { name: 'javascript', json: true } }, script),
    css: { files: ['css'], mode: 'css' },
    html: { files: ['xml', 'javascript', 'css', 'htmlmixed'], mode: 'htmlmixed' },
    svg: { files: ['xml'], mode: 'xml' },
    c: C, h: C, cc: CPP, cpp: CPP, cxx: CPP, hh: CPP, hpp: CPP, hxx: CPP,
  }
  const loading = new Map()
  function load(name) {
    if (!loading.has(name)) {
      loading.set(name, new Promise(function (resolve) {
        const element = document.createElement('script')
        element.src = 'codemirror/mode/' + name + '/' + name + '.js'
        element.onload = element.onerror = resolve // without it the text has no colors
        document.head.appendChild(element)
      }))
    }
    return loading.get(name)
  }
  let last = ''
  return async function (path) {
    const end = path.split('.').pop()
    const wanted = Object.prototype.hasOwnProperty.call(MODES, end) ? MODES[end] : null
    const kind = last = wanted ? end : 'go'
    if (wanted) for (const name of wanted.files) await load(name) // in order: jsx needs the others
    if (last !== kind) return // another file was opened meanwhile
    editor.setOption('mode', wanted ? wanted.mode : { name: 'go', globalVars: true })
  }
})()

// The example in the Examples menu.
const REACT_EXAMPLE = {
  'index.html': `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>To do</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`,
  'package.json': `{
  "name": "to-do",
  "private": true,
  "dependencies": {
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  },
  "devDependencies": {
    "@types/react": "^19.0.0",
    "@types/react-dom": "^19.0.0",
    "typescript": "^5.9.0",
    "vitest": "^4.0.0"
  }
}
`,
  'tsconfig.json': `{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true
  }
}
`,
  'src/main.tsx': `import { createRoot } from 'react-dom/client'
import App from './App'
import './style.css'

createRoot(document.getElementById('root')!).render(<App />)
`,
  'src/App.tsx': `import { useState, type FormEvent } from 'react'

interface Task {
  id: number
  text: string
  done: boolean
}

const first: Task[] = [
  { id: 1, text: 'Open src/App.tsx', done: true },
  { id: 2, text: 'Change something', done: false },
  { id: 3, text: 'Click Run', done: false },
]

export default function App() {
  const [tasks, setTasks] = useState(first)
  const [text, setText] = useState('')
  const left = tasks.filter(task => !task.done).length

  function add(event: FormEvent) {
    event.preventDefault()
    if (text.trim() === '') return
    setTasks([...tasks, { id: Date.now(), text: text.trim(), done: false }])
    setText('')
  }

  function toggle(id: number) {
    setTasks(tasks.map(task => (task.id === id ? { ...task, done: !task.done } : task)))
  }

  return (
    <main>
      <h1>To do</h1>
      <p>{left === 0 ? 'All done' : left + ' left'}</p>
      <ul>
        {tasks.map(task => (
          <li key={task.id}>
            <label className={task.done ? 'done' : ''}>
              <input type="checkbox" checked={task.done} onChange={() => toggle(task.id)} /> {task.text}
            </label>
          </li>
        ))}
      </ul>
      <form onSubmit={add}>
        <input aria-label="New task" value={text} onChange={event => setText(event.target.value)} />
        <button>Add</button>
      </form>
    </main>
  )
}
`,
  'src/App.test.tsx': `// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, expect, test } from 'vitest'
import App from './App'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let page: HTMLElement

beforeEach(async () => {
  page = document.createElement('div')
  document.body.replaceChildren(page)
  await act(async () => createRoot(page).render(<App />))
})

test('says how many tasks are left', () => {
  expect(page.querySelector('p')?.textContent).toBe('2 left')
})

test('a click on a task marks it as done', async () => {
  const boxes = page.querySelectorAll('input[type=checkbox]')
  await act(async () => (boxes[1] as HTMLElement).click())
  expect(page.querySelector('p')?.textContent).toBe('1 left')
})
`,
  'src/style.css': `body {
  margin: 0;
  background: #f4f6fb;
  color: #1d2433;
  font: 16px/1.5 system-ui, sans-serif;
}

main {
  max-width: 420px;
  margin: 32px auto;
  padding: 24px;
  border-radius: 12px;
  background: white;
  box-shadow: 0 2px 12px rgb(0 0 0 / 10%);
}

h1 {
  margin: 0;
}

ul {
  padding: 0;
  list-style: none;
}

.done {
  opacity: 0.5;
  text-decoration: line-through;
}

form {
  display: flex;
  gap: 8px;
}

form input {
  flex: 1;
  min-width: 0;
  padding: 6px 8px;
  font: inherit;
}
`,
}

// openReactExample opens the example, with the changes that the person has made in it.
function openReactExample() {
  const dir = 'home/src/examples/react'
  if (!easyfs.exists('/' + dir + '/index.html')) {
    Object.keys(REACT_EXAMPLE).forEach(function (name) { easyfs.writeFile('/' + dir + '/' + name, REACT_EXAMPLE[name]) })
    fileStore.changed()
  }
  showFiles()
  pathOpen(dir + '/src/App.tsx')
  document.querySelector('#status').textContent = ''
  document.querySelector('#output').textContent = 'A web page in TypeScript, with React. Click Run to see it, or Test to run its tests.'
}
