// proxy.gocoder.io: lets a Go program that runs in GoCoder fetch from sites that do not allow
// requests from a web page. The address to fetch follows the first slash:
//
//   https://proxy.gocoder.io/https://example.com/file?x=1
//
// It is a Cloudflare Worker. See README.md in this folder.
//
// PRIVACY: this never logs headers, addresses or request contents. They can hold people's
// passwords and API keys. So there is no console call here, an error is not passed on to the
// runtime, which would report it, and wrangler.jsonc keeps Cloudflare's own logs off.
// worker.test.mjs checks all three.

const MAX_BYTES = 100 * 1024 * 1024 // of one response
const MAX_REDIRECTS = 5
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']

// Sites the proxy does not fetch from, with their subdomains. Add one here when a site complains.
// gocoder.io is here so that the proxy cannot be made to call itself.
const BLOCKED_SITES = ['gocoder.io']

// Request headers that are not passed on: cookies, what Cloudflare and the browser add about the
// user, and what belongs to the connection. Everything else a program sets is.
const DROP_REQUEST = /^(cookie2?|host|origin|referer|forwarded|via|connection|keep-alive|te|trailer|transfer-encoding|upgrade|expect|content-length|accept-encoding|true-client-ip|x-real-ip|cdn-loop|proxy-.*|x-forwarded-.*|cf-.*|sec-.*)$/

// Response headers that are not passed on: cookies, and what would change how the browser treats
// proxy.gocoder.io itself.
const DROP_RESPONSE = /^(set-cookie2?|clear-site-data|strict-transport-security|public-key-pins.*|alt-svc|nel|report-to|reporting-endpoints|service-worker-allowed|refresh|link|content-security-policy.*|cross-origin-.*|access-control-.*)$/

// The request headers that are still sent when a site redirects to another one.
const REDIRECT_HEADERS = ['accept', 'accept-language', 'range', 'user-agent']

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin')
    // Only GoCoder's own pages. Other websites cannot fake this header. A request without it,
    // such as a link to the proxy that someone opens, would show another site under our name.
    if (!origin || !env.ALLOWED_ORIGINS.split(' ').includes(origin)) {
      return new Response('proxy.gocoder.io: only for programs that run in https://gocoder.io/app/\n', { status: 403 })
    }
    let response
    try {
      response = request.method === 'OPTIONS' ? preflight(request) : await proxy(request, env)
    } catch (err) {
      // The text of another error may hold the address, so it is not shown or logged.
      response = err instanceof Refused ? refusal(err) : refusal(new Refused(502, 'could not reach that site'))
    }
    response.headers.set('Access-Control-Allow-Origin', origin)
    response.headers.set('Access-Control-Expose-Headers', '*')
    response.headers.append('Vary', 'Origin')
    return response
  },
}

// Refused is an answer of the proxy itself, for the program to show.
class Refused extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function refusal(err) {
  const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'X-Proxy-Error': '1' }
  if (err.status === 429) headers['Retry-After'] = '60'
  return new Response('proxy.gocoder.io: ' + err.message + '\n', { status: err.status, headers })
}

// preflight answers the question a browser asks before it sends a request with special headers.
function preflight(request) {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Methods': METHODS.join(', '),
      'Access-Control-Allow-Headers': request.headers.get('Access-Control-Request-Headers') || '',
      'Access-Control-Max-Age': '86400',
    },
  })
}

async function proxy(request, env) {
  if (!METHODS.includes(request.method)) throw new Refused(405, 'only ' + METHODS.join(', ') + ' requests')
  const { success } = await env.RATE_LIMIT.limit({ key: visitor(request) })
  if (!success) throw new Refused(429, 'too many requests, try again in a minute')

  const own = new URL(request.url)
  let target = checkTarget(request.url.slice(own.origin.length + 1))
  let headers = new Headers()
  for (const [name, value] of request.headers) {
    if (!DROP_REQUEST.test(name)) headers.append(name, value)
  }
  let method = request.method
  let body = request.body

  // Redirects are followed here, not by fetch, so that each address is checked.
  for (let hops = 0; ; hops++) {
    const response = await fetch(target.href, { method, headers, body, redirect: 'manual' })
    const location = response.headers.get('Location')
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) return answer(response, method)
    if (hops === MAX_REDIRECTS) throw new Refused(502, 'too many redirects')
    const next = checkTarget(new URL(location, target).href)
    if (next.origin !== target.origin) {
      // A key is for the site it was sent to, and it can be in a header of any name.
      headers = new Headers([...headers].filter(function ([name]) { return REDIRECT_HEADERS.includes(name) }))
    }
    if (response.status === 303 ? method !== 'HEAD' : response.status < 303 && method === 'POST') {
      method = 'GET'
      body = null
      headers.delete('Content-Type')
    }
    if (body) throw new Refused(502, 'that site redirects a ' + method + ' request: send it to the new address')
    target = next
  }
}

// visitor is what the limit on requests counts by: the IP address. Someone with IPv6 has a whole
// block of addresses, so of those it is the first half.
function visitor(request) {
  const ip = request.headers.get('CF-Connecting-IP') || ''
  if (!ip.includes(':')) return ip
  const [start, end] = ip.split('::')
  const groups = start.split(':').filter(Boolean)
  if (end !== undefined) {
    const last = end.split(':').filter(Boolean)
    while (groups.length + last.length < 8) groups.push('0')
    groups.push(...last)
  }
  return groups.slice(0, 4).join(':')
}

// checkTarget returns the address as a URL if the proxy may fetch it: a public website, over https.
function checkTarget(address) {
  if (!address) throw new Refused(400, 'put the address to fetch after the slash, as in https://proxy.gocoder.io/https://example.com/')
  // Something on the way may have made one slash of the two.
  address = address.replace(/^(https?):\/(?!\/)/i, '$1://')
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(address)) address = 'https://' + address
  let url
  try {
    url = new URL(address)
  } catch (err) {
    throw new Refused(400, 'that is not a web address')
  }
  if (url.protocol !== 'https:') throw new Refused(400, 'only https addresses')
  if (url.username || url.password) throw new Refused(400, 'put the password in an Authorization header, not in the address')
  if (url.port) throw new Refused(403, 'only the standard https port')
  const host = url.hostname.replace(/\.$/, '')
  // No IP addresses (URL writes every form of IPv4 as four numbers) and no names of a private network.
  if (!host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host) || /\.(local|localhost|internal|home\.arpa)$/.test(host)) {
    throw new Refused(403, 'only public websites')
  }
  if (BLOCKED_SITES.some(function (site) { return host === site || host.endsWith('.' + site) })) {
    throw new Refused(403, 'this site is not available through the proxy')
  }
  url.hash = ''
  return url
}

// answer makes the response for the program from the one of the site.
function answer(response, method) {
  const length = response.headers.get('Content-Length')
  if (method !== 'HEAD' && Number(length) > MAX_BYTES) throw new Refused(502, 'that file is too large, the limit is ' + MAX_BYTES / 1024 / 1024 + ' MB')
  const headers = new Headers()
  for (const [name, value] of response.headers) {
    if (!DROP_RESPONSE.test(name)) headers.append(name, value)
  }
  // Should a browser show it as a page after all, then without scripts, forms or guessing its type.
  headers.set('Content-Security-Policy', "sandbox; default-src 'none'")
  headers.set('X-Content-Type-Options', 'nosniff')
  // Only a site that does not say the length needs counting, which costs time.
  const body = response.body && length === null ? response.body.pipeThrough(limitBytes(MAX_BYTES)) : response.body
  return new Response(body, { status: response.status, statusText: response.statusText, headers })
}

// limitBytes cuts a stream off, with an error, after max bytes.
export function limitBytes(max) {
  let bytes = 0
  return new TransformStream({
    transform(chunk, controller) {
      bytes += chunk.byteLength
      if (bytes > max) controller.error(new Error('too large'))
      else controller.enqueue(chunk)
    },
  })
}
