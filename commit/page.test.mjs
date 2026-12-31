// Tests of page.html, with stand-ins for the browser and for GitHub: node --test commit/page.test.mjs
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, webcrypto } from 'node:crypto'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { LIMITS, Relay, relay } from './relay.js'

const script = /<script nonce[^>]*>([\s\S]*)<\/script>/.exec(readFileSync(new URL('page.html', import.meta.url), 'utf8'))[1]
  .replace('{{CHECK}}', '').replace('{{CLIENT_ID}}', 'client').replace('{{APP_URL}}', 'https://github.com/apps/x').replace('{{PARENTS}}', '["https://gocoder.io"]')

const sha = function (text) { return createHash('sha1').update('blob ' + Buffer.byteLength(text) + '\0' + text).digest('hex') }
const storage = function (map) {
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)), removeItem: (k) => map.delete(k) }
}

// browser is what the tabs of one browser share: the storage, and the locks.
function browser() {
  let last = Promise.resolve()
  return { local: new Map(), locks: { request: (name, fn) => (last = last.catch(() => {}).then(fn)) } }
}
// tab opens the page. fetch stands for GitHub and for the Worker.
function tab(shared, address, fetch, framed, more) {
  const elements = {}
  const element = () => ({ textContent: '', hidden: true, replaceChildren() {}, append() {}, querySelector: () => element() })
  const url = new URL(address, 'https://commit.gocoder.io')
  const went = []
  const session = new Map(Object.entries(shared.session || {}))
  const location = { origin: url.origin, pathname: url.pathname, search: url.search, replace: (to) => went.push(to) }
  Object.defineProperty(location, 'href', { get: () => url.href, set: (to) => went.push(to) })
  const window = { addEventListener() {} }
  window.parent = framed ? { postMessage() {} } : window
  const context = vm.createContext({ window, location, document: { getElementById: (id) => (elements[id] ||= element()), createElement: element, head: { append: (script) => setTimeout(() => script.onload()) } },
    history: { replaceState() {} }, localStorage: storage(shared.local), sessionStorage: storage(session), navigator: { locks: shared.locks },
    crypto: webcrypto, fetch, URL, URLSearchParams, TextEncoder, TextDecoder, Uint8Array, atob, btoa, setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms || 0, 50)), clearTimeout, ...more })
  vm.runInContext(more && more.check ? script.replace("const CHECK = ''", "const CHECK = '" + more.check + "'") : script, context)
  return { run: (code) => vm.runInContext(code, context), elements, went, session }
}
const answer = (status, data) => ({ ok: status < 300, status, headers: new Map(), json: async () => data })
const signedIn = function (shared, more) {
  shared.local.set('gocoder-github', JSON.stringify({ access: 'a1', accessExpires: Date.now() + 36e5, refresh: 'r1', refreshExpires: Date.now() + 1e10, login: 'me', ...more }))
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

test('only the signed-in owner can create a public or private repository with an optional README', async () => {
  for (const privateRepo of [true,false]) for (const readme of [true,false]) {
    const shared = browser(), posts = []
    signedIn(shared)
    const t = tab(shared,'/',async (url, opts) => {
      if (url.endsWith('/user')) return answer(200,{login:'me'})
      assert.equal(url,'https://api.github.com/user/repos')
      assert.equal(opts.method,'POST')
      posts.push(JSON.parse(opts.body))
      return answer(201,{full_name:'me/demo',private:privateRepo,default_branch:'trunk'})
    },false)
    const draft = JSON.stringify({name:'demo',description:'Example',private:privateRepo,readme})
    await assert.rejects(t.run("createRepository('other',"+draft+")"))
    assert.equal(posts.length,0)
    assert.equal((await t.run("createRepository('me',"+draft+")")).ref,'trunk')
    assert.deepEqual(posts,[{name:'demo',description:'Example',private:privateRepo,auto_init:readme}])
  }
})

test('issue confirmation requires known visibility, the opener and a trusted click', async () => {
  for (const visibility of [undefined, 'public', 'private', 'changed', 'account', 'repository']) {
    const shared = browser()
    signedIn(shared)
    shared.local.set('gocoder-github-allowed', JSON.stringify({login:'me',repos:['o/r']}))
    const posts = []
    let reads = 0
    const t = tab(shared, '/issue?origin=https://gocoder.io', async (url, options) => {
      if (options.method === 'POST') { posts.push(JSON.parse(options.body)); return answer(201,{number:7}) }
      if (url.endsWith('/user')) return answer(200,{login:'me'})
      reads++
      const v = visibility === 'changed' && reads > 1 ? 'private' : ['changed','account','repository'].includes(visibility) ? 'public' : visibility
      return answer(200,{id:visibility === 'repository' && reads > 1 ? 10 : 9,full_name:'o/r',visibility:v,private:v && v === 'private'})
    }, false)
    t.run(`
      window.top = window
      window.opener = {postMessage() {}}
      window.addEventListener = (_, fn) => window.receive = fn
      window.removeEventListener = () => {}
      document.body = {replaceChildren(el) {window.main = el}}
      document.createElement = () => ({style:{}, append(...items) {window.post = items[2]}})
      issuePage()
    `)
    const send = source => t.run("window.receive({origin:'https://gocoder.io',source:" + source + ",data:{type:'issueDraft',repo:'o/r',title:'Title',body:'Body'}})")
    await send('{}')
    assert.equal(t.run('window.post'), undefined)
    await send('window.opener')
    assert.equal(posts.length, 0)
    const button = t.run('window.post')
    if (!visibility) { assert.equal(button, undefined); continue }
    assert.ok(t.run('window.main.textContent').includes('@me'))
    await button.onclick({isTrusted:false})
    assert.equal(posts.length, 0)
    if (visibility === 'account') signedIn(shared, {login:'other',access:'a2'})
    await button.onclick({isTrusted:true})
    await button.onclick({isTrusted:true})
    assert.deepEqual(posts, ['changed','account','repository'].includes(visibility) ? [] : [{title:'Title',body:'Body'}])
  }
})

test('private issues require consent, filter pulls and never expose a posting operation', async () => {
  const shared = browser()
  signedIn(shared)
  const calls = []
  const t = tab(shared, '/', async (url, options) => {
    calls.push(url)
    assert.equal(options.method, 'GET')
    assert.equal(options.headers.Authorization, 'Bearer a1')
    return answer(200, url.includes('/issues') ? [{number:1,state:'open',title:'One'}, {number:2,state:'open',pull_request:{}}] : {id:9,full_name:'o/r',private:true,visibility:'private'})
  }, true)
  await assert.rejects(t.run("OPS.issues({repo:'o/r'})"), e => e.kind === 'permission')
  assert.equal(calls.length,0)
  shared.local.set('gocoder-github-allowed', JSON.stringify({login:'me',repos:['o/r']}))
  const result = await t.run("OPS.issues({repo:'o/r',page:2})")
  assert.equal(result.issues.length,1)
  assert.equal(result.issues[0].number,1)
  assert.equal(t.run('typeof OPS.postIssue'), 'undefined')
  await assert.rejects(t.run("OPS.issues({repo:'o/r',number:-1})"), e => e.kind === 'input')
})

test('a sign-in that did not start here is refused', async () => {
  const calls = []
  const fetch = async (url) => { calls.push(url); return answer(200, { access_token: 'theirs', login: 'them' }) }
  for (const [address, session] of [['/callback?code=THEIRS', {}], ['/callback?code=THEIRS&state=x', {}], ['/callback?code=THEIRS&state=x', { 'gocoder-github-state': 'y' }]]) {
    const shared = { ...browser(), session }
    tab(shared, address, fetch)
    await settle()
    assert.equal(shared.local.get('gocoder-github'), undefined, address)
  }
  assert.deepEqual(calls, [])
})

test('after installing the app, the person signs in from here', async () => {
  const t = tab(browser(), '/callback?code=c&installation_id=1&setup_action=install', async () => assert.fail('no request'))
  assert.match(t.went[0], /^https:\/\/github\.com\/login\/oauth\/authorize\?.*state=/)
  const shared = browser()
  signedIn(shared)
  assert.deepEqual(tab(shared, '/callback?code=c&installation_id=1', async () => assert.fail('no request')).went, [])
})

test('a sign-in that started here works', async () => {
  const shared = { ...browser(), session: { 'gocoder-github-state': 's' } }
  tab(shared, '/callback?code=c&state=s', async (url) => url === '/api/token' ? answer(200, { access_token: 'mine', expires_in: 28800, refresh_token: 'r' }) : answer(200, { login: 'me' }))
  await settle()
  const kept = JSON.parse(shared.local.get('gocoder-github'))
  assert.equal(kept.access, 'mine')
  assert.equal(kept.login, 'me')
})

test('two tabs renew the sign-in once', async () => {
  const shared = browser()
  signedIn(shared, { accessExpires: Date.now() - 1 })
  let used = 0
  const fetch = async (url, options) => {
    await settle()
    if (JSON.parse(options.body).refresh_token !== 'r1' || used++ > 0) return answer(400, { error: 'bad_refresh_token' })
    return answer(200, { access_token: 'a2', expires_in: 28800, refresh_token: 'r2' })
  }
  const tabs = [tab(shared, '/', fetch, true), tab(shared, '/', fetch, true)]
  assert.deepEqual(await Promise.all(tabs.map((t) => t.run('token()'))), ['a2', 'a2'])
  assert.equal(JSON.parse(shared.local.get('gocoder-github')).refresh, 'r2')
})

test('a token that another tab has renewed does not sign the person out', async () => {
  const shared = browser()
  signedIn(shared)
  const t = tab(shared, '/', async (url, options) => {
    if (options.headers.Authorization === 'Bearer a1') { signedIn(shared, { access: 'a2' }); return answer(401, {}) }
    return answer(200, { login: 'me' })
  }, true)
  assert.equal((await t.run('gh("/user")')).login, 'me')
  assert.ok(shared.local.get('gocoder-github'))
})

// github stands for a repository whose branches all have the same files, { path: text }. branches says
// what GitHub gives for some of them, { name: { name, protected } }, or null for one that is not there.
function github(files, isPrivate, branches = {}) {
  const made = []
  const blobs = {}
  const asked = []
  const fetch = async (url, options) => {
    const path = new URL(url).pathname.replace(/^\/repos\/[^/]+\/[^/]+/, '') // as the browser sends it
    asked.push((options.method || 'GET') + ' ' + path)
    const body = options.body && JSON.parse(options.body)
    if (path === '') return answer(200, { default_branch: 'main', private: isPrivate })
    if (path.startsWith('/branches/')) {
      const name = decodeURIComponent(path.slice('/branches/'.length))
      const info = name in branches ? branches[name] : { name, protected: false }
      return info ? answer(200, info) : answer(404, { message: 'Branch not found' })
    }
    if (path === '/git/refs') { branches[body.ref.replace('refs/heads/', '')] = undefined; return answer(201, {}) }
    if (path.startsWith('/git/ref/') && branches[decodeURIComponent(path.slice('/git/ref/heads/'.length))] === null) return answer(404, {})
    if (path.startsWith('/git/ref/')) return answer(200, { object: { sha: 'head' + made.length } })
    if (path.startsWith('/git/commits/')) return answer(200, { tree: { sha: 'tree' } })
    if (path.startsWith('/commits/')) return answer(200, { sha: 'head', commit: { tree: { sha: 'tree' } } })
    if (path.startsWith('/git/trees/')) return answer(200, { tree: Object.entries(files).map(([path, text]) => ({ path, type: 'blob', mode: '100644', size: text.length, sha: sha(text) })) })
    if (path === '/git/blobs') { const id = sha(body.content); blobs[id] = body.content; return answer(201, { sha: id }) }
    if (path.startsWith('/git/blobs/')) return answer(200, { content: btoa(Object.values(files).find((text) => path.endsWith(sha(text)))) })
    if (path === '/git/trees') { made.push(body.tree); return answer(201, { sha: 'newtree' }) }
    if (path === '/git/commits') return answer(201, { sha: 'new' })
    if (options.method === 'PATCH') {
      for (const entry of made.at(-1)) if (entry.sha === null) delete files[entry.path]; else files[entry.path] = blobs[entry.sha]
      return answer(200, {})
    }
    assert.fail(url)
  }
  return { fetch, made, files, asked }
}
const commitOf = (files, base, deletes) => 'commit(' + JSON.stringify({ repo: 'o/r', branch: 'gocoder/x', message: 'm', files, base, deletes }) + ')'

test('a commit, and a private repository, need the permission of the person', async () => {
  const shared = browser()
  signedIn(shared)
  const gh = github({ 'a.txt': 'old' }, true)
  const t = tab(shared, '/', gh.fetch, true)
  for (const call of ['read({ repo: "o/r" })', commitOf({ 'a.txt': 'new' }, { 'a.txt': sha('old') })]) {
    await assert.rejects(t.run(call), (err) => err.kind === 'permission' && err.details.allow === 'https://commit.gocoder.io/allow?repo=o/r')
  }
  assert.equal(gh.made.length, 0)
  const page = tab(shared, '/allow?repo=o/r', gh.fetch)
  page.elements.allowYes.onclick()
  assert.equal((await t.run('read({ repo: "o/r" })')).files['a.txt'].text, 'old')
  assert.equal((await t.run(commitOf({ 'a.txt': 'new' }, { 'a.txt': sha('old') }))).commit, 'new')
  signedIn(shared, { login: 'other' })
  await assert.rejects(t.run('read({ repo: "o/r" })'), (err) => err.kind === 'permission')
})

test('a public repository can be read without it', async () => {
  const gh = github({}, false)
  assert.equal((await tab(browser(), '/', gh.fetch, true).run('read({ repo: "o/r" })')).commit, 'head')
})

test('the permission is not given in a frame', () => {
  const shared = browser()
  signedIn(shared)
  const t = tab(shared, '/allow?repo=o/r', async () => assert.fail('no request'), true)
  assert.equal(t.elements.allowYes, undefined)
})

test('a commit whose answer got lost can be made again', async () => {
  const shared = browser()
  signedIn(shared)
  shared.local.set('gocoder-github-allowed', JSON.stringify({ login: 'me', repos: ['o/r'] }))
  const gh = github({ 'a.txt': 'old', 'gone.txt': 'x', 'other.txt': 'y' }, false)
  const t = tab(shared, '/', gh.fetch, true)
  const call = commitOf({ 'a.txt': 'new', 'b.txt': 'added' }, { 'a.txt': sha('old'), 'b.txt': null, 'gone.txt': sha('x') }, ['gone.txt'])
  assert.equal((await t.run(call)).commit, 'new')
  assert.deepEqual(gh.files, { 'a.txt': 'new', 'b.txt': 'added', 'other.txt': 'y' })
  const again = await t.run(call)
  assert.equal(again.already, true)
  assert.equal(again.shas['a.txt'], sha('new'))
  assert.equal(gh.made.length, 1)
  // A file that somebody else changed is a conflict still.
  gh.files['a.txt'] = 'theirs'
  await assert.rejects(t.run(call), (err) => err.kind === 'conflict' && err.details.files.join() === 'a.txt')
})

// commitTo makes a commit to branch of repo, where the person allowed it, and gives what GitHub got.
async function commitTo(repo, branch, branches, any = true) {
  const shared = browser()
  signedIn(shared)
  shared.local.set('gocoder-github-allowed', JSON.stringify({ login: 'me', repos: [repo.toLowerCase()], any: any ? [repo.toLowerCase()] : undefined }))
  const gh = github({ 'a.txt': 'old' }, false, branches)
  const call = 'commit(' + JSON.stringify({ repo, branch, message: 'm', files: { 'a.txt': 'new' }, base: { 'a.txt': sha('old') }, from: 'start' }) + ')'
  const [result] = await Promise.allSettled([tab(shared, '/', gh.fetch, true).run(call)])
  return { made: result.value, err: result.reason, asked: gh.asked, wrote: gh.asked.filter((line) => !line.startsWith('GET ')) }
}
const isRefused = function (got, why) {
  assert.equal(got.err?.kind, 'refused')
  assert.match(got.err.message, why)
  assert.deepEqual(got.wrote, [])
}

test('a commit to the default branch is refused, and says so', async () => {
  isRefused(await commitTo('o/r', 'main'), /"main": it is the default branch/)
  isRefused(await commitTo('o/r', 'main', { main: { name: 'main', protected: true } }), /default branch/)
})

test('a commit to a protected branch is refused, and says so', async () => {
  isRefused(await commitTo('o/r', 'release/1.0', { 'release/1.0': { name: 'release/1.0', protected: true } }), /"release\/1\.0": it is a protected branch/)
  // Without a word from GitHub on whether it is protected, it is not taken as free.
  isRefused(await commitTo('o/r', 'dev', { dev: { name: 'dev' } }), /protected/)
})

test('a commit to any other branch is made', async () => {
  for (const branch of ['dev', 'feature/login', 'fix#12', 'Main', 'gocoder-x']) {
    const got = await commitTo('o/r', branch)
    assert.equal(got.made?.commit, 'new', branch + ': ' + got.err?.message)
    assert.equal(got.wrote.at(-1), 'PATCH /git/refs/heads/' + branch.replace('#', '%23'))
  }
})

test('a branch that is not there yet is made, also with the old name of a renamed one', async () => {
  assert.equal((await commitTo('o/r', 'new', { new: null })).wrote[0], 'POST /git/refs')
  // GitHub gives main, the new name, for master.
  assert.equal((await commitTo('o/r', 'master', { master: { name: 'main', protected: true } })).made?.commit, 'new')
})

test('gocoder/ branches stay allowed', async () => {
  const got = await commitTo('o/r', 'gocoder/fix-tests')
  assert.equal(got.made?.commit, 'new')
  assert.ok(!got.asked.some((line) => line.includes('/branches/')))
})

test('who allowed only gocoder/ branches is asked again for another branch', async () => {
  const got = await commitTo('o/r', 'staging', undefined, false)
  assert.equal(got.err?.kind, 'permission')
  assert.match(got.err.message, /only on branches whose names start with gocoder\//)
  assert.match(got.err.details.allow, /\/allow\?repo=o\/r$/)
  assert.deepEqual(got.wrote, [])
  assert.equal((await commitTo('o/r', 'gocoder/fix', undefined, false)).made?.commit, 'new')
  assert.equal((await commitTo('gocoderio/gocoder', 'test', undefined, false)).made?.commit, 'new')
  // The default branch is refused as before, and not asked for.
  isRefused(await commitTo('o/r', 'main', undefined, false), /default branch/)
})

// checkOn asks the page, as GoCoder does before a round's work, whether a commit of repo to branch would be taken.
async function checkOn(repo, branch, { any = true, allowed = true, branches } = {}) {
  const shared = browser()
  signedIn(shared)
  if (allowed) shared.local.set('gocoder-github-allowed', JSON.stringify({ login: 'me', repos: [repo.toLowerCase()], any: any ? [repo.toLowerCase()] : undefined }))
  const gh = github({ 'a.txt': 'old' }, false, branches)
  const [result] = await Promise.allSettled([tab(shared, '/', gh.fetch, true).run('check(' + JSON.stringify({ repo, branch }) + ')')])
  return { ok: result.value, err: result.reason, wrote: gh.asked.filter((line) => !line.startsWith('GET ')) }
}

test('check answers before any work as a commit would, and writes nothing', async () => {
  const yes = await checkOn('o/r', 'dev')
  assert.deepEqual({ ...yes.ok }, { repo: 'o/r', branch: 'dev', ok: true })
  assert.deepEqual(yes.wrote, [])
  const old = await checkOn('o/r', 'test', { any: false })
  assert.equal(old.err?.kind, 'permission')
  assert.match(old.err.message, /before 17 December 2026/)
  assert.match(old.err.details.allow, /\/allow\?repo=o\/r$/)
  assert.deepEqual(old.wrote, [])
  assert.equal((await checkOn('o/r', 'gocoder/fix', { any: false })).ok?.ok, true, 'an old allowance still covers gocoder/ branches')
  const never = await checkOn('o/r', 'dev', { allowed: false })
  assert.equal(never.err?.kind, 'permission')
  assert.match(never.err.message, /has not allowed GoCoder to use o\/r yet/)
  isRefused({ err: (await checkOn('o/r', 'main')).err, wrote: [] }, /default branch/)
  assert.equal((await checkOn('gocoderio/gocoder', 'test', { any: false })).ok?.ok, true)
})

test('GoCoder itself takes commits only on test', async () => {
  for (const repo of ['gocoderio/gocoder', 'GoCoderIO/GoCoder']) {
    assert.equal((await commitTo(repo, 'test')).made?.commit, 'new')
    for (const branch of ['main', 'dev', 'gocoder/fix', 'Test', '']) {
      const got = await commitTo(repo, branch)
      isRefused(got, /only on the branch test/)
      assert.deepEqual(got.asked, [])
    }
  }
})

test('a name that would be another branch in an address is refused', async () => {
  for (const branch of ['', '.', './main', 'x/../main', 'gocoder/../main', 'gocoder/x/../../main', 'x\\..\\main', 'ma\nin', 'main/', '/main', 'a//b', 'a b', 'x.lock', 'x.lock/y', 'x.', '@', 'a@{1}', 'main?x', 'a~1']) {
    const got = await commitTo('o/r', branch)
    isRefused(got, /not a name for a branch/)
    assert.deepEqual(got.asked, [])
  }
  // Encoded, it is a name of its own, and goes to GitHub as that.
  assert.equal((await commitTo('o/r', '%2e%2e/main')).wrote.at(-1), 'PATCH /git/refs/heads/%252e%252e/main')
})

// large stands for a private repository with count files. slow(n) says whether GitHub refuses request n.
const large = function (count, slow) {
  const seen = { blobs: 0, refused: 0 }
  const tree = Array.from({ length: count }, (_, i) => ({ path: 'f' + String(i).padStart(5, '0'), type: 'blob', mode: '100644', size: 1, sha: 's' + i }))
  return { seen, fetch: async (url) => {
    if (url.includes('/git/blobs/')) {
      if (slow && slow(seen.blobs + seen.refused)) {
        seen.refused++
        return { ...answer(403, { message: 'You have exceeded a secondary rate limit.' }), headers: new Map([['x-ratelimit-remaining', '4000'], ['retry-after', '0.02']]) }
      }
      seen.blobs++
      return answer(200, { content: btoa('x') })
    }
    if (url.includes('/git/trees/')) return answer(200, { tree })
    if (url.includes('/commits/')) return answer(200, { sha: 'head', commit: { tree: { sha: 't' } } })
    return answer(200, { private: true, default_branch: 'main' })
  } }
}
const reading = function (gh) {
  const shared = browser()
  signedIn(shared)
  const t = tab(shared, '/', gh.fetch, true)
  t.run('needAllowed = function () {}')
  return t.run('read({ repo: "o/r" })')
}

test('read gives 3000 files, and says which it left out', async () => {
  const gh = large(3002)
  const got = await reading(gh)
  assert.equal(Object.keys(got.files).length, 3000)
  assert.equal(gh.seen.blobs, 3000)
  assert.deepEqual([...got.skipped], ['f03000 (more than 3000 files)', 'f03001 (more than 3000 files)'])
})

test('read waits when GitHub wants fewer requests, and then goes on', async () => {
  const gh = large(200, (n) => n >= 100 && n < 110)
  const got = await reading(gh)
  assert.equal(Object.keys(got.files).length, 200)
  assert.equal(gh.seen.refused, 10)
})

test('read gives up when GitHub keeps refusing, and says why', async () => {
  await assert.rejects(reading(large(5, () => true)), (err) => err.kind === 'limit' && /fewer requests/.test(err.message))
})

// deployPage opens /deploy, with a repository whose branches and workflow are given.
async function deployPage(o = {}) {
  const shared = o.shared || browser()
  if (!o.signedOut) signedIn(shared)
  if (!o.notAllowed) shared.local.set('gocoder-github-allowed', JSON.stringify({ login: 'me', repos: ['o/r'] }))
  const refs = { test: 'aaaaaaa1', ...o.refs }
  const workflow = o.workflow === undefined ? 'on:\n  push:\n    branches: [deploy/test]\n' : o.workflow
  const wrote = []
  const fetch = async (url, options = {}) => {
    if (url === '/api/check') return o.check(JSON.parse(options.body))
    if (url === '/api/deploy/key') {
      if (o.keyRequest) return o.keyRequest(options)
      return answer(200,{registered:!o.needsKey,codes:o.codes,enabled:o.codes})
    }
    if (url === '/api/deploy/challenge') return answer(200,{id:'AQ',challenge:'Ag'})
    if (url === '/api/deploy') {
      const body = JSON.parse(options.body)
      if (!o.codes) assert.equal(body.proof.id,'AQ')
      wrote.push(body)
      return o.fails ? answer(403,{error:'Update is not a fast forward'}) : answer(200,{ok:true})
    }
    const path = new URL(url).pathname.replace('/repos/o/r', '')
    if (options.method !== 'GET') { wrote.push([options.method, path, JSON.parse(options.body)]); return o.fails ? answer(422, { message: 'Update is not a fast forward' }) : answer(200, {}) }
    if (path.startsWith('/git/ref/heads/')) { const at = refs[path.slice(15)]; return at ? answer(200, { object: { sha: at } }) : answer(404, {}) }
    if (path === '/contents/.github/workflows') return workflow === null ? answer(404, {}) : answer(200, [{ name: 'notes.txt', sha: 'no' }, { name: 'd.yml', sha: 'w' }])
    if (path === '/git/blobs/w') return answer(200, { content: btoa(workflow) })
    if (path.startsWith('/compare/')) return answer(200, { ahead_by: 2, behind_by: o.behind || 0, commits: ['one', 'two\n\nmore'].map((message, i) => ({ sha: 'c00000' + i, commit: { message } })) })
    if (path.startsWith('/commits/')) return answer(200, { sha: 'aaaaaaa1', commit: { message: 'all' } })
    assert.fail(url)
  }
  const t = tab(shared, o.address || '/deploy?repo=o/r&from=test&to=deploy/test', fetch, o.framed, {navigator:{locks:shared.locks,credentials:{get:async ({publicKey}) => {
    assert.equal(publicKey.userVerification,'required')
    if (o.cancel) return null
    const bytes = new Uint8Array([1])
    return {id:'AQ',response:{clientDataJSON:bytes,authenticatorData:bytes,signature:bytes}}
  }}},...o.more})
  await settle()
  return { t, wrote, says: () => t.elements.state.textContent, shows: () => t.elements.deploy?.hidden === false }
}

test('verification codes require a passkey for setup and approve test once only', async () => {
  // Run the Worker and storage transaction with a fake clock, device and GitHub.
  let now = 59000, account = 1, writes = 0, push = true
  const clock = {now:() => now}
  const db = new Map([['passkey',{id:'id',spki:'key'}]])
  db.put = db.set
  const ctx = {storage:{transaction:fn => fn(db)}}
  const relay = readFileSync(new URL('relay.js',import.meta.url),'utf8')
  const storage = Function('Date', relay.slice(relay.indexOf('class Relay {')).split('\n}')[0] + '\n}\nreturn Relay.prototype.deployment')(clock)
  const store = {fetch:(url,opts) => storage.call({ctx},new Request(url,opts))}
  const env = {RELAY:{get:()=>store,idFromName:x=>x},DEPLOY_CODE_SECRET:'x'.repeat(40), DEPLOY_APP_CLIENT_ID:'app', DEPLOY_APP_PRIVATE_KEY:'test',
    DEPLOY_KEYS:JSON.stringify({'o/r':{repoId:7,sources:{'deploy/test':'test','deploy/production':'test'}}})}
  const sha = 'a'.repeat(40), previous = 'b'.repeat(40)
  const github = async url => {
    if (url.endsWith('/user')) return Response.json({id:account})
    if (url.endsWith('/graphql')) { writes++; return Response.json({data:{updateRefs:{}}}) }
    if (url.includes('/git/ref/')) return Response.json({object:{sha:url.endsWith('/heads/test') ? sha : previous}})
    return Response.json({id:7,full_name:'o/r',permissions:{push}})
  }
  const source = readFileSync(new URL('worker.js',import.meta.url),'utf8')
  const api = Function('fetch','Date','crypto',source.slice(source.indexOf('const deployOrigin')) +
    '\nverifiedPasskey = async (k,p,c) => p.signed === c; deploymentToken = async () => "writer"; return {deployRequest,testCode,setupText}')(github,clock,webcrypto)
  const request = async (path,body) => {
    const origin = 'https://commit.gocoder.io', url = new URL('/api/deploy'+path,origin)
    const req = {headers:new Headers({Origin:origin,Authorization:'Bearer test'}),json:async()=>body}
    return (await api.deployRequest(req,env,url)).json()
  }
  const key = body => request('/key',body)
  const manage = async action => key({action,proof:{signed:(await key({action})).challenge}})
  const vector = new TextEncoder().encode('12345678901234567890')
  assert.equal(await api.testCode(vector,1),'287082')
  assert.equal(api.setupText(vector),'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
  assert.ok((await key({action:'setup',proof:{}})).error)
  const {secret} = await manage('setup')
  const bits = [...secret].map(c=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5,'0')).join('')
  const seed = Uint8Array.from(bits.match(/.{8}/g),b=>parseInt(b,2))
  const code = () => api.testCode(seed,Math.floor(now/30000))
  assert.ok((await key({action:'confirm',code:await code()})).enabled)
  assert.equal(writes,0)
  async function deploy(to = 'deploy/test', value, passkey = false) {
    const details = {repo:'o/r',from:'test',to,sha,previous,force:false}
    const {challenge} = await request('/challenge',details)
    if (!challenge) return false
    const proof = passkey ? {signed:challenge} : {challenge,code:value ?? await code()}
    return !!(await request('',{...details,proof})).ok
  }
  assert.equal(await deploy(),false) // setup consumed this step
  now += 30000
  assert.equal(await deploy('deploy/production'),false)
  account = 2
  assert.equal(await deploy(),false)
  account = 1
  push = false
  assert.equal(await deploy(),false)
  push = true
  assert.equal(await deploy(),true)
  assert.equal(await deploy(),false)
  assert.equal(writes,1)
  now += 300000
  const wrong = await code() === '000000' ? '111111' : '000000'
  for (let i=0;i<5;i++) assert.equal(await deploy('deploy/test',wrong),false)
  assert.equal(await deploy(),false)
  assert.equal(await deploy('deploy/test',null,true),true)
  now += 300000
  assert.equal(await deploy(),true)
  await manage('setup')
  now += 30000
  assert.equal(await deploy(),true) // unconfirmed replacement
  assert.equal((await manage('disable')).enabled,false)
  now += 30000
  assert.equal(await deploy(),false)
})

test('test deployment accepts a six-digit code instead of prompting for a passkey', async () => {
  const p = await deployPage({cancel:true, codes:true})
  const el = p.t.elements
  assert.equal(el.codeChoice.hidden,false)
  el.useCode.checked = true
  el.useCode.onchange()
  el.deployCode.value = '012345'
  await el.deployYes.onclick()
  assert.deepEqual(p.wrote[0].proof,{code:'012345',challenge:'Ag'})
  assert.equal(el.deployCode.value,'')
})

test('code setup verifies the passkey, clears the key and never deploys', async () => {
  const p = await deployPage({address:'/deploy?setup',keyRequest:opts=>{
    const body = JSON.parse(opts.body)
    if (body.status) return answer(200,{registered:true,codes:true,enabled:false})
    if (body.action === 'confirm') return answer(200,{enabled:body.code === '123456'})
    if (!body.proof) return answer(200,{challenge:'Ag',id:'AQ'})
    assert.equal(body.proof.id,'AQ')
    return answer(200,{secret:'fixture'})
  }})
  const el = p.t.elements
  await el.startCodes.onclick()
  assert.equal(el.setupSecret.textContent,'fixture')
  el.setupCode.value = '123456'
  await el.activateCodes.onclick()
  assert.equal(el.setupSecret.textContent,'')
  assert.equal(el.disableCodes.hidden,false)
  assert.deepEqual(p.wrote,[])
})


test('a rejected code allows retry and a lost activation reply clears the key and refreshes status', async () => {
  let enabled = false
  const p = await deployPage({address:'/deploy?setup',keyRequest:opts=>{
    const body = JSON.parse(opts.body)
    if (body.status) return answer(200,{registered:true,codes:true,enabled})
    if (body.action === 'confirm') {
      if (body.code !== '123456') return answer(403,{error:'Invalid code'})
      enabled = true
      throw Error('Reply lost')
    }
    if (!body.proof) return answer(200,{challenge:'Ag',id:'AQ'})
    assert.equal(body.proof.id,'AQ')
    return answer(200,{secret:'fixture'})
  }})
  const el = p.t.elements
  await el.startCodes.onclick()
  assert.equal(el.setupSecret.textContent,'fixture')
  el.setupCode.value = '000000'
  await el.activateCodes.onclick()
  assert.equal(el.confirmCodes.hidden,false)
  el.setupCode.value = '123456'
  await el.activateCodes.onclick()
  assert.equal(el.setupSecret.textContent,'')
  assert.equal(el.setupCode.value,'')
  assert.equal(el.confirmCodes.hidden,true)
  assert.equal(el.disableCodes.hidden,false)
  assert.match(el.codeStatus.textContent,/could not confirm/i)
  assert.deepEqual(p.wrote,[])
})

test('passkey setup works without a pending deployment and never writes a ref', async () => {
  const p = await deployPage({address:'/deploy?setup',needsKey:true})
  assert.equal(p.t.elements.keySetup.hidden,false)
  assert.equal(p.shows(),false)
  assert.deepEqual(p.wrote,[])
})

test('standalone setup reports challenge storage failure before asking for a device', async () => {
  let prompts = 0
  const requests = []
  const p = await deployPage({address:'/deploy?setup', more:{navigator:{credentials:{create(){ prompts++ }}}},
    keyRequest(options) {
      requests.push([JSON.parse(options.body),options.mode,options.referrerPolicy])
      return requests.length === 1 ? answer(200,{registered:false}) : answer(403,{error:'Could not save the passkey challenge.'})
    }})
  const {makeKey} = p.t.elements
  await makeKey.onclick()
  assert.deepEqual(requests,[[{status:true,includeCodes:true},'same-origin','origin'],[{},'same-origin','origin']])
  assert.match(p.t.elements.publicKeyInfo.textContent,/save the passkey challenge/)
  assert.equal(prompts,0)
  assert.equal(makeKey.disabled,false)
  assert.deepEqual(p.wrote,[])
})

test('canceling passkey verification never writes a ref', async () => {
  const p = await deployPage({cancel:true})
  await p.t.elements.deployYes.onclick()
  assert.deepEqual(p.wrote, [])
  assert.match(p.says(), /canceled/)
})

test('deploy requests verification for the exact displayed commit', async () => {
  const p = await deployPage({ refs: { 'deploy/test': 'bbbbbbb1' } })
  assert.ok(p.shows())
  assert.match(p.t.elements.deployWhat.textContent, /^2 new commits from the branch test\.$/)
  assert.deepEqual(p.wrote, [])
  await p.t.elements.deployYes.onclick()
  assert.match(p.t.elements.deployRepo.textContent,/aaaaaaa1/)
  assert.deepEqual(p.wrote.map(b=>[b.to,b.sha,b.previous,b.force]),[['deploy/test','aaaaaaa1','bbbbbbb1',false]])
  assert.match(p.says(), /^Started/)
})

test('the first deploy makes the branch, and one that takes commits back says so', async () => {
  const first = await deployPage()
  assert.match(first.t.elements.deployWhat.textContent, /first deploy/)
  await first.t.elements.deployYes.onclick()
  assert.equal(first.wrote[0].previous,null)
  const back = await deployPage({ refs: { 'deploy/test': 'bbbbbbb1' }, behind: 1 })
  assert.match(back.t.elements.deployWhat.textContent, /takes back 1 commit that is live now/)
  await back.t.elements.deployYes.onclick()
  assert.equal(back.wrote[0].force, true)
})

test('nothing is deployed when it cannot be, and the page says why', async () => {
  for (const [o, why] of [
    [{ framed: true }, null],
    [{ signedOut: true }, /Sign in to GitHub first/],
    [{ notAllowed: true }, /may not use o\/r yet/],
    [{ workflow: null }, /Nothing in o\/r deploys the branch deploy\/test/],
    [{ workflow: 'on:\n  push:\n    branches: [main] # not deploy/test\n' }, /Nothing in o\/r deploys/],
    [{ workflow: 'on:\n  push:\n    branches: [deploy/testing]\n' }, /Nothing in o\/r deploys/],
    [{ refs: { test: undefined } }, /There is no branch "test"/],
    [{ refs: { 'deploy/test': 'aaaaaaa1' } }, /has the newest commit of test already/],
    [{ address: '/deploy?repo=o/r&from=test&to=main' }, /does not say where to deploy/],
    [{ address: '/deploy?repo=o/r&from=test&to=deploy/../main' }, /does not say where to deploy/],
    [{ address: '/deploy?repo=o/r&from=../x&to=deploy/test' }, /which branch/],
    [{ address: '/deploy?repo=o&from=test&to=deploy/test' }, /no repository/],
  ]) {
    const p = await deployPage(o)
    assert.ok(!p.shows(), JSON.stringify(o))
    assert.deepEqual(p.wrote, [])
    if (why) assert.match(p.says(), why)
  }
  const failed = await deployPage({ refs: { 'deploy/test': 'bbbbbbb1' }, fails: true })
  await failed.t.elements.deployYes.onclick()
  assert.match(failed.says(), /It was not deployed: Update is not a fast forward/)
  assert.ok((await deployPage({ workflow: "on:\n  push:\n    branches:\n      - 'deploy/*'\n" })).shows())
})

test('a silent visibility observer offers a separate review and never enables merge', async () => {
  class IntersectionObserver { observe() {} }
  class IntersectionObserverEntry { get isVisible() { return false } }
  const p = await deployPage({ address:'/merge?repo=o/r&from=test&to=main', refs:{main:'bbbbbbb1'}, framed: true, more: { IntersectionObserver, IntersectionObserverEntry } })
  const { deployHelp, deployYes } = p.t.elements
  await new Promise(resolve => setTimeout(resolve, 80))
  assert.deepEqual([deployHelp.hidden, deployYes.disabled], [false, true])
  await deployYes.onclick()
  assert.deepEqual(p.wrote, [])
})

test('in the panel of GoCoder the button works only while all of it is in sight', async () => {
  let see
  class IntersectionObserver { constructor(fn, options) { assert.ok(options.trackVisibility); see = (isVisible, ratio = 1) => fn([{ isVisible, intersectionRatio: ratio }]) } observe() {} }
  class IntersectionObserverEntry { get isVisible() { return false } }
  const wait = () => new Promise((resolve) => setTimeout(resolve, 80))
  const p = await deployPage({ address:'/merge?repo=o/r&from=test&to=main', refs:{main:'bbbbbbb1'}, framed: true, more: { IntersectionObserver, IntersectionObserverEntry } })
  const yes = p.t.elements.deployYes
  assert.ok(p.shows())
  yes.disabled = true // as in the page
  see(false)
  await wait()
  assert.equal(yes.disabled, true, 'something lies over it')
  assert.equal(p.t.elements.deployHelp.hidden, false, 'explain when visibility stays unverified')
  assert.equal(p.t.elements.deploySeparate.href, '/merge?repo=o/r&from=test&to=main')
  await yes.onclick()
  assert.deepEqual(p.wrote, [], 'the timeout grants no authority')
  see(true, 0.5)
  await wait()
  assert.equal(yes.disabled, true, 'half of it')
  see(true)
  assert.equal(yes.disabled, true, 'not at once')
  await wait()
  assert.equal(yes.disabled, false)
  assert.equal(p.t.elements.deployHelp.hidden, true, 'remove the hint after recovery')
  see(false)
  await yes.onclick()
  assert.deepEqual([yes.disabled, p.wrote], [true, []], 'covered again')
  see(true)
  await wait()
  await yes.onclick()
  assert.equal(p.wrote.length, 1)
  await yes.onclick()
  assert.equal(p.wrote.length, 1, 'once')
  // A browser that cannot tell gives a link.
  const old = await deployPage({ framed: true })
  assert.ok(!old.shows())
  assert.match(old.says(), /passkey in a separate tab/)
})

test('with a Turnstile key a deploy waits for the check of Cloudflare, and the server confirms it', async () => {
  let widget
  let resets = 0
  let server = [403, { error: 'not_passed' }]
  const asked = []
  const turnstile = { render(where, options) { widget = options }, reset() { resets++ } }
  const wait = () => new Promise((resolve) => setTimeout(resolve, 80))
  const p = await deployPage({ more: { check: 'site-key', turnstile }, check: async (body) => { asked.push(body.token); return answer(...server) } })
  await wait()
  const yes = p.t.elements.deployYes
  assert.deepEqual([widget.sitekey, widget.action, yes.disabled], ['site-key', 'deploy', true])
  widget.callback('t1')
  assert.equal(yes.disabled, false)
  widget['expired-callback']()
  assert.equal(yes.disabled, true)
  widget.callback('t2')
  await yes.onclick()
  assert.deepEqual([p.wrote, resets, yes.disabled], [[], 1, true])
  assert.match(p.says(), /Nothing was deployed/)
  server = [503, { error: 'no_secret' }]
  widget.callback('t3')
  await yes.onclick()
  assert.match(p.says(), /TURNSTILE_SECRET/)
  server = [200, { ok: true }]
  widget.callback('t4')
  await yes.onclick()
  assert.deepEqual([asked, p.wrote.length], [['t2', 't3', 't4'], 1])
})

test('the server asks Cloudflare about the check, for this site and a deploy only', async () => {
  const source = readFileSync(new URL('worker.js', import.meta.url), 'utf8').replace("import page from './page.html'", "const page = '{{CHECK}}'")
    .replaceAll("'./relay.js'", JSON.stringify(new URL('relay.js', import.meta.url).href))
  const worker = (await import('data:text/javascript,' + encodeURIComponent(source))).default
  const env = { TURNSTILE_SITE_KEY: 'site-key', TURNSTILE_SECRET: 'x', PARENTS: 'https://gocoder.io' }
  const good = { success: true, hostname: 'commit.gocoder.io', action: 'deploy' }
  const real = globalThis.fetch
  let says = good
  globalThis.fetch = async (url, options) => { assert.equal(JSON.parse(options.body).secret, 'x'); return Response.json(says) }
  const post = async (more, body, origin) => (await worker.fetch(new Request('https://commit.gocoder.io/api/check', { method: 'POST', headers: { Origin: origin || 'https://commit.gocoder.io' }, body: JSON.stringify(body || { token: 't' }) }), { ...env, ...more })).status
  try {
    assert.equal(await post(), 200)
    assert.equal(await post({}, null, 'https://gocoder.io'), 403)
    assert.equal(await post({}, { token: 1 }), 400)
    assert.equal(await post({ TURNSTILE_SECRET: '' }), 503)
    for (const bad of [{ success: false }, { hostname: 'example.com' }, { action: 'other' }]) {
      says = { ...good, ...bad }
      assert.equal(await post(), 403, JSON.stringify(bad))
    }
  } finally { globalThis.fetch = real }
  const page = async (more) => (await worker.fetch(new Request('https://commit.gocoder.io/deploy'), { ...env, ...more }))
  assert.match((await page()).headers.get('Content-Security-Policy'), /script-src 'nonce-\w+' https:\/\/challenges\.cloudflare\.com; frame-src https:\/\/challenges/)
  assert.doesNotMatch((await page({ TURNSTILE_SITE_KEY: '' })).headers.get('Content-Security-Policy'), /cloudflare/)
  assert.equal(await (await page()).text(), 'site-key')
})

// sides has a Relay with stand-ins for Cloudflare's sockets.
function sides() {
  const open = []
  const ctx = { setWebSocketAutoResponse() {}, getWebSockets: (tag) => open.filter((s) => s.tag === tag && !s.closed), acceptWebSocket: (s, tags) => { s.tag = tags[0]; open.push(s) } }
  globalThis.WebSocketRequestResponsePair = class {}
  const relay = new Relay(ctx)
  const connect = (side) => {
    const s = { got: [], closed: 0, send: (m) => s.got.push(m), close: (code) => { s.closed = code }, serializeAttachment: (a) => { s.kept = structuredClone(a) }, deserializeAttachment: () => structuredClone(s.kept) }
    globalThis.WebSocketPair = class { constructor() { this[0] = {}; this[1] = s } }
    const real = globalThis.Response
    globalThis.Response = class { constructor(body, init) { this.status = init.status } } // Node has no status 101
    try { assert.equal(relay.fetch(new Request('https://commit.gocoder.io/relay/x?side=' + side)).status, 101) } finally { globalThis.Response = real }
    return s
  }
  return { relay, connect }
}

test('the relay passes a message to the other side only, and the newest of a side is the one', () => {
  const { relay, connect } = sides()
  const editor = connect('editor'), first = connect('reviewer')
  relay.webSocketMessage(editor, 'one')
  assert.deepEqual([editor.got, first.got], [[], ['one']])
  const second = connect('reviewer')
  assert.equal(first.closed, 4000)
  relay.webSocketMessage(editor, 'two')
  relay.webSocketMessage(second, 'three')
  assert.deepEqual([editor.got, first.got, second.got], [['three'], ['one'], ['two']])
})

test('the relay ends a side that sends too much', () => {
  const { relay, connect } = sides()
  const editor = connect('editor')
  let from = connect('reviewer')
  relay.webSocketMessage(from, 'x'.repeat(LIMITS.characters + 1))
  assert.equal(from.closed, 1009)
  from = connect('reviewer')
  relay.webSocketMessage(from, new ArrayBuffer(1))
  assert.equal(from.closed, 1009)
  from = connect('reviewer')
  for (let i = 0; i <= LIMITS.messages; i++) relay.webSocketMessage(from, 'x')
  assert.deepEqual([from.closed, editor.got.length], [1008, LIMITS.messages])
})

test('only a page of GoCoder gets to the relay, at an address of a code, and it gets no secret', async () => {
  const asked = []
  const env = { RELAY: { idFromName: (name) => name, get: (id) => ({ fetch: async () => { asked.push(id); return Response.json({}) } }) }, RELAY_LIMIT: { limit: async () => ({ success: busy === false }) } }
  let busy = false
  const room = 'a'.repeat(64)
  const call = async (path, headers) => (await relay({ headers: new Headers(headers) }, env, new URL('https://commit.gocoder.io' + path), ['https://gocoder.io'])).status
  const good = { Origin: 'https://gocoder.io', Upgrade: 'websocket' }
  assert.equal(await call('/relay/' + room + '?side=editor', good), 200)
  assert.deepEqual(asked, [room])
  for (const path of ['/relay/abc?side=editor', '/relay/' + room, '/relay/' + room + '?side=other', '/relay/' + room + '/x?side=editor']) assert.equal(await call(path, good), 404, path)
  assert.equal(await call('/relay/' + room + '?side=editor', { ...good, Origin: 'https://example.com' }), 403)
  assert.equal(await call('/relay/' + room + '?side=editor', { Upgrade: 'websocket' }), 403)
  assert.equal(await call('/relay/' + room + '?side=editor', { Origin: good.Origin }), 426)
  busy = true
  assert.equal(await call('/relay/' + room + '?side=editor', good), 429)
  assert.equal(asked.length, 1)
  assert.match(readFileSync(new URL('worker.js', import.meta.url), 'utf8'), /return relay\(request, \{ RELAY: env\.RELAY, RELAY_LIMIT: env\.RELAY_LIMIT \}, /)
})

test('a deploy to production takes one click more', async () => {
  const p = await deployPage({ address: '/deploy?repo=o/r&from=test&to=deploy/production', workflow: 'on: { push: { branches: [deploy/production] } }' })
  await new Promise((resolve) => setTimeout(resolve, 80))
  const { deployYes: yes, deploySure: sure, deploySureBox: box } = p.t.elements
  assert.deepEqual([sure.hidden, yes.disabled], [false, true])
  await yes.onclick()
  assert.deepEqual(p.wrote, [])
  box.checked = true
  box.onchange()
  assert.equal(yes.disabled, false)
  await yes.onclick()
  assert.equal(p.wrote.length, 1)
  assert.equal((await deployPage()).t.elements.deploySure.hidden, true)
})

test('a sign-in on the way to a deploy comes back to it', async () => {
  const p = await deployPage({ signedOut: true })
  assert.equal(p.t.session.get('gocoder-github-then'), '/deploy?repo=o/r&from=test&to=deploy/test')
})

test('a program cannot commit to a branch that deploys', async () => {
  for (const branch of ['deploy/test', 'deploy/production', 'Deploy/test', 'deploy']) isRefused(await commitTo('o/r', branch), /only a person moves it/)
  assert.ok((await commitTo('o/r', 'deployment')).made)
})

test('a merge moves the branch up to the commit that the page shows, once the person clicks', async () => {
  const address = '/merge?repo=o/r&from=test&to=main'
  const p = await deployPage({ address, refs: { main: 'bbbbbbb1' }, workflow: null })
  assert.ok(p.shows())
  assert.equal(p.t.elements.deployVerb.textContent + ' ' + p.t.elements.deployTo.textContent, 'Merge test into main')
  assert.equal(p.t.elements.deployHead.textContent, 'What goes in', 'nothing goes live')
  assert.match(p.t.elements.deployWhat.textContent, /^2 commits of test go into main\. This puts nothing live\.$/)
  assert.equal(p.t.elements.deployYes.textContent, 'Merge')
  assert.deepEqual(p.wrote, [])
  await p.t.elements.deployYes.onclick()
  assert.deepEqual(p.wrote, [['PATCH', '/git/refs/heads/main', { sha: 'aaaaaaa1', force: false }]])
  assert.match(p.says(), /^Merged\. main has all of test now/)
  const own = await deployPage({ address, refs: { main: 'bbbbbbb1' }, behind: 1 })
  assert.match(own.t.elements.deployWhat.textContent, /main also has 1 commit of its own, which stays/)
  await own.t.elements.deployYes.onclick()
  assert.deepEqual(own.wrote, [['POST', '/merges', { base: 'main', head: 'aaaaaaa1', commit_message: 'Merge test into main' }]])
  const failed = await deployPage({ address, refs: { main: 'bbbbbbb1' }, fails: true })
  await failed.t.elements.deployYes.onclick()
  assert.match(failed.says(), /It was not merged: Update is not a fast forward.*Nothing was changed/)
})

test('nothing is merged when it cannot be, and never into a branch that puts a site live', async () => {
  for (const [o, why] of [
    [{ to: 'deploy/test' }, /which branch to merge into/],
    [{ to: 'Deploy/production' }, /which branch to merge into/],
    [{ to: 'gocoder/x' }, /which branch to merge into/],
    [{ to: 'test' }, /which branch to merge into/],
    [{ to: 'a/../b' }, /which branch to merge into/],
    [{ to: '' }, /which branch to merge into/],
    [{ from: '../x' }, /which branch to merge\./],
    [{ to: 'other' }, /There is no branch "other"/],
    [{ refs: { main: 'aaaaaaa1' } }, /main has all of test already/],
    [{ signedOut: true }, /Sign in to GitHub first\. Then this page asks whether to merge test into main in o\/r/],
    [{ notAllowed: true }, /and then merge again/],
    [{ framed: true }, null],
  ]) {
    const p = await deployPage({ address: '/merge?repo=o/r&from=' + (o.from || 'test') + '&to=' + (o.to === undefined ? 'main' : o.to), refs: { main: 'bbbbbbb1', 'deploy/test': 'bbbbbbb1' }, ...o })
    assert.ok(!p.shows(), JSON.stringify(o))
    assert.deepEqual(p.wrote, [])
    if (why) assert.match(p.says(), why)
    if (o.signedOut) assert.equal(p.t.session.get('gocoder-github-then'), '/merge?repo=o/r&from=test&to=main')
  }
})
