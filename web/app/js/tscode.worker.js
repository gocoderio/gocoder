// The worker of js/tscode.js: TypeScript 7 with the files of one project, in the folder /p of its own
// memory. It has no other files, and asks for nothing from the network.
let typescript = null // the module that talks to TypeScript
let program = null    // TypeScript itself
let api = null
let project = null
const files = {}      // name -> text

const MOST = 40 // things with the same name in one answer

self.onmessage = async function (event) {
  try {
    if (event.data.wasm) {
      typescript = await import(URL.createObjectURL(new Blob([event.data.client], { type: 'text/javascript' })))
      program = event.data.wasm instanceof WebAssembly.Module ? event.data.wasm : await WebAssembly.compile(event.data.wasm)
      return postMessage({ ok: true })
    }
    if (event.data.change) await load(event.data.change, event.data.paths)
    postMessage({ answer: await (event.data.question.changed ? reach(event.data.question.changed) : find(event.data.question)) })
  } catch (err) {
    postMessage({ failed: String(err && err.message || err) })
  }
}

// load reads the project anew: for a thousand files it takes a second or two.
let memory = null
async function load(change, paths) {
  if (change.all) Object.keys(files).forEach(function (name) { delete files[name] })
  change.remove.forEach(function (name) { delete files[name] })
  Object.assign(files, change.set)
  project = null
  if (api) await api.close()
  const instance = await typescript.instantiateWasm(program)
  memory = instance.exports.memory
  const transport = new typescript.WasmTransport({ instance: instance, cwd: '/p' })
  Object.keys(files).forEach(function (name) { transport.setFile('/p/' + name, files[name]) })
  api = new typescript.API({ transport: transport })
  const snapshot = await api.createSnapshot({ createPrograms: [{
    rootFiles: Object.keys(files).map(function (name) { return '/p/' + name }),
    // For names, not for mistakes: ES modules as a bundler finds them, and JSX.
    compilerOptions: { noEmit: true, skipLibCheck: true, module: 99, moduleResolution: 100, target: 99, jsx: 4, allowImportingTsExtensions: true, strict: false, allowJs: true, checkJs: false,
      types: [], lib: ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], paths: paths },
  }] })
  project = snapshot.getProjects()[0]
}

const kindOf = function (node) { return typescript.SyntaxKind[node.kind] }
const nameOf = function (node) { return node && node.name && typeof node.name.text === 'string' ? node.name.text : '' }
const isFunction = function (node) { return !!node && /^(ArrowFunction|FunctionExpression)$/.test(kindOf(node)) }
const KINDS = { FunctionDeclaration: 'func', ClassDeclaration: 'class', InterfaceDeclaration: 'interface', TypeAliasDeclaration: 'type', EnumDeclaration: 'enum', EnumMember: 'field',
  MethodDeclaration: 'method', MethodSignature: 'method', GetAccessor: 'method', SetAccessor: 'method', PropertyDeclaration: 'field', PropertySignature: 'field' }

// thingOf says what a node defines, or '' for nothing that others can use, such as a variable of a function.
function thingOf(node) {
  const kind = kindOf(node)
  if (KINDS[kind]) return KINDS[kind]
  if (kind === 'VariableDeclaration') {
    if (isFunction(node.initializer)) return 'func'
    const statement = node.parent && node.parent.parent
    return statement && statement.parent && kindOf(statement.parent) === 'SourceFile' ? 'var' : ''
  }
  return kind === 'PropertyAssignment' && isFunction(node.initializer) ? 'method' : ''
}

// ownerOf is the name of the class, interface or object that a member is in.
function ownerOf(node) {
  for (let at = node.parent; at; at = at.parent) {
    const kind = kindOf(at)
    if (/^(ClassDeclaration|InterfaceDeclaration|EnumDeclaration|TypeAliasDeclaration|VariableDeclaration|PropertyAssignment)$/.test(kind)) return nameOf(at)
    if (/Function|Method|SourceFile/.test(kind)) return ''
  }
  return ''
}

// insideOf is the function that a node is in, as save or Store.save.
function insideOf(node) {
  for (let at = node.parent, child = node; at; child = at, at = at.parent) {
    const kind = kindOf(at)
    if (child === at.name) continue // the name of a function is not in it
    if (kind === 'FunctionDeclaration' && at.name) return nameOf(at)
    if (/^(MethodDeclaration|GetAccessor|SetAccessor)$/.test(kind)) return [ownerOf(at), nameOf(at)].filter(Boolean).join('.')
    if (kind === 'Constructor') return [ownerOf(at), 'constructor'].filter(Boolean).join('.')
    if (isFunction(at) && at.parent && /^(VariableDeclaration|PropertyAssignment|PropertyDeclaration)$/.test(kindOf(at.parent)) && nameOf(at.parent)) return nameOf(at.parent)
  }
  return ''
}

// isCall is whether the function at a node is called there. A component in JSX counts.
function isCall(node) {
  let at = node
  if (at.parent && kindOf(at.parent) === 'PropertyAccessExpression' && at.parent.name === at) at = at.parent
  if (!at.parent) return false
  const kind = kindOf(at.parent)
  return /^(CallExpression|NewExpression)$/.test(kind) && at.parent.expression === at || /^Jsx(OpeningElement|SelfClosingElement)$/.test(kind) && at.parent.tagName === at
}

const isImport = function (node) {
  return !!node.parent && /^(ImportSpecifier|ImportClause|NamespaceImport|ExportSpecifier|JsxClosingElement)$/.test(kindOf(node.parent))
}

// holderOf is the name of the function that a node is in or is, or of the variable of the file, or null.
function holderOf(node) {
  for (let at = node, child = null; at; child = at, at = at.parent) {
    if (child && child === at.name) continue // the name of a function is not in it
    const kind = kindOf(at)
    if (/^(FunctionDeclaration|MethodDeclaration|GetAccessor|SetAccessor|ClassDeclaration)$/.test(kind) && nameOf(at)) return at.name
    // { show: open } gives open another name, which others use.
    if (kind === 'PropertyAssignment' && nameOf(at) && (isFunction(at.initializer) || kindOf(node) === 'Identifier' && at.initializer === node)) return at.name
    if (kind === 'VariableDeclaration' && nameOf(at) && thingOf(at)) return at.name
  }
  return null
}

// testOf is the name of the test that a node is in: test('name', function (t) { ... }).
function testOf(node) {
  for (let at = node; at; at = at.parent) {
    if (kindOf(at) === 'CallExpression' && at.expression.text === 'test' && at.arguments.length > 1 && typeof at.arguments[0].text === 'string') return at.arguments[0].text
  }
  return ''
}

// nodeAt is the smallest node at a place of a file.
function nodeAt(source, position) {
  let at = source
  for (;;) {
    let next = null
    at.forEachChild(function (child) { if (!next && child.getStart(source) <= position && position < child.end) next = child })
    if (!next) return at
    at = next
  }
}

// reach answers what changed lines touch: the functions that they are in, the functions that use those, and so on,
// and the tests that this ends in. steps is how far away it is, with 0 for a test or function with such a line.
// loose are uses outside any function. more says that there was too much to follow all of it.
const REACH = { functions: 250, ms: 12000 }
async function reach(changed) {
  const began = performance.now()
  const functions = []
  const tests = new Map()
  const loose = []
  const known = new Set()
  let more = false
  const add = function (file, node, position, steps, from) {
    const test = /\.test\.[cm]?[jt]sx?$/.test(file) ? testOf(node) : ''
    if (test) {
      if (!tests.has(test)) tests.set(test, { name: test, file: file, steps: steps, from: from })
      return
    }
    const name = holderOf(node)
    const at = name ? name.getStart() : 0
    if (!name) {
      if (loose.length < 40) loose.push(Object.assign({ file: file, from: from }, lineOf(file, position)))
    } else if (!known.has(file + ':' + at)) {
      known.add(file + ':' + at)
      functions.push({ name: name.text, file: file, line: lineOf(file, at).line, steps: steps, from: from, at: at, node: name })
    }
  }
  for (const file of Object.keys(changed)) {
    const source = files[file] === undefined ? null : await sourceOf(file)
    if (!source) continue
    const lines = files[file].split('\n')
    const places = [0]
    lines.forEach(function (line) { places.push(places[places.length - 1] + line.length + 1) })
    changed[file].forEach(function (line) {
      const text = lines[line - 1] || ''
      const start = text.search(/\S/)
      if (start === -1 || /^\s*\/\//.test(text)) return // an empty line or a comment does nothing
      const position = places[line - 1] + start
      add(file, nodeAt(source, position), position, 0, '')
    })
  }
  for (let i = 0; i < functions.length; i++) {
    if (i >= REACH.functions || performance.now() - began > REACH.ms) { more = true; break }
    const one = functions[i]
    for (const symbol of await project.languageService.getReferencedSymbolsForNode(one.node, one.at)) {
      for (const handle of symbol.references) {
        const node = await handle.resolve(project)
        const file = String(handle.path).replace(/^\/p\//, '')
        if (!node || files[file] === undefined || isImport(node)) continue
        const at = node.getStart()
        if (known.has(file + ':' + at)) continue
        add(file, node, at, one.steps + 1, one.name)
      }
    }
  }
  const bare = function (f) { return { name: f.name, file: f.file, line: f.line, steps: f.steps, from: f.from } }
  return { functions: functions.map(bare), tests: Array.from(tests.values()), loose: loose, more: more, ms: Math.round(performance.now() - began) }
}

const starts = new Map() // file -> { text, lines }: where its lines start
function lineOf(file, position) {
  let known = starts.get(file)
  if (!known || known.text !== files[file]) {
    known = { text: files[file], lines: [0] }
    for (let i = known.text.indexOf('\n'); i !== -1; i = known.text.indexOf('\n', i + 1)) known.lines.push(i + 1)
    starts.set(file, known)
  }
  let low = 0
  let high = known.lines.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (known.lines[middle] <= position) low = middle
    else high = middle - 1
  }
  const end = known.text.indexOf('\n', position)
  return { line: low + 1, text: known.text.slice(known.lines[low], end === -1 ? undefined : end).trim().slice(0, 200) }
}

const sourceOf = function (file) { return project.program.getSourceFile('/p/' + file) }
const byPlace = function (a, b) { return a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line }

// find answers { name, owner, file }: the things with that name, and the places that use each.
async function find(question) {
  const word = new RegExp('(?<![\\w$])' + question.name.replace(/\$/g, '\\$&') + '(?![\\w$])')
  const began = performance.now()
  const things = []
  for (const file of Object.keys(files)) {
    if (question.file && file !== question.file || !word.test(files[file])) continue
    const source = await sourceOf(file)
    if (!source) continue
    const look = function (node) {
      if (nameOf(node) === question.name) {
        const kind = thingOf(node)
        const owner = kind === 'method' || kind === 'field' ? ownerOf(node) : ''
        if (kind && (!question.owner || question.owner === owner)) {
          const at = node.name.getStart(source)
          things.push(Object.assign({ name: (owner ? owner + '.' : '') + question.name, kind: kind, file: file, at: at, node: node.name }, lineOf(file, at)))
        }
      }
      node.forEachChild(function (child) { look(child) })
    }
    look(source)
  }
  things.sort(byPlace)
  const covered = new Set() // definitions that are of a thing before, such as those of an interface in parts
  const seen = new Set()
  const found = []
  let more = 0
  for (const thing of things) {
    if (covered.has(thing.file + ':' + thing.at)) continue
    if (found.length === MOST) { more++; continue }
    const uses = []
    const imports = new Set()
    for (const symbol of await project.languageService.getReferencedSymbolsForNode(thing.node, thing.at)) {
      for (const handle of symbol.references) {
        const node = await handle.resolve(project)
        const file = String(handle.path).replace(/^\/p\//, '')
        if (!node || files[file] === undefined) continue // in the types of the browser
        const at = node.getStart()
        const place = file + ':' + at
        seen.add(place)
        if (file === thing.file && at === thing.at) continue
        if (things.some(function (other) { return other.file === file && other.at === at })) covered.add(place)
        if (isImport(node)) { imports.add(file); continue }
        uses.push(Object.assign({ file: file, in: insideOf(node), call: isCall(node) }, lineOf(file, at)))
      }
    }
    uses.sort(byPlace)
    found.push({ name: thing.name, kind: thing.kind, file: thing.file, line: thing.line, text: thing.text, uses: uses, imports: imports.size })
  }
  const unsure = found.length > 0 ? await unknown(question.name, seen) : []
  return { found: found, unsure: unsure, more: more, ms: Math.round(performance.now() - began), memory: Math.round(memory.buffer.byteLength / 1e6) }
}

// unknown gives the places x.name where TypeScript does not know what x has, as it comes from a package,
// { name: ... } in an object of no type that has the name, such as the stand-in of a test, and
// const { name } = x and ({ name } = x) with such an x.
async function unknown(name, seen) {
  const list = []
  for (const file of Object.keys(files)) {
    const access = new RegExp('(?<![\\w$])' + name.replace(/\$/g, '\\$&') + '(?![\\w$])', 'g')
    const places = []
    for (let m = access.exec(files[file]); m; m = access.exec(files[file])) {
      const at = m.index
      if (!seen.has(file + ':' + at)) places.push(at)
    }
    if (places.length === 0) continue
    const wanted = new Set(places)
    const source = await sourceOf(file)
    const nodes = []
    const parts = new Set()
    const taken = new Map() // the name in { name } = x -> what gives the type of x
    const take = function (key, from) {
      if (key && kindOf(key) === 'Identifier' && key.text === name && wanted.has(key.getStart(source))) taken.set(key, from)
    }
    const look = function (node) {
      if (kindOf(node) === 'PropertyAccessExpression' && node.name.text === name && wanted.has(node.name.getStart(source))) nodes.push(node.name)
      if (kindOf(node) === 'PropertyAssignment' && nameOf(node) === name && !thingOf(node) && wanted.has(node.name.getStart(source))) {
        nodes.push(node.name)
        parts.add(node.name)
      }
      if (kindOf(node) === 'BindingElement' && kindOf(node.parent) === 'ObjectBindingPattern') take(node.propertyName || node.name, node.parent)
      if (kindOf(node) === 'ShorthandPropertyAssignment' && kindOf(node.parent.parent) === 'BinaryExpression' && node.parent.parent.left === node.parent) take(node.name, node.parent.parent.right)
      node.forEachChild(function (child) { look(child) })
    }
    look(source) // not those in comments and strings
    const keys = Array.from(taken.keys())
    const types = keys.length > 0 ? await project.checker.getTypeAtLocation(keys.map(function (key) { return taken.get(key) })) : []
    keys.forEach(function (key, i) {
      if (types[i] && !(types[i].flags & 1)) return // 1 is any: a known type has this name for something else
      nodes.push(key)
      parts.add(key)
    })
    if (nodes.length === 0) continue
    const symbols = await project.checker.getSymbolAtLocation(nodes)
    nodes.forEach(function (node, i) {
      if (symbols[i] && !parts.has(node)) return
      const at = node.getStart(source)
      list.push(Object.assign({ file: file, in: insideOf(node), call: isCall(node) }, lineOf(file, at)))
    })
  }
  return list.sort(byPlace)
}
