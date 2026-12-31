// filestore.js keeps the user's files when the page is closed or reloaded.
//
// easyfs.js holds all files in memory. This script watches it, and saves what differs
// from the built-in examples under /home in the browser's IndexedDB. Examples the user has
// not changed are not saved, so they still come from the site when it is updated.
//
// The page calls, in this order:
//   await fileStore.pause()  before the Go side starts, which unpacks the examples
//   await fileStore.start()  after that: puts the saved files back, and starts to save
// and then fileStore.changed() when something else than a file has changed (what is open).
const fileStore = (function () {
  const ROOT = '/home'
  const IGNORE = /\/zz_gocoder_(main\.go|wails\.go|embed\.txt)$/ // gocoder.go and wails.go add them to a program's folder while it loads: see removeHelpers
  const DELAY = 300 // how many milliseconds after a change it is saved

  let db = null            // the database, or null when the browser does not give us one
  let base = null          // path -> contents, for the built-in files
  let seen = new Map()     // path -> { size, time } of the files as they are saved
  let stored = new Set()   // the paths in the database
  let paused = true        // whether changes are ignored
  let timer = null         // set when a save is due
  let saving = Promise.resolve()
  let pendingSaves = 0
  let failure = null       // why the last save failed
  let openSaved = ''       // the open file, as it is saved
  // The folders that js/projects.js has made, each with its last run, or true when there was none.
  const apiFolders = new Map()
  const apiStored = new Map() // as they are in the database

  // Every way in which a Go program, or the Go side of the page, changes a file.
  for (const name of ['open', 'write', 'writeSync', 'unlink', 'rmdir', 'rename', 'truncate', 'ftruncate']) {
    const original = fs[name]
    fs[name] = function (...args) {
      if (!paused && timer === null) schedule()
      return original.apply(fs, args)
    }
  }

  function schedule() {
    timer = setTimeout(save, DELAY)
  }

  // request makes a promise of an IndexedDB request or transaction.
  function done(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = request.oncomplete = function () { resolve(request.result) }
      request.onerror = request.onabort = function () { reject(request.error || new Error('the browser did not save the files')) }
    })
  }

  // The preview of js/self.js has files of its own, unless it is used with the person's: ?files=real
  // (gocoder.self.use in js/self.js).
  const USES_REAL_FILES = location.pathname.startsWith('/preview/') && new URLSearchParams(location.search).get('files') === 'real'
  globalThis.gocoderUsesRealFiles = USES_REAL_FILES
  const BACKUP = 'gocoder-backup' // the database of the backup that gocoder.self.use makes

  function openDatabase(name) {
    const request = indexedDB.open(name || (location.pathname.startsWith('/preview/') && !USES_REAL_FILES ? 'gocoder-preview' : 'gocoder'), 1)
    request.onupgradeneeded = function () {
      request.result.createObjectStore('files') // path -> Uint8Array, or null for a built-in file that was deleted
      // 'open' -> what was open, 'time:' + path -> when that file was changed, 'api:' + path -> the
      // last run in a folder of js/projects.js, or true
      request.result.createObjectStore('state')
    }
    return done(request)
  }

  // A legacy tab can still write ordinary file keys. Keep the authoritative
  // project copy in state, which those builds never touch during autosave.
  const generations = 'projectGenerations', protectedFile = 'protected:'
  let loaded = new Map()
  const rootOf = path => path.match(/^\/home\/src\/projects\/[^/]+/)?.[0]
  async function protectProject(database, root, versions, publish) {
    // A failed publish leaves only an unused snapshot. Replace it on retry.
    if (!versions.has(root)) {
      const tx = database.transaction(['files','state'], 'readwrite')
      const state = tx.objectStore('state'), source = tx.objectStore('files')
      const range = prefix => IDBKeyRange.bound(prefix + '/', prefix + '0', false, true)
      const [legacy, paths, values] = await Promise.all([done(state.get(generations)),
        done(source.getAllKeys(range(root))), done(source.getAll(range(root)))])
      if (!legacy?.has(root)) {
        state.delete(range(protectedFile + root))
        paths.forEach((path,i) => state.put(values[i], protectedFile + path))
      }
      await done(tx)
    }
    publish((versions.get(root) || 0) + 1)
  }
  function savedFiles(records, saved, versions) {
    if (!versions.size) return records
    for (const path of records.keys()) if (versions.has(rootOf(path))) records.delete(path)
    for (const [key, data] of saved) if (key.startsWith(protectedFile) && versions.has(rootOf(key.slice(protectedFile.length)))) records.set(key.slice(protectedFile.length), data)
    return records
  }
  // A log can grow all night, and to save all of it for each line would write it thousands of times over. So append saves
  // only what it adds, as a part: PART, the path, a zero and where in the file it begins. start puts the parts in the
  // file, and a save of the whole file, once it was changed in another way, deletes them.
  const PART = 'part:'
  const MOST_PARTS = 2000 // of one file: with more, the next load puts them in the file in the database too
  const partKey = (path, at) => PART + path + '\0' + String(at).padStart(12, '0')
  const partsFrom = (path, at = 0) => IDBKeyRange.bound(partKey(path, at), PART + path + '\x01', false, true)
  const placeOfPart = key => Number(key.slice(key.indexOf('\0') + 1))
  // withParts gives the bytes of a file with its parts, [{ at, data }] in order. One that does not begin where the file
  // ends is left out: only a version of GoCoder without parts, in another tab, can leave such ones.
  function withParts(start, parts) {
    let size = start.length
    const fit = parts.filter(part => part.at === size && (size += part.data.length))
    const all = new Uint8Array(size)
    all.set(start)
    fit.forEach(part => all.set(part.data, part.at))
    return all
  }
  // joinParts adds the parts to the files in records, and gives the paths of those with many. A log that cannot be put
  // together, such as when there is no memory for it, is left out and stays in the database: the other files go on.
  function joinParts(records, saved, join = withParts) {
    const parts = new Map()
    for (const [key, data] of saved) {
      if (!key.startsWith(PART)) continue
      const path = key.slice(PART.length, key.indexOf('\0'))
      if (!parts.has(path)) parts.set(path, [])
      parts.get(path).push({ at: placeOfPart(key), data })
    }
    const many = []
    for (const [path, list] of parts) {
      if (!records.get(path)) continue
      try {
        records.set(path, join(records.get(path), list.sort((a, b) => a.at - b.at)))
        if (list.length > MOST_PARTS) many.push(path)
      } catch (err) {
        records.delete(path)
        console.error('GoCoder could not put together ' + path + ', which stays as it was saved:', err)
      }
    }
    return many
  }
  // mayWrite is whether this tab may still save the files of a project: not once its round moved to another tab.
  const mayWrite = (root, snapshot, versions, legacy) => versions.get(root) === snapshot.get(root) &&
    (!(versions.has(root) || legacy?.has(root)) || !rounds.revoked(root.split('/').pop()))
  // logIn opens the database for the log path, in one transaction: what other tabs have added to it counts too. all gives
  // its bytes, or null when it is not there.
  async function logIn(db, snapshot, path, current) {
    const transaction = db.transaction(['files', 'state'], 'readwrite')
    const finished = done(transaction)
    finished.catch(() => {}) // who waits for it gets the error
    const store = transaction.objectStore('files'), state = transaction.objectStore('state')
    const legacy = await done(state.get(generations)), versions = current(), root = rootOf(path)
    if (!mayWrite(root, snapshot, versions, legacy)) throw new Error('its round moved to another tab')
    const safe = versions.has(root) || legacy?.has(root)
    const start = () => done(safe ? state.get(protectedFile + path) : store.get(path))
    return {
      state, finished, start,
      all: async function () {
        const [file, keys, parts] = await Promise.all([start(), done(state.getAllKeys(partsFrom(path))), done(state.getAll(partsFrom(path)))])
        return file ? withParts(file, keys.map((key, i) => ({ at: placeOfPart(key), data: parts[i] }))) : null
      },
      put: function (data) {
        if (safe) state.put(data, protectedFile + path)
        store.put(data, path)
      },
    }
  }
  // writePart adds data at the end of the log as the database has it. at is how long this tab has it: when another tab
  // has added to it, or deleted it, that is not its end, and what the file was before data is in the result. allow(size,
  // isThere) throws when the log may not grow.
  async function writePart(db, snapshot, path, at, data, time, allow = () => {}, current = rounds.fileVersions) {
    const log = await logIn(db, snapshot, path, current)
    const last = await done(log.state.openCursor(partsFrom(path), 'prev'))
    const file = last ? true : await log.start()
    let end = last ? placeOfPart(last.key) + last.value.length : file ? file.length : 0
    let before = null
    if (end !== at) {
      before = await log.all() || new Uint8Array(0)
      end = before.length
    }
    allow(end, !!file)
    if (!file) log.put(new Uint8Array(0))
    log.state.put(data, partKey(path, end))
    log.state.put(time, 'time:' + path)
    await log.finished
    return before
  }
  // mergeParts puts the parts of a log in its file in the database, which leaves the log as it is, also for other tabs.
  async function mergeParts(db, snapshot, path, current = rounds.fileVersions) {
    const log = await logIn(db, snapshot, path, current)
    const all = await log.all()
    if (!all) return
    log.put(all)
    log.state.delete(partsFrom(path))
    await log.finished
  }
  async function writeBatch(db, snapshot, previous, {put,remove,add,drop,now,open}, current = rounds.fileVersions) {
    const transaction = db.transaction(['files', 'state'], 'readwrite')
    const finished = done(transaction)
    const store = transaction.objectStore('files')
    const state = transaction.objectStore('state')
    const legacy = await done(state.get(generations))
    const versions = current()
    let blocked = null
    // Only advance the saved baseline for paths this tab may still write.
    for (const group of [put,remove,add,drop]) for (const path of group.keys()) {
      const root = rootOf(path)
      if (mayWrite(root, snapshot, versions, legacy)) continue
      group.delete(path)
      if (previous.has(path)) now.set(path,previous.get(path))
      else now.delete(path)
      blocked = Error('Round transferred. This tab has unsaved edits in ' + root + '.')
    }
    const protectedPath = path => versions.has(rootOf(path)) || legacy?.has(rootOf(path))
    put.forEach(function (data, path) {
      if (protectedPath(path)) state.put(data, protectedFile + path)
      store.put(data, path)
      state.delete(partsFrom(path)) // they are in data
      if (data !== null) state.put(now.get(path).time, 'time:' + path)
    })
    remove.forEach(function (path) {
      if (protectedPath(path)) state.delete(protectedFile + path)
      store.delete(path)
      state.delete(partsFrom(path))
      state.delete('time:' + path)
    })
    add.forEach(function (run, path) { state.put(run, 'api:' + path) })
    drop.forEach(function (path) { state.delete('api:' + path) })
    state.put(open, 'open')
    await finished
    return blocked
  }

  // files calls fn(path, stat) for each file under dir.
  function files(dir, fn) {
    if (!easyfs.exists(dir)) return
    for (const name of easyfs.readdir(dir)) {
      const path = dir + '/' + name
      const stat = easyfs.stat(path)
      if (stat.isDirectory) files(path, fn)
      else if (!IGNORE.test(path)) fn(path, stat)
    }
  }

  function sameBytes(a, b) {
    if (!a || !b || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
    return true
  }

  // save writes what has changed since the last save. Saves run one at a time.
  function save() {
    clearTimeout(timer)
    timer = null
    pendingSaves++
    saving = saving.then(saveNow).finally(() => { pendingSaves-- })
    return saving
  }

  async function saveNow() {
    if (paused) return
    saveEditor()
    const now = new Map(), put = new Map(), remove = new Set()
    files(ROOT, function (path, stat) {
      const is = { size: stat.size, time: stat.modified.getTime() }, was = seen.get(path)
      now.set(path, is)
      if (was && was.size === is.size && was.time === is.time) return
      const data = easyfs.readFile(path)
      if (!sameBytes(data, base.get(path))) put.set(path, data)
      else if (stored.has(path)) remove.add(path) // it is as it was built in
    })
    for (const path of seen.keys()) {
      if (now.has(path)) continue
      if (base.has(path)) put.set(path, null)
      else if (stored.has(path)) remove.add(path)
    }
    for (const path of apiFolders.keys()) if (!easyfs.exists(path)) apiFolders.delete(path)
    const add = new Map([...apiFolders].filter(([path, run]) => apiStored.get(path) !== run))
    const drop = new Set([...apiStored.keys()].filter(path => !apiFolders.has(path)))
    const changes = put.size + remove.size + add.size + drop.size
    let blocked = null
    const place = whatIsOpen()
    const open = place.path === '' && place.folder === '' ? openSaved : JSON.stringify(place) // nothing is open while the page loads
    if (changes > 0 || open !== openSaved) {
      try {
        if (!db) throw new Error('this browser does not let the page save files')
        blocked = await writeBatch(db, loaded, seen, {put,remove,add,drop,now,open})
      } catch (err) {
        // seen stays as it was, so the next save tries again.
        if (changes > 0) {
          failure = err
          console.error('GoCoder could not save the files:', err)
        }
        showState()
        return
      }
      put.forEach(function (data, path) { stored.add(path) })
      remove.forEach(function (path) { stored.delete(path) })
      add.forEach(function (run, path) { apiStored.set(path, run) })
      drop.forEach(function (path) { apiStored.delete(path) })
      openSaved = open
    }
    failure = blocked
    seen = now
    showState()
  }

  // inTurn does work after the saves that wait, and before those that come later.
  function inTurn(work) {
    pendingSaves++
    const mine = saving.then(work)
    saving = mine.catch(() => {}).finally(() => { pendingSaves-- })
    return mine
  }

  // append adds data, bytes, to the end of the log path, and resolves once that is saved. When other tabs of GoCoder add to
  // it too, all is there, and this tab then has theirs. allow: see writePart. When it fails, nothing was added.
  function append(path, data, allow) {
    return inTurn(() => appendNow(path, data, allow))
  }

  async function appendNow(path, data, allow) {
    if (paused || !db) throw new Error('GoCoder cannot save files now')
    const sizeAndTime = function () { const stat = easyfs.stat(path); return { size: stat.size, time: stat.modified.getTime() } }
    // isSaved is whether nothing but append changed the file here since the last save.
    const isSaved = function () {
      const was = seen.get(path)
      if (!easyfs.exists(path)) return !was
      const is = sizeAndTime()
      return !!was && stored.has(path) && was.size === is.size && was.time === is.time
    }
    const saveChange = async function () {
      await saveNow()
      if (!isSaved()) throw failure || new Error('the file changed while it was saved')
    }
    if (!isSaved()) await saveChange()
    const time = Date.now()
    const before = await writePart(db, loaded, path, easyfs.exists(path) ? easyfs.stat(path).size : 0, data, time, allow)
    const same = isSaved()
    goOwnWrite(true) // or a Go program that runs now, and may write only in its own folder, would keep GoCoder out too
    try {
      if (same && before) easyfs.writeFile(path, before)
      if (!easyfs.exists(path)) easyfs.writeFile(path, '')
      let file
      fs.open(path, fs.constants.O_WRONLY | fs.constants.O_APPEND, 0, function (err, fd) { if (err) throw err; file = fd })
      fs.writeSync(file, data)
      fs.close(file, function () {})
      fs.utimes(path, time / 1000, time / 1000, function () {})
    } finally { goOwnWrite(false) }
    if (!same) { // it changed while the part was written: that is saved, with what was added
      seen.delete(path)
      return saveChange()
    }
    stored.add(path)
    seen.set(path, sizeAndTime())
  }

  function showState() {
    const element = document.querySelector('#saveState')
    element.textContent = failure ? 'Not saved' : stored.size > 0 ? 'Saved' : ''
    element.title = failure ? 'Your files will be lost when the page closes: ' + failure.message
      : 'Your files are saved in this browser, on this computer'
    element.classList.toggle('failed', failure !== null)
  }

  // The editor. What the user types goes to its file before a save, or before another file opens.
  let typed = false
  function saveEditor() {
    if (!typed) return
    typed = false
    const path = document.querySelector('#fileName').title
    if (path !== '') easyfs.writeFile('/' + path.replace(/^\//, ''), editor.getValue()) // not with Go, which may have stopped
  }

  // The view, kept in localStorage when the page goes away, as reloading it does: what is open, and
  // where the editor and the list of files are in it. The page shows it again when it loads.
  const VIEW = 'gocoder.view'
  window.addEventListener('pagehide', function () {
    try {
      const view = Object.assign(whatIsOpen(), { at: Date.now() })
      if (view.path === '' && view.folder === '') return // still loading: what was saved before stays
      view.address = importPending ? '' : location.hash // whose module this place belongs to: see index.html
      if (typeof editor !== 'undefined') {
        view.top = editor.getScrollInfo().top
        view.cursor = editor.getCursor()
      }
      const list = document.querySelector('#fileDirs')
      if (list) view.listTop = list.scrollTop
      localStorage.setItem(VIEW, JSON.stringify(view))
    } catch (err) {}
  })
  function lastView() {
    try {
      const view = JSON.parse(localStorage.getItem(VIEW))
      return view && Date.now() - view.at < 864e5 ? view : null // a day: after that, as saved with the files
    } catch (err) {
      return null
    }
  }
  // putBackView puts the editor and the list where they were, once the folder and its file are open again.
  function putBackView(view, tries) {
    tries = tries || 0
    if (document.querySelector('#fileName').title.replace(/^\//, '') !== view.path.replace(/^\//, '') || trimSlashes(currentPath) !== view.folder) {
      if (tries < 60) setTimeout(function () { putBackView(view, tries + 1) }, 100)
      else document.documentElement.classList.remove('restoring')
      return
    }
    try {
      if (view.cursor) editor.setCursor(view.cursor)
      if (typeof view.top === 'number') editor.scrollTo(null, view.top)
      const list = document.querySelector('#fileDirs')
      if (list && typeof view.listTop === 'number') list.scrollTop = view.listTop
      if (typeof restoreLayout === 'function') restoreLayout() // the slider above the output too: see index.html
      // The panels are shown again once all is in place: see the head of index.html.
      requestAnimationFrame(function () { document.documentElement.classList.remove('restoring') })
    } catch (err) {}
  }

  function whatIsOpen() {
    return { path: document.querySelector('#fileName').title, folder: trimSlashes(currentPath) }
  }

  // placeOf gives what of a saved place is still there: { path, folder }, with path '' when no file was
  // open or it is gone, or null when nothing is left. An earlier version saved no folder.
  function placeOf(saved) {
    const path = saved.path && easyfs.exists('/' + trimSlashes(saved.path)) ? saved.path : ''
    const isFolder = function (folder) { return Boolean(folder) && easyfs.exists('/' + folder) && easyfs.stat('/' + folder).isDirectory }
    const folder = [saved.folder, getPath(trimSlashes(saved.path || ''))].find(isFolder)
    return folder ? { path: path, folder: folder } : null
  }

  // copy puts all that the database from has in the database to, in place of what it had.
  async function copy(from, to, restoring = false, versions = rounds.fileVersions()) {
    const read = from.transaction(['files', 'state'])
    const [paths, contents, keys, values] = await Promise.all([done(read.objectStore('files').getAllKeys()), done(read.objectStore('files').getAll()),
      done(read.objectStore('state').getAllKeys()), done(read.objectStore('state').getAll())])
    const write = to.transaction(['files', 'state'], 'readwrite')
    const files = write.objectStore('files'), states = write.objectStore('state')
    try {
      files.clear()
      states.clear()
      paths.forEach(function (path, i) { files.put(contents[i], path) })
      const protectedRoots = values[keys.indexOf(generations)] || new Map()
      // Ignore unpublished snapshots. A backup made before takeover only has ordinary files.
      keys.forEach(function (key, i) {
        if (key.startsWith(protectedFile)) {
          const root = rootOf(key.slice(protectedFile.length))
          if (!protectedRoots.has(root) && (restoring || !versions.has(root))) return
        }
        states.put(values[i], key)
      })
      if (restoring) paths.forEach((path,i) => {
        const root = rootOf(path)
        if (versions.has(root) && !protectedRoots.has(root)) states.put(contents[i], protectedFile + path)
      })
      states.put(new Map([...protectedRoots, ...versions]), generations)
    } catch (err) {
      write.abort() // or it would clear them all the same
      throw err
    }
    await done(write)
    return paths.length
  }

  // replaceSaved runs change, which replaces all that is saved, in one transaction, and loads the page
  // again. Nothing is saved meanwhile. If change fails, all is as it was.
  async function replaceSaved(change) {
    const before = { typed: typed, failure: failure }
    paused = true
    typed = false
    failure = null
    try {
      await saving
      await change()
    } catch (err) {
      typed = before.typed
      failure = before.failure
      paused = false
      schedule()
      throw err
    }
    setTimeout(function () { location.reload() }, 0) // a script that asked for it gets its answer first
  }

  return {
    pause: async function () {
      if (base !== null) await save() // the Go side starts again, after a crash
      paused = true
    },

    // start resolves to what was open when the page was last used: { path, folder, address }, or null.
    // address, the part of the page's address after #, is only there when that was within a day.
    start: async function () {
      if (base === null) {
        base = new Map()
        files(ROOT, function (path) { base.set(path, easyfs.readFile(path)) })
      }
      let open = null
      let many = []
      try {
        db = db || await openDatabase()
        loaded = rounds.fileVersions()
        const transaction = db.transaction(['files', 'state'])
        const files = transaction.objectStore('files'), states = transaction.objectStore('state')
        const [paths, contents, keys, values] = await Promise.all([
          done(files.getAllKeys()), done(files.getAll()), done(states.getAllKeys()), done(states.getAll())])
        const saved = new Map(keys.map(function (key, i) { return [key, values[i]] }))
        const state = saved.get('open')
        // Existing trial workspaces may already have protected copies.
        const protectedRoots = new Map([...(saved.get(generations) || []), ...loaded])
        const records = savedFiles(new Map(paths.map((path,i) => [path,contents[i]])), saved, protectedRoots)
        many = joinParts(records, saved)
        records.forEach(function (data, path) {
          try {
            if (data !== null) {
              easyfs.writeFile(path, data)
              const time = saved.get('time:' + path) // not there for a file that an earlier version saved
              if (time) fs.utimes(path, time / 1000, time / 1000, function () {})
            } else if (easyfs.exists(path)) easyfs.remove(path)
          } catch (err) {
            console.error('GoCoder could not put back ' + path + ':', err)
          }
        })
        stored = new Set(records.keys())
        for (const key of keys) {
          if (!key.startsWith('api:')) continue
          const path = key.slice('api:'.length)
          try {
            easyfs.mkdir(path) // it can be empty
            apiFolders.set(path, saved.get(key))
            apiStored.set(path, saved.get(key))
          } catch (err) {
            console.error('GoCoder could not put back ' + path + ':', err)
          }
        }
        if (state) {
          openSaved = state
          open = placeOf(JSON.parse(state))
        }
        // What was open when the page went away, also when no file changed after it was opened, and
        // where the editor was in it.
        const view = lastView()
        const place = view && placeOf(view)
        if (place) {
          open = Object.assign(place, { address: view.address })
          setTimeout(function () { putBackView(Object.assign({}, view, place)) }, 0)
        }
      } catch (err) {
        db = null // go on without saving; showState says so after the first change
        console.error('GoCoder could not read the saved files:', err)
      }
      seen = new Map()
      files(ROOT, function (path, stat) { seen.set(path, { size: stat.size, time: stat.modified.getTime() }) })
      paused = false
      many.forEach(function (path) { inTurn(() => mergeParts(db, loaded, path)).catch(function (err) { console.error('GoCoder could not tidy ' + path + ':', err) }) })
      showState()
      return open
    },

    changed: function () {
      if (!paused && timer === null) schedule()
    },

    // typed tells that the user changed the text in the editor.
    typed: function () {
      typed = true
      this.changed()
    },

    // saveEditor puts what the user typed in its file, before the editor shows another one.
    saveEditor: saveEditor,

    save: save,
    append: append,
    whatIsOpen: whatIsOpen,
    placeOf: placeOf,

    // problem returns why the last save failed, or ''.
    problem: function () { return failure ? failure.message : '' },

    // addApiFolder notes that js/projects.js has made the folder path, and isApiFolder tells whether
    // it did. It is forgotten when the folder is deleted.
    addApiFolder: function (path) {
      apiFolders.set(path, true)
      this.changed()
    },
    isApiFolder: function (path) { return apiFolders.has(path) && easyfs.exists(path) },

    // noteRun keeps how the last run in such a folder ended, and lastRun returns that, or null.
    noteRun: function (path, run) {
      apiFolders.set(path, run)
      this.changed()
    },
    lastRun: function (path) {
      const run = apiFolders.get(path)
      return run === undefined || run === true ? null : run
    },

    // builtIn returns the text of a built-in file before any change, or null for another file.
    builtIn: function (path) {
      const data = base && base.get('/' + path.replace(/^\/+/, ''))
      return data ? new TextDecoder().decode(data) : null
    },

    // unsaved reports whether closing the page now would lose something.
    unsaved: function () { return typed || failure !== null },
    // Recovery must never flush an older tab over a newer checkout. Include
    // writes queued by the filesystem and saves still waiting for IndexedDB.
    protectProject: (name, publish) => protectProject(db, '/' + PROJECTS + '/' + name, rounds.fileVersions(), publish),
    // Exercise the same transaction on disposable databases in preview tests.
    ...(window !== top ? {testStorage: {openDatabase, copy, protectProject, savedFiles, writeBatch, writePart, joinParts, mergeParts, MOST_PARTS}} : {}),
    readyForRecovery: function () {
      if (!db || paused || failure || typed || timer !== null || pendingSaves) return false
      if (apiStored.size !== apiFolders.size) return false
      for (const [path, run] of apiFolders) if (apiStored.get(path) !== run) return false
      let clean = true, count = 0
      files(ROOT, (path, stat) => {
        const was = seen.get(path)
        count++
        if (!was || was.size !== stat.size || was.time !== stat.modified.getTime()) clean = false
      })
      return clean && count === seen.size
    },

    // backup copies all that is saved to a database of its own, and resolves to how many files.
    backup: async function () {
      await save()
      if (!db) throw new Error('this browser does not save the files')
      const other = await openDatabase(BACKUP)
      try { return await copy(db, other) } finally { other.close() }
    },

    // restore puts back what backup copied, and loads the page again. When that does not work, the
    // files are as they were, saving goes on, and it throws why.
    restore: async function () {
      await replaceSaved(async function () {
        const other = await openDatabase(BACKUP)
        try { await copy(other, db || await openDatabase(), true) } finally { other.close() }
      })
    },

    // reset deletes all that is saved, and loads the page again.
    reset: async function () {
      await replaceSaved(async function () {
        if (!db) return
        const transaction = db.transaction(['files', 'state'], 'readwrite')
        transaction.objectStore('files').clear()
        transaction.objectStore('state').clear()
        await done(transaction)
      })
    },
  }
})()

// A page that is hidden may be closed without another chance to save.
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'hidden') fileStore.save()
})
