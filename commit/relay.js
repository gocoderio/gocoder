// The relay (Doug 2026-12-25): it passes the messages between GoCoder in the browser of one app, such as Claude, and its
// reviewer page in that of another, such as ChatGPT, with nothing to install. Both sides encrypt them with a key made from the
// reviewer code, which never comes here (web/app/js/reviewlink.js): the relay cannot read or change them. It keeps
// nothing, logs nothing, and does not use the secrets of this Worker. An address is made from the code too, so only who has
// the code knows it. A Relay is a Durable Object: one for each address, with at most one socket for each side.
const SIDES = ['editor', 'reviewer']
export const LIMITS = { characters: 1000000, messages: 600, window: 60000 } // of one message, and how many one side sends in a window of milliseconds

// relay opens a socket for a page of GoCoder. origins are the sites that may.
export async function relay(request, env, url, origins) {
  const room = /^\/relay\/([0-9a-f]{64})$/.exec(url.pathname)
  if (!room || !SIDES.includes(url.searchParams.get('side'))) return refuse('Not found', 404)
  if (!origins.includes(request.headers.get('Origin'))) return refuse('Forbidden', 403)
  if ((request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') return refuse('This is for a WebSocket', 426)
  if (env.RELAY_LIMIT && !(await env.RELAY_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || '' })).success) return refuse('Too many connections', 429)
  return env.RELAY.get(env.RELAY.idFromName(room[1])).fetch(request)
}
function refuse(words, status) {
  return new Response(words, { status: status, headers: { 'Cache-Control': 'no-store' } })
}

export class Relay {
  constructor(ctx) {
    this.ctx = ctx
    // Answered without waking this object, so that an open page costs nothing while nothing happens.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }
  async deployment(request) {
    const entry = await request.json()
    const result = await this.ctx.storage.transaction(async tx => {
      if (entry.codeOp) {
        const {codeOp,owner,salt,step,setup} = entry
        if (codeOp === 'disable') {
          await tx.delete('candidate')
          await tx.delete('codes')
          return true
        }
        const now = Date.now()
        if (codeOp === 'setup') {
          await tx.put('candidate',{owner,salt,until:now+300000})
          return true
        }
        const record = await tx.get(setup ? 'candidate' : 'codes')
        if (!record || owner !== record.owner || (setup && record.until <= now)) return false
        if (codeOp === 'read') return record.salt
        if (codeOp !== 'verify' || salt !== record.salt || step !== Math.floor(now/30000)) return false
        const recent = ((await tx.get('failures')) || []).filter(at => at > now-300000)
        if (recent.length >= 5) return false
        if (!entry.match || step <= record.last) {
          await tx.put('failures',[...recent,now])
          return false
        }
        await tx.put('codes',{owner,salt,last:step})
        if (setup) await tx.delete('candidate')
        return true
      }
      if (entry.readKey) return (await tx.get('passkey')) || null
      if (entry.saveKey) {
        if (await tx.get('passkey')) return false
        await tx.put('passkey', entry.saveKey)
        return true
      }
      if (!entry.take) { await tx.put('pending', entry); return true }
      const pending = await tx.get('pending')
      await tx.delete('pending')
      return pending || null
    })
    return Response.json(result)
  }
  fetch(request) {
    // Only internal POSTs reach this path. Public relay rooms are GET-only hex IDs.
    if (request.method === 'POST' && new URL(request.url).pathname === '/deploy') return this.deployment(request)

    const side = new URL(request.url).searchParams.get('side')
    const pair = new WebSocketPair()
    // The newest of a side is the one: the last may be a connection that broke, which is not known here for a while.
    for (const old of this.ctx.getWebSockets(side)) close(old, 4000, 'replaced')
    this.ctx.acceptWebSocket(pair[1], [side])
    pair[1].serializeAttachment({ side: side, from: Date.now(), count: 0 })
    return new Response(null, { status: 101, webSocket: pair[0] })
  }
  webSocketMessage(socket, message) {
    const at = socket.deserializeAttachment()
    if (!SIDES.includes(at?.side)) return close(socket, 1008, 'unknown side')
    if (typeof message !== 'string' || message.length > LIMITS.characters) return close(socket, 1009, 'too big')
    const now = Date.now()
    if (now - at.from >= LIMITS.window) Object.assign(at, { from: now, count: 0 })
    at.count++
    socket.serializeAttachment(at)
    if (at.count > LIMITS.messages) return close(socket, 1008, 'too many')
    for (const other of this.ctx.getWebSockets(SIDES.find(function (s) { return s !== at.side }))) {
      try { other.send(message) } catch (err) {} // it has just gone: the question is asked again
    }
  }
  webSocketClose(socket, code) {
    close(socket, code === 1005 || code === 1006 ? 1000 : code, '')
  }
  webSocketError(socket) { close(socket, 1011, '') }
}
function close(socket, code, why) { try { socket.close(code, why) } catch (err) {} }
