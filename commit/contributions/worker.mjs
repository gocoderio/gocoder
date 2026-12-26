// An independent origin. No general GitHub proxy, upstream ref writes or merge operations.
const site = 'https://contribute.gocoder.io'
const upstream = '/repos/gocoderio/gocoder'
const encoder = new TextEncoder()
const bytes = s => encoder.encode(s)
const encode = data => btoa(String.fromCharCode(...data)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','')
const decode = s => Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')), c => c.charCodeAt(0))
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)))
const hash = async (s, algorithm = 'SHA-256') => new Uint8Array(await crypto.subtle.digest(algorithm, bytes(s)))
const hex = data => Array.from(data, b => b.toString(16).padStart(2,'0')).join('')
class Problem extends Error {}
function requireThat(ok, message) { if (!ok) throw new Problem(message) }

// Only the contributor origin can read the session. Bind each encrypted value to its purpose.
async function sessionCookie(env, purpose, value, seconds) {
  const key = await crypto.subtle.importKey('raw', decode(env.SESSION_KEY), 'AES-GCM', false, ['encrypt','decrypt'])
  const aad = bytes(site + '/' + purpose)
  if (seconds) {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const plain = JSON.stringify({ ...value, until: Date.now() + seconds * 1000 })
    const sealed = await crypto.subtle.encrypt({ name:'AES-GCM', iv, additionalData:aad }, key, bytes(plain))
    return '__Host-' + purpose + '=' + encode(iv) + '.' + encode(new Uint8Array(sealed)) + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + seconds
  }
  try {
    const item = (value.headers.get('Cookie') || '').split(/; */).find(s => s.startsWith('__Host-' + purpose + '='))
    const [iv, sealed] = item.split('=')[1].split('.').map(decode)
    const plain = await crypto.subtle.decrypt({ name:'AES-GCM', iv, additionalData:aad }, key, sealed)
    const data = JSON.parse(new TextDecoder().decode(plain))
    if (data.until > Date.now()) return data
  } catch {}
  return null
}

function github(token) {
  return async (path, body, optional = false) => {
    const response = await fetch('https://api.github.com' + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + token, 'User-Agent': 'GoCoder-Contributions', 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body)
    })
    if (optional && response.status === 404) { await response.body?.cancel(); return null }
    requireThat(response.ok, 'GitHub returned ' + response.status + ' on ' + path.split('?')[0] + '. Check your fork and try again.')
    return response.json()
  }
}

function validate({ round, message, changes }) {
  requireThat(typeof round === 'string' && /^round-[a-z0-9-]{1,60}$/.test(round), 'Invalid round.')
  requireThat(typeof message === 'string' && message.trim() && message.length <= 2000 && message.split('\n')[0].trim(), 'Enter a commit message and title.')
  requireThat(Array.isArray(changes) && changes.length && changes.length <= 30, 'Submit 1 to 30 files.')
  const paths = new Set()
  for (const row of changes) {
    requireThat(Array.isArray(row) && row.length === 3, 'Invalid change.')
    const [path, before, after] = row
    requireThat(typeof path === 'string' && /^(?:web\/app\/(?:js\/[\w-][\w.-]*\.js|index\.html)|web\/llms\.txt|[\w-]+\.go)$/.test(path) && !paths.has(path), 'Only GoCoder page scripts, index.html, llms.txt and root Go files are supported.')
    paths.add(path)
    requireThat(before !== after && [before, after].every(v => v === null || (typeof v === 'string' && !v.includes('\0') && v.isWellFormed())), 'Expected a changed text file.')
  }
}

async function publish(gh, user, proposal) {
  validate(proposal)
  const { round, message, changes } = proposal
  const me = await gh('/user')
  requireThat(me.login === user && user.toLowerCase() !== 'gocoderio', 'Sign in with your personal contributor account.')
  const branch = 'gocoder/' + round
  const name = 'gocoder-contributions'
  const repo = user + '/' + name, root = '/repos/' + repo
  const existing = await gh(root, null, true)
  const ref = root + '/git/ref/heads/' + branch
  const matches = f => f?.fork && f.full_name === repo && f.owner.id === me.id && f.parent?.full_name === 'gocoderio/gocoder'
  if (existing) requireThat(matches(existing), 'That repository name is already in use outside this fork network.')
  const previous = existing && await gh(ref, null, true)
  const old = previous && await gh(root + '/git/commits/' + previous.object.sha)
  const base = (await gh(upstream + '/git/ref/heads/test')).object.sha
  const parent = old ? old.parents[0]?.sha : base
  requireThat(parent && (!old || (old.parents.length === 1 && old.message === message)), 'Branch already used. Start a new round.')
  const tree = await gh(upstream + '/git/trees/' + parent + '?recursive=1')
  requireThat(!tree.truncated, 'Could not check the whole source tree.')
  const entries = new Map(tree.tree.map(e => [e.path, e]))
  const updates = []
  for (const [path, before, after] of changes) {
    const entry = entries.get(path)
    const sha = before === null ? null : hex(await hash('blob ' + bytes(before).length + '\0' + before, 'SHA-1'))
    requireThat((entry?.sha ?? null) === sha && (!entry || entry.mode === '100644'), 'Source changed. Sync test and review again: ' + path)
    updates.push({ path, type:'blob', mode:'100644', ...(after === null ? {sha:null} : {content:after}) })
  }
  if (!existing) {
    await gh(upstream + '/forks', { name, default_branch_only:false })
    let f
    for (let i = 0; !f && i < 6; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000))
      f = await gh(root, null, true)
    }
    requireThat(matches(f), 'Fork is not ready. Check GitHub and retry.')
  }
  const next = await gh(root + '/git/trees', {base_tree:tree.sha, tree:updates})
  if (old) requireThat(old.tree.sha === next.sha, 'Another change owns this branch. Start a new round.')
  const commit = old || await gh(root + '/git/commits', {message, tree:next.sha, parents:[parent]})
  if (!old) await gh(root + '/git/refs', {ref:'refs/heads/' + branch, sha:commit.sha})
  const verified = await gh(root + '/commits/' + commit.sha)
  requireThat(verified.author?.id === me.id && verified.commit.tree.sha === next.sha, 'Check the GitHub commit author and tree.')
  const head = user + ':' + branch
  const found = await gh(upstream + '/pulls?state=all&base=test&head=' + encodeURIComponent(head))
  requireThat(found.length || parent === base, 'This previous attempt has an older base. Check your fork and start a new round.')
  const pr = found[0] || await gh(upstream + '/pulls', {head, base:'test', title:message.split('\n')[0].slice(0, 200), body:message})
  requireThat(pr.user.id === me.id && pr.base.repo.full_name === 'gocoderio/gocoder' && pr.base.ref === 'test' && pr.head.repo?.full_name === repo && pr.head.sha === commit.sha, 'Check the PR on GitHub. Its author or revision did not match.')
  return { kind:'submitted', author:user, url:pr.html_url, commit:commit.sha }
}

// Runs only in the top-level contribution window. All proposed text is untrusted.
function display(login) {
  const status = document.querySelector('p'), submit = document.querySelector('button')
  const app = window.opener
  const origins = ['https://test.gocoder.io', 'https://gocoder.io']
  if (!app) { status.textContent = 'Open Review public PR in GoCoder.'; return }
  let accepted = false
  window.addEventListener('message', event => {
    if (accepted || event.source !== app || !origins.includes(event.origin)) return
    accepted = true
    const body = JSON.stringify({ login, proposal: event.data })
    const { message, changes } = JSON.parse(body).proposal
    status.textContent = 'Signed in as ' + login + '. Submit creates or reuses your public gocoder-contributions fork and opens a PR to gocoderio/gocoder · test. Check for private information first.'
    const show = (tag, text) => {
      const node = document.createElement(tag)
      node.textContent = text
      document.querySelector('main').append(node)
    }
    show('pre', message)
    for (const [path, before, after] of changes) {
      show('h2', (before === null ? 'Add ' : after === null ? 'Delete ' : 'Change ') + path)
      const a = before?.split('\n') || [], b = after?.split('\n') || []
      let start = 0, end = 0
      while (start < Math.min(a.length,b.length) && a[start] === b[start]) start++
      while (end < Math.min(a.length,b.length)-start && a[a.length-1-end] === b[b.length-1-end]) end++
      show('pre', 'Line ' + (start+1) + '\n' + a.slice(start,a.length-end).map(l => '- '+l+'\n').join('') + b.slice(start,b.length-end).map(l => '+ '+l+'\n').join(''))
    }
    submit.hidden = false
    submit.onclick = async click => {
      if (!click.isTrusted || submit.disabled) return
      submit.disabled = true
      const result = document.querySelector('output')
      result.textContent = 'Submitting…'
      try {
        const response = await fetch('/submit', {method:'POST', headers:{'Content-Type':'application/json'}, body})
        const data = await response.json()
        if (!response.ok) throw Error(data.error)
        const link = document.createElement('a')
        link.textContent = 'View pull request on GitHub'
        link.href = data.url
        result.replaceChildren(link)
        app.postMessage(data, event.origin)
      } catch (err) { result.textContent = err.message; submit.disabled = false }
    }
  })
  for (const origin of origins) app.postMessage('ready', origin)
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url), nonce = random()
    const headers = new Headers({ 'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer',
      'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY',
      'Content-Security-Policy':"default-src 'none'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'" })
    function page(body) {
      headers.set('Content-Type','text/html; charset=utf-8')
      return new Response('<!doctype html><meta name="viewport" content="width=device-width"><title>Contribute to GoCoder</title><style nonce="'+nonce+'">body{max-width:850px;margin:5vh auto;padding:20px;font:17px/1.5 system-ui;color:#183042}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#eef5f6;padding:16px}button,a{font:inherit;padding:12px;color:#075851}h2{font-size:18px}output{display:block;margin:1em}</style><h1>Contribute to GoCoder</h1>'+body, {headers})
    }
    function redirect(location) {
      headers.set('Location', location)
      return new Response(null, {status:303, headers})
    }
    try {
      requireThat(url.origin === site, 'Use the configured contribution domain.')
      if (request.method === 'GET' && url.pathname === '/signin') {
        const state = random(), verifier = random()
        headers.append('Set-Cookie', await sessionCookie(env,'flow',{state,verifier},600))
        return redirect('https://github.com/login/oauth/authorize?' + new URLSearchParams({client_id:env.CLIENT_ID, redirect_uri:site+'/callback',
          state, scope:'public_repo', code_challenge:encode(await hash(verifier)), code_challenge_method:'S256'}))
      }
      if (request.method === 'GET' && url.pathname === '/callback') {
        const flow = await sessionCookie(env,'flow',request)
        requireThat(flow && flow.state === url.searchParams.get('state') && url.searchParams.get('code'), 'Restart GitHub sign-in.')
        headers.append('Set-Cookie','__Host-flow=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0')
        const response = await fetch('https://github.com/login/oauth/access_token', {method:'POST', redirect:'error', headers:{Accept:'application/json'},
          body:new URLSearchParams({client_id:env.CLIENT_ID,client_secret:env.CLIENT_SECRET,redirect_uri:site+'/callback',code:url.searchParams.get('code'),code_verifier:flow.verifier})})
        const result = await response.json()
        requireThat(result.access_token && result.scope?.split(/[, ]+/).includes('public_repo'), 'GitHub authorization failed.')
        const {login} = await github(result.access_token)('/user')
        headers.append('Set-Cookie',await sessionCookie(env,'contributor',{login,token:result.access_token},Math.min(result.expires_in || 28800,28800)))
        return redirect('/connected')
      }
      const session = await sessionCookie(env,'contributor',request)
      if (request.method === 'GET') {
        if (!session) return page('<a href="/signin" target="_blank" rel="noopener">Sign in with GitHub</a><p>After signing in, reopen the review from GoCoder.</p>')
        requireThat(/^[a-z0-9-]+$/i.test(session.login), 'Invalid GitHub account.')
        if (url.pathname !== '/review') return page('<p>Signed in as '+session.login+'. Return to GoCoder and start a round for your improvement. Check the changes in Review public PR before submitting.</p>')
        return page('<p>Waiting for GoCoder…</p><main></main><button hidden>Submit public PR</button><output></output><script nonce="'+nonce+'">('+display.toString()+')('+JSON.stringify(session.login)+')</script>')
      }
      requireThat(request.method === 'POST' && url.pathname === '/submit' && request.headers.get('Origin') === site && request.headers.get('Content-Type') === 'application/json', 'Invalid submission origin or format.')
      requireThat(session, 'Your session expired. Sign in again.')
      const size = Number(request.headers.get('Content-Length'))
      requireThat(size > 0 && size <= 2000000, 'Submit less than 2 MB including original text.')
      const {login, proposal} = await request.json()
      requireThat(login === session.login, 'Your account changed. Reopen the review.')
      return Response.json(await publish(github(session.token),login,proposal), {headers})
    } catch (err) {
      const error = err instanceof Problem ? err.message : 'Request failed. Check your connection and GitHub account.'
      if (request.method === 'GET') return page('<p>Could not connect. Check the app configuration and <a href="/signin">sign in again</a>.</p>')
      return Response.json({error}, {status:400,headers})
    }
  }
}
