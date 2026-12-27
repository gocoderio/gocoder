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

// Authenticate with GitHub before contacting a phone room. Only the numeric
// account ID and a one-use ticket reach the object. Never forward request headers.
export async function phoneRoute(request, env, url) {
  const create = request.method === 'POST' && url.pathname === '/phone-link/new/laptop'
  if (create) url.pathname = '/phone-link/' + crypto.randomUUID().replaceAll('-', '') + '/laptop'
  const match = /^\/phone-link\/([a-f0-9]{32})\/(laptop|phone)$/.exec(url.pathname)
  if (!match || (request.method === 'POST' && match[2] === 'laptop' && !create) || request.headers.get('Origin') !== url.origin || url.search) return refuse('Forbidden', 403)
  if (env.RELAY_LIMIT && !(await env.RELAY_LIMIT.limit({ key: request.headers.get('CF-Connecting-IP') || '' })).success) return refuse('Slow down', 429)
  const room = env.RELAY.get(env.RELAY.idFromName('phone:' + match[1]))
  if (request.method === 'POST') {
    const auth = request.headers.get('Authorization') || ''
    if (!/^Bearer [^\s]+$/.test(auth)) return refuse('Sign in', 401)
    const user = await fetch('https://api.github.com/user', { redirect: 'error', headers: { Authorization: auth, 'User-Agent': 'GoCoder' } })
    const id = user.ok && (await user.json()).id
    if (!Number.isSafeInteger(id) || id <= 0) return refuse('Sign in', 401)
    return room.fetch(url.href, { method: 'POST', headers: { account: String(id) } })
  }
  if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return refuse('Upgrade required', 426)
  const ticket = (request.headers.get('Cookie') || '').split('; ').find(s => s.startsWith('__Secure-phone='))?.slice(15)
  if (!ticket) return refuse('Sign in', 401)
  const headers = new Headers({ Upgrade: 'websocket', ticket })
  return room.fetch(new Request(url.href, { headers }))
}

export function phoneSocket(ctx, request, tickets = ctx) {
  const url = new URL(request.url)
  const side = url.pathname.split('/').pop()
  const host = ctx.getWebSockets('laptop')[0]
  const state = host?.deserializeAttachment()
  const now = Date.now()
  if (side === 'phone' && (!state || state.paired || now >= state.joinBy)) return refuse('Pair again', 403)
  if (side === 'laptop' && host) return refuse('Already connected', 409)
  if (request.method === 'POST') {
    const account = request.headers.get('account')
    if (!account || (state && state.account !== account)) return refuse('Use the same account', 403)
    const ticket = crypto.randomUUID()
    tickets.phoneTicket = { ticket, account, side, until: now + 30000 }
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store',
      'X-Phone-Path': url.pathname, 'Set-Cookie': '__Secure-phone=' + ticket + '; Path=' + url.pathname + '; Secure; HttpOnly; SameSite=Strict; Max-Age=30' } })
  }
  const grant = tickets.phoneTicket
  if (!grant || grant.side !== side || grant.until <= now || grant.ticket !== request.headers.get('ticket') ||
      (state && grant.account !== state.account)) return refuse('Pair again', 403)
  delete tickets.phoneTicket
  const pair = new WebSocketPair()
  ctx.acceptWebSocket(pair[1], [side])
  const info = { side, account: grant.account, joinBy: now + 120000, until: state?.until || now + 8 * 3600000, from: now, count: 0 }
  pair[1].serializeAttachment(info)
  if (host) {
    host.serializeAttachment({ ...state, paired: true })
    host.send('paired')
    pair[1].send('paired')
  }
  return new Response(null, { status: 101, webSocket: pair[0] })
}

export class Relay {
  constructor(ctx) {
    this.ctx = ctx
    // Answered without waking this object, so that an open page costs nothing while nothing happens.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }
  fetch(request) {
    if (new URL(request.url).pathname.startsWith('/phone-link/')) return phoneSocket(this.ctx, request, this)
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
    if (typeof message !== 'string' || message.length > LIMITS.characters) return close(socket, 1009, 'too big')
    const now = Date.now()
    if (now - at.from >= LIMITS.window) Object.assign(at, { from: now, count: 0 })
    at.count++
    socket.serializeAttachment(at)
    if (at.count > LIMITS.messages) return close(socket, 1008, 'too many')
    if (at.side === 'laptop' || at.side === 'phone') {
      const peer = this.ctx.getWebSockets(at.side === 'phone' ? 'laptop' : 'phone')[0]
      if (!peer || now >= at.until || peer.deserializeAttachment().account !== at.account) return close(socket, 1008, 'expired')
      peer.send(message)
      return
    }
    for (const other of this.ctx.getWebSockets(SIDES.find(function (s) { return s !== at.side }))) {
      try { other.send(message) } catch (err) {} // it has just gone: the question is asked again
    }
  }
  webSocketClose(socket, code) {
    const side = socket.deserializeAttachment()?.side
    if (side === 'laptop' || side === 'phone') {
      for (const peer of this.ctx.getWebSockets(side === 'phone' ? 'laptop' : 'phone')) close(peer, 1000, 'disconnected')
    }
    close(socket, code === 1005 || code === 1006 ? 1000 : code, '') }
  webSocketError(socket) { close(socket, 1011, '') }
}
function close(socket, code, why) { try { socket.close(code, why) } catch (err) {} }
