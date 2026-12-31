// GoCoder and GitHub: gocoder.github, gocoder.repo and gocoder.self.commit in index.html, which
// web/llms.txt describes.
//
// No GitHub token is ever on this page, where programs can run JavaScript (syscall/js). The page
// commit.gocoder.io (commit/ in the repository) keeps the person's sign-in, and does the calls to
// GitHub. It runs here in a hidden frame, which this file asks with postMessage. It also decides where a
// commit may go: GoCoder itself only on the branch test, other repositories on any branch except the
// default branch and those that GitHub protects.

const GITHUB_PAGE = 'https://commit.gocoder.io'
const REPO_META = '.gocoder/repo.json' // in a project from gocoder.repo.open: where its files came from

// rules: start
// personCommits (Doug 2026-12-19): only the person commits, with Approve & commit in a round's review.
// An agent's own gocoder.repo.commit or gocoder.self.commit is refused with error.kind round, and the
// hint says how to ask for the commit instead. pass is what that button gives its own commit: rounds.approving
// takes it once, so no other call can commit while that one runs. The button gives it, or
// a second chat that the person let review approves (Doug 2026-12-23): see reviewer.js.
function personCommits(call, pass) {
  if (typeof rounds !== 'undefined' && rounds.approving(pass)) return
  throw new ApiError('round', call + ': only the person commits, with Approve & commit in a round',
    'Start a round with gocoder.rounds.start(goal) before you change the files, and end it with gocoder.rounds.review({ project, branch, message, summary }), for GoCoder itself without project: the person sees the changes there and commits them. When the person says "commit it", open the review.')
}

// asShown refuses a commit when the changes are not those that the person, or the second chat, saw: shown and
// now are their versions.
function asShown(shown, now) {
  if (shown === now) return
  throw new ApiError('changed', 'the files changed after the review showed them, so nothing was committed', 'Look at the changes as they are now.')
}

// repoVersion is the version of the changes that repoChanges gave: another one when any file changes.
async function githubBacklog(repo, page = 1, request = fetch) {
  const response = await request('https://api.github.com/repos/' + repo + '/issues?state=open&per_page=30&page=' + page, { credentials: 'omit' })
  if ([401,403,404].includes(response.status)) return github('issues', {repo,page}, 20000)
  if (!response.ok) throw new Error('GitHub returned ' + response.status)
  const rows = await response.json()
  return { issues: rows.filter(i => !i.pull_request && i.state === 'open' && Number.isSafeInteger(i.number)), more: /rel="next"/.test(response.headers.get('Link') || '') }
}

function repoVersion(c) {
  const files = c.changed.concat(c.added, c.deleted).sort()
  return versionOf(files.map(function (file) { return [file, c.meta.base[file] || null, c.now[file] || null] }))
}

// rules: end
let githubFrame = null
let githubReady = null
let githubLast = 0
const githubWaiting = new Map()
const githubProgress = new Map() // request id -> function that is told how far it is

window.addEventListener('message', function (event) {
  if (event.origin !== GITHUB_PAGE || !event.data || !githubFrame || event.source !== githubFrame.contentWindow) return
  if (event.data.gocoderGithubReady && githubFrame && event.source === githubFrame.contentWindow) githubFrame.ready()
  // How far a request is, before its answer: { done, total }.
  if (event.data.progress && typeof event.data.gocoderGithub === 'number') {
    const told = githubProgress.get(event.data.gocoderGithub)
    if (told) told(event.data.progress)
    return
  }
  const answer = typeof event.data.gocoderGithub === 'number' && githubWaiting.get(event.data.gocoderGithub)
  if (answer) {
    githubWaiting.delete(event.data.gocoderGithub)
    answer(event.data)
  }
})

// github asks commit.gocoder.io to do op, and resolves to its answer. A mistake is an ApiError.
async function github(op, args, ms) {
  if (op !== 'status' && document.body.classList.contains('needsLogin')) throw new ApiError('signin','Sign in with GitHub first.')
  if (!githubReady) {
    githubFrame = document.createElement('iframe')
    githubFrame.title = 'GoCoder and GitHub'
    githubFrame.style.display = 'none'
    githubReady = new Promise(function (resolve, reject) {
      githubFrame.ready = resolve
      setTimeout(function () {
        reject(new ApiError('unavailable', GITHUB_PAGE + ' did not answer', 'It may not be set up yet: see commit/README.md in the repository of GoCoder.'))
      }, 15000)
    })
    githubReady.catch(function () {
      githubFrame.remove()
      githubReady = null
    })
    githubFrame.src = GITHUB_PAGE + '/'
    document.body.appendChild(githubFrame)
  }
  await githubReady
  const id = ++githubLast
  // Getting files can take minutes: the person sees how far it is.
  const activity = getsFiles(op, args) ? githubActivity(args.repo, 3000) : null
  if (activity) githubProgress.set(id, activity.progress)
  const reply = await new Promise(function (resolve) {
    githubWaiting.set(id, resolve)
    // progress asks the commit page to tell how far it is; one that does not know it answers as before.
    githubFrame.contentWindow.postMessage({ gocoderGithub: id, op: op, args: args || {}, progress: Boolean(activity) }, GITHUB_PAGE)
    setTimeout(function () {
      if (githubWaiting.delete(id)) resolve({ error: { kind: 'timeout', message: GITHUB_PAGE + ' did not answer in ' + (ms || 120000) / 1000 + ' s' } })
    }, ms || 120000)
  }).finally(function () {
    githubProgress.delete(id)
    if (activity) activity.done()
  })
  if (reply.signedOut && op !== 'status') window.dispatchEvent(new Event('githubSignedOut'))
  if (reply.error && reply.error.kind === 'permission') askPermission(reply.error.details)
  if (reply.error) throw new ApiError(reply.error.kind, reply.error.message, reply.error.hint, reply.error.details)
  return reply.result
}

// getsFiles is whether a question to the commit page is for files, and not just for the newest commit or one small file,
// as looks at deploys are, which come again and again.
function getsFiles(op, args) { return op === 'read' && Boolean(args && args.repo) && !(Array.isArray(args.only) && args.only.length < 2) }

// githubActivity shows, after a moment (after, in milliseconds), that files of repo come from GitHub,
// for how long, and how far it is once the commit page says so: { progress({ done, total }), done() }.
// A private repository's files come one request at a time, which can take minutes.
function githubActivity(repo, after) {
  let box = null
  let told = null
  const began = Date.now()
  const render = function () {
    if (!box) return
    const seconds = Math.round((Date.now() - began) / 1000)
    box.querySelector('.ghText').textContent = 'Getting files of ' + repo + ' from GitHub' +
      (told && told.total ? ': ' + told.done.toLocaleString('en-US') + ' of ' + told.total.toLocaleString('en-US') : '') + (seconds ? ' · ' + seconds + ' s' : '')
    const bar = box.querySelector('.ghBar')
    if (told && told.total) {
      bar.classList.remove('ghWaiting')
      bar.style.width = (Math.min(1, told.done / told.total) * 100).toFixed(1) + '%'
    }
  }
  const show = setTimeout(function () {
    box = document.createElement('div')
    box.id = 'githubActivity'
    box.setAttribute('role', 'status')
    box.style.cssText = 'position: fixed; left: 12px; bottom: 64px; z-index: 80; width: min(420px, 90vw); padding: 8px 12px; background: #fff;' +
      ' border: 1px solid #ddd; border-radius: 6px; box-shadow: 0 2px 10px rgba(0,0,0,.15); font: 13px/1.4 system-ui, sans-serif; color: #333'
    box.innerHTML = '<div class="ghText"></div><div style="height: 4px; margin-top: 6px; background: #eee; border-radius: 2px; overflow: hidden">' +
      '<div class="ghBar ghWaiting" style="height: 100%; width: 30%; background: #1a73e8; border-radius: 2px"></div></div>'
    if (!document.querySelector('#githubActivityStyle')) {
      const style = document.createElement('style')
      style.id = 'githubActivityStyle'
      // Until the commit page says how far it is, the bar goes to and fro.
      style.textContent = '#githubActivity .ghWaiting { animation: ghWaiting 1.4s ease-in-out infinite alternate }' +
        ' @keyframes ghWaiting { from { margin-left: 0 } to { margin-left: 70% } }' +
        ' @media (prefers-reduced-motion: reduce) { #githubActivity .ghWaiting { animation: none } }'
      document.head.appendChild(style)
    }
    document.body.appendChild(box)
    render()
  }, after)
  const tick = setInterval(render, 1000)
  return {
    progress: function (p) {
      if (p && typeof p.done === 'number' && typeof p.total === 'number') told = { done: p.done, total: p.total }
      render()
    },
    done: function () {
      clearTimeout(show)
      clearInterval(tick)
      if (box) box.remove()
      box = null
    },
  }
}

// askPermission shows, in the page, that GoCoder may not use a repository yet, with a button that opens
// where the person allows it: a page of commit.gocoder.io, as programs can click on this one. wanted is
// { repo, allow }.
function askPermission(wanted) {
  if (!wanted || !String(wanted.allow).startsWith(GITHUB_PAGE + '/allow?')) return
  const old = document.querySelector('#githubPermission')
  if (old) old.remove()
  const card = document.createElement('div')
  card.id = 'githubPermission'
  card.setAttribute('role', 'alertdialog')
  card.setAttribute('aria-label', 'GoCoder wants to use ' + wanted.repo)
  card.style.cssText = 'position: fixed; left: 12px; bottom: 64px; z-index: 81; width: min(420px, 90vw); padding: 12px 14px; background: #fff;' +
    ' border: 1px solid #c9d7f0; border-left: 4px solid #1a73e8; border-radius: 6px; box-shadow: 0 4px 16px rgba(0,0,0,.18); font: 13px/1.45 system-ui, sans-serif; color: #222'
  card.innerHTML = '<b>Allow GoCoder to use this repository?</b><p style="margin: 4px 0 8px"><code></code> needs your permission once in this browser.' +
    ' You give it in a window of commit.gocoder.io, where programs in GoCoder cannot click for you. Then try again.</p>' +
    '<button type="button" class="gpAllow">Allow…</button> <button type="button" class="gpNo">Not now</button>'
  card.querySelector('code').textContent = wanted.repo
  if (!document.querySelector('#githubPermissionStyle')) {
    const style = document.createElement('style')
    style.id = 'githubPermissionStyle'
    style.textContent = [
      '#githubPermission button { font: inherit; padding: 3px 12px; border-radius: 4px; border: 1px solid #999; background: #fff; cursor: pointer }',
      '#githubPermission .gpAllow { background: #1a73e8; border-color: #1a73e8; color: #fff; font-weight: 600 }',
      // It pulses until the person acts on it, so that it is not missed.
      '#githubPermission.gpWaiting { animation: gpPulse 1.6s ease-in-out infinite }',
      '@keyframes gpPulse { 0%, 100% { box-shadow: 0 4px 16px rgba(0,0,0,.18), 0 0 0 0 rgba(26,115,232,.55) } 50% { box-shadow: 0 4px 16px rgba(0,0,0,.18), 0 0 0 8px rgba(26,115,232,0) } }',
      '@media (prefers-reduced-motion: reduce) { #githubPermission.gpWaiting { animation: none; outline: 2px solid #1a73e8 } }',
    ].join('\n')
    document.head.appendChild(style)
  }
  card.classList.add('gpWaiting')
  card.querySelector('.gpNo').onclick = function () { card.remove() }
  // The allow page opens in a window of its own, and the card goes once it is closed. Where a window
  // cannot open, such as in a browser built into an app, this tab goes there.
  card.querySelector('.gpAllow').onclick = function () {
    card.classList.remove('gpWaiting')
    const opened = window.open(wanted.allow, 'gocoder-allow', 'popup,width=560,height=520')
    if (!opened) {
      location.href = wanted.allow
      return
    }
    card.querySelector('p').textContent = 'Allow it in the window that opened, then try again.'
    const watch = setInterval(function () {
      if (opened.closed) {
        clearInterval(watch)
        card.remove()
      }
    }, 500)
  }
  document.body.appendChild(card)
}

// checkCommit asks commit.gocoder.io whether a commit of repo to branch would be taken, and resolves to
// true, or to false where the commit page is older than its check. A refusal or a missing permission is
// an ApiError, as the commit's would be, and github() shows a permission's card.
async function checkCommit(repo, branch) {
  try {
    await github('check', { repo: repo, branch: branch }, 20000)
    return true
  } catch (err) {
    if (err && err.kind === 'input' && /^there is no "check"/.test(err.message)) return false
    throw err
  }
}

// noWorkflows refuses a commit that GitHub would: it lets no app without a permission of its own, which GoCoder's has
// not, change the files that run with the rights of the repository. Its answer would not say so.
function noWorkflows(files) {
  const found = files.filter(function (file) { return /^\.github\/workflows\//.test(file) })
  if (found.length > 0) {
    throw new ApiError('refused', 'GitHub does not let GoCoder change workflows, and this changes ' + found.join(', '),
      'Put ' + (found.length > 1 ? 'those files' : 'that file') + ' back as before, and commit the rest. Workflows are changed on github.com, or with git.')
  }
}

const COMMIT_WAIT = 600000 // milliseconds: each file of a commit is a request, and one that goes on after this is not known here

// blobSha is the name that git gives a file with these bytes.
async function blobSha(bytes) {
  const head = new TextEncoder().encode('blob ' + bytes.length + '\0')
  const all = new Uint8Array(head.length + bytes.length)
  all.set(head)
  all.set(bytes, head.length)
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-1', all)), function (byte) { return byte.toString(16).padStart(2, '0') }).join('')
}

function bytesOf(text) { return Uint8Array.from(atob(text), function (c) { return c.charCodeAt(0) }) }

// githubApi makes gocoder.github.
function verifiedAccount(status, owner) {
  return status?.signedIn && status.verified && status.login && (!owner || status.login === owner) && status.expires > Date.now()
}

function requireGitHub() {
  const gate = document.querySelector('#accountGate'), button = gate.querySelector('button')
  const note = gate.querySelector('p'), account = document.querySelector('#githubAccount')
  const menu = document.querySelector('#accountMenu'), signOut = document.querySelector('#githubSignOut')
  let owner, checking, timer, poll, popup, session = 0
  signOut.onclick = async () => {
    signOut.disabled = true
    try {
      await github('signOut', {}, 20000)
    } catch (error) {
      alert('Could not sign out. ' + error.message)
    } finally { signOut.disabled = false }
  }
  function lock(message) {
    menu.hidePopover()
    document.body.classList.add('needsLogin')
    for (const dialog of document.querySelectorAll('dialog:modal')) dialog.close('cancel')
    gate.open = true
    note.textContent = message
    button.hidden = false
  }
  return new Promise(resolve => {
    async function check() {
      if (checking) return
      checking = true
      try {
        const started = session
        const status = await github('status', {verify:true}, 20000)
        if (started !== session) return
        if (!verifiedAccount(status, owner)) return lock(owner ? 'Sign in again as @' + owner + '.' : 'Sign in to use GoCoder.')
        if (!checkout.verifyOwner(status.login)) return lock('Sign in with the GitHub account that opened this project.')
        clearInterval(poll)
        try { popup?.close() } catch (_) { /* The sign-in page also explains how to close it. */ }
        popup = null
        clearTimeout(timer)
        owner = status.login
        account.querySelector('span').textContent = owner
        account.querySelector('img').src = 'https://github.githubassets.com/favicons/favicon.svg'
        gate.open = false
        const hidden = document.body.classList.contains('needsLogin')
        document.body.classList.remove('needsLogin')
        if (hidden) window.dispatchEvent(new Event('resize'))
        timer = setTimeout(() => { lock('Checking GitHub sign-in…'); check() }, Math.min(status.expires - Date.now(), 2147483647))
        resolve(owner)
      } catch (error) {
        lock('Could not verify GitHub. Try signing in again.')
      } finally { checking = false }
    }
    button.onclick = () => {
      clearInterval(poll)
      popup = window.open(GITHUB_PAGE + '/signin', 'gocoder-github')
      if (!popup) return lock('Allow the GitHub sign-in window and try again.')
      poll = setInterval(() => {
        if (popup.closed) { clearInterval(poll); popup = null }
        check()
      }, 2000)
    }
    if (window === top) window.addEventListener('focus', check)
    window.addEventListener('pageshow', event => { if (event.persisted) check() })
    window.addEventListener('githubSignedOut', () => {
      session++
      clearTimeout(timer)
      lock('Sign in again to continue.')
    })
    check()
  })
}

function createdRepository(event, popup, owner) {
  const data = event.data
  if (!popup || event.source !== popup || event.origin !== GITHUB_PAGE || data?.type !== 'repoCreated') return
  const remote = repositoryAddress('github.com/' + data.repo)
  if (remote && remote.repo === data.repo && data.repo.split('/')[0] === owner && typeof data.ref === 'string' && data.ref) return {...remote, ref:data.ref}
}


function githubApi() {
  return {
    status: apiCall(function () { return github('status', {}, 20000) }),
    // signIn gives the address where the person signs in. A script, or an agent, cannot sign in for
    // them: GitHub asks the person. With a click of the person it opens that page too.
    signIn: apiCall(async function () {
      const now = await github('status', {}, 20000)
      if (now.signedIn) return Object.assign({ ok: true }, now)
      let opened = false
      try { opened = Boolean(window.open(now.signin, 'gocoder-github')) } catch (err) {}
      return Object.assign({ ok: false, opened: opened }, now, {
        hint: 'The person opens ' + now.signin + ', signs in to GitHub and approves GoCoder. An agent cannot do that for them. Then gocoder.github.status() says signedIn: true.' })
    }),
    signOut: apiCall(function () { return github('signOut', {}, 20000) }),
  }
}

// apiCall makes a function of gocoder.github or gocoder.repo, whose mistakes are in its result.
function apiCall(fn) {
  return async function (...args) {
    await engineFirstReady
    try {
      return await fn(...args)
    } catch (err) {
      return failure(err)
    }
  }
}

// gitignoreOf gives a function that tells whether git leaves a file out, by the .gitignore files given
// as { path: text }: each one's rules are for the files of its folder, a deeper one's after, and the last
// rule that matches wins. ! keeps a file, a rule with a / in it (not at its end) is from its folder, and a
// rule that ends in / is of folders. A folder that is left out has all its files left out: ! cannot keep one.
function gitignoreOf(texts) {
  const rules = []
  Object.keys(texts).sort(function (a, b) { return a.split('/').length - b.split('/').length }).forEach(function (path) {
    const folder = path.slice(0, path.length - '.gitignore'.length)
    for (let line of texts[path].split('\n')) {
      line = line.replace(/\r$/, '').replace(/(^|[^\\])\s+$/, '$1')
      if (line === '' || line.startsWith('#')) continue
      const keep = line.startsWith('!')
      if (keep) line = line.slice(1)
      const folders = line.endsWith('/')
      if (folders) line = line.slice(0, -1)
      const anchored = line.includes('/')
      line = line.replace(/^\//, '')
      let re = ''
      for (let i = 0; i < line.length; i++) {
        const c = line[i]
        if (line.startsWith('**/', i)) { re += '(?:.*/)?'; i += 2 }
        else if (line.startsWith('/**', i) && i + 3 === line.length) { re += '/.*'; i += 2 }
        else if (line.startsWith('**', i)) { re += '.*'; i += 1 }
        else if (c === '*') re += '[^/]*'
        else if (c === '?') re += '[^/]'
        else if (c === '[') { const end = line.indexOf(']', i + 1); if (end < 0) re += '\\['; else { re += '[' + line.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\') + ']'; i = end } }
        else if (c === '\\' && i + 1 < line.length) { i++; re += line[i].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') }
        else re += c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
      }
      const start = folder.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + (anchored ? '' : '(?:.*/)?')
      // A rule that is no pattern, such as [a-Z], matches nothing, as with git.
      try { rules.push({ keep: keep, folders: folders, test: new RegExp('^' + start + re + '$') }) } catch (err) {}
    }
  })
  const leftOut = function (path, isFolder) {
    let out = false
    for (const rule of rules) if ((isFolder || !rule.folders) && rule.test.test(path)) out = !rule.keep
    return out
  }
  return function (file) {
    for (let at = file.indexOf('/'); at !== -1; at = file.indexOf('/', at + 1)) if (leftOut(file.slice(0, at), true)) return true
    return leftOut(file, false)
  }
}

// repoChanges tells what has changed in a project from gocoder.repo.open since it was opened, or last
// committed: { dir, meta, now, changed, added, deleted, ignored }, where now has the blob sha of each file.
// ignored are new files that .gitignore leaves out, such as .env, which are not added, as with git.
async function repoChanges(name) {
  const dir = ownProject(name)
  const metaPath = '/' + dir + '/' + REPO_META
  if (!easyfs.exists(metaPath)) {
    throw new ApiError('missing', 'the project "' + name + '" does not come from GitHub', 'gocoder.repo.open("owner/name") makes such a project.')
  }
  const meta = JSON.parse(easyfs.readTextFile(metaPath))
  fileStore.saveEditor() // the person may be changing one
  // All the files, also those that projectFiles leaves out (GoCoder's own zz_gocoder_ names): a file of
  // the repository with such a name must not look deleted.
  const now = {}
  for (const path of filesIn('/' + dir)) {
    const file = path.slice(dir.length + 2)
    if (file.startsWith('.gocoder/')) continue
    if (!(file in meta.base) && /(^|\/)zz_gocoder_/.test(file)) continue // GoCoder's own, while a program loads
    now[file] = await blobSha(easyfs.readFile(path))
  }
  const local = meta.local || {} // files that are not here byte for byte as GitHub has them, such as with a byte order mark
  const ignores = {}
  for (const file of Object.keys(now)) if (file === '.gitignore' || file.endsWith('/.gitignore')) ignores[file] = easyfs.readTextFile('/' + dir + '/' + file)
  const ignoredFile = gitignoreOf(ignores)
  const changed = []
  const added = []
  const ignored = []
  for (const [file, sha] of Object.entries(now)) {
    if (!(file in meta.base) && ignoredFile(file)) { ignored.push(file); delete now[file] }
    else if (!(file in meta.base)) added.push(file)
    else if ((local[file] || meta.base[file]) !== sha) changed.push(file)
  }
  const deleted = Object.keys(meta.base).filter(function (file) { return !(file in now) })
  return { dir: dir, meta: meta, now: now, changed: changed.sort(), added: added.sort(), deleted: deleted.sort(), ignored: ignored.sort() }
}

// lineDiff gives the edit script from a to b, arrays of lines: [{ op: ' ' | '-' | '+', line }], by
// Myers' algorithm, which finds a shortest one.
function lineDiff(a, b) {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB-- }
  const A = a.slice(start, endA)
  const B = b.slice(start, endB)
  const n = A.length
  const m = B.length
  const max = n + m
  const v = new Int32Array(2 * max + 2)
  const trace = []
  let found = n === 0 && m === 0
  for (let d = 0; d <= max && !found; d++) {
    // Files that are mostly different would take too much memory: they show as all removed, all added.
    if ((d + 1) * v.length > 2e7) {
      return a.slice(0, start).map(function (line) { return { op: ' ', line: line } })
        .concat(A.map(function (line) { return { op: '-', line: line } }), B.map(function (line) { return { op: '+', line: line } }),
          a.slice(endA).map(function (line) { return { op: ' ', line: line } }))
    }
    trace.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[max + k - 1] < v[max + k + 1]) ? v[max + k + 1] : v[max + k - 1] + 1
      let y = x - k
      while (x < n && y < m && A[x] === B[y]) { x++; y++ }
      v[max + k] = x
      if (x >= n && y >= m) { found = true; break }
    }
  }
  const middle = []
  let x = n
  let y = m
  for (let d = trace.length - 1; d >= 0 && (x > 0 || y > 0); d--) {
    const t = trace[d]
    const k = x - y
    const prevK = k === -d || (k !== d && t[max + k - 1] < t[max + k + 1]) ? k + 1 : k - 1
    const prevX = t[max + prevK]
    const prevY = prevX - prevK
    while (x > prevX && y > prevY) { middle.push({ op: ' ', line: A[--x] }); y-- }
    if (d > 0) {
      if (x === prevX) middle.push({ op: '+', line: B[--y] })
      else middle.push({ op: '-', line: A[--x] })
    }
  }
  middle.reverse()
  return a.slice(0, start).map(function (line) { return { op: ' ', line: line } })
    .concat(middle, a.slice(endA).map(function (line) { return { op: ' ', line: line } }))
}

// unifiedDiff gives the changes from before to after, texts, as a unified diff of file, with context
// lines around each change. null for a text means that the file is not there.
function unifiedDiff(file, before, after, context) {
  const lines = function (text) {
    if (text === null || text === '') return []
    const all = text.split('\n')
    if (all[all.length - 1] === '') all.pop()
    return all
  }
  const a = lines(before)
  const b = lines(after)
  const script = lineDiff(a, b)
  const out = ['--- ' + (before === null ? '/dev/null' : 'a/' + file), '+++ ' + (after === null ? '/dev/null' : 'b/' + file)]
  let added = 0
  let removed = 0
  const changes = []
  script.forEach(function (s, i) { if (s.op !== ' ') changes.push(i) })
  let i = 0
  while (i < changes.length) {
    let from = Math.max(0, changes[i] - context)
    let j = i
    while (j + 1 < changes.length && changes[j + 1] - changes[j] <= 2 * context + 1) j++
    const to = Math.min(script.length, changes[j] + context + 1)
    let lineA = 1
    let lineB = 1
    for (let k = 0; k < from; k++) { if (script[k].op !== '+') lineA++; if (script[k].op !== '-') lineB++ }
    const body = []
    let countA = 0
    let countB = 0
    for (let k = from; k < to; k++) {
      const s = script[k]
      body.push(s.op + s.line)
      if (s.op !== '+') countA++
      if (s.op !== '-') countB++
      if (s.op === '+') added++
      if (s.op === '-') removed++
    }
    out.push('@@ -' + (countA ? lineA : lineA - 1) + ',' + countA + ' +' + (countB ? lineB : lineB - 1) + ',' + countB + ' @@')
    out.push.apply(out, body)
    i = j + 1
  }
  const noNewline = function (text) { return text !== null && text !== '' && !text.endsWith('\n') }
  if (noNewline(before) !== noNewline(after)) out.push('\\ the last line ' + (noNewline(after) ? 'now has' : 'had') + ' no newline at the end')
  return { text: out.join('\n') + '\n', added: added, removed: removed }
}


// textOf gives the text of a file, or false when it is not UTF-8 text.
function textOf(bytes) {
  if (bytes.subarray(0, 8000).includes(0)) return false
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch (err) { return false }
}

const DIFF_MAX = 20000 // characters of diff that a result has, unless options.max says otherwise

function diffOptions(options) {
  options = options || {}
  const context = options.context === undefined ? 3 : options.context
  if (!Number.isInteger(context) || context < 0) throw new TypeError('the option context is a number of lines, 0 or more')
  const max = options.max === undefined ? DIFF_MAX : options.max
  if (!Number.isInteger(max) || max < 1) throw new TypeError('the option max is a number of characters')
  if (options.files !== undefined && !Array.isArray(options.files)) throw new TypeError('the option files is a list of file names')
  const only = options.files ? new Set(options.files) : null
  if (options.show !== undefined && typeof options.show !== 'boolean') throw new TypeError('the option show is true or false')
  return { context: context, max: max, show: options.show === true, wanted: function (file) { return !only || only.has(file) } }
}

// diffOf makes the result of a diff: files, with how many lines each adds and removes, and diff, the
// unified diff of all of them, cut at options.max characters. before and after give a file's text,
// null where the file is not there, false where it is not text.
function diffOf(names, before, after, options) {
  const files = []
  let diff = ''
  for (const file of names) {
    const a = before(file)
    const b = after(file)
    const status = a === null ? 'added' : b === null ? 'deleted' : 'changed'
    if (a === undefined) { files.push({ file: file, status: status, note: 'GitHub did not give this file' }); continue }
    if (a === false || b === false) {
      files.push({ file: file, status: status, binary: true })
      diff += 'Binary file ' + file + ' ' + status + '\n'
      continue
    }
    const d = unifiedDiff(file, a, b, options.context)
    files.push({ file: file, status: status, added: d.added, removed: d.removed })
    diff += d.text
  }
  const result = { files: files, diff: diff.slice(0, options.max), truncated: diff.length > options.max }
  if (result.truncated) {
    result.hint = 'The diff has ' + diff.length + ' characters; this is the first ' + options.max + '. Pass { files: [...] } for some files, or { max: n }.'
  }
  return result
}

// onlyHere gives a function that tells whether a file of the project in dir is the person's, and never
// goes to GitHub: their rules in .gocoder/, and files that a .gitignore leaves out, such as .env. base
// has the files that came from GitHub, and coming those that will be written.
function onlyHere(dir, base, coming) {
  const now = {}
  projectFiles(dir).forEach(function (file) { if (/(^|\/)\.gitignore$/.test(file)) now[file] = easyfs.readTextFile('/' + dir + '/' + file) })
  const next = Object.assign({}, now)
  const names = Object.keys(coming)
  names.forEach(function (file) { if (/(^|\/)\.gitignore$/.test(file) && typeof coming[file] === 'string') next[file] = coming[file] })
  const ignoredNow = gitignoreOf(now)
  const ignoredNext = gitignoreOf(next)
  return function (file) {
    if (file.startsWith('.gocoder/')) return true
    if (file in base || !(ignoredNow(file) || ignoredNext(file))) return false
    return !names.some(function (name) { return name.startsWith(file + '/') || file.startsWith(name + '/') }) // a folder there, a file here
  }
}

// Keep originals only in this tab, for the current project and commit. Never trust a cache hit without checking its bytes.
const diffOriginals = {
  key: '', blobs: new Map(), limit: 4 * 1024 * 1024,
  clear() { this.key = ''; this.blobs.clear() },
  async read(c, want) {
    const {repo, commit, base} = c.meta
    const key = JSON.stringify([c.dir, repo, commit])
    if (key !== this.key) { this.clear(); this.key = key }
    const files = Object.create(null), missing = []
    const valid = async (file, value) => {
      if (!value || !base[file] || (value.text !== undefined ? typeof value.text !== 'string' : typeof value.base64 !== 'string')) return false
      try {
        const bytes = typeof value.text === 'string' ? new TextEncoder().encode(value.text) : bytesOf(value.base64)
        return await blobSha(bytes) === base[file]
      } catch { return false }
    }
    for (const file of want) {
      const hit = this.blobs.get(base[file])
      if (await valid(file, hit)) files[file] = hit
      else missing.push(file)
    }
    if (!missing.length) return files
    const got = await github('read', {repo, ref:commit, only:missing}, 120000)
    for (const file of missing) {
      const value = files[file] = got.files[file]
      if (!value || !base[file]) continue
      const size = (value.text ?? value.base64)?.length * 2
      if (!(size <= this.limit) || !(await valid(file, value)) || this.key !== key) continue
      let used = size
      for (const entry of this.blobs.values()) used += entry.size
      while (used > this.limit || this.blobs.size >= 256) {
        const oldest = this.blobs.keys().next().value
        used -= this.blobs.get(oldest).size
        this.blobs.delete(oldest)
      }
      this.blobs.set(base[file], value.text !== undefined ? {text:value.text, size} : {base64:value.base64, size})
    }
    return files
  },
}

// repoApi makes gocoder.repo.
function repoApi() {
  return {
    // open makes a project with the files of a GitHub repository: "owner/name", at options.ref.
    open: apiCall(async function (repo, options) {
      options = options || {}
      if (typeof repo !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
        throw new TypeError('gocoder.repo.open: give the repository as "owner/name", such as "gocoderio/gocoder"')
      }
      const name = options.project || repo.split('/')[1].toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 64) || 'repo'
      const dir = projectFolder(name)
      if (typeof checkout !== 'undefined' && checkout.locked) checkout.destination(repo, options.ref)
      const there = easyfs.exists('/' + dir)
      if (there) {
        ownProject(name)
        if (!options.replace) {
          throw new ApiError('exists', 'there is a project "' + name + '" already', 'Pass { project: "another-name" }, or { replace: true } to put the files of ' + repo + ' in place of its own.')
        }
      }
      // Opened again: a file that is here as GitHub had it is not fetched again if GitHub still has it so.
      const have = {}
      let old = null
      if (there && easyfs.exists('/' + dir + '/' + REPO_META)) {
        try { old = JSON.parse(easyfs.readTextFile('/' + dir + '/' + REPO_META)) } catch (err) {}
      }
      const sameRepo = Boolean(old && old.base && String(old.repo).toLowerCase() === repo.toLowerCase())
      if (sameRepo) {
        for (const [file, sha] of Object.entries(old.base)) {
          const path = '/' + dir + '/' + file
          if (easyfs.exists(path) && (await blobSha(easyfs.readFile(path))) === ((old.local || {})[file] || sha)) have[file] = sha
        }
      }
      const began = performance.now()
      const got = await github('read', { repo: repo, ref: options.ref, have: have }, 300000) // GitHub can make a large one wait a minute
      const fromGitHub = performance.now() - began
      const same = new Set(got.same || [])
      const files = {}
      const base = {}
      const skipped = got.skipped.slice()
      for (const [file, content] of Object.entries(got.files)) {
        if (!isFilePath(file) || file.startsWith('.gocoder/')) {
          skipped.push(file + ' (GoCoder cannot keep a file of that name)')
          continue
        }
        files[file] = content.text !== undefined ? content.text : bytesOf(content.base64)
        base[file] = got.shas[file]
      }
      // A file can come as text without some of its bytes, such as a byte order mark. Its sha as it is
      // here is kept too, so that it does not look changed when it is not.
      const local = {}
      for (const file of same) {
        base[file] = got.shas[file]
        if (old.local && old.local[file]) local[file] = old.local[file]
      }
      for (const file of Object.keys(files)) {
        const sha = await blobSha(typeof files[file] === 'string' ? new TextEncoder().encode(files[file]) : files[file])
        if (sha !== base[file]) local[file] = sha
      }
      files[REPO_META] = JSON.stringify({ repo: got.repo, ref: got.ref, commit: got.commit, base: base, local: local }, null, 1) + '\n'
      let kept = []
      if (there) {
        fileStore.saveEditor()
        const extra = projectFiles(dir).filter(function (file) { return files[file] === undefined && !same.has(file) })
        // The same repository again, such as when a round is discarded, keeps what is only here: GitHub
        // does not have it, so it would be lost. Another repository does not get the secrets of this one.
        if (sameRepo) kept = extra.filter(onlyHere(dir, old.base, files))
        else dropSupaSecrets(dir)
        extra.filter(function (file) { return !kept.includes(file) }).forEach(function (file) { removeFile(dir, file) })
      } else {
        makeProject(name)
      }
      writeProject(dir, files)
      diffOriginals.clear()
      closeRemoved()
      showProjectList()
      return savedTo({ ok: true, error: null, project: name, path: '/' + dir, repo: got.repo, ref: got.ref, commit: got.commit, files: Object.keys(base).length, fetched: Object.keys(base).length - same.size, skipped: skipped, kept: kept,
        rules: rulesFilesOf(projectFiles(dir)), // for an agent to read first: gocoder.projects.rules
        hint: 'Read its rules first: gocoder.projects.rules("' + name + '"). Before you change its files, start a round: gocoder.rounds.start(goal); end it with gocoder.rounds.review. The person commits, with Approve & commit: an agent never does.',
        timing: { github: Math.round(fromGitHub), local: Math.round(performance.now() - began - fromGitHub) } })
    }),

    // status tells what has changed in a project from open, since it was opened or last committed.
    status: apiCall(async function (name) {
      const c = await repoChanges(name)
      return { ok: true, error: null, project: name, repo: c.meta.repo, ref: c.meta.ref, commit: c.meta.commit, changed: c.changed, added: c.added, deleted: c.deleted }
    }),

    // diff shows what has changed in such a project, line by line, for a person to review before commit.
    diff: apiCall(async function (name, options) {
      options = diffOptions(options)
      const c = await repoChanges(name)
      const want = c.changed.concat(c.deleted).filter(options.wanted)
      const here = {} // as they are now: they can change while GitHub answers
      c.changed.concat(c.added).filter(options.wanted).forEach(function (file) { here[file] = textOf(easyfs.readFile('/' + c.dir + '/' + file)) })
      const began = performance.now()
      const originals = await diffOriginals.read(c, want)
      const fromGitHub = performance.now() - began
      const before = function (file) {
        if (c.added.includes(file)) return null
        const f = originals[file]
        return f === undefined ? undefined : f.text !== undefined ? f.text : false
      }
      const after = function (file) { return c.deleted.includes(file) ? null : here[file] }
      const made = diffOf(c.changed.concat(c.added, c.deleted).filter(options.wanted).sort(), before, after, options)
      if (options.show) made.shown = window.showDiff(name, made)
      // Of all that is changed, not only the files asked for: a commit is of all of it.
      const toDeploy = projectToDeploy(c.dir, c.changed.concat(c.added, c.deleted))
      if (toDeploy) made.toDeploy = toDeploy
      return Object.assign({ ok: true, error: null, project: name, repo: c.meta.repo, commit: c.meta.commit, version: await repoVersion(c) }, made,
        { timing: { github: Math.round(fromGitHub), local: Math.round(performance.now() - began - fromGitHub) } })
    }),

    // sync takes into a project from open what is newer on GitHub, on its branch, and keeps the changes
    // made here: a file that changed both here and on GitHub stays as it is here, and is in conflicts.
    // options: ref is another branch, which the project is on from then. With clean nothing changes here, and
    // error.kind is behind, when GitHub is newer and changes were made here.
    sync: apiCall(async function (name, options) {
      options = options || {}
      const c = await repoChanges(name)
      const ref = options.ref || c.meta.ref
      const mine = new Set(c.changed.concat(c.added, c.deleted))
      const began = performance.now()
      const got = await github('read', { repo: c.meta.repo, ref: ref, have: c.meta.base }, 120000)
      const fromGitHub = performance.now() - began
      const timing = function () { return { github: Math.round(fromGitHub), local: Math.round(performance.now() - began - fromGitHub) } }
      if (options.clean && mine.size > 0 && got.commit !== c.meta.commit) {
        throw new ApiError('behind', 'the branch ' + ref + ' on GitHub is not what "' + name + '" started from, and ' + mine.size + (mine.size === 1 ? ' file here is' : ' files here are') + ' changed and not committed: ' + Array.from(mine).sort().slice(0, 20).join(', '),
          'Nothing was overwritten.')
      }
      if (got.commit === c.meta.commit && ref === c.meta.ref) {
        return { ok: true, error: null, project: name, commit: got.commit, updated: [], conflicts: [], hint: 'Nothing is newer on GitHub.', timing: timing() }
      }
      const base = Object.assign({}, c.meta.base)
      const local = Object.assign({}, c.meta.local || {})
      const write = {}
      const remove = []
      const updated = []
      const conflicts = []
      for (const [file, content] of Object.entries(got.files)) {
        if (!isFilePath(file) || file.startsWith('.gocoder/')) continue
        if (mine.has(file) && c.now[file] !== got.shas[file]) { conflicts.push(file); continue }
        write[file] = content.text !== undefined ? content.text : bytesOf(content.base64)
        base[file] = got.shas[file]
        delete local[file]
        updated.push(file)
      }
      const skipped = function (file) { return got.skipped.some(function (s) { return s === file || s.startsWith(file + ' ') }) }
      for (const file of Object.keys(c.meta.base)) {
        if (got.shas[file] !== undefined || skipped(file)) continue
        if (mine.has(file)) { conflicts.push(file); continue }
        remove.push(file)
        delete base[file]
        delete local[file]
        updated.push(file)
      }
      for (const file of Object.keys(write)) {
        const sha = await blobSha(typeof write[file] === 'string' ? new TextEncoder().encode(write[file]) : write[file])
        if (sha !== base[file]) local[file] = sha
      }
      write[REPO_META] = JSON.stringify(Object.assign({}, c.meta, { ref: ref, commit: got.commit, base: base, local: local }), null, 1) + '\n'
      fileStore.saveEditor()
      writeProject(c.dir, write)
      diffOriginals.clear()
      remove.forEach(function (file) { removeFile(c.dir, file) })
      if (remove.length) closeRemoved()
      showProjectList()
      const result = { ok: true, error: null, project: name, commit: got.commit, updated: updated.sort(), conflicts: conflicts.sort(), timing: timing() }
      if (conflicts.length) result.hint = 'These files changed here and on GitHub, so they stay as they are here: ' + conflicts.join(', ') + '. A commit of them is refused until they are made again on GitHub\'s version: gocoder.repo.diff shows them.'
      return savedTo(result)
    }),

    // check asks commit.gocoder.io whether a commit of the project to options.branch would be taken: the
    // same checks as commit, without committing, before any work is done (Doug 2026-12-18: a permission
    // found only at Approve cost a round). Where the person must allow GoCoder first, github() shows them
    // the card now. An older commit page that cannot check is no error: checked is false, and the commit
    // itself will say.
    check: apiCall(async function (name, options) {
      options = options || {}
      let meta = null
      try { meta = JSON.parse(easyfs.readTextFile('/' + PROJECTS + '/' + name + '/' + REPO_META)) } catch (err) {}
      if (!meta || !meta.repo) throw new ApiError('input', 'gocoder.repo.check: ' + name + ' is not a project from GitHub', 'gocoder.repo.open makes one.')
      const branch = options.branch || (String(meta.ref).startsWith('gocoder/') ? meta.ref : null)
      if (!branch) throw new ApiError('input', 'gocoder.repo.check: give the branch to commit to, such as "gocoder/fix-tests"', 'The project was opened at "' + meta.ref + '".')
      const c = await repoChanges(name)
      noWorkflows(c.changed.concat(c.added, c.deleted))
      const checked = await checkCommit(meta.repo, branch)
      return { ok: true, error: null, project: name, repo: meta.repo, branch: branch, checked: checked }
    }),

    // commit commits what has changed in such a project as one commit, on options.branch. That can be left
    // out only where the project is on a branch of GoCoder's own, gocoder/...: it may be on somebody's
    // branch, or a tag, and a commit goes there only when the call says so.
    commit: apiCall(async function (name, options) {
      options = options || {}
      personCommits('gocoder.repo.commit', options.pass)
      const c = await repoChanges(name)
      const branch = options.branch || (String(c.meta.ref).startsWith('gocoder/') ? c.meta.ref : null)
      if (!branch) {
        throw new ApiError('input', 'gocoder.repo.commit: give the branch to commit to, such as "gocoder/fix-tests"',
          'The project was opened at "' + c.meta.ref + '". To commit there, give that as branch: it may not be the default branch, or a protected one.')
      }
      const version = await repoVersion(c)
      asShown(options.version, version)
      noWorkflows(c.changed.concat(c.added, c.deleted))
      const files = {}
      const base = {}
      for (const file of c.changed.concat(c.added)) {
        const path = '/' + c.dir + '/' + file
        const bytes = easyfs.exists(path) ? easyfs.readFile(path) : null
        if (!bytes || await blobSha(bytes) !== c.now[file]) asShown(version, null) // it changed since repoChanges
        files[file] = { base64: base64(bytes) } // byte for byte
        base[file] = c.meta.base[file] === undefined ? null : c.meta.base[file]
      }
      c.deleted.forEach(function (file) { base[file] = c.meta.base[file] })
      const toDeploy = projectToDeploy(c.dir, c.changed.concat(c.added, c.deleted)) // as the files are now, before the commit
      const began = performance.now()
      if (typeof checkout !== 'undefined') checkout.commitTo(c.meta.repo, branch)
      const made = await github('commit', { repo: c.meta.repo, branch: branch, message: options.message, files: files, deletes: c.deleted, base: base, from: options.from || c.meta.commit }, COMMIT_WAIT)
      // The project now has what is on GitHub: later changes are counted from here.
      const meta = Object.assign({}, c.meta, { ref: branch, commit: made.commit, base: Object.assign({}, c.meta.base), local: Object.assign({}, c.meta.local) })
      for (const file of c.changed.concat(c.added)) {
        meta.base[file] = c.now[file]
        delete meta.local[file]
      }
      c.deleted.forEach(function (file) { delete meta.base[file]; delete meta.local[file] })
      writeProject(c.dir, { [REPO_META]: JSON.stringify(meta, null, 1) + '\n' })
      diffOriginals.clear()
      if (typeof checkout !== 'undefined' && checkout.moved(name)) document.querySelector('#repositoryLink').textContent = 'github.com/' + c.meta.repo + ' · ' + branch
      return savedTo(Object.assign({ ok: true, error: null, project: name }, made, { timing: { github: Math.round(performance.now() - began) } },
        toDeploy ? { toDeploy: toDeploy, hint: toDeployNote(toDeploy) + ' Tell the person: until then they try the code from before.' } : {}))
    }),
  }
}

// What a commit leaves to do. GoCoder commits, and deploys nothing: in a project with Supabase, the
// person must deploy the edge functions that the commit changes, and push its migrations, or what they
// then try still runs the code from before. toDeployOf names them, from the names of the changed files
// and texts, the files under supabase/functions by their names. A function is changed by its own
// files, and by a file of supabase/functions/_shared that it imports, also through another shared
// file. A file that is no script counts too, such as deno.json or data that is imported; deno.json or
// import_map.json of supabase/functions itself is of all. Tests are not deployed. It returns { functions, migrations }, or null when there is nothing.
function toDeployOf(changed, texts) {
  const isTest = function (file) { return /(^|\/)README\.md$|\.test\.[cm]?[jt]sx?$|\.test-helper\./.test(file) }
  const resolve = function (from, to) {
    const parts = from.split('/').slice(0, -1)
    for (const part of to.split('/')) {
      if (part === '..') parts.pop()
      else if (part !== '.' && part !== '') parts.push(part)
    }
    return parts.join('/')
  }
  const imports = function (file) {
    const found = []
    for (const m of String(texts[file] || '').matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const to = resolve(file, m[1])
      if (texts[to] !== undefined || touched.has(to)) found.push(to)
    }
    return found
  }
  const touched = new Set(changed.filter(function (file) { return file.startsWith('supabase/functions/') && !isTest(file) }))
  const functions = new Set()
  const every = changed.some(function (file) { return /^supabase\/functions\/(deno\.jsonc?|import_map\.json)$/.test(file) })
  for (const file of Object.keys(texts)) {
    const m = /^supabase\/functions\/([^/_][^/]*)\//.exec(file)
    if (!m || isTest(file) || functions.has(m[1])) continue
    // By their folder, too: a function that is gone has no texts, so it is not named.
    if (every || Array.from(touched).some(function (path) { return path.startsWith('supabase/functions/' + m[1] + '/') })) { functions.add(m[1]); continue }
    const seen = new Set([file])
    const queue = [file]
    while (queue.length > 0) {
      const at = queue.pop()
      if (touched.has(at)) { functions.add(m[1]); break }
      for (const to of imports(at)) if (!seen.has(to)) { seen.add(to); queue.push(to) }
    }
  }
  const migrations = changed.filter(function (file) { return /^supabase\/migrations\/[^/]+\.sql$/.test(file) }).map(function (file) { return file.split('/').pop() }).sort()
  if (functions.size === 0 && migrations.length === 0) return null
  return { functions: Array.from(functions).sort(), migrations: migrations }
}

// toDeployNote says what toDeployOf found, for the person: '' when there is nothing.
function toDeployNote(needs) {
  if (!needs) return ''
  const list = function (names) { return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] }
  const parts = []
  // A shared file can reach a hundred functions: then the sentence counts them, and toDeploy has them all.
  if (needs.functions.length > 8) parts.push('deploy the ' + needs.functions.length + ' Supabase functions that the changes reach: ' + needs.functions.slice(0, 5).join(', ') + ' and ' + (needs.functions.length - 5) + ' more')
  else if (needs.functions.length) parts.push('deploy the Supabase function' + (needs.functions.length > 1 ? 's ' : ' ') + list(needs.functions))
  if (needs.migrations.length) parts.push('push the migration' + (needs.migrations.length > 1 ? 's ' : ' ') + list(needs.migrations))
  return 'A commit does not deploy. After it, ' + parts.join(', and ') + '.'
}

// projectToDeploy is toDeployOf for the project in the folder dir, of which the files changed are changed.
function projectToDeploy(dir, changed) {
  if (!changed.some(function (file) { return file.startsWith('supabase/') })) return null
  const texts = {}
  projectFiles(dir).forEach(function (file) {
    if (file.startsWith('supabase/functions/') && /\.[cm]?[jt]sx?$/.test(file)) texts[file] = easyfs.readTextFile('/' + dir + '/' + file)
  })
  return toDeployOf(changed, texts)
}

// rules: start
// diffSelf shows what has changed in the project "gocoder", line by line, before self.commit. rules are the
// files whose change is to who approves and commits: see ruleFiles in reviewer.js.
async function diffSelf(options) {
  options = diffOptions(options)
  notInPreview()
  if (!isSelf(SELF)) throw new ApiError('missing', 'there is no project with the source of GoCoder', 'gocoder.self.open() makes it.')
  const base = await selfBase()
  const files = selfFiles()
  const names = changedFrom(base, files).filter(options.wanted).sort()
  const made = diffOf(names,
    function (file) { return base[file] === undefined ? null : base[file] },
    function (file) { return files[file] === undefined ? null : files[file] }, options)
  if (options.show) made.shown = window.showDiff('GoCoder', made)
  return Object.assign({ ok: true, error: null, project: SELF }, made, { rules: reviewer.ruleFiles(names, base, files), version: await selfVersion(base, files) })
}

// A disjoint commit can land on top of new remote tests. Only sync sees the entire tree.
async function keepCommittedBase(now, commit) {
  await keepSelfBase(now)
  try { localStorage.setItem('gocoder.selfCommit', commit) } catch (err) {}
}

// commitSelf commits the changes in the project "gocoder" to GoCoder itself, on the branch test, as
// one commit. test.gocoder.io has it when a person runs scripts/deploy-test.sh.
// A stored packet is recovery data, never authority to write to GitHub.
const SELF_PUSH = 'gocoder.pending.gocoderio/gocoder.test'
let pushingBase = null
function withSelfLock(work) {
  return navigator.locks.request(SELF_PUSH, { ifAvailable: true }, lock => {
    if (!lock) throw new ApiError('busy', 'GoCoder is syncing. Try again when it finishes.')
    return work()
  })
}

// Only the live approval owns the push closure. Never resend an ambiguous request.
async function stageSelfPush(store, key, packet, send, confirm) {
  if (store.getItem(key) !== null) throw new ApiError('busy', 'Sync GoCoder to reconcile the previous checkpoint first.')
  const frozen = JSON.stringify(packet)
  store.setItem(key, frozen)
  if (store.getItem(key) !== frozen) throw new ApiError('storage', 'Checkpoint could not be saved.')
  let used = false
  return async function () {
    if (used || store.getItem(key) !== frozen) throw new ApiError('changed', 'Checkpoint unavailable or already sent.')
    used = true
    const made = await send(JSON.parse(frozen).request)
    if (!made?.commit) throw new ApiError('missing', 'GitHub did not confirm a commit.')
    await confirm(made)
    if (store.getItem(key) === frozen) store.removeItem(key)
    return made
  }
}
async function commitSelf(options) {
  options = options || {}
  personCommits('gocoder.self.commit', options.pass)
  notInPreview()
  if (!isSelf(SELF)) throw new ApiError('missing', 'there is no project with the source of GoCoder', 'gocoder.self.open() makes it.')
  const base = await selfBase()
  const files = selfFiles()
  const changed = changedFrom(base, files)
  if (changed.length === 0) throw new ApiError('nothing', 'nothing is changed in the project "gocoder"', 'Change its files first.')
  asShown(options.version, await selfVersion(base, files))
  const put = {}
  const deletes = []
  const shas = {}
  for (const file of changed) {
    if (files[file] === undefined) deletes.push(file)
    else put[file] = files[file]
    shas[file] = base[file] === undefined ? null : await blobSha(new TextEncoder().encode(base[file]))
  }
  if (typeof checkout !== 'undefined') checkout.destination('gocoderio/gocoder', 'test')
  const request = { repo: 'gocoderio/gocoder', branch: 'test', message: options.message, files: put, deletes, base: shas }
  const now = Object.assign({}, base, put)
  deletes.forEach(file => { delete now[file] })
  await fileStore.save()
  const at = Date.now()
  const push = await stageSelfPush(localStorage, SELF_PUSH,
    { id: options.round, version: options.version, at, request },
    payload => github('commit', payload, COMMIT_WAIT), made => keepCommittedBase(now, made.commit))
  window.dispatchEvent(new Event('gocoder-checkpoint'))
  pushingBase = now
  return { ok: true, error: null, checkpoint: at, push }
}

// rules: end
// newSelfFiles lists the files of GoCoder's source at commit that are not in names. build.json has
// which files of the repository scripts/selfbuild.go takes.
async function newSelfFiles(commit, names) {
  const config = await (await fetch('/self/build.json', { cache: 'no-cache' })).json()
  const response = await fetch('https://api.github.com/repos/gocoderio/gocoder/git/trees/' + commit + '?recursive=1')
  if (!response.ok) throw new Error('GitHub answered ' + response.status)
  const wanted = selfFileMatcher(config)
  const listing = await response.json()
  if (listing.truncated || !Array.isArray(listing.tree)) throw new Error('Incomplete GitHub tree')
  const tests = listing.tree.filter(entry => entry.type === 'blob' && /^[^/]+_test\.go$/.test(entry.path))
  const added = listing.tree.filter(entry => entry.type === 'blob' && !names.includes(entry.path) && wanted(entry.path)).map(entry => entry.path)
  return { added, tests }
}

// selfFileMatcher tells whether a path of the repository is one of GoCoder's source, by the patterns of
// Go's filepath.Glob in config.files, and not a library's. Go files are those in the folder itself.
function selfFileMatcher(config) {
  const patterns = config.files.concat('*.go', 'go.mod', 'go.sum', 'commit/page.html', 'commit/page.test.mjs', 'commit/README.md', 'commit/worker.js', 'commit/relay.js').map(function (pattern) {
    return new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$')
  })
  const libraries = new RegExp(config.libraries)
  return function (path) { return patterns.some(function (p) { return p.test(path) }) && !libraries.test(path) }
}

// syncSelf takes into the project "gocoder" what is newer on the branch test, and keeps the changes
// made here: a file that changed both here and on test stays as it is here, and is in conflicts. Then
// changes are counted from test as it is now.
async function syncSelf() {
  return withSelfLock(async () => {
    const saved = localStorage.getItem(SELF_PUSH)
    const packet = saved && JSON.parse(saved)
    const result = await syncSelfFiles(packet?.request)
    if (saved && result.ok && !result.conflicts.length && localStorage.getItem(SELF_PUSH) === saved) {
      const { request } = packet
      let outcome = 'recovered'
      const base = await selfBase()
      if (!Object.keys(request.files).every(k => base[k] === request.files[k]) || !request.deletes.every(k => !(k in base))) {
        localStorage.setItem(SELF_PUSH + '.archive.' + packet.id, saved)
        outcome = 'needs-review'
        result.hint = 'Checkpoint archived locally. Review any remaining changes before committing.'
      }
      rounds.reconcileCheckpoint(packet.id, packet.at, outcome)
      localStorage.removeItem(SELF_PUSH)
    }
    return result
  })
}
function checkpointMatches(request, name, remote) {
  return !!request && (remote === undefined ? request.deletes.includes(name) :
    Object.hasOwn(request.files, name) && request.files[name] === remote)
}
// Express both edits in original line coordinates. Keep line endings verbatim.
function mergeSelfText(base, mine, theirs) {
  if (![base, mine, theirs].every(text => typeof text === 'string' && !text.includes('\0'))) return null
  const lines = base.split('\n')
  function edits(text) {
    const out = []
    let at = 0, edit
    for (const {op, line} of lineDiff(lines, text.split('\n'))) {
      if (op === ' ') { at++; edit = null; continue }
      if (!edit) out.push(edit = {start: at, end: at, add: []})
      if (op === '-') edit.end = ++at
      else edit.add.push(line)
    }
    return out
  }
  const result = []
  let at = 0, last
  for (const edit of edits(mine).concat(edits(theirs)).sort((a,b) => a.start - b.start)) {
    if (last && edit.start === last.start) {
      if (edit.end === last.end && JSON.stringify(edit.add) === JSON.stringify(last.add)) continue
      return null
    }
    if (edit.start < at) return null
    for (; at < edit.start; at++) result.push(lines[at])
    for (const line of edit.add) result.push(line)
    at = edit.end
    last = edit
  }
  return result.concat(lines.slice(at)).join('\n')
}

async function syncSelfFiles(request, recovery) {
  notInPreview()
  if (!isSelf(SELF)) throw new ApiError('missing', 'there is no project with the source of GoCoder', 'gocoder.self.open() makes it.')
  const began = performance.now()
  const base = await selfBase()
  const before = selfFiles()
  if (recovery) asShown(recovery.version, await selfVersion(base, before))
  const names = Array.from(new Set(Object.keys(base).concat(Object.keys(before), Object.keys(request?.files || {}))))
  const have = {}
  for (const name of names) if (base[name] !== undefined) have[name] = await blobSha(new TextEncoder().encode(base[name]))
  const got = await github('read', { repo: 'gocoderio/gocoder', ref: 'test', only: names, have: have }, 120000)
  const write = {}
  const remove = []
  const updated = []
  const conflicts = []
  // Files that are new on test. Without them the others may not work, so an error here is one of sync.
  let added, tests
  try {
    ;({ added, tests } = await newSelfFiles(got.commit, names))
  } catch (err) {
    throw new ApiError('github', 'could not see which files are new on test: ' + err.message, 'Nothing was taken in. Try again later.')
  }
  if (added.length) {
    const more = await github('read', { repo: 'gocoderio/gocoder', ref: got.commit, only: added }, 120000)
    if (recovery && added.some(name => typeof more.files[name]?.text !== 'string')) throw new ApiError('github', 'Incomplete download of new files.')
    for (const [name, content] of Object.entries(more.files)) {
      if (name.endsWith('.go') && !name.endsWith('_test.go') && !isBrowserGo(content.text || '')) continue // for other systems: not in the source here
      got.files[name] = content
    }
  }
  for (const { path, sha } of tests) {
    const text = got.files[path]?.text
    if (typeof text === 'string' ? await blobSha(new TextEncoder().encode(text)) !== sha : have[path] !== sha || got.shas[path] !== sha) {
      throw new ApiError('github', 'Incomplete Go test download: ' + path, 'Sync again.')
    }
    // An already-present native test can match GitHub despite a stale baseline.
    if (typeof text === 'string' && !isBrowserGo(text) && before[path] !== text) delete got.files[path]
  }
  const fromGitHub = performance.now() - began
  // Include edits made during the download. No awaits between this read and putSelf.
  const files = selfFiles()
  if (recovery && (!recovery.valid() || changedFrom(before, files).length || got.skipped.length)) {
    throw new ApiError('changed', 'Workspace changed or download incomplete. Checkpoint kept.')
  }
  for (const [name, content] of Object.entries(got.files)) {
    if (recovery && typeof content.text !== 'string') throw new ApiError('conflict', 'Cannot merge non-text file ' + name)
    if (content.text === undefined) continue
    const mine = files[name] !== base[name]
    // A later undo can equal the old base. Advance only the base when GitHub has the checkpoint.
    if (checkpointMatches(request, name, content.text)) { base[name] = content.text; continue }
    if (request && files[name] !== content.text && (Object.hasOwn(request.files, name) || request.deletes.includes(name))) { conflicts.push(name); continue }
    if (mine && files[name] !== content.text) {
      const merged = recovery ? mergeSelfText(base[name], files[name], content.text) : null
      if (merged === null) { conflicts.push(name); continue }
      write[name] = merged
      updated.push(name)
      base[name] = content.text
      continue
    }
    if (files[name] !== content.text) { write[name] = content.text; updated.push(name) }
    base[name] = content.text
  }
  for (const name of Object.keys(have)) {
    if (got.shas[name] !== undefined || got.skipped.some(function (s) { return s === name || s.startsWith(name + ' ') })) continue
    if (request && files[name] !== undefined && Object.hasOwn(request.files, name)) { conflicts.push(name); continue }
    if (files[name] === undefined || checkpointMatches(request, name, undefined)) { delete base[name]; continue }
    if (files[name] !== base[name]) { conflicts.push(name); continue }
    if (files[name] !== undefined) { remove.push(name); updated.push(name) }
    delete base[name]
  }
  let expected
  if (recovery) {
    if (conflicts.length) throw new ApiError('conflict', 'Overlapping changes in ' + conflicts.join(', '))
    expected = {...files, ...write}
    for (const name of remove) delete expected[name]
    if (!changedFrom(base, expected).length) throw new ApiError('conflict', 'No changes left to review.')
  }
  putSelf(write, remove)
  await keepSelfBase(base, conflicts.length ? undefined : got.commit)
  try { localStorage.setItem('gocoder.selfCommit', got.commit) } catch (err) {}
  const result = { ok: true, error: null, commit: got.commit, updated: updated.sort(), conflicts: conflicts.sort(),
    timing: { github: Math.round(fromGitHub), local: Math.round(performance.now() - began - fromGitHub) } }
  if (conflicts.length) result.hint = 'These files changed here and on test, so they stay as they are here: ' + conflicts.join(', ') + '. gocoder.self.diff shows them against test as it is now.'
  else if (updated.length) result.hint = 'gocoder.self.build() makes a preview with them.'
  else result.hint = 'Nothing is newer on test.'
  await savedTo(result)
  if (expected && changedFrom(expected, selfFiles()).length) throw new ApiError('changed', 'Files changed while saving. Checkpoint kept.')
  return result
}
