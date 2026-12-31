// commit.gocoder.io: the page through which GoCoder reads from and commits to GitHub (page.html), and
// the one thing that page cannot do itself: swap the code of a GitHub sign-in, or a refresh token, for
// tokens, which needs the GitHub App's client secret. It also asks Cloudflare whether the check "are you a
// person?" of a deploy was passed (check). Deployment storage holds a public key and a short-lived challenge per account. No logs of tokens,
// codes, no addresses. See README.md.

import page from './page.html'
import { relay } from './relay.js'
export { Relay } from './relay.js' // the way to a reviewer in another app: apart from the sign-in, and without its secrets

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (request.method === 'POST' && ['/api/deploy/key','/api/deploy/challenge','/api/deploy'].includes(url.pathname)) return deployRequest(request, env, url)

    if (request.method === 'POST' && (url.pathname === '/api/token' || url.pathname === '/api/refresh')) {
      return swap(request, env, url)
    }

    if (request.method === 'POST' && url.pathname === '/api/check') return check(request, env, url)
    if (request.method === 'GET' && url.pathname.startsWith('/relay/')) return relay(request, { RELAY: env.RELAY, RELAY_LIMIT: env.RELAY_LIMIT }, url, parents(env))
    if ((request.method === 'GET' || request.method === 'HEAD') && ['/', '/issue', '/create', '/signin', '/callback', '/allow', '/deploy', '/merge'].includes(url.pathname)) {
      return showPage(env, ['/issue','/create'].includes(url.pathname))
    }
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } })
  },
}

function parents(env) {
  return String(env.PARENTS || '').split(/\s+/).filter(Boolean)
}

function showPage(env, issue) {
  const nonce = crypto.randomUUID().replace(/-/g, '')
  const body = page
    .replaceAll('{{NONCE}}', nonce)
    .replace('{{CLIENT_ID}}', String(env.GITHUB_CLIENT_ID || ''))
    .replace('{{APP_URL}}', String(env.GITHUB_APP_URL || ''))
    .replace('{{CHECK}}', String(env.TURNSTILE_SITE_KEY || ''))
    .replace('{{PARENTS}}', JSON.stringify(parents(env)).replace(/'/g, "\\'"))
  return new Response(body, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      // Only the GoCoder sites may show it in a frame, and it talks only to GitHub and to itself.
      'Content-Security-Policy': [
        "default-src 'none'",
        "script-src 'nonce-" + nonce + "'" + (env.TURNSTILE_SITE_KEY ? ' https://challenges.cloudflare.com' : ''),
        'frame-src ' + (env.TURNSTILE_SITE_KEY ? 'https://challenges.cloudflare.com' : "'none'"),
        "style-src 'unsafe-inline'",
        "connect-src 'self' https://api.github.com https://raw.githubusercontent.com",
        "base-uri 'none'",
        "form-action 'none'",
        'frame-ancestors ' + (issue ? "'none'" : parents(env).join(' ') || "'none'"),
      ].join('; '),
    },
  })
}

// check asks Cloudflare about the token that its widget gave the page for a deploy. A token counts once.
async function check(request, env, url) {
  if (request.headers.get('Origin') !== url.origin) return answer({ error: 'forbidden' }, 403)
  const body = await request.json().catch(function () { return null })
  if (!body || typeof body.token !== 'string' || body.token === '' || body.token.length > 2048) return answer({ error: 'bad_request' }, 400)
  if (!env.TURNSTILE_SECRET) return answer({ error: 'no_secret' }, 503)
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: body.token }),
  })
  const data = await response.json().catch(function () { return null })
  if (!data) return answer({ error: 'unavailable' }, 502)
  if (data.success === true && data.hostname === url.hostname && data.action === 'deploy') return answer({ ok: true }, 200)
  return answer({ error: (data['error-codes'] || []).includes('invalid-input-secret') ? 'wrong_secret' : 'not_passed' }, 403)
}

async function swap(request, env, url) {
  // Only the page itself may ask: not another site, and not a GoCoder page directly.
  if (request.headers.get('Origin') !== url.origin) return answer({ error: 'forbidden' }, 403)
  let body
  try {
    body = await request.json()
  } catch (err) {
    return answer({ error: 'bad_request' }, 400)
  }
  const params = { client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET }
  if (url.pathname === '/api/token') {
    if (typeof body.code !== 'string' || body.code === '') return answer({ error: 'bad_request' }, 400)
    params.code = body.code
    params.redirect_uri = url.origin + '/callback'
  } else {
    if (typeof body.refresh_token !== 'string' || body.refresh_token === '') return answer({ error: 'bad_request' }, 400)
    params.grant_type = 'refresh_token'
    params.refresh_token = body.refresh_token
  }
  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'commit.gocoder.io' },
    body: JSON.stringify(params),
  })
  const data = await response.json().catch(function () { return null })
  if (!response.ok || !data) return answer({ error: 'github_unavailable' }, 502)
  if (data.error) return answer({ error: data.error, error_description: data.error_description }, 400)
  return answer({
    access_token: data.access_token,
    expires_in: data.expires_in,
    refresh_token: data.refresh_token,
    refresh_token_expires_in: data.refresh_token_expires_in,
  }, 200)
}


// Deployments use a separate writer. Protect deploy/* on GitHub so the browser's
// normal GitHub App token cannot move those refs. See README for provisioning.
const deployOrigin = 'https://commit.gocoder.io'
const utf8 = s => new TextEncoder().encode(s)
const digest = async bytes => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
const encode64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/, '')
const decode64 = s => Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')), c => c.charCodeAt(0))

// WebAuthn returns a DER sequence of two integers. Web Crypto expects r || s.
function rawSignature(sig) {
  if (sig[0] !== 48 || sig[1] !== sig.length - 2) throw Error()
  let pos = 2
  const raw = new Uint8Array(64)
  for (const end of [32,64]) {
    if (sig[pos++] !== 2) throw Error()
    const n = sig[pos++]
    if (!n || n > 33 || sig[pos] >= 128 || (n === 33 && sig[pos] !== 0)) throw Error()
    const value = sig.slice(pos, pos + n)
    raw.set(value.slice(-32), end - Math.min(n,32))
    pos += n
  }
  if (pos !== sig.length) throw Error()
  return raw
}

async function verifiedPasskey(key, proof, challenge) {
  if (!proof || proof.id !== key.id) return false
  const client = decode64(proof.client), auth = decode64(proof.auth)
  const data = JSON.parse(new TextDecoder().decode(client))
  if (data.type !== 'webauthn.get' || data.origin !== deployOrigin || data.crossOrigin || data.challenge !== challenge) return false
  const rp = await digest(utf8('commit.gocoder.io'))
  if (auth.length < 37 || !rp.every((b,i) => auth[i] === b) || (auth[32] & 5) !== 5 || (auth[32] & 64) || (auth[32] & 24) === 16) return false
  const publicKey = await crypto.subtle.importKey('spki', decode64(key.spki), {name:'ECDSA',namedCurve:'P-256'}, false, ['verify'])
  return crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'}, publicKey, rawSignature(decode64(proof.signature)), new Uint8Array([...auth, ...await digest(client)]))
}

// GitHub supplies PKCS#1 PEM. Web Crypto imports the same RSA key in a PKCS#8 envelope.
async function deploymentToken(env, github, at, repoId) {
  const pem = env.DEPLOY_APP_PRIVATE_KEY.trim()
  const rsa = decode64(pem.replace(/-----(BEGIN|END) RSA PRIVATE KEY-----|\s/g, ''))
  const wrap = (tag, bytes) => [tag, 0x82, bytes.length >> 8, bytes.length & 255, ...bytes]
  const pkcs8 = wrap(48, [2,1,0, ...decode64('MA0GCSqGSIb3DQEBAQUA'), ...wrap(4, rsa)])
  const alg = 'RSASSA-PKCS1-v1_5'
  const key = await crypto.subtle.importKey('pkcs8', new Uint8Array(pkcs8), {name:alg,hash:'SHA-256'}, false, ['sign'])
  const now = Math.floor(Date.now()/1000)
  const part = value => encode64(utf8(JSON.stringify(value)))
  const data = part({alg:'RS256',typ:'JWT'}) + '.' + part({iss:env.DEPLOY_APP_CLIENT_ID,iat:now-60,exp:now+300})
  const jwt = 'Bearer ' + data + '.' + encode64(new Uint8Array(await crypto.subtle.sign(alg, key, utf8(data))))
  const {id} = await github(at + '/installation', 'GET', undefined, jwt)
  if (!Number.isSafeInteger(id) || id <= 0) throw Error()
  const {token} = await github('/app/installations/' + id + '/access_tokens', 'POST', {
    repository_ids:[repoId], permissions:{contents:'write'}
  }, jwt)
  if (typeof token !== 'string' || !token.trim()) throw Error()
  return 'Bearer ' + token
}

// Derive a different authenticator seed per account, passkey and enrollment.
// Only the random salt is persisted. The independent Worker secret stays here.
async function mac(hash, bytes, data) {
  const key = await crypto.subtle.importKey('raw', bytes, {name:'HMAC',hash}, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, data))
}
function setupText(bytes) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0, value = 0, text = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) text += alphabet[(value >>> (bits -= 5)) & 31]
  }
  return text // exactly 20 bytes
}
async function testCode(seed, step) {
  const counter = new DataView(new ArrayBuffer(8))
  counter.setBigUint64(0, BigInt(step))
  const hash = await mac('SHA-1', seed, counter)
  const number = new DataView(hash.buffer).getUint32(hash[19] & 15) & 0x7fffffff
  return String(number % 1000000).padStart(6, '0')
}

async function deployRequest(request, env, url) {
  const deny = (error = 'Could not verify deployment. Please try again.') => answer({error},403)
  if (url.origin !== deployOrigin || request.headers.get('Origin') !== deployOrigin) return deny('Open the deployment page directly on commit.gocoder.io. The request origin could not be verified.')
  if (!request.headers.get('Authorization')?.startsWith('Bearer ')) return deny('Sign in to GitHub again.')
  try {
    const body = await request.json()
    const {repo, from, to, sha, previous, force, proof} = body
    if (url.pathname !== '/api/deploy/key' && (![repo,to,sha,previous ?? ''].every(v => typeof v === 'string') || !/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split('/').some(p => /^\.+$/.test(p)) ||
        typeof from !== 'string' || !/^[\w][\w./#+-]*$/.test(from) || from.split('/').some(p => !p || p.startsWith('.')) ||
        !/^deploy\/[A-Za-z0-9][\w-]{0,60}$/.test(to) || !/^[0-9a-f]{40}$/.test(sha) ||
        (previous !== null && !/^[0-9a-f]{40}$/.test(previous)) || typeof force !== 'boolean')) return deny()
    const finish = url.pathname === '/api/deploy'
    if (finish && !proof) return deny()
    const at = '/repos/' + repo
    async function github(path, method = 'GET', body, authorization = request.headers.get('Authorization')) {
      const result = await fetch('https://api.github.com' + path, {method, redirect:'manual', body:JSON.stringify(body),
        headers:{Authorization:authorization, 'User-Agent':'GoCoder-deploy', 'Content-Type':'application/json'}})
      if (result.status === 404 && method === 'GET' && path.startsWith(at + '/git/ref/')) return null
      if (!result.ok) throw Error()
      return result.json()
    }
    const user = await github('/user').catch(() => null)
    if (!Number.isSafeInteger(user?.id) || user.id <= 0) return deny('Could not verify your GitHub account. Sign in again and retry.')
    let policies
    try { policies = JSON.parse(env.DEPLOY_KEYS || '{}') }
    catch { return deny('The deployment policy is invalid. Ask the administrator to check DEPLOY_KEYS.') }
    let store, key
    const once = async data => {
      const response = await store.fetch('https://internal/deploy', {method:'POST',body:JSON.stringify(data)})
      if (!response.ok) throw Error()
      return response.json()
    }
    try {
      store = env.RELAY.get(env.RELAY.idFromName('deploy:' + user.id))
      key = await once({readKey:true})
    } catch { return deny('Could not read your deployment passkey. Try again or contact support.') }
    for (const policy of Object.values(policies)) {
      const prior = policy.users?.[user.id]
      if (prior === undefined) continue
      if (!prior?.id || !prior.spki || (key && (key.id !== prior.id || key.spki !== prior.spki)))
        return deny('Conflicting passkeys. Contact support for verified recovery.')
      key = prior
    }
    const codes = key && env.DEPLOY_CODE_SECRET?.length >= 32
    const owner = key && JSON.stringify([user.id,key.id,key.spki])
    const seed = async salt => (await mac('SHA-256', utf8(env.DEPLOY_CODE_SECRET), utf8(owner + ':' + salt))).slice(0,20)
    async function checkCode(code, setup) {
      if (!codes || typeof code !== 'string' || !/^\d{6}$/.test(code)) return false
      const salt = await once({codeOp:'read', owner, setup})
      if (!salt) return false
      const step = Math.floor(Date.now()/30000)
      const expected = await testCode(await seed(salt), step)
      let diff = 0
      for (let i = 0; i < 6; i++) diff |= code.charCodeAt(i) ^ expected.charCodeAt(i)
      return once({codeOp:'verify', owner, setup, salt, step, match:diff === 0})
    }
    const badCode = () => deny('Use a fresh six-digit code. After five failed attempts, wait five minutes or use your passkey.')
    if (url.pathname === '/api/deploy/key') {
      if (body.action) {
        if (!codes) return deny()
        if (body.action === 'confirm') return await checkCode(body.code,true) ? answer({enabled:true},200) : badCode()
        if (!['setup','disable'].includes(body.action)) return deny()
        const binding = JSON.stringify([owner,body.action])
        if (!proof) {
          const challenge = encode64(crypto.getRandomValues(new Uint8Array(32)))
          if (await once({binding,challenge,until:Date.now()+90000}) !== true) return deny()
          return answer({challenge,id:key.id},200)
        }
        const pending = await once({take:true})
        if (pending?.binding !== binding || pending.until <= Date.now() || !await verifiedPasskey(key,proof,pending.challenge)) return deny()
        const salt = crypto.randomUUID()
        if (!await once({codeOp:body.action,owner,salt})) return deny()
        return answer(body.action === 'disable' ? {enabled:false} : {secret:setupText(await seed(salt))},200)
      }
      if (key && body.key) return deny('Another passkey is already registered. Reload to see the current status.')
      if (key || body.status) return answer({registered:!!key, ...(codes && body.includeCodes === true && {codes:true,enabled:!!await once({codeOp:'read',owner})})},200)
      if (!body.key) {
        const challenge = encode64(crypto.getRandomValues(new Uint8Array(32)))
        try {
          if (await once({binding:'enroll',challenge,until:Date.now()+180000}) !== true) throw Error()
        } catch { return deny('Could not save the passkey challenge. Try again or contact support.') }
        return answer({challenge,user:{id:user.id,login:user.login}},200)
      }
      const {id,spki} = body.key
      const pending = await once({take:true})
      if (pending?.binding !== 'enroll' || pending.until <= Date.now() || body.user !== user.id ||
          typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,1364}$/.test(id) || typeof spki !== 'string' || spki.length > 256 ||
          !await verifiedPasskey({id,spki}, proof, pending.challenge)) return deny()
      if (!await once({saveKey:{id,spki}})) return deny('A passkey already exists for this account.')
      return answer({registered:true},200)
    }
    const config = policies[repo.toLowerCase()]
    if (!env.DEPLOY_APP_CLIENT_ID || env.DEPLOY_APP_CLIENT_ID === env.GITHUB_CLIENT_ID || !env.DEPLOY_APP_PRIVATE_KEY) return deny('Ask the administrator to configure a separate deployment App.')
    if (config?.sources?.[to] !== from) return deny('This deployment target is not enabled.')
    if (!key) return answer({setup:true,error:'Set up your deployment passkey first.'},403)
    const binding = JSON.stringify([user.id, repo, from, to, sha, previous, force, key.id, key.spki])
    let saved
    if (finish) {
      saved = await once({take:true})
      if (!saved || saved.binding !== binding || saved.until <= Date.now()) return deny()
      if (proof.code !== undefined) {
        if (to !== 'deploy/test' || proof.challenge !== saved.challenge || !await checkCode(proof.code,false)) return badCode()
      } else if (!await verifiedPasskey(key, proof, saved.challenge)) return deny()
    }
    const head = async branch => (await github(at + '/git/ref/heads/' + branch.split('/').map(encodeURIComponent).join('/')))?.object.sha ?? null
    const [repository, source, target] = await Promise.all([github(at),head(from),head(to)])
    if (!repository.permissions?.push || repository.id !== config.repoId || repository.full_name.toLowerCase() !== repo.toLowerCase()) return deny()
    if (source !== sha || target !== previous || source === target) return answer({error:'Branches changed. Review the new commit and confirm again.'},409)
    if (!finish) {
      const challenge = encode64(crypto.getRandomValues(new Uint8Array(32)))
      if (await once({binding, challenge, until:Date.now()+90000}) !== true) return deny()
      return answer({challenge,id:key.id},200)
    }
    if (saved.until <= Date.now()) return deny()
    const writer = await deploymentToken(env, github, at, repository.id)
    if (saved.until <= Date.now()) return deny()
    // GitHub checks the expected head atomically, even on a rollback or first deploy.
    const ref = {name:'refs/heads/' + to, beforeOid:previous || '0'.repeat(40), afterOid:sha, force}
    const result = await github('/graphql','POST',{
      query:'mutation($input:UpdateRefsInput!){updateRefs(input:$input){clientMutationId}}',
      variables:{input:{repositoryId:repository.node_id,refUpdates:[ref]}}
    }, writer)
    if (result.errors?.length || !result.data?.updateRefs) return answer({error:'GitHub declined the update. Review the latest commit and confirm again.'},409)
    return answer({ok:true},200)
  } catch { return deny() }
}

function answer(data, status) {
  return new Response(JSON.stringify(data), {
    status: status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  })
}
