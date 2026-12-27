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
  return {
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
      return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.encrypt(params, key, encode(code)))))
    },
  }
}
