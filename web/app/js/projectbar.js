// The project bar and test results.
//
// The project bar is in the bar of the open file. For a project from GitHub, or GoCoder's own, it shows
// where the project comes from, how many files are changed here, how its last tests or run went, and
// whether GitHub has something newer. Then Get latest takes that in and keeps the changes made here, and
// Changes shows them in the place of the editor.
//
// Test results: after the tests run, the output starts with which passed, failed and were skipped, and
// each file:line in the output opens that line in the editor.

// linkSources makes each file:line in html, the escaped output of a program run in dir, a link that
// opens that line, when there is such a file.
function linkSources(html, dir) {
  dir = trimSlashes(dir || '')
  return html.replace(/(^|[\s\[(])((?:[\w.-]+\/)*(?:go\.(?:mod|work)|[\w.-]+\.(?:go|tsx?|jsx?|[cm][jt]s|css|html|json|c|cc|cpp|cxx|h|hh|hpp|hxx))):(\d+)(?::(\d+))?/g, function (all, before, file, line, col) {
    const path = sourcePath(file, dir)
    if (!path) return all
    return before + '<a href="#" class="srcLink" data-file="' + path + '" data-line="' + line + '">' + file + ':' + line + (col ? ':' + col : '') + '</a>'
  })
}

// sourcePath finds the file that a program run in dir names, or returns ''.
function sourcePath(file, dir) {
  const tries = file.startsWith('home/') ? [file] : [dir + '/' + file, file]
  for (const path of tries) {
    try { if (easyfs.exists('/' + path)) return path } catch (err) {}
  }
  return ''
}

// openSource opens the file path at line, and shows that line.
function openSource(path, line) {
  if (trimSlashes(document.querySelector('#fileName').title) !== trimSlashes(path)) pathOpen(path)
  setTimeout(function () {
    const at = Math.max(0, Number(line) - 1)
    editor.setCursor({ line: at, ch: 0 })
    editor.scrollIntoView({ line: at, ch: 0 }, editor.getScrollInfo().clientHeight / 3)
    editor.focus()
  }, 50)
}

document.addEventListener('click', function (event) {
  const link = event.target.closest && event.target.closest('.srcLink')
  if (!link) return
  event.preventDefault()
  openSource(link.dataset.file, link.dataset.line)
})

// parseTests reads the output of go test -v: { passed, failed, skipped }, each a list of
// { name, notes }, where notes are the lines that the test logged. With -v they come before the
// --- line of the test, without it after. null when there are no tests in it.
function parseTests(text) {
  const out = { passed: [], failed: [], skipped: [] }
  const kinds = { PASS: out.passed, FAIL: out.failed, SKIP: out.skipped }
  const logged = new Map() // test name -> lines it logged while it ran
  let current = null // the lines that indented lines go to
  for (const line of String(text).split('\n')) {
    const run = /^=== (?:RUN|CONT|PAUSE|NAME)\s+(\S+)/.exec(line)
    if (run) {
      if (!logged.has(run[1])) logged.set(run[1], [])
      current = logged.get(run[1])
      continue
    }
    const done = /^\s*--- (PASS|FAIL|SKIP): (\S+)/.exec(line)
    if (done) {
      const test = { name: done[2], notes: logged.get(done[2]) || [] }
      kinds[done[1]].push(test)
      current = test.notes
      continue
    }
    if (current && /^\s+\S/.test(line)) current.push(line.trim())
    else current = null
  }
  return out.passed.length + out.failed.length + out.skipped.length === 0 ? null : out
}

// testPlace finds the file and line of a test, or of its first logged file:line, in dir.
function testPlace(test, dir) {
  for (const note of test.notes) {
    const m = /^((?:[\w.-]+\/)*[\w.-]+\.go):(\d+)/.exec(note)
    const path = m && sourcePath(m[1], dir)
    if (path) return { path: path, line: m[2] }
  }
  const top = test.name.split('/')[0]
  try {
    for (const path of filesIn('/' + dir)) {
      if (!path.endsWith('_test.go')) continue
      const lines = easyfs.readTextFile(path).split('\n')
      const at = lines.findIndex(function (l) { return l.startsWith('func ' + top + '(') })
      if (at !== -1) return { path: trimSlashes(path), line: at + 1 }
    }
  } catch (err) {}
  return null
}

// showTests puts the summary of the tests at the top of the output box.
function showTests(dir, stdout) {
  dir = trimSlashes(dir || '')
  const tests = parseTests(stdout)
  const output = document.querySelector('#output')
  if (!tests || !output) return null
  const box = document.createElement('div')
  box.className = 'testSummary'
  const head = document.createElement('div')
  head.className = tests.failed.length ? 'tsHead bad' : 'tsHead good'
  head.textContent = (tests.failed.length ? '✗ ' + tests.failed.length + ' failed, ' : '✓ ') + tests.passed.length + ' passed' + (tests.skipped.length ? ', ' + tests.skipped.length + ' skipped' : '')
  box.appendChild(head)
  const item = function (test, kind) {
    const row = document.createElement('div')
    row.className = 'tsRow ' + kind
    const place = testPlace(test, dir)
    const name = document.createElement(place ? 'a' : 'span')
    name.textContent = (kind === 'bad' ? '✗ ' : kind === 'skip' ? '– ' : '✓ ') + test.name
    if (place) {
      name.href = '#'
      name.className = 'srcLink'
      name.dataset.file = place.path
      name.dataset.line = place.line
      name.title = place.path.split('/').pop() + ':' + place.line
    }
    row.appendChild(name)
    if (kind !== 'good' && test.notes.length) {
      const notes = document.createElement('div')
      notes.className = 'tsNotes'
      notes.innerHTML = linkSources(test.notes.slice(0, 12).map(function (n) { return n.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }).join('\n'), dir)
      row.appendChild(notes)
    }
    return row
  }
  tests.failed.forEach(function (t) { box.appendChild(item(t, 'bad')) })
  const rest = tests.passed.map(function (t) { return [t, 'good'] }).concat(tests.skipped.map(function (t) { return [t, 'skip'] }))
  if (rest.length) {
    const more = document.createElement('details')
    if (tests.failed.length === 0 && rest.length <= 8) more.open = true
    const label = document.createElement('summary')
    label.textContent = tests.passed.length + ' passed' + (tests.skipped.length ? ', ' + tests.skipped.length + ' skipped' : '')
    more.appendChild(label)
    rest.forEach(function (r) { more.appendChild(item(r[0], r[1])) })
    box.appendChild(more)
  }
  output.prepend(box)
  output.scrollTop = 0
  const counts = { passed: tests.passed.length, failed: tests.failed.length, skipped: tests.skipped.length }
  projectBar.tested(dir, counts)
  return counts
}

function repoPath(state) {
  return state?.repo ? state.host + '/' + state.repo : ''
}
function projectSession(store, identify, historyStore, resume, remote) {
  const key = 'gocoder.project.v1'
  let saved, owner
  let reopened = false, conflict = false
  try {
    saved = JSON.parse(store.getItem(key) || 'null')
    if (remote && !resume) {
      const path = repoPath(remote)
      if (saved) conflict = repoPath(saved) !== path
      else {
        const record = historyStore.getItem(key + '.' + path)
        if (record) {
          const value = JSON.parse(record)
          reopened = true
          saved = repoPath(value) === path && value.ref && value.name ? value : {}
          if (saved.name) store.setItem(key, record)
        }
      }
    } else if (resume) {
      const record = /^[a-f0-9-]{36}$/.test(resume) && historyStore.getItem(key + '.' + resume)
      if (saved) conflict = record !== JSON.stringify(saved)
      else {
        reopened = true
        saved = record && JSON.parse(record) || {}
        if (saved.name) store.setItem(key, JSON.stringify(saved))
      }
    }
  } catch (_) { saved = {} }
  function verifyOwner(login) {
    if (!login || (saved?.owner && saved.owner !== login)) return false
    owner = login
    // Upgrade a checkout saved before sign-in was required.
    if (saved?.name && !saved.owner && !conflict) {
      const old = JSON.stringify(saved)
      saved.owner = owner
      const record = JSON.stringify(saved)
      store.setItem(key, record)
      for (const suffix of [resume, repoPath(saved)]) {
        if (suffix && historyStore?.getItem(key + '.' + suffix) === old) historyStore.setItem(key + '.' + suffix, record)
      }
    }
    return true
  }
  function remember() {
    if (!saved || !allows(saved.name)) return
    const path = repoPath(saved)
    if (!path) return
    const slot = key + '.' + path, value = JSON.stringify(saved)
    const previous = historyStore.getItem(slot)
    historyStore.setItem(slot, previous && previous !== value ? 'null' : value)
  }
  function allows(name) {
    if (conflict) return false
    if (!saved) return true
    try { return !!name && name === saved.name && JSON.stringify({...identify(name), owner}) === JSON.stringify(saved) } catch (_) { return false }
  }
  function requireProject(name) {
    if (!allows(name)) throw new Error('Start a new chat to use another checkout.')
  }
  function bind(name) {
    requireProject(name)
    const value = {...identify(name), owner}
    store.setItem(key, JSON.stringify(value))
    saved = value
  }
  function contains(path) {
    if (!saved) return true
    const p = trimSlashes(path || '')
    const root = PROJECTS + '/' + saved.name
    return (p === root || p.startsWith(root + '/')) && !p.split('/').includes('..') && allows(saved.name)
  }
  function destination(repo, branch) {
    if (!saved) return
    requireProject(saved.name)
    if (saved.host !== 'github.com' || saved.repo !== repo || saved.ref !== branch) throw new Error('Destination differs from the locked checkout.')
  }
  // commitTo allows the branch of a commit: that of the project, or one of GoCoder's own, gocoder/..., in the same
  // repository, as the default branch takes no commits. For GoCoder itself it is test only.
  function commitTo(repo, branch) {
    if (saved && saved.host === 'github.com' && saved.repo === repo && repo.toLowerCase() !== 'gocoderio/gocoder' && /^gocoder\/./.test(branch)) return requireProject(saved.name)
    destination(repo, branch)
  }
  // moved keeps the project in this tab after a commit to such a branch, as the project is on it from then on.
  function moved(name) {
    if (!saved || conflict || name !== saved.name) return false
    const value = {...identify(name), owner}
    if (repoPath(value) !== repoPath(saved) || value.ref === saved.ref || !/^gocoder\/./.test(value.ref)) return false
    const old = JSON.stringify(saved), record = JSON.stringify(value)
    saved = value
    try {
      store.setItem(key, record)
      for (const suffix of [resume, repoPath(value)]) {
        if (suffix && historyStore?.getItem(key + '.' + suffix) === old) historyStore.setItem(key + '.' + suffix, record)
      }
    } catch (_) { /* It is committed, and this tab has it until a reload. */ }
    return true
  }
  return { bind, verifyOwner, allows, contains, requireProject, destination, commitTo, moved, remember, reopened, conflict, get locked() { return !!saved }, get name() { return saved?.name } }
}
function checkoutIdentity(name) {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(name)) throw new Error('Invalid project name')
  const dir = PROJECTS + '/' + name
  if (!goIsdir(dir)) throw new Error('Missing checkout')
  if (dir === SELF && isSelf(dir)) return {name, host:'github.com', repo:'gocoderio/gocoder', ref:'test'}
  for (const [host, file] of [['github.com', REPO_META], ['gitlab.com', '.gocoder/gitlab.json']]) {
    const path = '/' + dir + '/' + file
    if (!easyfs.exists(path)) continue
    const {repo, ref} = JSON.parse(easyfs.readTextFile(path))
    if (!repositoryAddress(host + '/' + repo) || !ref) throw new Error('Invalid checkout metadata')
    return {name, host, repo, ref}
  }
  return {name}
}
const checkout = window === top ? projectSession(
  {getItem:k=>sessionStorage.getItem(k), setItem:(k,v)=>sessionStorage.setItem(k,v)}, checkoutIdentity,
  {getItem:k=>localStorage.getItem(k), setItem:(k,v)=>localStorage.setItem(k,v)},
  new URLSearchParams(location.search).get('resume'), repositoryAddress(location.hash.slice(1))) : projectSession(new MapStore(), checkoutIdentity)
function MapStore() { this.getItem = k => this[k]; this.setItem = (k,v) => { this[k] = v } }
function repositoryAddress(text) {
  const m = /^(?:https:\/\/)?(github\.com|gitlab\.com)\/([\w.-]+(?:\/[\w.-]+)+)\/?$/i.exec(text.trim())
  if (!m) return null
  const host = m[1].toLowerCase(), repo = m[2].replace(/\.git$/i,'')
  if (repo.split('/').some(s => !s || /^\.+$/.test(s)) || (host === 'github.com' && repo.split('/').length !== 2) || /\.zip$/i.test(repo)) return null
  return {host,repo}
}
async function gitlabFiles(repo, token, request = fetch, confirmedRef) {
  const api = 'https://gitlab.com/api/v4/projects/' + encodeURIComponent(repo)
  const options = { credentials:'omit', redirect:'error', referrerPolicy:'no-referrer', headers: token ? {Authorization:'Bearer ' + token} : {} }
  async function get(path) {
    const r = await request(api + path, options)
    if (!r.ok) throw new Error('GitLab access failed (' + r.status + ')')
    return r
  }
  const info = await (await get('')).json()
  if (info.path_with_namespace !== repo || !info.default_branch) throw new Error('Check the GitLab project and branch.')
  const ref = confirmedRef || info.default_branch
  const rev = (await (await get('/repository/branches/' + encodeURIComponent(ref))).json()).commit.id
  const list = [], files = Object.create(null)
  for (let page=1; ;page++) {
    const rows = await (await get('/repository/tree?recursive=true&per_page=100&page=' + page + '&ref=' + encodeURIComponent(rev))).json()
    list.push(...rows.filter(f=>f.type === 'blob' && /^100(644|755)$/.test(f.mode)))
    if (list.length > 150 || page > 10) throw new Error('Project too large')
    if (rows.length < 100) break
  }
  let size = 0
  async function download() {
    while (list.length) {
      const f = list.pop()
      if (!isFilePath(f.path) || f.path.startsWith('.gocoder/') || !/^[a-f0-9]{40,64}$/.test(f.id)) throw new Error('Unsupported GitLab file')
      const data = new Uint8Array(await (await get('/repository/blobs/' + f.id + '/raw')).arrayBuffer())
      if ((size += data.length) > 10000000) throw new Error('Project exceeds 10 MB')
      files[f.path] = data
    }
  }
  await Promise.all(Array.from({length:6},download))
  files['.gocoder/gitlab.json'] = JSON.stringify({repo,ref})
  return files
}
async function searchRepositories(query, request = fetch) {
  const q = encodeURIComponent(query)
  const results = await Promise.allSettled(['https://api.github.com/search/repositories?per_page=6&q=' + q, 'https://gitlab.com/api/v4/projects?per_page=6&search=' + q].map(async url=>{
    const r = await request(url,{credentials:'omit', redirect:'error', referrerPolicy:'no-referrer'})
    if (!r.ok) throw new Error('Search failed')
    const data = await r.json()
    return Array.isArray(data) ? data.map(p=>'gitlab.com/' + p.path_with_namespace) : data.items.map(p=>'github.com/' + p.full_name)
  }))
  return results.flatMap(r=>r.value || []).filter(repositoryAddress)
}
function checkoutURL(state, url = new URL(location.href)) {
  if (!repoPath(state)) { url.hash = ''; return url }
  url.searchParams.delete('resume')
  url.hash = repoPath(state)
  return url
}
// tabTitle changes parts of the title of the browser tab: "● Committed · stockExchange · GoCoder". words is the status,
// '' for none, and project the name of what is open. GoCoder comes last, as a tab shows only the start of its title.
const tabParts = { words: '', project: '', site: null }
let tabBlink
const tabMotion = matchMedia('(prefers-reduced-motion: reduce)')
function tabTitle(change, background = window === top && document.hidden && !tabMotion.matches) {
  if (tabParts.site === null) tabParts.site = document.title
  Object.assign(tabParts, change)
  const { words, project, site } = tabParts
  const draw = mark => {
    const parts = [words && mark + ' ' + words, project].filter(Boolean)
    document.title = parts.length ? parts.concat(site.replace(/ - .*/, '')).join(' · ') : site
  }
  clearInterval(tabBlink)
  draw('●')
  if (background && ['Plan ready', 'Review ready', 'Review required', 'Commit this?', 'You are needed', 'Tell the agent'].includes(words)) {
    let red = false
    tabBlink = setInterval(() => { red = !red; draw(red ? '🔴' : '⚪') }, 1000)
  }
}
document.addEventListener('visibilitychange', () => tabTitle({}))
tabMotion.addEventListener('change', () => tabTitle({}))
function showCheckout(name, file) {
  const state = checkoutIdentity(name)
  tabTitle({ project: state.repo ? state.repo.split('/').pop() : name })
  if (window === top && checkout.locked && checkout.allows(name)) {
    try { checkout.remember() } catch (_) { /* Session lock still applies. */ }
    history.replaceState(history.state, '', checkoutURL(state))
  }
  const link = document.querySelector('#repositoryLink')
  for (const id of ['activeProject','repoSearch','openRepo','createRepo']) document.getElementById(id).hidden = true
  const dir = PROJECTS + '/' + name
  addressFolder = dir
  pathOpen(file && checkout.contains(file) && easyfs.exists('/' + trimSlashes(file)) ? file : dir)
  showFiles()
  projectBar.selectPath(dir)
  link.textContent = state.repo ? state.host + '/' + state.repo + ' · ' + state.ref : name
  if (state.repo) link.href = 'https://' + state.host + '/' + state.repo
  link.title = 'Start a new chat to change projects.'
}
function repositoryActions(owner, open = chooseCheckout, launch = url => window.open(url, 'gocoder-create')) {
  const create = document.querySelector('#createRepo'), existing = document.querySelector('#openRepo')
  const field = document.querySelector('#repoSearch')
  let popup, created
  const available = () => !checkout.locked && !selectingProject && !document.body.classList.contains('needsLogin')
  if (checkout.locked) return
  create.hidden = existing.hidden = false
  field.hidden = true
  existing.onclick = () => {
    if (!available()) return
    existing.hidden = true
    field.hidden = false
    field.focus()
  }
  create.onclick = () => {
    if (!available()) return
    if (created) return open('', created)
    if (popup && !popup.closed) return popup.focus()
    const url = new URL('/create', GITHUB_PAGE)
    url.search = new URLSearchParams({owner, origin:location.origin})
    popup = launch(url.href)
    if (!popup) alert('Allow the GitHub window and try again.')
  }
  const receive = event => {
    const repo = createdRepository(event, popup, owner)
    if (!repo || checkout.locked) return
    try { popup.close() } catch (_) { /* Opening can continue if the browser keeps the tab. */ }
    popup = null
    created = repo
    create.textContent = 'Retry opening ' + repo.repo
    create.title = 'Repository created on GitHub'
    if (available()) open('', repo, fetch, null, true)
  }
  window.addEventListener('message', receive)
  return () => window.removeEventListener('message', receive)
}

let selectingProject = false
async function resolveCheckout(remote, request = fetch) {
  const {host,repo} = remote
  const url = host === 'github.com' ? 'https://api.github.com/repos/' + repo : 'https://gitlab.com/api/v4/projects/' + encodeURIComponent(repo)
  const response = await request(url,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
  const ref = response.ok && (await response.json()).default_branch
  return {host,repo,ref:ref || ''}
}
// Runnable library demos recovered from 8b6bb84. Remote projects use the normal trust flow.
const projectExamples = {
  tour: { text: 'Take the Go tour', module: 'github.com/gocoderio/tour' },
  uuid: { text: 'Generate a unique ID', module: 'github.com/google/uuid', code:
`package main

import (
	"fmt"

	"github.com/google/uuid"
)

func main() {
	fmt.Println(uuid.NewString())
}
` },
  decimal: { text: 'Add prices without rounding errors', module: 'github.com/shopspring/decimal', code:
`package main

import (
	"fmt"

	"github.com/shopspring/decimal"
)

func main() {
	a, _ := decimal.NewFromString("0.1")
	b, _ := decimal.NewFromString("0.2")
	fmt.Println("decimal:", a.Add(b).String())

	x, y := 0.1, 0.2
	fmt.Println("float64:", x+y)
}
` },
  treeprint: { text: 'Print a tree of files', module: 'github.com/xlab/treeprint', code:
`package main

import (
	"fmt"

	"github.com/xlab/treeprint"
)

func main() {
	tree := treeprint.New()
	src := tree.AddBranch("src")
	src.AddNode("main.go")
	src.AddNode("go.mod")
	tree.AddNode("README.md")
	fmt.Println(tree.String())
}
` },
  wordwrap: { text: 'Wrap long lines of text', module: 'github.com/mitchellh/go-wordwrap', code:
`package main

import (
	"fmt"

	"github.com/mitchellh/go-wordwrap"
)

func main() {
	text := "The quick brown fox jumps over the lazy dog"
	fmt.Println(wordwrap.WrapString(text, 16))
}
` },
  mine: { text: 'Mine a toy Bitcoin block', module: 'github.com/gocoderio/mine' },
  hello: { text: 'Hello, World!', module: 'Go standard library', code: `package main

import "fmt"

func main() {
    fmt.Println("Hello, World!")
}
` },
  ytd: { text: 'Download a YouTube video', module: 'github.com/dougwatson/ytd' },
  self: { text: 'Build GoCoder in GoCoder', module: 'github.com/gocoderio/gocoder' }
}
function addProjectExamples(pick) {
  const group = document.createElement('optgroup')
  group.label = 'Examples'
  for (const [id, item] of Object.entries(projectExamples)) {
    const option = new Option(item.text, 'example:' + id)
    option.title = item.module
    group.append(option)
  }
  pick.insertBefore(group, pick.children[1] || null)
}
function videoPrompt(state, launch) {
  const original = state()
  const form = document.createElement('form')
  form.innerHTML = '<label>YouTube URL or video ID <input required></label> <button>Run</button>'
  const input = form.querySelector('input')
  form.onsubmit = event => {
    event.preventDefault()
    if (original !== state()) return
    const video = input.value.trim()
    if (!/^(?:[\w-]{11}|https:\/\/(?:(?:www\.|m\.)?youtube\.com|youtu\.be)\/[^\s"']+)$/.test(video)) {
      input.setCustomValidity('Enter a YouTube link or an 11-character video ID.')
      input.reportValidity()
      return
    }
    launch(video)
  }
  input.oninput = () => input.setCustomValidity('')
  return form
}

function exampleRunOptions(state, args, timeout) {
  const repo = state.host === 'github.com' && state.repo
  return {
    timeout: repo === 'gocoderio/mine' && timeout === DEFAULT_TIMEOUT ? 120000 : timeout,
    needsVideo: repo === 'dougwatson/ytd' && !args.trim()
  }
}
function selectExample(id, choose = chooseCheckout) {
  const item = projectExamples[id]
  if (!item || checkout.locked || selectingProject) return
  if (!item.code && id !== 'self') return choose('', repositoryAddress(item.module))
  return choose(id === 'self' ? 'gocoder' : id, null, fetch, item)
}
async function chooseCheckout(name, remote, request = fetch, example = null, justCreated = false) {
  if (checkout.locked || selectingProject || document.body.classList.contains('needsLogin')) return
  selectingProject = true
  const pick = document.querySelector('#activeProject'), field = document.querySelector('#repoSearch')
  const hash = location.hash
  try {
    const state = example ? {name} : remote ? remote.ref ? remote : await resolveCheckout(remote,request) : checkoutIdentity(name)
    if (location.hash !== hash || document.body.classList.contains('needsLogin')) return
    const label = state.repo ? state.host + '/' + state.repo + (state.ref ? ' · ' + state.ref : '') : name
    const dialog = document.createElement('dialog')
    dialog.innerHTML = '<form method="dialog"><h2>Do you trust this project?</h2><strong></strong><p>Use this project for this session. Start a new chat to switch projects.</p><button autofocus>Cancel</button> <button value="open">Trust and open</button></form>'
    dialog.querySelector('strong').textContent = example ? example.text + ' · ' + example.module : label
    if (remote) {
      field.value = state.host + '/' + state.repo
      if (!state.ref) dialog.querySelector('button').insertAdjacentHTML('beforebegin','<label>Branch <input name="branch" placeholder="Enter the exact branch" required></label><br>')
      dialog.querySelector('button').formNoValidate = true
      dialog.querySelector('p').append(' Web projects run in a sandbox and may contact other sites.')
      if (state.host === 'gitlab.com') dialog.querySelector('button').insertAdjacentHTML('beforebegin','<label>Private GitLab project <input type="password" autocomplete="off" placeholder="Optional read token"></label><br>')
    }
    if (!justCreated) {
      document.body.append(dialog)
      await new Promise(resolve=>{dialog.onclose=resolve; dialog.showModal()})
      dialog.remove()
      if (dialog.returnValue !== 'open' || location.hash !== hash || document.body.classList.contains('needsLogin')) return
    }
    if (remote) {
      state.ref ||= dialog.querySelector('[name=branch]').value.trim()
      if (!state.ref) return
      name = 'repo-' + state.repo.split('/').pop().toLowerCase().replace(/[^a-z0-9_-]/g,'-').slice(0,36) + '-' + crypto.randomUUID().slice(0,8)
      if (state.host === 'github.com') {
        const result = await gocoder.repo.open(state.repo,{project:name,ref:state.ref})
        if (!result.ok) throw new Error(result.error?.message || 'GitHub access failed')
      } else {
        const files = await gitlabFiles(state.repo, dialog.querySelector('input[type=password]').value, request, state.ref)
        if (location.hash !== hash || easyfs.exists('/'+projectFolder(name))) return
        writeProject(makeProject(name), files)
        fileStore.changed()
      }
      if (location.hash !== hash) return
      const actual = checkoutIdentity(name)
      if (actual.ref !== state.ref || actual.host !== state.host || actual.repo.toLowerCase() !== state.repo.toLowerCase()) throw new Error('Repository changed')
    } else if (example) {
      if (checkout.locked) return
      if (example === projectExamples.self) await openSelf(false)
      else {
        name += '-' + crypto.randomUUID().slice(0,8)
        if (easyfs.exists('/' + projectFolder(name))) throw new Error('Project exists')
        writeProject(makeProject(name), {'main.go': example.code})
        fileStore.changed()
      }
      if (location.hash !== hash || checkout.locked) return
    } else if (JSON.stringify(checkoutIdentity(name)) !== JSON.stringify(state)) throw new Error('Checkout changed')
    if (document.body.classList.contains('needsLogin')) return
    checkout.bind(name)
    const dir = PROJECTS + '/' + name
    const has = f => easyfs.exists('/' + dir + '/' + f)
    const web = remote && !justCreated && !has('go.mod') && !has('main.go')
    const script = web && ['index.js','main.js','app.js','index.mjs','main.mjs'].find(has)
    if (script && !has('index.html')) writeProject(dir, {'index.html':'<!doctype html><body><script type="module" src="./' + script + '"></script>'})
    showCheckout(name, example && has('main.go') ? dir + '/main.go' : web && has('index.html') ? dir + '/index.html' : has('go.mod') || has('main.go') || has('package.json') || hasReadme(dir) ? '' : ccode.mainOf(dir))
    if (web && has('index.html')) await webPage.run(dir)
  } catch (err) {
    field.hidden = false
    field.setCustomValidity(err.message)
    field.reportValidity()
  }
  finally {
    if (!checkout.locked && remote && hash && location.hash === hash) history.replaceState(history.state,'',location.pathname + location.search)
    if (!checkout.locked) pick.value = ''
    selectingProject = false
  }
}
window.addEventListener('hashchange', event=>{
  const remote = repositoryAddress(location.hash.slice(1))
  if (!checkout.locked && !remote) return
  event.stopImmediatePropagation()
  if (checkout.locked) {
    if (checkout.allows(checkout.name)) history.replaceState(history.state, '', checkoutURL(checkoutIdentity(checkout.name)))
  }
  else engineFirstReady.then(()=>chooseCheckout('',remote))
}, true)

const projectBar = (function () {
  let bar = null
  let shown = '' // the project that the bar is about, and what it showed
  let busy = false
  const heads = new Map() // repo@branch -> { sha, at }: what GitHub has, asked at most once a minute
  const lastTests = new Map() // project folder -> { passed, failed, skipped }, or { error: true }
  const changes = document.createElement('span')
  changes.id = 'roundChanges'

  const css = document.createElement('style')
  css.textContent = [
    '#projectBar { display: inline-flex; gap: 5px; align-items: center; margin: 0 8px; font: 12px system-ui, sans-serif; color: #444; white-space: nowrap; overflow: hidden; min-width: 0; flex: 0 1 auto }',
    '#projectBar:empty { display: none }',
    '#projectBar .pbChip { padding: 1px 7px; border-radius: 9px; background: #f1f3f4; flex: 0 1 auto; min-width: 1.5em; overflow: hidden; text-overflow: ellipsis }',
    '#projectBar .pbRepo { flex-shrink: 4 }',
    '#projectBar .good { background: #e6f4ea; color: #137333 } #projectBar .bad { background: #fce8e6; color: #a50e0e }',
    '#projectBar .new { background: #e8f0fe; color: #174ea6 }',
    '#projectBar button { flex: none; font: inherit; padding: 1px 8px; border-radius: 9px; border: 1px solid #bbb; background: #fff; cursor: pointer }',
    '#projectBar button:disabled { opacity: .5; cursor: default }',
    '.testSummary { flex-basis: 100%; margin: 0 0 8px; padding: 6px 8px; border-radius: 6px; background: #fafafa; border: 1px solid #e3e3e3; font: 13px system-ui, sans-serif; color: #222 }',
    '.testSummary .tsHead { font-weight: 600; margin-bottom: 4px } .testSummary .tsHead.good { color: #137333 } .testSummary .tsHead.bad { color: #a50e0e }',
    '.testSummary .tsRow { margin: 2px 0 2px 4px } .testSummary .tsRow.bad > a, .testSummary .tsRow.bad > span { color: #a50e0e }',
    '.testSummary .tsRow.skip { color: #777 }',
    '.testSummary .tsNotes { white-space: pre-wrap; font: 12px ui-monospace, monospace; color: #444; margin: 2px 0 4px 18px }',
    '.testSummary summary { cursor: pointer; color: #555 }',
    '.srcLink { color: inherit; text-decoration: underline dotted; cursor: pointer }',
  ].join('\n')
  document.head.appendChild(css)

  // which is the project of the open file: { name, dir, self, meta }, or null.
  function which() {
    const el = document.querySelector('#fileName')
    const path = trimSlashes(el?.title || currentPath)
    const m = new RegExp('^' + PROJECTS + '/([^/]+)(?:/|$)').exec(path)
    if (!m) return null
    const dir = PROJECTS + '/' + m[1]
    try {
      if (dir === SELF && isSelf(SELF)) return { name: m[1], dir: dir, self: true }
      if (!easyfs.exists('/' + dir + '/' + REPO_META)) return null
      return { name: m[1], dir: dir, self: false, meta: JSON.parse(easyfs.readTextFile('/' + dir + '/' + REPO_META)) }
    } catch (err) {
      return null
    }
  }

  let active = ''
  function selectPath(path) {
    // File restoration can run after the picker initializes. Only confirmation selects a checkout.
    if (window === top && !checkout.locked) path = ''
    if (!checkout.contains(path) || (checkout.locked && active === checkout.name)) return
    const name = new RegExp('^' + PROJECTS + '/([^/]+)(?:/|$)').exec(trimSlashes(path || ''))?.[1] || ''
    const pick = document.querySelector('#activeProject')
    if (!pick) return
    if (name && !Array.from(pick.options).some(o => o.value === name)) pick.add(new Option(name, name))
    pick.value = name
    document.body.classList.toggle('noProject', !name)
    document.querySelector('#roundButtons').hidden = !name
    const link = document.querySelector('#repositoryLink')
    const dir = PROJECTS + '/' + name
    let repo = ''
    try {
      if (dir === SELF && isSelf(dir)) repo = 'gocoderio/gocoder'
      else if (name && easyfs.exists('/' + dir + '/' + REPO_META)) repo = JSON.parse(easyfs.readTextFile('/' + dir + '/' + REPO_META)).repo
    } catch (_) {}
    link.textContent = /^[\w.-]+\/[\w.-]+$/.test(repo) ? 'github.com/' + repo : ''
    if (link.textContent) link.href = 'https://' + link.textContent
    else link.removeAttribute('href')
    if (name === active) return
    active = name
    if (bar) bar.replaceChildren()
    window.dispatchEvent(new Event('projectselected'))
    rounds.redraw()
  }
  document.addEventListener('DOMContentLoaded', function () {
    const pick = document.querySelector('#activeProject')
    function populate() {
      const names = easyfs.exists('/' + PROJECTS) ? easyfs.readdir('/' + PROJECTS).map(e => e.name || e).filter(n => goIsdir(PROJECTS + '/' + n)).sort() : []
      pick.replaceChildren(new Option('Select project', ''), ...names.map(name => new Option(name, name)),
        new Option('New C project', 'new:c'), new Option('New C++ project', 'new:cpp'), new Option('New C and C++ project', 'new:mixed'))
      addProjectExamples(pick)
      pick.value = active
    }
    pick.addEventListener('focus', populate)
    pick.addEventListener('pointerdown', function () { if (document.activeElement === pick) populate() })
    pick.onchange = async () => {
      if (pick.value.startsWith('example:')) return selectExample(pick.value.slice(8))
      const start = /^new:(\w+)$/.exec(pick.value) // js/cc.js
      const name = start ? await ccode.starter(start[1]) : pick.value
      if (name) chooseCheckout(name)
    }
    const field = document.querySelector('#repoSearch')
    field.oninput = () => field.setCustomValidity('')
    field.onkeydown = async event => {
      if (event.key !== 'Enter' || checkout.locked) return
      event.preventDefault()
      const query = field.value.trim(), remote = repositoryAddress(query)
      if (remote) return chooseCheckout('',remote)
      if (!query || /[:/@?#]/.test(query)) { field.setCustomValidity('Enter a GitHub or GitLab URL or a project name.'); field.reportValidity(); return }
      const matches = await searchRepositories(query)
      if (field.value.trim() !== query || checkout.locked) return
      document.querySelector('#repoMatches').replaceChildren(...matches.map(m=>new Option(m,m)))
      if (matches.length) field.showPicker?.()
      else { field.setCustomValidity('No matches. Try the repository URL.'); field.reportValidity() }
    }
    if (typeof engineFirstReady !== 'undefined') engineFirstReady.then(populate)
    if (window === top) selectPath(currentPath)
  })

  // newest resolves to the commit that GitHub has on the branch, or null when it cannot tell.
  // A commit from here changes mine: then GitHub is asked again, not what it said before the commit.
  async function newest(repo, branch, fresh, mine) {
    const key = repo + '@' + branch
    const known = heads.get(key)
    if (!fresh && known && known.mine === mine && Date.now() - known.at < 60000) return known.sha
    try {
      const response = await fetch('https://api.github.com/repos/' + repo + '/commits/' + encodeURIComponent(branch), { headers: { Accept: 'application/vnd.github.sha' }, cache: 'no-store' })
      const sha = response.ok ? (await response.text()).trim() : null
      heads.set(key, { sha: sha, at: Date.now(), mine: mine })
      return sha
    } catch (err) {
      return null
    }
  }

  // newer tells whether head, what GitHub has, has commits that mine does not. Right after a commit
  // from here GitHub can still answer with the commit before it, which is not newer. Without an
  // answer it says false: the bar then offers nothing. Commits that change only files that the project
  // does not have, such as commit/ for GoCoder itself, are not newer for it: wanted(file) says which.
  const compared = new Map() // mine...head -> true or false
  async function newer(repo, mine, head, wanted) {
    const key = repo + ' ' + mine + '...' + head
    if (compared.has(key)) return compared.get(key)
    try {
      const response = await fetch('https://api.github.com/repos/' + repo + '/compare/' + mine + '...' + head, { cache: 'no-store' })
      if (!response.ok) return false
      const answer = await response.json()
      const files = answer.files || []
      // GitHub lists at most 300 files: with that many, some of them are surely the project's.
      const result = (answer.status === 'ahead' || answer.status === 'diverged') && (!wanted || files.length === 0 || files.length >= 300 || files.some(function (f) { return wanted(f.filename) }))
      compared.set(key, result)
      return result
    } catch (err) {
      return false
    }
  }

  const chip = function (text, kind, title) {
    const span = document.createElement('span')
    span.className = 'pbChip' + (kind ? ' ' + kind : '')
    span.textContent = text
    if (title) span.title = title
    return span
  }
  const button = function (text, title, onclick) {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = text
    b.title = title
    b.onclick = onclick
    return b
  }

  // The rules for an agent that works on the project: see rulesFilesOf in js/projects.js. The bar says
  // whether there are any, so that a person who comes from a tool with a rules file knows that an agent
  // here gets them too, and a click opens the person's own rules for this project, which stay in this
  // browser: GoCoder leaves .gocoder/ out of every commit.
  function openRules(dir) {
    const path = dir + '/.gocoder/rules.md'
    if (!easyfs.exists('/' + path)) {
      easyfs.writeFile('/' + path, '# Rules for the agent\n\nWrite here how an agent should work on this project: what to do first, and what never to do.\nGoCoder gives this to an agent with the rules files of the project itself, such as CLAUDE.md.\nIt stays in this browser, and is never committed.\n')
      fileStore.changed()
    }
    pathOpen(path)
  }
  function rulesButton(project) {
    const files = rulesFilesOf(projectFiles(project.dir))
    return button(files.length ? 'Rules' : 'Add rules',
      files.length ? 'What an agent reads before it changes this project: ' + files.join(', ') + '. Click for your own rules, which stay in this browser.'
        : 'This project has no rules for an agent, such as CLAUDE.md. Click to write yours: they stay in this browser, and are never committed.',
      function () { openRules(project.dir) })
  }

  function place() {
    if (bar && bar.isConnected) return true
    const tools = document.querySelector('#fileTools')
    if (!tools) return false
    bar = document.createElement('span')
    bar.id = 'projectBar'
    bar.setAttribute('role', 'status')
    tools.before(bar)
    return true
  }

  async function refresh(fresh) {
    if (!place() || busy) return
    const project = which()
    if (!project || project.dir !== shown) changes.replaceChildren()
    if (!project) {
      bar.textContent = ''
      shown = ''
      return
    }
    busy = true
    try {
      const repo = project.self ? 'gocoderio/gocoder' : project.meta.repo
      const branch = project.self ? 'test' : project.meta.ref
      let changed = 0
      let mine = null
      let wanted = null // the files that the project has, of all those of the repository
      if (project.self) {
        const base = await selfBase()
        const files = selfFiles()
        changed = changedFrom(base, files).length
        wanted = function (file) { return file in base || file in files }
        try { mine = localStorage.getItem('gocoder.selfCommit') } catch (err) {}
      } else {
        const status = await repoChanges(project.name)
        changed = status.changed.length + status.added.length + status.deleted.length
        mine = project.meta.commit
      }
      const head = await newest(repo, branch, fresh, mine)
      const parts = []

      const tests = lastTests.get(project.dir)
      if (tests && tests.error) {
        parts.push(chip('\u2717 tests did not run', 'bad', 'The tests here could not load or run: the output says why'))
      } else if (tests) {
        parts.push(chip((tests.failed ? '✗ ' + tests.failed + ' failed, ' : '✓ ') + tests.passed + ' passed', tests.failed ? 'bad' : 'good', 'The last tests here'))
      }
      if (head && mine && head !== mine && await newer(repo, mine, head, wanted)) {
        parts.push(chip('newer on GitHub', 'new', branch + ' has commits that are not here yet: Get latest takes them'))
        parts.push(button('Get latest', 'Take what is newer on ' + branch + ', and keep the changes made here', getLatest))
      }

      // Secrets from Supabase (js/supasecrets.js): for a project with Supabase functions.
      if (projectFiles(project.dir).some(function (name) { return name.startsWith('supabase/functions/') })) {
        const on = !!supaSecretsSetting(project.dir)
        parts.push(button(on ? 'Secrets ✓' : 'Secrets',
          on ? 'The Supabase functions run here get their secrets from the project\'s Supabase. Click to change.'
            : 'Give the Supabase functions run here the secrets of the project\'s Supabase, in place of supabase/functions/.env. Click to set it up: it stays in this browser.',
          function () { openSupaSecrets(project.dir) }))
      }
      if (which()?.dir !== project.dir) return
      changes.replaceChildren()
      if (changed > 0) {
        changes.append(button(changed === 1 ? '1 file changed' : changed + ' files changed', 'Show changes in the editor', function () {
          if (which()?.dir !== project.dir) return
          document.querySelector('#roundsDrawer').hidden = true
          if (project.self) diffSelf({ show: true, max: 2000000 })
          else repoApi().diff(project.name, { show: true, max: 2000000 })
        }))
      }
      bar.replaceChildren.apply(bar, parts)
      shown = project.dir
    } catch (err) {
      changes.replaceChildren()
      bar.textContent = ''
      shown = project.dir
    } finally {
      busy = false
    }
  }

  async function getLatest(event) {
    const project = which()
    if (!project) return
    const b = event.currentTarget
    b.disabled = true
    b.textContent = 'Getting …'
    const result = project.self ? await apiCall(syncSelf)() : await repoApi().sync(project.name)
    if (project.self && result.ok && result.updated.length) {
      const open = trimSlashes(document.querySelector('#fileName').title)
      if (result.updated.some(function (f) { return SELF + '/' + f === open })) pathOpen(open)
    }
    await refresh(true)
    say(!result.ok ? result.error.message
      : result.conflicts.length ? 'Kept your version of ' + result.conflicts.join(', ') + ': it changed on GitHub too.'
        : result.updated.length ? 'Took ' + result.updated.length + (result.updated.length === 1 ? ' file' : ' files') + ' from GitHub.' : 'Nothing was newer on GitHub.', result.ok && !result.conflicts.length ? 'good' : 'bad')
  }

  // say shows a short message at the start of the bar for a while.
  function say(text, kind) {
    if (!bar) return
    const note = chip(text, kind)
    note.setAttribute('role', 'alert')
    bar.prepend(note)
    setTimeout(function () { note.remove() }, 8000)
  }

  // The bar follows the open file, and what scripts and agents change.
  let lastChange = 0
  setInterval(function () {
    const project = which()
    if ((project ? project.dir : '') !== shown) refresh()
    else if (project && Date.now() - lastChange > 10000) { lastChange = Date.now(); refresh() }
  }, 1500)

  return {
    selectPath, changes, active: () => active,
    rulesForSelection() {
      const project = which()
      return project && project.name === active ? rulesButton(project) : null
    },
    refresh: function () { setTimeout(refresh, 0) },
    // Record test failures even when no tests could load.
    ran: function (dir, button, stdout, stderr) {
      const m = new RegExp('^' + PROJECTS + '/[^/]+').exec(trimSlashes(dir || ''))
      if (!m) return
      const failed = /^Program (compile|runtime) error=/.test(stderr) || /^panic: /m.test(stderr)
      if (button === 'test') {
        // No tests in the output: they did not load, or there are none, which is not a pass.
        if (!parseTests(stdout)) {
          if (failed) lastTests.set(m[0], { error: true })
          else lastTests.delete(m[0])
        }
      }
      setTimeout(refresh, 0)
    },
    // tested notes the last tests in a project folder, for the bar.
    newer: newer, // for its tests
    rulesButton: rulesButton, // for its tests
    lastTests: function (dir) { return lastTests.get(dir) }, // for its tests
    tested: function (dir, counts) {
      const m = new RegExp('^' + PROJECTS + '/[^/]+').exec(trimSlashes(dir))
      if (!m) return
      lastTests.set(m[0], counts)
      setTimeout(refresh, 0)
    },
  }
})()

// agentTested notes, for the bar, the tests that a script ran with gocoder.test in a project.
projectBar.agentTested = function (args, result) {
  if (!result || typeof result.stdout !== 'string') return
  const options = args.find(function (a, i) { return i > 0 && a && typeof a === 'object' && typeof a.project === 'string' })
  if (!options) return
  const tests = parseTests(result.stdout)
  if (tests) projectBar.tested(PROJECTS + '/' + options.project, { passed: tests.passed.length, failed: tests.failed.length, skipped: tests.skipped.length })
}
