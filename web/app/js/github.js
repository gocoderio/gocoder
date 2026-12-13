// GoCoder and GitHub: gocoder.github, gocoder.repo and gocoder.self.commit in index.html, which
// web/llms.txt describes.
//
// No GitHub token is ever on this page, where programs can run JavaScript (syscall/js). The page
// commit.gocoder.io (commit/ in the repository) keeps the person's sign-in, and does the calls to
// GitHub. It runs here in a hidden frame, which this file asks with postMessage. It also decides where a
// commit may go: GoCoder itself only on the branch test, other repositories only on gocoder/... branches.

const GITHUB_PAGE = 'https://commit.gocoder.io'
const REPO_META = '.gocoder/repo.json' // in a project from gocoder.repo.open: where its files came from

let githubFrame = null
let githubReady = null
let githubLast = 0
const githubWaiting = new Map()

window.addEventListener('message', function (event) {
  if (event.origin !== GITHUB_PAGE || !event.data) return
  if (event.data.gocoderGithubReady && githubFrame && event.source === githubFrame.contentWindow) githubFrame.ready()
  const answer = typeof event.data.gocoderGithub === 'number' && githubWaiting.get(event.data.gocoderGithub)
  if (answer) {
    githubWaiting.delete(event.data.gocoderGithub)
    answer(event.data)
  }
})

// github asks commit.gocoder.io to do op, and resolves to its answer. A mistake is an ApiError.
async function github(op, args, ms) {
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
  const reply = await new Promise(function (resolve) {
    githubWaiting.set(id, resolve)
    githubFrame.contentWindow.postMessage({ gocoderGithub: id, op: op, args: args || {} }, GITHUB_PAGE)
    setTimeout(function () {
      if (githubWaiting.delete(id)) resolve({ error: { kind: 'timeout', message: GITHUB_PAGE + ' did not answer in ' + (ms || 120000) / 1000 + ' s' } })
    }, ms || 120000)
  })
  if (reply.error) throw new ApiError(reply.error.kind, reply.error.message, reply.error.hint, reply.error.details)
  return reply.result
}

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

// repoChanges tells what has changed in a project from gocoder.repo.open since it was opened, or last
// committed: { dir, meta, now, changed, added, deleted }, where now has the blob sha of each file.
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
  const changed = []
  const added = []
  for (const [file, sha] of Object.entries(now)) {
    if (!(file in meta.base)) added.push(file)
    else if ((local[file] || meta.base[file]) !== sha) changed.push(file)
  }
  const deleted = Object.keys(meta.base).filter(function (file) { return !(file in now) })
  return { dir: dir, meta: meta, now: now, changed: changed.sort(), added: added.sort(), deleted: deleted.sort() }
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
      const there = easyfs.exists('/' + dir)
      if (there) {
        ownProject(name)
        if (!options.replace) {
          throw new ApiError('exists', 'there is a project "' + name + '" already', 'Pass { project: "another-name" }, or { replace: true } to put the files of ' + repo + ' in place of its own.')
        }
      }
      const got = await github('read', { repo: repo, ref: options.ref })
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
      for (const file of Object.keys(base)) {
        const sha = await blobSha(typeof files[file] === 'string' ? new TextEncoder().encode(files[file]) : files[file])
        if (sha !== base[file]) local[file] = sha
      }
      files[REPO_META] = JSON.stringify({ repo: got.repo, ref: got.ref, commit: got.commit, base: base, local: local }, null, 1) + '\n'
      if (there) {
        fileStore.saveEditor()
        projectFiles(dir).filter(function (file) { return files[file] === undefined }).forEach(function (file) { removeFile(dir, file) })
      } else {
        makeProject(name)
      }
      writeProject(dir, files)
      closeRemoved()
      showProjectList()
      return savedTo({ ok: true, error: null, project: name, path: '/' + dir, repo: got.repo, ref: got.ref, commit: got.commit, files: Object.keys(base).length, skipped: skipped })
    }),

    // status tells what has changed in a project from open, since it was opened or last committed.
    status: apiCall(async function (name) {
      const c = await repoChanges(name)
      return { ok: true, error: null, project: name, repo: c.meta.repo, ref: c.meta.ref, commit: c.meta.commit, changed: c.changed, added: c.added, deleted: c.deleted }
    }),

    // commit commits what has changed in such a project as one commit, on options.branch.
    commit: apiCall(async function (name, options) {
      options = options || {}
      const c = await repoChanges(name)
      const files = {}
      const base = {}
      for (const file of c.changed.concat(c.added)) {
        const path = '/' + c.dir + '/' + file
        files[file] = { base64: base64(easyfs.readFile(path)) } // byte for byte
        base[file] = c.meta.base[file] === undefined ? null : c.meta.base[file]
      }
      c.deleted.forEach(function (file) { base[file] = c.meta.base[file] })
      const branch = options.branch || c.meta.ref
      const made = await github('commit', { repo: c.meta.repo, branch: branch, message: options.message, files: files, deletes: c.deleted, base: base, from: options.from || c.meta.commit })
      // The project now has what is on GitHub: later changes are counted from here.
      const meta = Object.assign({}, c.meta, { ref: branch, commit: made.commit, base: Object.assign({}, c.meta.base), local: Object.assign({}, c.meta.local) })
      for (const file of c.changed.concat(c.added)) {
        meta.base[file] = c.now[file]
        delete meta.local[file]
      }
      c.deleted.forEach(function (file) { delete meta.base[file]; delete meta.local[file] })
      writeProject(c.dir, { [REPO_META]: JSON.stringify(meta, null, 1) + '\n' })
      return savedTo(Object.assign({ ok: true, error: null, project: name }, made))
    }),
  }
}

// commitSelf commits the changes in the project "gocoder" to GoCoder itself, on the branch test, as
// one commit. test.gocoder.io shows the branch test a few minutes later.
async function commitSelf(options) {
  options = options || {}
  if (!isSelf(SELF)) throw new ApiError('missing', 'there is no project with the source of GoCoder', 'gocoder.self.open() makes it.')
  const base = await selfBase()
  const files = selfFiles()
  const changed = changedFrom(base, files)
  if (changed.length === 0) throw new ApiError('nothing', 'nothing is changed in the project "gocoder"', 'Change its files first.')
  const put = {}
  const deletes = []
  const shas = {}
  for (const file of changed) {
    if (files[file] === undefined) deletes.push(file)
    else put[file] = files[file]
    shas[file] = base[file] === undefined ? null : await blobSha(new TextEncoder().encode(base[file]))
  }
  const made = await github('commit', { repo: 'gocoderio/gocoder', branch: 'test', message: options.message, files: put, deletes: deletes, base: shas })
  // What is committed is now what changes are counted from.
  const now = Object.assign({}, base, put)
  deletes.forEach(function (file) { delete now[file] })
  await (await caches.open('gocoder-self')).put('/self/source.json', new Response(JSON.stringify(now), { headers: { 'Content-Type': 'application/json' } }))
  return Object.assign({ ok: true, error: null }, made, {
    hint: 'test.gocoder.io has this commit when Cloudflare has built it, in a few minutes: gocoder.version there changes then.' })
}
