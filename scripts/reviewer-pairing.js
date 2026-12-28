// Run in trusted host memory only. The host must authenticate both chat IDs
// out of band. Never accept the recipient or public key from project content.
// Use a trusted WebMCP caller pinned to the exact reviewer origin and page. Only the public offer and sealed reply travel.
function reviewerPairing(developer, reviewer) {
  if (typeof developer !== 'string' || typeof reviewer !== 'string' || !developer || !reviewer || developer === reviewer) throw Error('Separate chats required')
  const algorithm = { name: 'RSA-OAEP', hash: 'SHA-256' }
  const encode = text => new TextEncoder().encode(text)
  const context = JSON.stringify(['GoCoder v1', developer, reviewer])
  const params = { name: algorithm.name, label: encode(context) }
  const valid = /^app-[0-9a-f]{32}$/
  const path = 'https://test.gocoder.io/app/reviewer'
  let authorizedDigest
  // Keep this instance in the authorized host session, outside the browser page.
  // The transport authenticates both peers. Only the original tab may resume.
  let reconnecting, tabId
  return {
    // The host resolves the current document and verifies its tool origin on every call.
    watch(tab, exchange, report) {
      let active = true, pending = false, running
      const refresh = () => {
        pending = true
        if (!running) running = (async () => {
          try {
            while (active && pending) {
              pending = false
              const result = await this.connected(tab, exchange).catch(() => ({ ok: false }))
              if (active && !pending) report(result)
            }
          } finally { running = null }
        })()
        return running
      }
      const stop = tab.onReload(refresh)
      refresh()
      return () => { active = false; stop() }
    },
    async connected(tab, exchange) {
      if (!tab.id || tab.url !== path || (tabId && tabId !== tab.id)) throw Error('Wrong reviewer tab')
      const call = async (name, input) => {
        if (tab.url !== path || tab.id !== tabId) throw Error('Reviewer changed')
        return tab.call(name, input)
      }
      tabId = tab.id
      if (!reconnecting) reconnecting = (async () => {
        const status = await call('review_status', {})
        if (status.ok || status.error?.kind !== 'pairing') return status
        const { sender, box } = await exchange(developer, await this.offer(call))
        const accepted = await this.receive(sender, box, call)
        return accepted.ok ? call('review_status', {}) : accepted
      })().finally(() => { reconnecting = null })
      return reconnecting
    },
    async offer(call) {
      const result = await call('review_pair_offer', { context })
      if (!result.ok) throw Error('No pairing offer')
      return result.publicKey
    },
    async receive(sender, box, call) {
      if (sender !== developer) throw Error('Invalid sender')
      return call('review_pair_accept', { box })
    },
    // In the developer chat, immediately after GoCoder's authorized Copy action.
    async seal(sender, publicKey, instructions) {
      if (sender !== reviewer || typeof publicKey !== 'string') throw Error('Invalid offer')
      const key = await crypto.subtle.importKey('spki', Uint8Array.from(atob(publicKey), c => c.charCodeAt(0)), algorithm, false, ['encrypt'])
      if (key.algorithm.modulusLength < 2048) throw Error('Invalid key size')
      const links = instructions.split('\n').filter(line => line.includes('reviewer.html#'))
      const prefix = path + '.html#'
      if (links.length !== 1 || !links[0].startsWith(prefix)) throw Error('Expected one reviewer link')
      const code = links[0].slice(prefix.length)
      if (!valid.test(code)) throw Error('Expected cross-app pairing')
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', encode(code)))
      if (authorizedDigest && digest.some((byte, i) => byte !== authorizedDigest[i])) throw Error('Pairing was reset')
      authorizedDigest = digest
      return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.encrypt(params, key, encode(code)))))
    },
  }
}
