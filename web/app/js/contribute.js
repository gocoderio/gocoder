// Opt in for the next self round in this tab. Never grant a commit pass.
const contributions = (() => {
  const origin = 'https://contribute.gocoder.io'
  const key = 'gocoder.contribute.next'
  async function start() {
    notInPreview()
    if (rounds.currentRound()) throw Error('Finish the current round before starting a contribution.')
    const opened = await gocoder.self.open()
    if (!opened.ok) throw Error(opened.error.message)
    if (opened.changed.length) throw Error('There are existing edits. Finish or save them before contributing.')
    const synced = await gocoder.self.sync()
    if (!synced.ok || synced.conflicts.length) throw Error(synced.error?.message || 'Resolve sync conflicts first.')
    if (rounds.currentRound()) throw Error('Another round started while syncing.')
    sessionStorage.setItem(key, 'yes')
    return { ok: true, signin: origin + '/signin' }
  }
  function valid(data) {
    return data?.kind === 'submitted' && /^https:\/\/github\.com\/gocoderio\/gocoder\/pull\/[1-9]\d*$/.test(data.url) &&
      /^[a-f0-9]{40}$/.test(data.commit) && /^[a-z0-9-]+$/i.test(data.author)
  }
  async function snapshot(round, message, version) {
    const base = await selfBase(), files = selfFiles()
    asShown(version, await selfVersion(base, files))
    const changes = changedFrom(base, files).map(path => [path, base[path] ?? null, files[path] ?? null])
    if (!changes.length) throw Error('There are no changes to submit.')
    return { round: round.id, message: message.trim(), changes }
  }
  async function submit(round, text, version) {
    const popup = window.open(origin + '/review', '_blank')
    if (!popup) throw Error('Allow the contribution review window and try again.')
    return new Promise((resolve, reject) => {
      function finish(error, result) {
        clearInterval(timer)
        window.removeEventListener('message', receive)
        if (error) reject(error)
        else resolve(result)
      }
      let sent = false
      async function receive(event) {
        if (event.origin !== origin || event.source !== popup) return
        if (!sent && event.data === 'ready') {
          sent = true
          try { popup.postMessage(await snapshot(round, text, version), origin) }
          catch (e) { popup.close(); finish(e) }
        } else if (sent && valid(event.data)) {
          const { url, commit, author } = event.data
          finish(null, { answer: 'submitted', url, commit, author })
        }
      }
      const timer = setInterval(() => {
        if (popup.closed) finish(Error('Review closed. Check your GitHub PRs before retrying.'))
      }, 500)
      window.addEventListener('message', receive)
    })
  }
  return { start, submit, valid, snapshot }
})()
