// Checks the types of a TypeScript project: the worker of js/tscheck.js. It runs TypeScript itself, the
// package of Microsoft, and keeps what it knows about the project for the next check, which then takes
// a moment. The code of the project does not run here: TypeScript only reads it.

class ApiError extends Error {
  constructor(kind, message) { super(message); this.kind = kind }
}
importScripts('npm.js' + self.location.search)

const ROOT = '/project' // where TypeScript sees the project
const LIBS = '/typescript' // and its own files
const decoder = new TextDecoder()
let ts = null, libs = null, tsVersion = ''
let store = null, storeKey = ''
let files = new Map() // the files of the project: the name -> { text, version }
let folders = new Set()
let builders = new Map() // the tsconfig -> { builder, key }
const parsed = new Map() // the path and the options that matter for it -> { version, path, source }
let wanted = new Set() // packages that TypeScript looked for, and that are not here yet
let stores = 0 // counts the sets of packages
let changes = 0 // counts what can change what an import means: files that come or go, and other packages

async function useTypeScript(version, integrity) {
  if (ts && tsVersion === version) return
  const packed = await npmFile('typescript', version, integrity)
  const tar = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const all = untar(new Uint8Array(tar), function (name) { return name === 'lib/typescript.js' || /^lib\/lib\..*\.d\.ts$|^lib\/lib\.d\.ts$/.test(name) })
  const module = { exports: {} }
  new Function('module', 'exports', decoder.decode(all.get('lib/typescript.js')))(module, module.exports)
  ts = module.exports
  libs = new Map(Array.from(all).filter(function (f) { return f[0].endsWith('.d.ts') }).map(function (f) { return [LIBS + f[0].slice(3), f[1]] }))
  tsVersion = version
  builders = new Map()
  parsed.clear()
}

// inPackages gives the folder of the package that a path is in, and the name of the file there.
function inPackages(path) {
  const at = path.lastIndexOf('/node_modules/')
  if (at < 0) return null
  const [name, rest] = store.split(path.slice(at + 14))
  return { dir: path.slice(ROOT.length + 1, at + 14) + name, file: rest.slice(1) }
}

// packageFile gives a file of a package. When the package is not here yet, it is noted as wanted.
function packageFile(path) {
  const at = inPackages(path)
  const place = at && store.places.get(at.dir)
  if (!place || place.problem) return undefined
  if (!place.files || !place.json) { wanted.add(at.dir); return undefined }
  return place.files.get(at.file)
}

const trim = function (path) { return path.length > 1 ? path.replace(/\/$/, '') : path }
const own = function (path) { return path.startsWith(ROOT + '/') && !path.includes('/node_modules/') ? files.get(path.slice(ROOT.length + 1)) : undefined }

const system = {
  useCaseSensitiveFileNames: true,
  fileExists: function (path) { return Boolean(own(path)) || libs.has(path) || packageFile(path) !== undefined },
  readFile: function (path) {
    const mine = own(path)
    if (mine) return mine.text
    const data = libs.get(path) || packageFile(path)
    return data && decoder.decode(data)
  },
  directoryExists: function (path) {
    path = trim(path)
    if (path === ROOT || path === LIBS || folders.has(path)) return true
    if (path === ROOT + '/node_modules') return store.places.size > 0
    const at = inPackages(path)
    if (!at) {
      const inside = path.startsWith(ROOT) && path.endsWith('/node_modules') ? path.slice(ROOT.length + 1) + '/' : ''
      return inside !== '' && Array.from(store.places.keys()).some(function (dir) { return dir.startsWith(inside) })
    }
    const place = store.places.get(at.dir)
    if (!place) return Array.from(store.places.keys()).some(function (dir) { return dir.startsWith(at.dir + '/') }) // such as node_modules/@types
    if (at.file === '') return true
    packageFile(path) // gets the package
    return Boolean(place.files) && Array.from(place.files.keys()).some(function (name) { return name.startsWith(at.file + '/') })
  },
  getDirectories: function (path) {
    path = trim(path)
    const found = new Set()
    const add = function (name, start) { if (name.startsWith(start) && name.slice(start.length).includes('/')) found.add(name.slice(start.length).split('/')[0]) }
    if (path.includes('/node_modules')) {
      const start = path.slice(ROOT.length + 1) + '/'
      store.places.forEach(function (place, dir) { if (!place.problem) add(dir + '/', start) })
    } else {
      files.forEach(function (file, name) { add(ROOT + '/' + name, path + '/') })
    }
    return Array.from(found).sort()
  },
  readDirectory: function (path, extensions, exclude, include, depth) {
    return ts.matchFiles(path, extensions, exclude, include, true, ROOT, depth, function (dir) {
      const start = trim(dir) + '/'
      const inside = { files: [], directories: new Set() }
      files.forEach(function (file, name) {
        const full = ROOT + '/' + name
        if (!full.startsWith(start)) return
        const rest = full.slice(start.length).split('/')
        if (rest.length === 1) inside.files.push(rest[0])
        else inside.directories.add(rest[0])
      })
      return { files: inside.files.sort(), directories: Array.from(inside.directories).sort() }
    }, function (path) { return path })
  },
  getCurrentDirectory: function () { return ROOT },
}

function hostFor(options) {
  return Object.assign({}, system, {
    useCaseSensitiveFileNames: function () { return true },
    getSourceFile: function (path, how) {
      const mine = own(path)
      const version = mine ? mine.version : 'package ' + stores
      const key = JSON.stringify([path, typeof how === 'object' ? [how.languageVersion, how.impliedNodeFormat] : how, options.jsx, options.module, options.moduleDetection])
      const had = parsed.get(key) // two configs can have the same file in other ways
      if (had && had.version === version) return had.source
      const text = system.readFile(path)
      if (text === undefined) return undefined
      const source = ts.createSourceFile(path, text, how, true)
      source.version = String(version)
      parsed.set(key, { version: version, path: path, source: source })
      return source
    },
    getDefaultLibLocation: function () { return LIBS },
    getDefaultLibFileName: function (o) { return LIBS + '/' + ts.getDefaultLibFileName(o) },
    getCanonicalFileName: function (path) { return path },
    getNewLine: function () { return '\n' },
    realpath: function (path) { return path },
    writeFile: function () {},
  })
}

// configsOf gives the configs to check, parsed. A tsconfig.json that only names others, as Vite's
// templates have, stands for those.
function configsOf() {
  const host = Object.assign({}, system, { onUnRecoverableConfigFileDiagnostic: function (d) { throw new ApiError('compile', ts.flattenDiagnosticMessageText(d.messageText, '\n')) } })
  const read = function (path) { return ts.getParsedCommandLineOfConfigFile(path, { noEmit: true }, host) }
  if (!files.has('tsconfig.json')) {
    const options = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX, strict: true, skipLibCheck: true, noEmit: true, esModuleInterop: true, resolveJsonModule: true, allowImportingTsExtensions: true }
    const names = Array.from(files.keys()).filter(function (name) { return /\.(tsx?|mts|cts)$/.test(name) }).sort().map(function (name) { return ROOT + '/' + name })
    return [{ name: '', options: options, fileNames: names, errors: [] }]
  }
  const top = read(ROOT + '/tsconfig.json')
  const others = top.projectReferences || []
  if (others.length === 0 || top.fileNames.length > 0) return [Object.assign(top, { name: 'tsconfig.json' })]
  return others.map(function (other) {
    const path = files.has(other.path.slice(ROOT.length + 1)) ? other.path : other.path + '/tsconfig.json'
    const config = read(path)
    if (!config) throw new ApiError('missing', 'tsconfig.json names ' + path.slice(ROOT.length + 1) + ', which is not there')
    return Object.assign(config, { name: path.slice(ROOT.length + 1) })
  })
}

// configsReady is configsOf once the packages that the configs extend are here, such as @tsconfig/node20.
async function configsReady(note) {
  for (;;) {
    wanted = new Set()
    let configs, problem
    try { configs = configsOf() } catch (err) { problem = err }
    if (wanted.size === 0) {
      if (problem) throw problem
      return configs
    }
    await getWanted(note)
  }
}

// getWanted gets the packages that TypeScript looked for. place.problem says why one cannot be had.
async function getWanted(note) {
  const list = Array.from(wanted)
  note(list.map(function (dir) { return store.places.get(dir).name }))
  await Promise.all(list.map(function (dir) { return store.load(dir).catch(function () {}) }))
}

// checkConfig checks the files of one config, and resolves to TypeScript's diagnostics.
async function checkConfig(config, note) {
  const host = hostFor(config.options)
  const names = JSON.stringify([config.fileNames, config.options])
  const old = builders.get(config.name)
  const same = old && old.names === names && old.changes === changes // otherwise all is checked again
  const create = function (from) { return ts.createSemanticDiagnosticsBuilderProgram(config.fileNames, config.options, host, from, config.errors, config.projectReferences) }
  wanted = new Set()
  let builder = create(same ? old.builder : undefined)
  // TypeScript cannot wait for a package, so it tries again when those that it looked for are here.
  while (wanted.size > 0) {
    await getWanted(note)
    wanted = new Set()
    builder = create(undefined)
  }
  const found = builder.getConfigFileParsingDiagnostics().concat(builder.getOptionsDiagnostics(), builder.getGlobalDiagnostics(), builder.getSyntacticDiagnostics(), builder.getSemanticDiagnostics())
  builders.set(config.name, { builder: builder, names: names, changes: changes })
  return { found: ts.sortAndDeduplicateDiagnostics(found), files: builder.getProgram().getSourceFiles().filter(function (f) { return own(f.fileName) }).map(function (f) { return f.fileName }) }
}

function describe(d) {
  const at = d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start) : null
  const path = d.file ? d.file.fileName : ''
  return {
    file: path === '' ? null : path.startsWith(ROOT + '/') ? path.slice(ROOT.length + 1) : path.slice(1),
    line: at ? at.line + 1 : null, column: at ? at.character + 1 : null,
    code: 'TS' + d.code, message: ts.flattenDiagnosticMessageText(d.messageText, '\n'),
  }
}

// take puts what changed in files: a text for each name, or null for a file that went.
function take(changed) {
  for (const name in changed) {
    const had = files.has(name)
    if (changed[name] === null) files.delete(name)
    else files.set(name, { text: changed[name], version: name + ':' + ++counter })
    if (had !== files.has(name)) changes++
  }
  folders = new Set()
  files.forEach(function (file, name) {
    for (let at = name.lastIndexOf('/'); at > 0; at = name.lastIndexOf('/', at - 1)) folders.add(ROOT + '/' + name.slice(0, at))
  })
}
let counter = 0

async function check(message) {
  if (message.all) { files = new Map(); builders = new Map(); parsed.clear() }
  take(message.files)
  const text = function (name) { return files.has(name) ? files.get(name).text : undefined }
  const key = JSON.stringify([text('package.json'), text('package-lock.json')])
  if (key !== storeKey) {
    store = npmStore({ 'package.json': text('package.json'), 'package-lock.json': text('package-lock.json') }, function (name) {
      return /\.(d\.ts|d\.mts|d\.cts|json)$|\.d\.[^/]+\.ts$/.test(name) || /\.[cm]?jsx?$/.test(name) && 'name' // a package without types is there too
    })
    storeKey = key
    stores++
    parsed.forEach(function (had, key) { if (had.path.includes('/node_modules/')) parsed.delete(key) })
    changes++
  } else if (store.again()) {
    changes++ // what could not be had the last time is looked for again
  }
  await useTypeScript(message.typescript.version, message.typescript.integrity)
  const errors = [], checked = new Set(), seen = new Set()
  const note = function (names) { postMessage({ getting: names }) }
  for (const config of await configsReady(note)) {
    const result = await checkConfig(config, note)
    result.files.forEach(function (name) { checked.add(name) })
    result.found.forEach(function (d) {
      const error = describe(d), id = JSON.stringify(error)
      if (!seen.has(id)) errors.push(error) // a file can be in two configs
      seen.add(id)
    })
  }
  const problems = Array.from(store.places.values()).filter(function (at) { return at.problem && at.loading }).map(function (at) { return at.problem })
  return { errors: errors, checked: checked.size, problems: problems, packages: store.stats }
}

self.onmessage = async function (event) {
  try { postMessage({ result: await check(event.data) }) } catch (err) { postMessage({ failed: { kind: err.kind || 'internal', message: err.message } }) }
}
