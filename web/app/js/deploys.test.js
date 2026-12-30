// Tests of web/app/js/deploys.js: gocoder.self.jsTest() runs them in a preview of GoCoder. No test deploys, or
// asks GitHub anything.

test('deploy requires a fresh verified passkey for the exact GitHub user, target and commit', async t => {
  const files = await (await (await caches.open('gocoder-preview')).match('/preview/source.json')).json()
  const worker = files['commit/worker.js'].replace(/^import .*$/gm,'').replace(/^export \{ Relay \}.*$/m,'')
  const url = URL.createObjectURL(new Blob([files['commit/relay.js'], '\nlet fetch; export function transport(fn){fetch=fn}\n',worker],{type:'text/javascript'}))
  t.after(() => URL.revokeObjectURL(url))
  const service = await import(url)
  const origin = 'https://commit.gocoder.io', bytes = s => new TextEncoder().encode(s)
  const pack = value => btoa(String.fromCharCode(...new Uint8Array(value))).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
  const hash = async data => new Uint8Array(await crypto.subtle.digest('SHA-256',data))
  const pair = await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
  const key = {id:'AQ',spki:pack(await crypto.subtle.exportKey('spki',pair.publicKey))}
  const details = {repo:'o/r',from:'test',to:'deploy/test',sha:'a'.repeat(40),previous:'b'.repeat(40),force:false}
  const config = {repoId:7,sources:{'deploy/test':'test','deploy/production':'test'}}
  const records = new Map(), writes = [], accounts = new Map([['deploy:1',records]])
  const env = {DEPLOY_KEYS:JSON.stringify({'o/r':config,'o/second':{...config,repoId:8}}),RELAY:{idFromName:s=>s,get:name=>{
    if (!accounts.has(name)) accounts.set(name,new Map())
    const data=accounts.get(name), object=Object.create(service.Relay.prototype)
    object.ctx={storage:{transaction:async fn => fn({put:(k,v)=>data.set(k,v),get:k=>data.get(k),delete:k=>data.delete(k)})}}
    return {fetch:(u,o)=>object.fetch(new Request(u,o))}
  }}}
  const alg = 'RSASSA-PKCS1-v1_5'
  const app = await crypto.subtle.generateKey({name:alg,modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify'])
  // Strip the 26-byte PKCS#8 envelope for this 2048-bit test key to model GitHub's download.
  const rsa = new Uint8Array(await crypto.subtle.exportKey('pkcs8',app.privateKey)).slice(26)
  const pem = '-----BEGIN RSA PRIVATE KEY-----\n' + btoa(String.fromCharCode(...rsa)) + '\n-----END RSA PRIVATE KEY-----\n'
  Object.assign(env,{GITHUB_CLIENT_ID:'login',DEPLOY_APP_CLIENT_ID:'deploy',DEPLOY_APP_PRIVATE_KEY:pem})
  let user = 1, push = true, race = false, source = details.sha, target = details.previous
  let failure = '', installs = 0, tokens = 0
  service.transport(async (u,o) => {
    // The Worker compatibility date predates support for redirect: 'error'.
    if (o.redirect !== 'manual') throw Error('Expected manual redirects')
    const path = new URL(u).pathname
    if (path === '/user' && failure === 'redirect') return Response.redirect('https://example.org/',302)
    if (path === '/repos/o/r/installation' || path === '/app/installations/42/access_tokens') {
      const [header,payload,signature] = o.headers.Authorization.slice(7).split('.')
      const decode = s => atob(s.replaceAll('-','+').replaceAll('_','/'))
      t.equal(JSON.parse(decode(header)).alg,'RS256')
      const {iss,iat,exp} = JSON.parse(decode(payload)), now = Date.now()/1000
      t.equal(iss,'deploy')
      t.ok(iat <= now && exp > now && exp <= now+600)
      t.ok(await crypto.subtle.verify(alg,app.publicKey,Uint8Array.from(decode(signature),c=>c.charCodeAt(0)),bytes(header+'.'+payload)))
      if (path.endsWith('/installation')) {
        installs++
        t.equal(o.method,'GET')
        return failure === 'installation' ? new Response(null,{status:404}) : Response.json({id:42})
      }
      t.equal(o.method,'POST')
      t.deepEqual(JSON.parse(o.body),{repository_ids:[7],permissions:{contents:'write'}})
      if (failure === 'exchange') return new Response(null,{status:403})
      if (failure === 'empty') return Response.json({})
      return Response.json({token:'temporary-'+ ++tokens})
    }
    if (o.method !== 'GET') {
      const input = JSON.parse(o.body).variables.input
      if (race) target='d'.repeat(40)
      if (input.refUpdates[0].beforeOid !== target) return Response.json({errors:[{message:'stale'}]})
      writes.push([path,o.headers.Authorization,input])
      return Response.json({data:{updateRefs:{clientMutationId:null}}})
    }
    if (path === '/user') return failure === 'signin' ? new Response(null,{status:401}) : Response.json({id:user})
    if (path === '/repos/o/r') return Response.json({id:7,node_id:'repo7',full_name:'o/r',permissions:{push}})
    if (path === '/repos/o/second') return Response.json({id:8,node_id:'repo8',full_name:'o/second',permissions:{push}})
    return Response.json({object:{sha:path.endsWith('/heads/test') ? source : target}})
  })
  // A browser strips Origin from constructed Requests. Model the incoming Worker request.
  const send = (suffix,body,site=origin) => service.default.fetch({url:origin+'/api/deploy'+suffix,method:'POST',headers:new Headers({Origin:site,Authorization:'Bearer test-user'}),json:async()=>body},env)
  t.equal((await send('/challenge',details,'https://test.gocoder.io')).status,403)
  const page = files['commit/page.html']
  const client = page.slice(page.indexOf('const packPasskey ='),page.indexOf('async function deploy()'))
  const calls = []
  const confirm = new Function('token','load','navigator','fetch',client+'\nreturn confirmDeployment')(
    async ()=>'test-user',()=>({access:'test-user'}),{credentials:{get:async ({publicKey})=>{
      t.equal(publicKey.userVerification,'required')
      throw new DOMException('Canceled','NotAllowedError')
    }}},(path,init)=>{ t.equal(init.mode,'same-origin'); t.equal(init.referrerPolicy,'origin'); calls.push(path); return send(path.slice('/api/deploy'.length),JSON.parse(init.body)) })
  const setup = async body => (await send('/key',body)).json()
  t.equal((await send('/challenge',details)).status,403)
  const policy = env.DEPLOY_KEYS
  t.ok((await (await send('/key',{status:true},'null')).json()).error.includes('origin'))
  failure='redirect'
  t.equal((await send('/key',{status:true})).status,403)
  failure='signin'
  t.ok((await setup({status:true})).error.includes('GitHub account'))
  failure=''
  env.DEPLOY_KEYS='bad json'
  t.ok((await setup({status:true})).error.includes('deployment policy'))
  env.DEPLOY_KEYS=policy
  const relay=env.RELAY
  env.RELAY=undefined
  t.ok((await setup({status:true})).error.includes('read your deployment passkey'))
  env.RELAY={...relay,get:()=>({fetch:async (url,init)=>JSON.parse(init.body).readKey ? Response.json(null) : new Response(null,{status:500})})}
  t.deepEqual(await setup({status:true}),{registered:false})
  t.ok((await setup({})).error.includes('save the passkey challenge'))
  env.RELAY=relay
  t.deepEqual(await setup({status:true}),{registered:false})
  t.equal(records.size,0)
  const legacy = {...config,users:{1:key}}
  const different = {...config,users:{1:{...key,id:'Ag'}}}
  env.DEPLOY_KEYS=JSON.stringify({'o/r':legacy})
  t.ok((await setup({})).registered)
  t.equal((await send('/key',{key,user})).status,403)
  t.equal((await send('/challenge',details)).status,200)
  env.DEPLOY_KEYS=JSON.stringify({'o/r':legacy,'o/second':different})
  t.equal((await send('/key',{})).status,403)
  t.equal((await send('/challenge',details)).status,403)
  env.DEPLOY_KEYS=policy
  const first = await setup({})
  t.equal(first.user.id,1)
  t.equal((await send('/key',await signed(first.challenge,1,{}, {key,user}))).status,403)
  t.equal((await setup({status:true})).registered,false)
  const earlier = await setup({})
  const losing = await signed(earlier.challenge,5,{}, {key:{...key,id:'Ag'},user})
  losing.proof.id = 'Ag'
  const next = await setup({})
  const registration = await signed(next.challenge,5,{}, {key,user})
  user=2
  t.equal((await send('/key',registration)).status,403)
  user=1
  t.ok((await setup(registration)).registered)
  t.deepEqual(records.get('passkey'),key)
  t.equal((await send('/key',losing)).status,403)
  env.DEPLOY_KEYS=JSON.stringify({'o/r':different})
  t.equal((await send('/key',{})).status,403)
  env.DEPLOY_KEYS=policy
  t.deepEqual(records.get('passkey'),key)
  t.equal((await send('/challenge',{...details,repo:'o/second'})).status,200)
  t.equal((await send('/challenge',{...details,from:'unapproved'})).status,403)
  t.equal(writes.length,0)
  let canceled
  try { await confirm(details) } catch (e) { canceled=e.name }
  t.equal(canceled,'NotAllowedError')
  t.deepEqual(calls,['/api/deploy/challenge'])
  async function sign(flags=5, overrides={}, values=details) {
    const response = await send('/challenge',values)
    t.equal(response.status,200, 'challenge: '+await response.clone().text())
    return signed((await response.json()).challenge,flags,overrides,values)
  }
  async function signed(challenge,flags,overrides,values) {
    const client = bytes(JSON.stringify({type:'webauthn.get',origin,challenge,...overrides}))
    const auth = new Uint8Array([...await hash(bytes('commit.gocoder.io')),flags,0,0,0,1])
    const sig = new Uint8Array(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},pair.privateKey,new Uint8Array([...auth,...await hash(client)])))
    function integer(v) {
      while (v.length>1 && v[0]===0) v=v.slice(1)
      return v[0]>=128 ? [2,v.length+1,0,...v] : [2,v.length,...v]
    }
    const seq = [...integer(sig.slice(0,32)),...integer(sig.slice(32))]
    return {...values,proof:{id:key.id,auth:pack(auth),client:pack(client),signature:pack([48,seq.length,...seq])}}
  }
  const status = async body => (await send('',body)).status
  t.equal(await status(details),403)
  t.equal(await status(await sign(1)),403)
  t.equal(await status(await sign(5,{origin:'https://test.gocoder.io'})),403)
  t.equal(await status(await sign(5,{challenge:'wrong'})),403)
  const bad = await sign(); bad.proof.signature='AA'; t.equal(await status(bad),403)
  for (const change of [{to:'deploy/production'},{sha:'c'.repeat(40)},{force:true},{previous:null}]) t.equal(await status({...await sign(),...change}),403)
  const expired=await sign(); records.get('pending').until=0; t.equal(await status(expired),403)
  const other=await sign(); user=2; t.equal(await status(other),403); user=1
  const lost=await sign(); push=false; t.equal(await status(lost),403); push=true
  const moved=await sign(); source='c'.repeat(40); t.equal(await status(moved),409); source=details.sha
  const changed=await sign(); target='c'.repeat(40); t.equal(await status(changed),409); target=details.previous
  t.equal(installs,0)
  env.DEPLOY_APP_CLIENT_ID='login'
  t.equal((await send('/challenge',details)).status,403)
  env.DEPLOY_APP_CLIENT_ID='deploy'
  env.DEPLOY_APP_PRIVATE_KEY='invalid'
  t.equal(await status(await sign()),403)
  env.DEPLOY_APP_PRIVATE_KEY=pem
  for (failure of ['installation','exchange','empty']) t.equal(await status(await sign()),403)
  failure=''
  t.equal(tokens,0)
  t.equal(writes.length,0)
  const rollback=await sign(5,{}, {...details,force:true}); race=true; t.equal(await status(rollback),409); race=false; target=details.previous
  t.equal(writes.length,0)
  const valid=await sign(); t.equal(await status(valid),200); t.equal(await status(valid),403)
  const production=await sign(5,{}, {...details,to:'deploy/production'}); t.equal(await status(production),200)
  t.deepEqual(writes,['test','production'].map((name,i)=>['/graphql','Bearer temporary-'+(i+2),{repositoryId:'repo7',refUpdates:[{name:'refs/heads/deploy/'+name,beforeOid:details.previous,afterOid:details.sha,force:false}]}]))
})

test('a workflow says where a project can be deployed, and from which branch', function (t) {
  const of = function (text) { return deploys.targetsOf([text], 'dev').map(function (x) { return [x.name, x.to, x.from, x.site] }) }
  t.deepEqual(of('on:\n  push:\n    branches: [deploy/test, "deploy/production"]\n'), [['test', 'deploy/test', 'dev', ''], ['production', 'deploy/production', 'dev', '']])
  t.deepEqual(of('# deploy/test  https://test.example.com, from the branch next\n# deploy/live https://example.com, from main.\non:\n  push:\n    branches:\n      - deploy/*\n'),
    [['test', 'deploy/test', 'next', 'https://test.example.com'], ['live', 'deploy/live', 'main', 'https://example.com']])
  t.deepEqual(of("on:\n  push:\n    branches: ['deploy/**']\n"), [['production', 'deploy/production', 'dev', '']])
  t.deepEqual(of('on:\n  push:\n    branches: [main] # not deploy/test\njobs: { a: { uses: x/deploy/y } }\n'), [])
  t.deepEqual(of('on: workflow_dispatch\nrun: git switch deploy/test\n'), [])
})

test('the button Deploy shows for a project with such a workflow, says how it is, and opens the page where the person says yes', async function (t) {
  const opened = []
  t.stub(window, 'open', function (...args) { opened.push(args); return null })
  const name = 'jstest-deploys-' + crypto.randomUUID()
  const title = document.querySelector('#fileName').title
  t.after(function () { document.querySelector('#fileName').title = title })
  t.ok((await gocoder.projects.create(name, { 'main.go': 'package main\n', '.gocoder/repo.json': '{ "repo": "gocoderio/gocoder", "ref": "main", "commit": "c1" }' })).ok)
  t.after(() => easyfs.remove('/' + PROJECTS + '/' + name))
  // The preview can finish selecting its startup project during create(). Match the picker to the test file.
  document.querySelector('#fileName').title = '/' + PROJECTS + '/' + name + '/main.go'
  projectBar.selectPath(PROJECTS + '/' + name)
  t.after(() => projectBar.selectPath(PROJECTS))
  await deploys.refresh()
  t.ok(!document.querySelector('#examplesButton, #examplesMenu, #headLinks #contributeButton, #headLinks #deployButton'))
  const drawer = document.querySelector('#roundsDrawer')
  if (!drawer || drawer.hidden) document.querySelector('#roundsButton').click()
  const deploy = document.querySelector('#roundsDrawer .rdHead #deployButton')
  t.ok(deploy && !document.querySelector('#filebar #deployButton'))
  const close = document.querySelector('#roundsDrawer .rdHead [aria-label="close"]')
  t.ok(deploy.compareDocumentPosition(close) & Node.DOCUMENT_POSITION_FOLLOWING)
  const contribute = document.querySelector('#contributeButton')
  deploy.click()
  t.equal(document.querySelector('#deployPanel #contributeButton'), contribute)
  t.ok(!document.querySelector('#deployPanel .dpGo'), 'no deployment without a workflow')
  deploy.click()
  t.equal(document.querySelector('#contributionHome #contributeButton'), contribute)
  document.querySelector('#roundsButton').click()
  easyfs.mkdir('/' + PROJECTS + '/' + name + '/.github')
  easyfs.mkdir('/' + PROJECTS + '/' + name + '/.github/workflows')
  easyfs.writeFile('/' + PROJECTS + '/' + name + '/.github/workflows/d.yml', new TextEncoder().encode('# deploy/test https://t.example.com\non: { push: { branches: [deploy/test] } }\n'))
  let requests = 0
  t.stub(window, 'github', async function (op, args) { requests++; return { commit: args.ref === 'main' ? 'aaaaaaa1' : 'bbbbbbb1' } })
  t.stub(window, 'fetch', async function (url) {
    requests++
    return { ok: true, json: async function () { return /compare/.test(url) ? { ahead_by: 2 } : { workflow_runs: [{ head_sha: 'bbbbbbb1', html_url: 'https://github.com/o/r/actions/runs/1', created_at: '2026-12-23T12:00:00Z', status: 'completed', conclusion: 'success' }] } } }
  })
  await deploys.refresh()
  t.equal(deploy.textContent, 'Deploy')
  t.equal(requests, 0, 'no deployment requests before opening')
  deploy.click()
  await t.until(() => document.querySelector('#deployPanel')?.textContent.includes('2 commits of main wait'), 2000)
  t.ok(requests > 0)
  t.equal(deploy.textContent, 'Deploy')
  const panel = document.querySelector('#deployPanel')
  t.match(panel.textContent, /gocoderio\/gocoder.*test.*The branch main goes to https:\/\/t\.example\.com.*Live since .*bbbbbbb\. 2 commits of main wait\./s)
  const go = panel.querySelector('.dpGo')
  const src = 'https://commit.gocoder.io/deploy?repo=gocoderio%2Fgocoder&from=main&to=deploy%2Ftest'
  go.click()
  t.deepEqual(opened, [[src,'_blank','noopener,noreferrer']], 'passkeys always use the tracked standalone tab')
  t.equal(panel.querySelector('iframe'), null)
  t.equal(panel.querySelector('.dpOther').href, src, 'manual link if blocked')
  t.equal(go.getAttribute('aria-expanded'),'true')
  go.click()
  t.equal(panel.querySelector('.dpOther'), null, 'a second click closes the question')
  go.click()
  window.dispatchEvent(new Event('gocoder-checkpoint'))
  t.equal(panel.querySelector('.dpOther'), null, 'checkpoint closes the link')
  document.querySelector('#deployButton').click()
  await deploys.refresh()
  await deploys.show()
  const original = document.querySelector('#deployPanel .dpGo')
  await t.until(() => !original.disabled, 2000)
  original.click()
  t.equal(document.querySelector('#deployPanel iframe'),null)
  projectBar.selectPath(PROJECTS + '/different-project')
  document.querySelector('#deployButton').click()
  const other = document.querySelector('#deployPanel')
  t.ok(other)
  const messages = []
  const tell = rounds.tell
  t.stub(rounds, 'tell', (...args) => messages.push(args))
  const fetchBefore = window.fetch
  t.stub(window, 'fetch', async () => ({ ok: true, json: async () => ({ workflow_runs: [{ head_sha: 'aaaaaaa1', path: '.github/workflows/deploy.yml', event: 'push', head_branch: 'deploy/test', created_at: new Date().toISOString(), status: 'completed', conclusion: 'failure' }] }) }))
  window.dispatchEvent(new Event('focus'))
  await t.until(() => document.querySelector('#deployButton').textContent.includes('Deploying test'), 2000)
  await deploys.look()
  await t.until(() => messages.length > 0, 2000)
  t.equal(messages[0][4], name, 'delayed confirmation belongs to the original project')
  t.ok(other.isConnected, 'the other panel stays open')
  rounds.tell = tell
  window.fetch = fetchBefore
  projectBar.selectPath(PROJECTS + '/' + name)
  await deploys.refresh()
  opened.length = 0
  await deploys.show()
  const next = document.querySelector('#deployPanel .dpGo')
  await t.until(function () { return !next.disabled }, 2000)
  next.click()
  t.equal(opened.length, 1, 'the next confirmation opens one tab')
  t.after(function () { return deploys.watch(null) })
  window.dispatchEvent(new Event('focus'))
  await t.wait(50)
  t.ok(!document.querySelector('#deployButton').textContent.includes('Deploying'), 'no matching run yet')
  projectBar.selectPath(PROJECTS + '/different-project')
  t.stub(window, 'fetch', async function () { return { ok: true, json: async function () { return { workflow_runs: [{ head_sha: 'aaaaaaa1', path: '.github/workflows/deploy.yml', event: 'push', head_branch: 'deploy/test', html_url: 'https://github.com/gocoderio/gocoder/actions/runs/123', created_at: new Date().toISOString(), status: 'in_progress' }] } } } })
  window.dispatchEvent(new Event('focus'))
  await t.until(function () { return document.querySelector('#deployButton').textContent.includes('Deploying test') }, 2000)
  t.equal(document.querySelector('#deployPanel'), null)
  t.stub(rounds, 'testDeployed', function () {})
  t.stub(window, 'fetch', async () => ({ ok: true, json: async () => ({ workflow_runs: [{ head_sha: 'aaaaaaa1', path: '.github/workflows/deploy.yml', event: 'push', head_branch: 'deploy/test', html_url: 'https://github.com/gocoderio/gocoder/actions/runs/123', created_at: new Date().toISOString(), status: 'completed', conclusion: 'success' }] }) }))
  await deploys.look()
  await t.wait(20)
  const notice = document.querySelector('#roundNotices')
  t.equal(notice.dataset.project, name)
  t.ok(notice.hidden, 'another project does not show the result')
  projectBar.selectPath(PROJECTS + '/' + name)
  t.ok(!notice.hidden, 'the original project shows the result')
})

test('only a successful GoCoder test deployment resets the count', async function (t) {
  const reset = []
  t.stub(rounds, 'testDeployed', at => reset.push(at))
  t.stub(rounds, 'tell', function () {})
  t.after(() => deploys.watch(null))
  const at = Date.now()
  const run = { head_sha: 'abcdef01', created_at: new Date(at).toISOString(), status: 'completed', conclusion: 'failure',
    path: '.github/workflows/deploy.yml', event: 'push', head_branch: 'deploy/test' }
  let visible = [{ ...run, path: '.github/workflows/check.yml', conclusion: 'success' },
    { ...run, created_at: new Date(at - 60000).toISOString(), conclusion: 'success' }]
  t.stub(window, 'fetch', async () => ({ ok: true, json: async () => ({ workflow_runs: visible }) }))
  const check = async (repo, to) => {
    // The panel opened before another successful push of this same SHA.
    await deploys.watch({ repo, to, started: at - 120000, at, commit: run.head_sha })
    await deploys.look()
  }
  await check('gocoderio/gocoder', 'deploy/test')
  t.equal(reset.length, 0, 'a check and an earlier deployment are not this deployment')
  visible = [run]
  await deploys.look()
  t.equal(reset.length, 0, 'the deployment failed after a successful check')
  run.conclusion = 'success'
  await check('o/r', 'deploy/test')
  await check('gocoderio/gocoder', 'deploy/production')
  t.equal(reset.length, 0)
  await check('gocoderio/gocoder', 'deploy/test')
  t.deepEqual(reset, [at])
})

test('a failed deployment leaves all commits since the last successful push pending', async t => {
  const target = { name: 'test', to: 'deploy/test', from: 'test', file: '.github/workflows/deploy.yml' }
  t.stub(window, 'github', async (_, args) => ({ commit: args.ref === 'test' ? '7754dfd' : 'cc50318' }))
  t.stub(window, 'fetch', async url => ({ ok: true, json: async () => {
    if (url.includes('/compare/')) return { ahead_by: url.endsWith('/compare/f5a29de...7754dfd') ? 14 : 9 }
    if (url.includes('status=success')) return { workflow_runs: [{ head_sha: 'f5a29de' }] }
    return { workflow_runs: ['cc50318', '6fbcfa9'].map(head_sha => ({ head_sha, status: 'completed', conclusion: 'failure' })) }
  } }))
  const state = await deploys.stateOf('gocoderio/gocoder', target)
  t.equal(state.waiting, 14)
  t.match(deploys.sayState(target, state), /failed.*14 commits wait/)
  t.equal(deploys.whyNot(target, state), '')
})

test('the words for a deploy that runs, that failed, that is the newest, or that GitHub does not tell', function (t) {
  const target = { from: 'main' }
  const say = function (state) { return deploys.sayState(target, state) }
  const run = { commit: 'aaaaaaa1', at: Date.now(), running: false, ok: true }
  t.match(say({ live: null }), /Not deployed/)
  t.match(say({ live: 'aaaaaaa1', head: 'aaaaaaa1', run: Object.assign({}, run, { running: true }) }), /being deployed/)
  t.match(say({ live: 'aaaaaaa1', head: 'aaaaaaa1', run: Object.assign({}, run, { ok: false }) }), /failed.*live before/)
  t.match(say({ live: 'aaaaaaa1', head: 'aaaaaaa1', run: run }), /^Live since .*newest commit of main/)
  t.match(say({ live: 'aaaaaaa1', head: 'b', waiting: null, run: null }), /^Last sent: aaaaaaa\. It is not the newest/)
})

test('production looks like nothing else, and is off while there is nothing to deploy', async function (t) {
  const name = 'jstest-deploys2' + '-' + crypto.randomUUID()
  const title = document.querySelector('#fileName').title
  t.after(function () { document.querySelector('#fileName').title = title })
  const flow = '# deploy/test https://t.example.com, from the branch test\n# deploy/production https://example.com, from the branch main\non: { push: { branches: [deploy/test, deploy/production] } }\n'
  t.ok((await gocoder.projects.create(name, { 'main.go': 'package main\n', '.gocoder/repo.json': '{ "repo": "o/r", "ref": "test", "commit": "c1" }', '.github/workflows/d.yml': flow })).ok)
  t.after(() => easyfs.remove('/' + PROJECTS + '/' + name))
  document.querySelector('#fileName').title = '/' + PROJECTS + '/' + name + '/main.go'
  t.stub(window, 'github', async function (op, args) { return { commit: args.ref + '1', files: args.ref === 'test' ? { '.github/workflows/d.yml': { text: flow } } : {} } })
  let ahead = 7
  t.stub(window, 'fetch', async function (url) { return /compare\/main\.\.\.test$/.test(url) ? { ok: true, json: async function () { return { ahead_by: ahead } } } : { ok: false } })
  await deploys.refresh()
  document.querySelector('#deployButton').click()
  t.after(function () { if (document.querySelector('#deployPanel')) deploys.show() })
  await t.wait(100)
  deploys.show()
  await deploys.show()
  const atOnce = Array.from(document.querySelectorAll('#deployPanel .dpOne')).slice(0, 2)
  t.deepEqual(atOnce.map(function (one) { return one.querySelector('.dpGo').disabled }), [true, true], 'off until GitHub has answered')
  t.match(atOnce[1].textContent, /branch main does not have the workflow.*Merge test into main \(7 commits wait\)/, 'what it knew shows at once')
  await t.wait(100)
  const merges = document.querySelectorAll('#deployPanel .dpMerge')
  t.after(function () { rounds.showNotices() })
  t.deepEqual([merges.length, merges[0].hidden, merges[0].textContent], [1, false, 'Merge test into main (7 commits wait) …'])
  merges[0].click()
  const frame = document.querySelector('#deployPanel iframe')
  t.deepEqual([frame.src, frame.title, merges[0].textContent], ['https://commit.gocoder.io/merge?repo=o%2Fr&from=test&to=main', 'Merge test into main', 'Merge test into main (7 commits wait) ▾'])
  merges[0].click()
  t.deepEqual([document.querySelector('#deployPanel iframe'), merges[0].textContent], [null, 'Merge test into main (7 commits wait) …'], 'a second click closes it')
  merges[0].click()
  const told = []
  t.stub(rounds, 'tell', function (kind, words) { told.push(words) })
  const says = function (source, origin) { window.dispatchEvent(new MessageEvent('message', { data: { gocoderMerge: { repo: 'o/r', from: 'test', to: 'main', commit: 'abcdef1' } }, origin: origin || 'https://commit.gocoder.io', source: source })) }
  says(window)
  says(document.querySelector('#deployPanel iframe').contentWindow, 'https://example.com')
  t.deepEqual(told, [], 'only its own question counts')
  says(document.querySelector('#deployPanel iframe').contentWindow)
  await t.wait(100)
  t.deepEqual(told, ['test is merged into main.'])
  t.deepEqual([document.querySelector('#deployPanel iframe'), document.querySelector('#deployPanel .dpMerge').hidden], [null, true], 'the panel is as things are now, also when GitHub still says 7')
  ahead = 0
  deploys.show()
  deploys.show()
  await t.wait(100)
  t.equal(document.querySelector('#deployPanel .dpMerge').hidden, true, 'main has all')
  const ones = Array.from(document.querySelectorAll('#deployPanel .dpOne')).slice(0, 2)
  const buttons = ones.map(function (one) { return one.querySelector('.dpGo') })
  t.deepEqual(buttons.map(function (b) { return [b.textContent, b.disabled] }), [['Deploy to test …', false], ['Deploy to production …', true]])
  t.match(ones[1].textContent, /This changes example\.com for everyone\..*branch main does not have the workflow/)
  t.ok(!/for everyone/.test(ones[0].textContent))
  const same = { live: 'a', head: 'a', ready: true, run: { commit: 'a', ok: true } }
  t.equal(deploys.whyNot({ from: 'main' }, same), 'Nothing new to deploy.')
  t.equal(deploys.whyNot({ from: 'main' }, Object.assign({}, same, { run: { commit: 'a', ok: false } })), '', 'a deploy that failed can be done again')
  t.equal(deploys.whyNot({ from: 'main' }, { live: null, head: null, ready: null, run: null }), '', 'GitHub does not say')
})

test('Deploy runs all page tests once after commits that had only some', async function (t) {
  let owes = true
  let ran = 0
  let end = null
  let changed = [{ file: 'a.js' }]
  t.stub(reviewer, 'owes', function (now) { if (now !== undefined) owes = now; return owes })
  t.stub(gocoder.self, 'diff', async function () { return { ok: true, files: changed } })
  t.stub(deploys, 'runAll', function () { ran++; return new Promise(function (resolve) { end = resolve }) })
  const line = document.createElement('div')
  await deploys.testAll(line)
  t.match(line.textContent, /once the open change is committed/)
  changed = []
  const first = deploys.testAll(line)
  await t.wait(20)
  const again = document.createElement('div')
  const second = deploys.testAll(again) // the panel was closed and opened
  await t.wait(20)
  t.match(again.textContent, /^All tests run now, and you need not wait/)
  end({ ok: false, error: { message: '1 of 9 JavaScript tests failed: x' } })
  await Promise.all([first, second])
  t.deepEqual([ran, owes, again.textContent], [1, true, '✗ 1 of 9 JavaScript tests failed: x'])
  const third = deploys.testAll(line)
  await t.wait(20)
  end({ ok: true, passed: 9 })
  await third
  t.deepEqual([ran, owes, line.textContent], [2, false, '✓ All 9 page tests pass.'])
  await deploys.testAll(again)
  t.equal(ran, 2, 'not again without a new commit')
})

test('a deploy that the person started is followed until it is live, failed, or cannot be seen', async function (t) {
  const told = []
  t.stub(rounds, 'tell', function (kind, words, more) { told.push([kind, words + ' ' + more]) })
  t.after(function () { return deploys.watch(null) })
  let runs = []
  let ok = true
  let status = 404
  t.stub(window, 'fetch', async function () { if (ok === null) throw new TypeError('Failed to fetch'); return { ok: ok, status: ok ? 200 : status, json: async function () { return { workflow_runs: runs } } } })
  const run = function (status, conclusion) { return { head_sha: 'abcdef1', html_url: 'https://github.com/o/r/actions/runs/2', created_at: new Date().toISOString(), status: status, conclusion: conclusion } }
  const start = function () { return deploys.watch({ repo: 'o/r', to: 'deploy/test', commit: 'abcdef1', at: Date.now(), site: '' }) }
  await start()
  t.match(document.querySelector('#deployButton').textContent, /Deploying test/)
  await deploys.look()
  runs = [run('in_progress', null)]
  await deploys.look()
  t.equal(told.length, 0)
  // Two workflows: it is live when both are done.
  runs = [Object.assign(run('completed', 'success'), { workflow_id: 1 }), Object.assign(run('in_progress', null), { workflow_id: 2 })]
  await deploys.look()
  t.equal(told.length, 0, 'one of the two still runs')
  runs = [run('completed', 'success')]
  await deploys.look()
  t.deepEqual([told[0][0], /o\/r is live on test/.test(told[0][1])], ['live', true])
  await start()
  runs = [run('completed', 'failure')]
  await deploys.look()
  t.deepEqual([told[1][0], /failed.*runs\/2/.test(told[1][1])], ['failed', true])
  await start()
  ok = false
  await deploys.look()
  t.deepEqual([told[2][0], /cannot see how it goes.*o\/r\/actions/.test(told[2][1])], ['needed', true])
  // A question without an answer, or too many of them for GitHub, is asked again.
  await start()
  ok = null
  await deploys.look()
  ok = false
  status = 403
  for (let i = 0; i < 8; i++) await deploys.look()
  t.equal(told.length, 3, 'it is still followed')
  ok = true
  runs = [run('completed', 'success')]
  await deploys.look()
  t.equal(told[3][0], 'live')
  await start()
  ok = null
  for (let i = 0; i < 10; i++) await deploys.look()
  t.equal(told[4][0], 'needed', 'not for ever')
})

test('the panel counts from the last commit where both deployment workflows succeeded', async function (t) {
  const workflow = 'on: { push: { branches: [deploy/test] } }'
  let deployed = true
  t.stub(window, 'github', async () => ({ commit: 'bbb3' }))
  t.stub(window, 'fetch', async url => ({ ok: true, json: async () => {
    if (url.includes('/compare/')) return { ahead_by: url.includes('/compare/aaa2...') ? 4 : 0 }
    if (url.includes('/actions/runs')) return { workflow_runs: ['failure', 'success'].map((conclusion, workflow_id) => ({ head_sha: 'bbb3', status: 'completed', workflow_id, conclusion })) }
    const commits = !deployed ? [] : url.includes('/e.yml/') ? ['bbb3', 'aaa2'] : ['aaa2']
    return { workflow_runs: commits.map(head_sha => ({ head_sha })) }
  } }))
  const [target] = deploys.targetsOf(['d.yml', 'e.yml'].map(file => ({ file, text: workflow })), 'main')
  const state = await deploys.stateOf('o/r', target)
  t.equal(state.waiting, 4)
  t.match(deploys.sayState(target, state), /failed.*4 commits wait/)
  deployed = false
  t.equal((await deploys.stateOf('o/r', target)).waiting, null)
})

test('a deploy to test says when it updates the sign-in page of GoCoder too', async function (t) {
  t.stub(window, 'github', async function (op, args) { return { commit: args.ref + '1', files: {} } })
  t.stub(window, 'fetch', async function (url) { return { ok: true, json: async function () { return /compare/.test(url) ? { ahead_by: 1, files: [{ filename: 'commit/page.html' }, { filename: 'web/llms.txt' }] } : {} } } })
  const state = await deploys.stateOf('gocoderio/gocoder', { name: 'test', to: 'deploy/test', from: 'test' })
  t.deepEqual(state.files, ['commit/page.html', 'web/llms.txt'])
  t.stub(window, 'fetch', async function () { return { ok: false } })
  t.deepEqual((await deploys.stateOf('gocoderio/gocoder', { name: 'test', to: 'deploy/test', from: 'test' })).files, [])
})
