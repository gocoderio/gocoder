// The Worker lives outside the deployed self-source bundle. Exercise the actual module
// when it is present in the candidate build. Never call GitHub during page tests.
;(() => {
  async function service(t) {
    const source = (await (await caches.open('gocoder-preview')).match('/preview/source.json')).clone()
    const code = (await source.json())['commit/contributions/worker.mjs']
    if (!code) return null
    // Scope the transport to this Worker module. Editor requests must never enter the fixture.
    const transport = `
      let Response = globalThis.Response
      let fetch = async () => { throw Error('Unexpected Worker request') }
      export function useTransport(request, response) { fetch = request; Response = response }
    `
    const module = URL.createObjectURL(new Blob([transport, code, '\nexport {publish,validate,sessionCookie,random}'], {type:'text/javascript'}))
    t.after(() => URL.revokeObjectURL(module))
    return import(module)
  }
  test('contribution service completes OAuth without exposing tokens to the editor', async t => {
    const s = await service(t)
    if (!s) return t.equal(typeof gocoder.contribute.start, 'function')
    const origin = 'https://contribute.gocoder.io'
    const env = { SESSION_KEY:s.random(), CLIENT_ID:'example', CLIENT_SECRET:'fixture' }
    const send = (path,cookie='') => s.default.fetch({url:origin+path,method:'GET',headers:new Headers({Cookie:cookie})},env)
    // Browsers strip Set-Cookie on Response construction. Capture the outgoing
    // Worker headers at that boundary without installing cookies in the test browser.
    const cookies = [], requests = []
    class WorkerResponse extends Response {
      constructor(body, options) {
        const cookie = options?.headers?.get('Set-Cookie')
        if (cookie) cookies.push(cookie)
        super(body,options)
      }
    }
    s.useTransport(async (url,opts) => {
      // Never put query parameters, credentials, or unknown paths in test reports.
      if (url === 'https://github.com/login/oauth/access_token') {
        requests.push(opts?.method === 'POST' && opts.body?.get('code_verifier') ? 'POST token' : 'invalid token exchange')
        return Response.json({access_token:'private-fixture',scope:'public_repo'})
      }
      if (url === 'https://api.github.com/user') {
        requests.push(opts?.method === 'GET' ? 'GET user' : 'invalid user lookup')
        return Response.json({login:'alice'})
      }
      requests.push('unexpected endpoint')
      throw Error('Unexpected Worker request')
    }, WorkerResponse)
    const start = await send('/signin')
    const url = new URL(start.headers.get('Location'))
    t.equal(url.origin,'https://github.com')
    t.equal(url.searchParams.get('code_challenge_method'),'S256')
    const cookie = cookies.shift().split(';')[0]
    await send('/callback?code=x&state=invalid',cookie)
    t.deepEqual(requests,[], 'Invalid OAuth state must not contact GitHub')
    const done = await send('/callback?code=x&state='+url.searchParams.get('state'),cookie)
    t.deepEqual(requests,['POST token','GET user'], 'OAuth request sequence, callback status ' + done.status)
    t.equal(done.status,303)
    const session = cookies.pop().match(/__Host-contributor=[^;]+/)[0]
    const page = await send('/review',session)
    const html = await page.text()
    t.match(html,/Submit public PR/)
    t.ok(!html.includes('private-fixture'))
    t.equal(page.headers.get('X-Frame-Options'),'DENY')
  })
  const change = {round:'round-123', message:'Test', changes:[['web/app/js/new.js', null, 'ok']]}
  test('contribution service rejects unsafe paths and cross-origin submission', async t => {
    const s = await service(t)
    if (!s) return t.equal(typeof gocoder.contribute.start, 'function')
    for (const path of ['../bad', 'commit/page.html', '.env', '.github/workflows/build.yml', 'web/app/js/../a.js']) {
      t.throws(() => s.validate({...change, changes:[[path,null,'x']]}), /Only/)
    }
    t.throws(() => s.validate({...change, changes:change.changes.concat(change.changes)}), /Only/)
    const env = {SESSION_KEY:s.random()}
    const cookie = await s.sessionCookie(env,'contributor',{login:'alice'},60)
    const request = {url:'https://contribute.gocoder.io/submit', method:'POST', headers:new Headers({Cookie:cookie, Origin:'https://test.gocoder.io','Content-Type':'application/json'})}
    t.equal((await s.sessionCookie(env,'contributor',request)).login,'alice')
    t.equal(await s.sessionCookie(env,'flow',request),null)
    t.equal((await s.default.fetch(request,env)).status,400)
  })
  test('contribution service verifies ownership, changed source, author and retry', async t => {
    const s = await service(t)
    if (!s) return t.equal(typeof gocoder.contribute.start, 'function')
    const user = {login:'alice',id:1}, root = '/repos/alice/gocoder-contributions', up = '/repos/gocoderio/gocoder'
    let ref, commit, pr, attempts = 0, owner = user, author = user
    async function gh(path, body) {
      if (path === '/user') return user
      if (path === root) return {fork:true,full_name:root.slice(7),owner,parent:{full_name:up.slice(7)}}
      if (path === up+'/git/ref/heads/test') return {object:{sha:'base'}}
      if (path === up+'/git/trees/base?recursive=1') return {sha:'tree',tree:[]}
      if (path.startsWith(root+'/git/ref/heads/')) return ref
      if (path === root+'/git/trees') return {sha:'tree2'}
      if (path === root+'/git/commits') return commit = {message:body.message,parents:[{sha:'base'}],sha:'head',tree:{sha:body.tree}}
      if (path === root+'/git/commits/head') return commit
      if (path === root+'/git/refs') return ref = {object:{sha:body.sha}}
      if (path === root+'/commits/head') return {author,commit}
      if (path.startsWith(up+'/pulls?')) return pr ? [pr] : []
      if (path === up+'/pulls') {
        attempts++
        return pr = {user,html_url:'https://github.com/gocoderio/gocoder/pull/4',base:{repo:{full_name:up.slice(7)},ref:body.base},head:{repo:{full_name:root.slice(7)},sha:'head'}}
      }
      throw Error('Unexpected request '+path)
    }
    async function failure(proposal, re) {
      let why = ''
      try { await s.publish(gh,'alice',proposal) } catch (err) { why = err.message }
      t.match(why,re)
    }
    owner = {id:2}
    await failure(change,/already in use/)
    owner = user
    await failure({...change,changes:[['web/llms.txt','old','new']]},/Source changed/)
    author = {id:2}
    await failure(change,/commit author/)
    author = user
    const first = await s.publish(gh,'alice',change)
    t.equal(first.kind,'submitted')
    t.deepEqual(await s.publish(gh,'alice',change),first)
    t.equal(attempts,1)
  })
})()
