// Runs the tests of a TypeScript project, for the Test button and for gocoder.web.test: files such as
// src/a.test.ts, written for Vitest. Vitest's own runner, expect and vi run them, not copies of those.
// Only what Vitest does with Node is done here in another way: finding the files, compiling them
// (esbuild, as for pages), vi.mock, and the few parts of Node that tests of pages use.
//
// Each test file runs apart from the others, in a worker, or in a page of its own when it asks for jsdom
// or happy-dom. All are inside a sandboxed frame with an origin of its own and no network, so a test
// cannot reach GoCoder, the person's files, or any site. A file that does not end is stopped.

// The packages of Vitest's runner, as npm's lock file has them: the folder -> [version, checksum].
const VITEST_VERSION = '4.1.6'
const VITEST_PACKAGES = {
  'node_modules/@jridgewell/sourcemap-codec': ['1.5.5', 'sha512-cYQ9310grqxueWbl+WuIUIaiUaDcj7WOq5fVhEljNVgRfOUhY9fy2zTvfoqWsnebh8Sl70VScFbICvJnLKB0Og=='],
  'node_modules/@standard-schema/spec': ['1.1.0', 'sha512-l2aFy5jALhniG5HgqrD6jXLi/rUWrKvqN/qJx6yoJsgKhblVd+iqqU4RCXavm/jPityDo5TCvKMnpjKnOriy0w=='],
  'node_modules/@vitest/expect': ['4.1.6', 'sha512-7EHDquPthALSV0jhhjgEW8FXaviMx7rSqu8W6oqCoAuOhKov814P99QDV1pxMA3QPv21YudvJngIhjrNI4opLg=='],
  'node_modules/@vitest/pretty-format': ['4.1.6', 'sha512-h5SxD/IzNhZYnrSZRsUZQIC+vD0GY8cUvq0iwsmkFKixRCKLLWqCXa/FIQ4S1R+sI+PGoojkHsdNrbZiM9Qpgw=='],
  'node_modules/@vitest/runner': ['4.1.6', 'sha512-nOPCmn2+yD0ZNmKdsXGv/UxMMWbMuKeD6GyYncNwdkYDxpQvrPSKYj2rWuDjC2Y4b6w6hjip5dBKFzEUuZe3vA=='],
  'node_modules/@vitest/snapshot': ['4.1.6', 'sha512-YhsdE6xAVfTDmzjxL2ZDUvjj+ZsgyOKe+TdQzqkD72wIOmHka8NuGQ6NpTNZv9D2Z63fbwWKJPeVpEw4EQgYxw=='],
  'node_modules/@vitest/spy': ['4.1.6', 'sha512-JFKxMx6udhwKh/Ldo270e17QX710vgunMkuPAvXjHSvC6oqLWAHhVhjg/I71q0u0CBSErIODV1Kjv0FQNSWjdg=='],
  'node_modules/@vitest/utils': ['4.1.6', 'sha512-FxIY+U81R3LGKCxaHHFRQ5+g6/iRgGLmeHWdp2Amj4ljQRrEIWHmZyDfDYBRZlpyqA7qKxtS9DD1dhk8RnRIVQ=='],
  'node_modules/base64-js': ['1.5.1', 'sha512-AKpaYlHn8t4SVbOHCy+b5+KKgvR4vrsD8vbvrbiQJps7fKDTkjkDry6ji0rUJjC0kzbNePLwzxq8iypo41qeWA=='],
  'node_modules/buffer': ['6.0.3', 'sha512-FTiCpNxtwiZZHEZbcbTIcZjERVICn9yq/pDFkTl95/AxzD1naBctN7YO68riM/gLSDY7sdrMby8hofADYuuqOA=='],
  'node_modules/chai': ['6.2.2', 'sha512-NUPRluOfOiTKBKvWPtSD4PhFvWCqOi0BGStNWs57X9js7XGTprSmFoz5F0tWhR4WPjNeR9jXqdC7/UpSJTnlRg=='],
  'node_modules/expect-type': ['1.3.0', 'sha512-knvyeauYhqjOYvQ66MznSMs83wmHrCycNEN6Ao+2AeYEfxUIkuiVxdEa1qlGEPK+We3n0THiDciYSsCcgW/DoA=='],
  'node_modules/ieee754': ['1.2.1', 'sha512-dcyqhDvX1C46lXZcVqCpK+FtMRQVdIMN6/Df5js2zouUsqG7I6sFxitIC+7KYK29KdXOLHdu9zL4sFnoVQnqaA=='],
  'node_modules/magic-string': ['0.30.21', 'sha512-vd2F4YUyEXKGcLHoq+TEyCjxueSeHnFxyyjNp80yg0XV4vUhnDer/lvvlqM/arB5bXQN5K2/3oinyCRyx8T2CQ=='],
  'node_modules/pathe': ['2.0.3', 'sha512-WUjGcAqP1gQacoQe+OBJsFA7Ld4DyXuUIjZ5cc75cLHvJ7dtNsTugphxIADwspS+AraAUePCKrSVtPLFj/F88w=='],
  'node_modules/std-env': ['4.1.0', 'sha512-Rq7ybcX2RuC55r9oaPVEW7/xu3tj8u4GeBYHBWCychFtzMIr86A7e3PPEBPT37sHStKX3+TiX/Fr/ACmJLVlLQ=='],
  'node_modules/tinyrainbow': ['3.1.0', 'sha512-Bf+ILmBgretUrdJxzXM0SgXLZ3XfiaUuOj/IKQHuTXip+05Xn+uyEYdVg0kYDipTBcLrCVyUzAPz7QmArb0mmw=='],
  'node_modules/vite': ['8.0.13', 'sha512-MFtjBYgzmSxmgA4RAfjIyXWpGe1oALnjgUTzzV7QLx/TKxCzjtMH6Fd9/eVK+5Fg1qNoz5VAwsmMs/NofrmJvw=='],
  'node_modules/vitest': ['4.1.6', 'sha512-6lvjbS3p9b4CrdCmguzbh2/4uoXhGE2q71R4OX5sqF9R1bo9Xd6fGrMAfvp5wnCzlBnFVdCOp6onuTQVbo8iUQ=='],
}

const TEST_FILE = /(^|\/)[^/]+\.(test|spec)\.(tsx?|mts|cts|jsx?|mjs|cjs)$/
const CHUNK = 'https://gocoder.chunk/' // stands for the address of a part of the tests, which the frame gives it
const TEST_LIMIT = 30000 // how many ms a test file may run

const tsTest = (function () {
  let runtime = null // resolves to the script with Vitest
  let packages = { key: '', store: null } // of the project that was tested last
  let frame = null, running = null

  const decode = function (data) { return typeof data === 'string' ? data : new TextDecoder().decode(data) }
  const loaderOf = function (path) { const end = path.split('.').pop().toLowerCase(); return { ts: 'ts', mts: 'ts', cts: 'ts', tsx: 'tsx', js: 'jsx', jsx: 'jsx', mjs: 'js', cjs: 'js', json: 'json', css: 'empty', scss: 'empty', less: 'empty', txt: 'text', md: 'text', html: 'text' }[end] || 'dataurl' }
  const splitNpm = function (path) { const i = path.indexOf('|'); return { dir: path.slice(0, i), path: path.slice(i + 1) } }

  // useNpm makes the parts of a plugin for esbuild that get the files of packages.
  function useNpm(build, store) {
    build.onLoad({ filter: /.*/, namespace: 'npm' }, async function (args) {
      const at = splitNpm(args.path)
      return { contents: (await store.load(at.dir)).files.get(at.path), loader: loaderOf(at.path) }
    })
    build.onLoad({ filter: /.*/, namespace: 'empty' }, function () { return { contents: 'module.exports = {}', loader: 'js' } })
    build.onLoad({ filter: /.*/, namespace: 'broken' }, function (args) { return { contents: 'throw new Error(' + JSON.stringify(args.pluginData) + ')', loader: 'js' } })
    build.onLoad({ filter: /.*/, namespace: 'node' }, function (args) { return { contents: NODE_PARTS[args.path] || 'module.exports = {}', loader: 'js' } })
  }
  async function fromNpm(store, path, from, kind, where) {
    const at = await store.resolve(path, from, kind, where)
    if (at === null) return null
    if (at.empty) return { path: path, namespace: 'empty' }
    return { path: at.dir + '|' + at.path, namespace: 'npm', sideEffects: at.json.sideEffects === false ? false : undefined }
  }
  const NODE = /^(node:.*|fs|path|url|buffer|module|util|timers|tty|os|crypto|worker_threads|perf_hooks|assert|child_process|v8|vm|stream|events|http|https|zlib|fs\/promises|process|net|tls|dns|readline|async_hooks|string_decoder|querystring)$/

  // withBase64url gives Buffer the encoding base64url, which Node has and the package buffer has not. It reads - and _
  // in base64 already, so only what is written differs. Its text goes in the script with Vitest.
  function withBase64url(Buffer) {
    const is = function (encoding) { return typeof encoding === 'string' && encoding.toLowerCase() === 'base64url' }
    const plain = function (args) { return Array.from(args, function (arg, i) { return i > 0 && is(arg) ? 'base64' : arg }) }
    const from = Buffer.from, byteLength = Buffer.byteLength, isEncoding = Buffer.isEncoding
    const toString = Buffer.prototype.toString, write = Buffer.prototype.write
    Buffer.from = function () { return from.apply(this, plain(arguments)) }
    Buffer.byteLength = function () { return byteLength.apply(this, plain(arguments)) }
    Buffer.isEncoding = function (encoding) { return is(encoding) || isEncoding(encoding) }
    Buffer.prototype.write = function () { return write.apply(this, plain(arguments)) }
    Buffer.prototype.toString = function (encoding, start, end) {
      if (!is(encoding)) return toString.apply(this, arguments)
      return toString.call(this, 'base64', start, end).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    }
    return Buffer
  }

  // loadVitest builds the script with Vitest, once. It sets gocoderVitest in the place where tests run.
  function loadVitest() {
    if (!runtime) {
      runtime = (async function () {
        const tool = await loadEsbuild()
        const lock = {}
        for (const dir in VITEST_PACKAGES) lock[dir] = { version: VITEST_PACKAGES[dir][0], integrity: VITEST_PACKAGES[dir][1], resolved: '/-/x.tgz' }
        const store = npmStore({ 'package-lock.json': JSON.stringify({ packages: lock }) }, function (name) { return /\.(m?js|cjs|json)$/.test(name) })
        const made = await tool.build({
          stdin: { sourcefile: 'vitest', contents: 'import { Buffer } from "buffer/"\nimport * as vitest from "vitest"\nimport { startTests } from "@vitest/runner"\nimport { setSafeTimers } from "@vitest/utils/timers"\nimport * as path from "pathe"\n' +
            'globalThis.Buffer = (' + withBase64url + ')(Buffer)\nglobalThis.gocoderVitest = { vitest, startTests, setSafeTimers, path }\n' },
          bundle: true, write: false, format: 'iife', target: 'es2022', logLevel: 'silent', charset: 'utf8', define: { 'process.env.NODE_ENV': '"test"' },
          plugins: [{ name: 'vitest', setup: function (build) {
            build.onResolve({ filter: /.*/ }, async function (args) {
              const from = args.namespace === 'npm' ? splitNpm(args.importer) : null
              const path = args.path === 'buffer/' ? 'buffer' : args.path
              if (args.path !== 'buffer/' && NODE.test(path)) return { path: path, namespace: 'empty' }
              return await fromNpm(store, path, from, args.kind, 'worker') || { path: path, namespace: 'empty' }
            })
            useNpm(build, store)
          } }],
        })
        return made.outputFiles[0].text
      })()
      runtime.catch(function () { runtime = null }) // the next call tries again
    }
    return runtime
  }

  // settingsOf reads what it can of the Vitest settings in the text of vitest.config.ts or vite.config.ts,
  // which does not run here: { page, setup }.
  function settingsOf(files) {
    const name = Object.keys(files).filter(function (f) { return /^vite(st)?\.config\.(m|c)?[jt]s$/.test(f) }).sort().reverse()[0] // vitest.config first
    const text = name ? decode(files[name]).replace(/^\s*\/\/.*$/gm, '') : ''
    const setup = /\bsetupFiles\s*:\s*(\[[^\]]*\]|["'`][^"'`]+["'`])/.exec(text)
    return {
      page: /\benvironment\s*:\s*["'](jsdom|happy-dom)["']/.test(text),
      setup: setup ? Array.from(setup[1].matchAll(/["'`]([^"'`]+)["'`]/g), function (m) { return joinPath('', m[1]) }) : [],
    }
  }

  // hoist moves each vi.mock and vi.hoisted of a test file before its imports, as Vitest does, and
  // makes those imports wait for them. mocks are the modules with a stand-in, as idOf names them.
  async function hoist(files, name, idOf) {
    const made = await (await loadEsbuild()).transform(decode(files[name]), { loader: loaderOf(name), jsx: 'automatic', target: 'es2022', charset: 'utf8', sourcemap: 'external', sourcefile: 'project:' + name })
    const place = readMap(made.map)
    const lines = made.code.split('\n').map(function (text, i) { return { text: text, from: i + 1 } })
    const mocks = new Set(), vitest = [], first = [], imports = [], rest = []
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      const isMock = /^vi(test)?\.mock\(/.test(line.text)
      if (isMock || /^(const|let|var) .*= (await )?vi(test)?\.hoisted\(|^vi(test)?\.hoisted\(/.test(line.text)) {
        const part = [line]
        while (!/^\S.*;$/.test(lines[i].text) && i + 1 < lines.length) part.push(lines[++i]) // esbuild writes a statement so that only its ends are not indented
        if (isMock) {
          const m = /^vi(?:test)?\.mock\((?:import\()?("(?:[^"\\]|\\.)*")\)?/.exec(line.text)
          if (!m) throw new ApiError('compile', name + ': vi.mock needs the name of a module')
          const path = JSON.parse(m[1]), id = idOf(name, path)
          mocks.add(id)
          const after = line.text.slice(m[0].length)
          const original = 'async () => globalThis.gocoderNames(await import(' + JSON.stringify(path + '?gocoder-original') + '))'
          const takes = /^,\s*(async\s*)?(\(\s*[\w{]|\w+\s*=>)/.test(after) // the factory wants the original too
          line.text = 'globalThis.gocoderMock(' + JSON.stringify(id) + ', ' + (takes ? original : 'null') + (after.startsWith(',') ? after : ', undefined' + after)
        }
        first.push.apply(first, part)
        continue
      }
      const m = /^import (?:(.+?) from )?("(?:[^"\\]|\\.)*");$/.exec(line.text)
      if (!m) {
        line.text = line.text.replace(/\bvi(test)?\.importActual\(("(?:[^"\\]|\\.)*")\)/g, function (all, v, path) { return 'import(' + JSON.stringify(JSON.parse(path) + '?gocoder-original') + ').then(globalThis.gocoderNames)' })
        rest.push(line)
      } else if (m[2] === '"vitest"') {
        vitest.push(line)
      } else {
        const what = m[1] && /^(?:([\w$]+)(?:, )?)?(?:\* as ([\w$]+)|\{([^}]*)\})?$/.exec(m[1])
        const names = what && what[3] ? what[3].split(',').map(function (n) { return n.trim().replace(/ as /, ': ') }).filter(Boolean) : []
        if (what && what[1]) names.push('default: ' + what[1])
        const got = 'globalThis.gocoderNames(await import(' + m[2] + '))'
        line.text = !what ? 'await import(' + m[2] + ');' : (names.length > 0 ? 'const { ' + names.join(', ') + ' } = ' + got + ';' : '') + (what[2] ? 'const ' + what[2] + ' = ' + got + ';' : '')
        imports.push(line)
      }
    }
    const all = vitest.concat(first, { text: 'await globalThis.gocoderMocks();', from: 1 }, imports, rest)
    return { name: name, mocks: mocks, code: all.map(function (l) { return l.text }).join('\n'), place: function (line, column) { const l = all[line - 1]; return l ? place(l.from, column) || place(l.from, 1) : null } }
  }

  // buildTests compiles test files: { texts, jobs, find }. texts are the parts by name, and a job has the
  // names of the parts that it needs. find(stack) gives the place in the project that a stack is about.
  async function buildTests(files, names, env) {
    const tool = await loadEsbuild()
    const key = JSON.stringify([files['package.json'] && decode(files['package.json']), files['package-lock.json'] && decode(files['package-lock.json'])])
    if (packages.key !== key) {
      packages = { key: key, store: npmStore({ 'package.json': files['package.json'] && decode(files['package.json']), 'package-lock.json': files['package-lock.json'] && decode(files['package-lock.json']) }, function (name) { return !/\.(d\.[mc]?ts|map|md|markdown|flow)$/i.test(name) }) }
    }
    const store = packages.store
    store.again()
    const aliases = aliasesOf(Object.fromEntries(['tsconfig.json', 'tsconfig.app.json'].filter(function (n) { return files[n] !== undefined }).map(function (n) { return [n, decode(files[n])] })))
    const settings = settingsOf(files)
    const missing = settings.setup.find(function (name) { return findModule(files, name) === null })
    if (missing !== undefined) throw new ApiError('missing', 'there is no file "' + missing + '", which setupFiles names')
    const setup = settings.setup.map(function (name) { return findModule(files, name) })

    const local = function (from, path) { // the file of the project that an import means, null when there is none, undefined for a package
      const alias = aliases.find(function (a) { return path.startsWith(a.start) })
      if (!alias && !/^[./]/.test(path)) return undefined
      return findModule(files, alias ? joinPath(alias.folder, path.slice(alias.start.length)) : joinPath(getPath(from), path))
    }
    const idOf = function (from, path) { return local(from, path) || 'npm:' + path }

    const plugin = function (where, hoisted) {
      return { name: 'tests', setup: function (build) {
        const broken = function (text) { return { path: text, namespace: 'broken', pluginData: text } } // the test file that imports it fails, not all
        build.onResolve({ filter: /.*/ }, async function (args) {
          if (args.kind === 'entry-point') return { path: args.path, namespace: 'project' }
          const original = args.path.endsWith('?gocoder-original')
          const raw = args.path.endsWith('?raw')
          const path = args.path.replace(/\?(gocoder-original|raw|url|inline)$/, '')
          const from = args.namespace === 'npm' ? splitNpm(args.importer) : null
          if (path === 'vitest' && !original) return { path: 'vitest', namespace: 'node' }
          if (!from) {
            const found = local(args.importer, path)
            if (hoisted && !original && hoisted.mocks.has(found || 'npm:' + path)) return { path: found || 'npm:' + path, namespace: 'mock' }
            if (found) return { path: found, namespace: raw ? 'raw' : 'project' }
            if (found === null) return broken('there is no file "' + path + '", which ' + args.importer + ' imports')
          }
          if (NODE.test(path) && !(from && store.above(from.dir, path))) return { path: path.replace(/^node:/, ''), namespace: 'node' }
          if (/^(https?|data|npm|jsr):/.test(path)) return broken('tests cannot load ' + path + ': they have no network')
          try {
            return await fromNpm(store, path, from, args.kind, where) ||
              (from ? broken('cannot find "' + path + '", which the package ' + from.dir.replace(/^.*node_modules\//, '') + ' imports') : broken('cannot find the package "' + path + '", which ' + args.importer + ' imports: is it in package.json?'))
          } catch (err) { return broken(err.message) }
        })
        build.onLoad({ filter: /.*/, namespace: 'mock' }, function (args) { return { contents: 'module.exports = globalThis.gocoderMocked(' + JSON.stringify(args.path) + ')', loader: 'js' } })
        build.onLoad({ filter: /.*/, namespace: 'raw' }, function (args) { return { contents: files[args.path], loader: 'text' } })
        build.onLoad({ filter: /.*/, namespace: 'project' }, function (args) {
          const loader = hoisted && args.path === hoisted.name ? 'js' : loaderOf(args.path)
          if (!/^[jt]sx?$/.test(loader)) return { contents: files[args.path], loader: loader }
          const text = hoisted && args.path === hoisted.name ? hoisted.code : decode(files[args.path])
          const path = '/project/' + args.path
          return { loader: loader, contents: (/\b__dirname\b/.test(text) ? 'const __dirname = ' + JSON.stringify(getPath(path)) + ';' : '') + (/\b__filename\b/.test(text) ? 'const __filename = ' + JSON.stringify(path) + ';' : '') +
            text.replace(/\bimport\.meta\.url\b/g, JSON.stringify('file://' + path)).replace(/\bimport\.meta\.dirname\b/g, JSON.stringify(getPath(path))) }
        })
        useNpm(build, store)
      } }
    }

    const metaEnv = Object.assign({ MODE: 'test', DEV: true, PROD: false, SSR: false, BASE_URL: '/' }, envOf(Object.fromEntries(['.env', '.env.local'].filter(function (n) { return files[n] !== undefined }).map(function (n) { return [n, decode(files[n])] }))), env)
    const texts = {}, places = {}, jobs = []
    const build = async function (group, list, where, hoisted) {
      let made
      try {
        made = await tool.build({
          entryPoints: Array.from(new Set(setup.concat(list))).map(function (name) { return { in: name, out: 'e/' + name } }),
          bundle: true, write: false, outdir: '/', publicPath: CHUNK, chunkNames: 'c/[hash]', splitting: true, format: 'esm', target: 'es2022', jsx: 'automatic', logLevel: 'silent', charset: 'utf8', sourcemap: 'external', sourcesContent: false,
          // import.meta.env is one object for each test file, as in Vitest, not the settings written into the code:
          // vi.stubEnv changes it, for the test and the code that it imports (Doug 2026-12-16).
          define: { 'import.meta.env': 'globalThis.__gocoderImportMetaEnv', 'process.env.NODE_ENV': '"test"' },
          plugins: [plugin(where, hoisted)],
        })
      } catch (err) {
        if (!err.errors) throw err
        const errors = err.errors.map(problem)
        throw new ApiError('compile', problemText(errors[0]), undefined, { errors: errors })
      }
      const needs = {}
      made.outputFiles.forEach(function (file) {
        const name = group + file.path
        if (file.path.endsWith('.js.map')) { places[name.slice(0, -4)] = { map: file, hoisted: hoisted }; return }
        // An import() can be of a part that needs this one, so it finds the address only when it runs.
        const uses = new Set()
        texts[name] = file.text.replace(/(\bimport\()?"https:\/\/gocoder\.chunk\/([^"]+)"/g, function (all, later, part) {
          uses.add(group + '/' + part)
          return later ? 'globalThis.gocoderImport("' + group + '/' + part + '"' : '"' + CHUNK + group + '/' + part + '"'
        })
        needs[name] = uses
      })
      list.forEach(function (name) {
        const start = setup.concat(name).map(function (n) { return group + '/e/' + n + '.js' })
        const all = new Set(start)
        all.forEach(function (part) { needs[part].forEach(function (other) { all.add(other) }) }) // it grows meanwhile
        jobs.push({ name: name, page: where === 'browser', start: start, parts: Array.from(all), env: metaEnv })
      })
    }

    const isPage = function (name) {
      const m = /@(?:vitest|jest)-environment\s+([\w-]+)/.exec(decode(files[name]))
      return m ? /^(jsdom|happy-dom)$/.test(m[1]) : settings.page
    }
    const mocking = names.filter(function (name) { return /^vi(test)?\.(mock|hoisted)\(|=\s*(await )?vi(test)?\.hoisted\(/m.test(decode(files[name])) })
    const plain = names.filter(function (name) { return !mocking.includes(name) })
    const pages = plain.filter(isPage), others = plain.filter(function (name) { return !isPage(name) })
    if (others.length > 0) await build('w', others, 'worker')
    if (pages.length > 0) await build('p', pages, 'browser')
    for (const [i, name] of mocking.entries()) { // a stand-in is for one test file, so each has its own
      let hoisted
      try { hoisted = await hoist(files, name, idOf) } catch (err) {
        if (!err.errors) throw err
        const errors = err.errors.map(problem)
        throw new ApiError('compile', problemText(errors[0]), undefined, { errors: errors })
      }
      await build('m' + i, [name], isPage(name) ? 'browser' : 'worker', hoisted)
    }

    const find = function (stack) {
      for (const m of String(stack || '').matchAll(/gocoder:(\S+?\.js):(\d+):(\d+)/g)) {
        const at = places[m[1]]
        if (!at) continue
        at.find = at.find || readMap(at.map.text)
        const place = at.find(Number(m[2]), Number(m[3]))
        if (place) return at.hoisted && place.file === at.hoisted.name ? at.hoisted.place(place.line, place.column) || place : place
      }
      return null
    }
    return { texts: texts, jobs: jobs, find: find, packages: store.stats }
  }

  // testFolder runs the tests of the project in the folder dir.
  async function testFolder(dir, options, onNote) {
    const began = performance.now()
    const note = onNote || function () {}
    const files = {}
    projectFiles(dir).forEach(function (name) {
      if (!/(^|\/)(node_modules|dist)\//.test(name)) files[name] = easyfs.readFile('/' + dir + '/' + name)
    })
    const names = Object.keys(files).filter(function (name) { return TEST_FILE.test(name) && (options.only === undefined || name.includes(options.only)) }).sort()
    if (names.length === 0) {
      throw new ApiError('missing', options.only === undefined ? 'there are no test files' : 'no test file has "' + options.only + '" in its name', 'Tests are in files such as src/sum.test.ts, and import { expect, test } from "vitest".')
    }
    if (running) running.stop('a newer run of tests took its place')
    let stopped = ''
    const mine = running = { stop: function (why) { stopped = why } }
    const goOn = function () { if (stopped) throw new ApiError('stopped', 'the tests were stopped: ' + stopped) }
    note('Getting what the tests need …')
    const vitest = await loadVitest()
    goOn()
    const built = await buildTests(files, names, options.env)
    goOn()
    const timing = { build: Math.round(performance.now() - began) }
    note('Running ' + names.length + (names.length === 1 ? ' test file …' : ' test files …'))
    // A test gets the project's files when something that it loads has fs: itself, a helper, or a setup file.
    built.jobs.forEach(function (job) { job.files = job.parts.some(function (part) { return built.texts[part].includes('globalThis.gocoderFs') }) })

    if (frame) frame.remove()
    const box = frame = document.createElement('iframe')
    box.setAttribute('sandbox', 'allow-scripts') // without allow-same-origin: see above
    box.setAttribute('aria-hidden', 'true')
    box.tabIndex = -1
    box.style.cssText = 'position: fixed; left: 0; top: 0; width: 1024px; height: 768px; border: 0; opacity: 0; pointer-events: none; z-index: -1' // as large as the page of jsdom, and in the window: see openPreview in self.js
    const results = []
    const limit = options.timeout === undefined ? TEST_LIMIT : options.timeout
    try {
      await new Promise(function (resolve, reject) {
        mine.stop = function (why) { stopped = why; try { goOn() } catch (err) { reject(err) } }
        mine.hear = function (event) {
          if (event.source !== box.contentWindow || !event.data) return
          if (event.data.ready) {
            box.contentWindow.postMessage({ run: { vitest: vitest, texts: built.texts, jobs: built.jobs, files: built.jobs.some(function (job) { return job.files }) ? files : null, limit: limit, names: options.run,
              at: Math.max(2, Math.min(8, (navigator.hardwareConcurrency || 4) - 1)) } }, '*')
          }
          if (event.data.result) { results.push(event.data.result); note(results.length + ' of ' + names.length + ' test files') }
          if (event.data.finished) resolve()
        }
        addEventListener('message', mine.hear)
        box.srcdoc = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + TEST_POLICY + '"></head><body><script>' +
          ('const REALM = ' + JSON.stringify('(' + testRealm + ')()') + ', POLICY = ' + JSON.stringify(TEST_POLICY) + '\n;(' + testHost + ')()').replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '\\x3C!--') + '</scr' + 'ipt></body></html>'
        document.body.appendChild(box)
      })
    } finally {
      removeEventListener('message', mine.hear)
      box.remove()
      if (frame === box) frame = null
      if (running === mine) running = null
    }

    // What came from the frame is from the tests, so each value is taken as text or a number.
    const text = function (value, most) { return String(value === undefined || value === null ? '' : value).slice(0, most || 4000) }
    const clean = function (s) { return s.replace(/\(?gocoder:\S+?:\d+:\d+\)?/g, '').replace(/\u001b\[[\d;]*m/g, '') }
    const result = { ok: false, error: null, passed: 0, failed: 0, skipped: 0, files: [], failures: [], console: [], vitest: VITEST_VERSION, timing: timing }
    results.sort(function (a, b) { return a.name < b.name ? -1 : 1 }).forEach(function (r) {
      const name = names.includes(r.name) ? r.name : ''
      const file = { file: name, passed: 0, failed: 0, skipped: 0, ms: Math.round(Number(r.ms)) || 0, tests: [] }
      ;(Array.isArray(r.tests) ? r.tests : []).forEach(function (t) {
        const state = t.state === 'pass' ? 'passed' : t.state === 'fail' ? 'failed' : 'skipped'
        file[state]++
        result[state]++
        file.tests.push({ name: text(t.name, 500), state: state })
        if (state !== 'failed') return
        const error = (t.errors || [])[0] || {}
        const at = built.find(error.stack)
        result.failures.push({ file: at ? at.file : name, line: at ? at.line : null, test: text(t.name, 500), message: clean(text(error.message)), diff: error.diff ? clean(text(error.diff)) : undefined })
      })
      ;(Array.isArray(r.errors) ? r.errors : []).slice(0, 5).forEach(function (error) { // of the file, not of one test
        const at = built.find(error.stack)
        result.failures.push({ file: at ? at.file : name, line: at ? at.line : null, test: null, message: clean(text(error.message)) })
      })
      ;(Array.isArray(r.console) ? r.console : []).forEach(function (line) { if (result.console.length < 200) result.console.push({ file: name, level: text(line.level, 10), text: clean(text(line.text, 2000)) }) })
      result.files.push(file)
    })
    timing.run = Math.round(performance.now() - began) - timing.build
    timing.total = Math.round(performance.now() - began)
    if (result.failures.length > 0) {
      const f = result.failures[0]
      result.error = { kind: 'test', message: (f.test || f.file) + ': ' + f.message.split('\n')[0] + (result.failures.length > 1 ? ' (and ' + (result.failures.length - 1) + ' more)' : '') }
    } else if (result.passed + result.skipped === 0) {
      result.error = { kind: 'test', message: options.run === undefined ? 'no test ran' : 'no test has a name that matches run' }
    }
    result.ok = result.error === null
    return result
  }

  // test is gocoder.web.test. files and edits change the project first.
  async function test(options) {
    if (!options || typeof options !== 'object') throw new TypeError('gocoder.web.test: give { project: name }')
    checkOptions('gocoder.web.test', options, ['project', 'files', 'edits', 'only', 'run', 'env', 'timeout', 'all'])
    for (const name of ['only', 'run']) if (options[name] !== undefined && typeof options[name] !== 'string') throw new TypeError('gocoder.web.test: ' + name + ' is a text')
    if (options.run !== undefined) { try { new RegExp(options.run) } catch (err) { throw new TypeError('gocoder.web.test: run is a regular expression: ' + err.message) } }
    if (options.timeout !== undefined && !(options.timeout > 0 && options.timeout <= 600000)) throw new TypeError('gocoder.web.test: timeout is a number of milliseconds for each test file, at most 600000')
    const changed = await changeProject(options)
    if (changed) return changed
    fileStore.saveEditor()
    const result = await testFolder(ownProject(options.project), options)
    if (!options.all) result.files.forEach(function (file) { delete file.tests }) // the failed ones are in failures
    return result
  }

  // runTests is what the Test button does: which tests failed, and why, go to the top of the output box.
  async function runTests(dir) {
    const line = outputLines(dir)
    const status = document.querySelector('#status')
    const began = performance.now()
    const say = function (text) { if (line.current()) status.textContent = text }
    fileStore.saveEditor()
    try {
      const result = await testFolder(dir, {}, say)
      if (!line.current()) return
      const failed = result.failures.length
      line((failed ? '✗ ' + failed + ' failed, ' : '✓ ') + result.passed + ' passed' + (result.skipped ? ', ' + result.skipped + ' skipped' : ''), failed ? '#b00020' : '#1e8449')
      result.failures.slice(0, 50).forEach(function (f) {
        line('✗ ' + (f.line ? f.file + ':' + f.line + ': ' : f.file + ': ') + (f.test || 'the file could not run') + '\n    ' + (f.diff || f.message).replace(/\n/g, '\n    '), '#b00020')
      })
      result.files.forEach(function (file) { line((file.failed ? '✗ ' : '✓ ') + file.file + ', ' + file.tests.length + (file.tests.length === 1 ? ' test' : ' tests')) })
      result.console.slice(0, 100).forEach(function (c) { line(c.text, c.level === 'error' ? '#b00020' : c.level === 'warn' ? '#8a6100' : '#555') })
    } catch (err) {
      if (err.kind === 'stopped') return
      const errors = err.details && err.details.errors
      if (errors) errors.forEach(function (e) { line(problemText(e), '#b00020') })
      else line(err.message + (err.hint ? '. ' + err.hint : ''), '#b00020')
    }
    say(((performance.now() - began) / 1000).toFixed(1) + ' s')
  }

  return { test: test, folder: testFolder, run: runTests }
})()

// tsTestsIn gives the folder of the TypeScript project that the folder path is in, when it has tests and
// path has none in Go, or ''. GoCoder's own JavaScript tests are not for Vitest: see gocoder.self.jsTest.
function tsTestsIn(path) {
  path = trimSlashes(path)
  if (!path.startsWith('home/src/') || isSelf(path) || !easyfs.exists('/' + path) || Object.keys(goLs(path)).some(function (name) { return name.endsWith('_test.go') })) return ''
  const dir = tsProjectOf(path + '/any.ts')
  return dir && projectFiles(dir).some(function (name) { return TEST_FILE.test(name) && !/(^|\/)(node_modules|dist)\//.test(name) }) ? dir : ''
}

// Tests may use what is in the frame, and nothing from elsewhere.
const TEST_POLICY = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src data: blob:"

// What stands for the parts of Node in the tests. Others are empty.
const NODE_PARTS = {
  vitest: 'module.exports = globalThis.gocoderVitest.vitest',
  path: 'module.exports = Object.assign({}, globalThis.gocoderVitest.path, { default: globalThis.gocoderVitest.path, posix: globalThis.gocoderVitest.path })',
  buffer: 'exports.Buffer = globalThis.Buffer',
  process: 'module.exports = globalThis.process',
  url: 'exports.fileURLToPath = u => decodeURIComponent(new URL(u).pathname); exports.pathToFileURL = p => new URL("file://" + p); exports.URL = URL; exports.URLSearchParams = URLSearchParams',
  fs: 'module.exports = globalThis.gocoderFs',
  'fs/promises': 'const fs = globalThis.gocoderFs; for (const n of ["readFile", "readdir", "stat", "writeFile"]) exports[n] = async (...a) => fs[n + "Sync"](...a)',
}

// testHost runs in the frame: it runs the test files, some at a time, each in a worker or a page.
function testHost() {
  const worker = URL.createObjectURL(new Blob([REALM], { type: 'text/javascript' }))
  const page = '<!DOCTYPE html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + POLICY + '"></head><body><script>' + REALM.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '\\x3C!--') + '</scr' + 'ipt></body></html>'
  // Browsers have crypto.subtle in this frame, but not in its workers. So a worker asks for it here, and
  // has only the numbers of its keys, as a key cannot go there. Each worker has keys of its own.
  const cryptoFor = function () {
    const keys = []
    const out = function (value) {
      if (value instanceof CryptoKey) return { gocoderKey: keys.push(value) - 1, type: value.type, extractable: value.extractable, algorithm: value.algorithm, usages: value.usages }
      return value && value.privateKey ? { privateKey: out(value.privateKey), publicKey: out(value.publicKey) } : value
    }
    const back = function (value) {
      if (!value || typeof value !== 'object' || ArrayBuffer.isView(value) || value instanceof ArrayBuffer || Array.isArray(value)) return value
      if (value.gocoderKey !== undefined) return keys[value.gocoderKey]
      return value.public ? Object.assign({}, value, { public: back(value.public) }) : value // of ECDH
    }
    return async function (ask) {
      try {
        return { id: ask.id, value: out(await crypto.subtle[ask.method].apply(crypto.subtle, ask.args.map(back))) }
      } catch (err) { return { id: ask.id, failed: { name: err.name, message: err.message } } }
    }
  }
  addEventListener('message', async function (event) {
    if (event.source !== parent || !event.data.run) return
    const run = event.data.run
    const waiting = run.jobs.slice()
    const one = function (job) {
      return new Promise(function (resolve) {
        const began = performance.now()
        let end, over = false
        const encrypt = cryptoFor()
        const done = function (result) {
          clearTimeout(timer)
          over = true
          end()
          resolve(Object.assign({ tests: [], errors: [], console: [] }, result, { name: job.name, ms: performance.now() - began }))
        }
        const timer = setTimeout(function () { done({ errors: [{ message: 'it was stopped after ' + run.limit / 1000 + ' s' }] }) }, run.limit)
        const texts = {}
        job.parts.forEach(function (part) { texts[part] = run.texts[part] })
        const message = { job: { name: job.name, start: job.start, texts: texts, vitest: run.vitest, files: job.files ? run.files : {}, names: run.names, env: job.env } }
        const on = function (data, send) {
          if (data.here) send(message)
          if (data.done) done(data.done)
          if (data.crypto) encrypt(data.crypto).then(function (answer) { if (!over) send({ crypto: answer }) })
        }
        if (job.page) {
          const frame = document.createElement('iframe')
          const hear = function (e) { if (e.source === frame.contentWindow) on(e.data, function (m) { frame.contentWindow.postMessage(m, '*') }) }
          addEventListener('message', hear)
          end = function () { removeEventListener('message', hear); frame.remove() }
          frame.style.cssText = 'position: fixed; left: 0; top: 0; width: 1024px; height: 768px; border: 0'
          frame.srcdoc = page
          document.body.appendChild(frame)
        } else {
          const w = new Worker(worker)
          w.onmessage = function (e) { on(e.data, function (m) { w.postMessage(m) }) }
          w.onerror = function (e) { done({ errors: [{ message: e.message || 'the worker could not start' }] }) }
          end = function () { w.terminate() }
        }
      })
    }
    await Promise.all(Array.from({ length: run.at }, async function () {
      for (let job; (job = waiting.shift());) parent.postMessage({ result: await one(job) }, '*')
    }))
    parent.postMessage({ finished: true }, '*')
  })
  parent.postMessage({ ready: true }, '*')
}

// testRealm runs in a worker, or in a page, for one test file: it makes the place look like Vitest's, and
// runs the file with Vitest's runner.
function testRealm() {
  const inPage = typeof document !== 'undefined'
  // Sandboxed pages can get one timer tick per second. Race the native timeout
  // with a worker clock, keeping the native handle and cancellation semantics.
  let clock, clockURL
  if (inPage) {
    try {
      clockURL = URL.createObjectURL(new Blob([`
        const timers = new Map()
        onmessage = ({ data: { id, ms } }) => {
          clearTimeout(timers.get(id))
          timers.delete(id)
          if (ms !== undefined) timers.set(id, setTimeout(() => { timers.delete(id); postMessage(id) }, ms))
        }`], { type: 'text/javascript' }))
      clock = new Worker(clockURL)
    } catch { /* Native timers still work when workers are unavailable. */ }
    finally { if (clockURL) URL.revokeObjectURL(clockURL) }
  }
  if (clock) {
    const pending = new Map(), start = window.setTimeout.bind(window), cancel = window.clearTimeout.bind(window)
    function clear(id) {
      id = Number(id)
      if (pending.delete(id)) clock?.postMessage({ id })
      cancel(id)
    }
    clock.onerror = function () { clock.terminate(); clock = null }
    clock.onmessage = function (e) { pending.get(e.data)?.() }
    window.setTimeout = function (fn, ms, ...args) {
      if (!clock || typeof fn !== 'function') return start(fn, ms, ...args)
      const delay = Number(ms) || 0
      const fire = function () { if (pending.has(id)) { clear(id); fn.apply(window, args) } }
      const id = start(fire, delay)
      pending.set(id, fire)
      clock.postMessage({ id, ms: delay })
      return id
    }
    window.clearTimeout = window.clearInterval = clear
  }
  const later = globalThis.setTimeout.bind(globalThis) // the real clock, also while a test has a fake one
  const send = inPage ? function (message) { parent.postMessage(message, '*') } : postMessage.bind(globalThis)
  const lines = [], unhandled = [], addresses = new Map(), stands = new Map()
  let job = null

  // What Node has, and a browser has not.
  globalThis.global = globalThis
  globalThis.process = { env: { NODE_ENV: 'test', VITEST: 'true', MODE: 'test' }, argv: [], execArgv: [], platform: 'linux', version: 'v22.0.0', versions: {}, cwd: function () { return '/project' }, on: function () {}, off: function () {}, once: function () {}, removeListener: function () {}, listeners: function () { return [] }, emitWarning: function () {},
    nextTick: function (f) { const rest = Array.prototype.slice.call(arguments, 1); queueMicrotask(function () { f.apply(null, rest) }) } }
  globalThis.setImmediate = globalThis.setImmediate || function (f) { const rest = Array.prototype.slice.call(arguments, 1); return later(function () { f.apply(null, rest) }, 0) }
  globalThis.clearImmediate = globalThis.clearImmediate || clearTimeout
  if (!inPage) {
    if (!crypto.subtle) { // see cryptoFor in testHost
      const asked = new Map()
      const hidden = new WeakMap()
      globalThis.CryptoKey = class CryptoKey { get [Symbol.toStringTag]() { return 'CryptoKey' } }
      const keyOf = function (is) {
        const key = Object.assign(new globalThis.CryptoKey(), { type: is.type, extractable: is.extractable, algorithm: is.algorithm, usages: is.usages })
        hidden.set(key, is.gocoderKey)
        return key
      }
      const into = function (value) { return value && value.gocoderKey !== undefined ? keyOf(value) : value && value.privateKey && value.publicKey ? { privateKey: into(value.privateKey), publicKey: into(value.publicKey) } : value }
      const out = function (value) { return hidden.has(value) ? { gocoderKey: hidden.get(value) } : value && typeof value === 'object' && hidden.has(value.public) ? Object.assign({}, value, { public: out(value.public) }) : value }
      const subtle = {}
      ;['encrypt', 'decrypt', 'sign', 'verify', 'digest', 'generateKey', 'deriveKey', 'deriveBits', 'importKey', 'exportKey', 'wrapKey', 'unwrapKey'].forEach(function (method) {
        subtle[method] = function () {
          const args = Array.from(arguments, out)
          return new Promise(function (resolve, reject) {
            const id = asked.size + 1
            asked.set(id, { resolve: resolve, reject: reject })
            send({ crypto: { id: id, method: method, args: args } })
          })
        }
      })
      addEventListener('message', function (event) {
        const answer = event.data && event.data.crypto
        if (!answer) return
        event.stopImmediatePropagation()
        if (answer.failed) asked.get(answer.id).reject(new DOMException(answer.failed.message, answer.failed.name))
        else asked.get(answer.id).resolve(into(answer.value))
      })
      Object.defineProperty(crypto, 'subtle', { configurable: true, value: subtle })
      Object.defineProperty(crypto, 'randomUUID', { configurable: true, writable: true, value: function () {
        const b = crypto.getRandomValues(new Uint8Array(16))
        b[6] = b[6] & 15 | 64
        b[8] = b[8] & 63 | 128
        const hex = Array.from(b, function (x) { return x.toString(16).padStart(2, '0') }).join('')
        return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
      } })
    }
    // A browser drops some headers of a request, such as User-Agent. On a server they stay.
    const Real = globalThis.Request, kept = new WeakMap()
    globalThis.Request = class Request extends Real {
      constructor(input, init) {
        super(input, init)
        const headers = new Headers(init && init.headers || (input instanceof Real ? input.headers : undefined))
        super.headers.forEach(function (value, name) { if (!headers.has(name)) headers.set(name, value) })
        kept.set(this, headers)
      }
      get headers() { return kept.get(this) }
      clone() {
        const copy = Object.setPrototypeOf(super.clone(), globalThis.Request.prototype)
        kept.set(copy, new Headers(this.headers))
        return copy
      }
    }
  } else {
    // This page has no storage, as its origin is its own, and a tab has one list for Back for all its
    // frames. So it gets its own of each.
    for (const name of ['localStorage', 'sessionStorage']) {
      const items = new Map()
      Object.defineProperty(window, name, { configurable: true, value: {
        getItem: function (key) { return items.has(String(key)) ? items.get(String(key)) : null }, setItem: function (key, value) { items.set(String(key), String(value)) },
        removeItem: function (key) { items.delete(String(key)) }, clear: function () { items.clear() }, key: function (i) { return Array.from(items.keys())[i] || null }, get length() { return items.size } } })
    }
    const list = [null]
    let at = 0
    const go = function (n) { later(function () { if (n && at + n in list) { at += n; dispatchEvent(new PopStateEvent('popstate', { state: list[at] })) } }, 0) }
    Object.defineProperty(window, 'history', { configurable: true, value: { get length() { return list.length }, get state() { return list[at] }, scrollRestoration: 'auto', go: go, back: function () { go(-1) }, forward: function () { go(1) },
      pushState: function (state) { list.length = ++at; list.push(structuredClone(state)) }, replaceState: function (state) { list[at] = structuredClone(state) } } })
  }

  // The files of the project, for tests that read some.
  const key = function (path) {
    const parts = []
    for (const part of (String(path).startsWith('file:') ? decodeURIComponent(new URL(path).pathname) : String(path)).split('/')) {
      if (part === '..') parts.pop()
      else if (part && part !== '.') parts.push(part)
    }
    return (parts[0] === 'project' ? parts.slice(1) : parts).join('/')
  }
  const isFile = function (name) { return Object.prototype.hasOwnProperty.call(job.files, name) }
  const isFolder = function (name) { return name === '' || Object.keys(job.files).some(function (f) { return f.startsWith(name + '/') }) }
  const there = function (path, what) { if (!isFile(key(path)) && !isFolder(key(path))) throw Object.assign(new Error("ENOENT: no such file or directory, " + what + " '" + path + "'"), { code: 'ENOENT' }) }
  const kind = function (name) { return { name: name.split('/').pop(), isFile: function () { return isFile(name) }, isDirectory: function () { return !isFile(name) }, size: isFile(name) ? job.files[name].length : 0 } }
  globalThis.gocoderFs = {
    existsSync: function (path) { return isFile(key(path)) || isFolder(key(path)) },
    readFileSync: function (path, options) {
      there(path, 'open')
      const encoding = typeof options === 'string' ? options : options && options.encoding
      const data = globalThis.Buffer.from(job.files[key(path)])
      return encoding ? data.toString(encoding) : data
    },
    statSync: function (path) { there(path, 'stat'); return kind(key(path)) },
    readdirSync: function (path, options) {
      there(path, 'scandir')
      const start = key(path) ? key(path) + '/' : ''
      const names = Array.from(new Set(Object.keys(job.files).filter(function (f) { return f.startsWith(start) }).map(function (f) { return f.slice(start.length).split('/')[0] }))).sort()
      return options && options.withFileTypes ? names.map(function (name) { return kind(start + name) }) : names
    },
    writeFileSync: function () { throw new Error('tests cannot write files here') },
  }

  // The parts of the tests get their addresses here. One that another imports at its start has to have it first.
  const addressOf = function (part) {
    if (!addresses.has(part)) {
      const text = job.texts[part].replace(/"https:\/\/gocoder\.chunk\/([^"]+)"/g, function (all, other) { return JSON.stringify(addressOf(other)) })
      addresses.set(part, URL.createObjectURL(new Blob([text], { type: 'text/javascript' })))
    }
    return addresses.get(part)
  }
  globalThis.gocoderImport = function (part) { return import(addressOf(part)) }
  // A package in CommonJS that is imported while the program runs has its names under default.
  globalThis.gocoderNames = function (m) {
    if (Object.keys(m).join() !== 'default' || !m.default || typeof m.default !== 'object') return m
    return Object.assign({}, m.default, { default: m.default.__esModule ? m.default.default : m.default })
  }
  // vi.mock: the build has each import of the module come here.
  globalThis.gocoderMock = function (id, original, factory) { stands.set(id, { original: original, factory: factory }) }
  globalThis.gocoderMocks = async function () {
    for (const [id, stand] of stands) {
      try {
        if (typeof stand.factory !== 'function') throw new Error('vi.mock("' + id.replace(/^npm:/, '') + '") needs a function that gives what stands for the module: GoCoder does not make it by itself')
        stand.value = Object.defineProperty(Object.assign({}, await stand.factory(stand.original)), '__esModule', { value: true })
      } catch (err) { stand.failed = err }
    }
  }
  globalThis.gocoderMocked = function (id) {
    const stand = stands.get(id)
    if (stand.failed) throw stand.failed
    return stand.value
  }

  const show = function (value) {
    if (value instanceof Error) return value.stack || String(value)
    if (typeof value === 'string') return value
    try { return JSON.stringify(value) || String(value) } catch (err) { return String(value) }
  }
  ;['log', 'info', 'warn', 'error', 'debug'].forEach(function (level) {
    console[level] = function () { if (lines.length < 100) lines.push({ level: level, text: Array.from(arguments, show).join(' ').slice(0, 2000) }) }
  })
  const named = function (text) {
    text = String(text || '')
    addresses.forEach(function (address, part) { text = text.split(address).join('gocoder:' + part) })
    return text
  }
  const plain = function (err) {
    const is = err && typeof err === 'object' ? err : { message: String(err) }
    return { message: named(is.message || String(err)), stack: named(is.stack), diff: is.diff ? String(is.diff) : undefined }
  }
  addEventListener('unhandledrejection', function (event) { event.preventDefault(); unhandled.push(plain(event.reason)) })
  addEventListener('error', function (event) { if (event.message) { event.preventDefault(); unhandled.push(plain(event.error || event.message)) } })

  const none = async function () { return null }
  const start = async function () {
    const path = '/project/' + job.name
    const config = { root: '/project', name: '', globals: true, passWithNoTests: false, allowOnly: true, maxConcurrency: 5, testTimeout: 5000, hookTimeout: 10000, retry: 0, setupFiles: [], tags: [], testNamePattern: job.names === undefined ? undefined : new RegExp(job.names),
      sequence: { concurrent: false, shuffle: false, hooks: 'stack', setupFiles: 'parallel', seed: 0 }, expect: {}, fakeTimers: { loopLimit: 10000 }, experimental: { importDurations: { limit: 0 }, viteModuleRunner: false },
      snapshotOptions: { expand: false, updateSnapshot: 'none', snapshotEnvironment: { getVersion: function () { return '1' }, getHeader: function () { return '' }, resolvePath: async function (p) { return p + '.snap' }, resolveRawPath: async function (p, raw) { return raw }, readSnapshotFile: none, saveSnapshotFile: none, removeSnapshotFile: none } } }
    // Vitest's vi.stubEnv and unstubAllEnvs change the worker's metaEnv, which import.meta.env is.
    const metaEnv = Object.assign({}, job.env)
    globalThis.__gocoderImportMetaEnv = metaEnv
    globalThis.__vitest_worker__ = { config: config, metaEnv: metaEnv, filepath: path, ctx: { pool: 'threads', projectName: '' }, environment: { name: inPage ? 'jsdom' : 'node' }, evaluatedModules: { idToModuleMap: new Map(), getModuleById: function () {}, invalidateModule: function () {} }, resolvingModules: new Set(), providedContext: {}, durations: {}, onCleanup: function () {}, rpc: new Proxy({}, { get: function () { return none } }) }
    await import(URL.createObjectURL(new Blob([job.vitest], { type: 'text/javascript' })))
    const api = globalThis.gocoderVitest
    api.setSafeTimers()
    for (const name of ['describe', 'it', 'test', 'suite', 'expect', 'assert', 'vi', 'vitest', 'beforeAll', 'afterAll', 'beforeEach', 'afterEach', 'onTestFinished', 'onTestFailed']) globalThis[name] = api.vitest[name]
    const runner = new (class extends api.vitest.TestRunner {
      async importFile(file, source) { if (source === 'collect') for (const part of job.start) await import(addressOf(part)) }
      async onAfterRunSuite(suite) { this.workerState.current = suite.suite || suite.file }
    })(config)
    runner.__setTraces({ $: function (name, options, work) { return (work || options)({ setAttribute: function () {}, setAttributes: function () {}, end: function () {} }) } })
    const [file] = await api.startTests([{ filepath: path }], runner)
    const tests = []
    const walk = function (task, above) {
      if (task.type === 'test') tests.push({ name: above.concat(task.name).join(' > '), state: task.result && task.result.state || task.mode, errors: (task.result && task.result.errors || []).slice(0, 3).map(plain) })
      else task.tasks.forEach(function (t) { walk(t, task === file ? [] : above.concat(task.name)) })
    }
    walk(file, [])
    const ofSuites = [] // such as of a beforeAll, or of an import of the file
    const look = function (task) {
      if (task.type === 'test') return
      ofSuites.push.apply(ofSuites, task.result && task.result.errors || [])
      task.tasks.forEach(look)
    }
    look(file)
    await new Promise(function (resolve) { later(resolve, 0) }) // for what no test waited for
    return { tests: tests, errors: ofSuites.map(plain).concat(unhandled), console: lines }
  }
  addEventListener('message', async function (event) {
    if (job || !event.data || !event.data.job || inPage && event.source !== parent) return
    event.stopImmediatePropagation()
    job = event.data.job
    let done
    try { done = await start() } catch (err) { done = { errors: [plain(err)], console: lines } }
    for (const line of done.console) line.text = named(line.text)
    send({ done: done })
  })
  send({ here: true })
}
