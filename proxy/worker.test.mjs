// Run with: node --test proxy/worker.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, test } from 'node:test'
import worker, { limitBytes } from './worker.js'

const PAGE = 'https://gocoder.io'
let sent      // the requests the proxy made
let sites     // address -> what the site answers
let visitors  // what the limit was asked about
let logged    // what was written to the console
const realFetch = globalThis.fetch
const realConsole = globalThis.console

beforeEach(function () {
  sent = []
  sites = {}
  visitors = []
  logged = []
  globalThis.fetch = async function (url, init) {
    sent.push({ url, method: init.method, headers: Object.fromEntries(init.headers), body: init.body ? await new Response(init.body).text() : null, redirect: init.redirect })
    const site = sites[url]
    if (!site) throw new Error('no route to ' + url)
    return site()
  }
  globalThis.console = new Proxy({}, { get: (_, name) => (...args) => logged.push([name, ...args]) })
})
afterEach(function () {
  globalThis.fetch = realFetch
  globalThis.console = realConsole
  assert.deepEqual(logged, [], 'the proxy must never log')
})

function ask(address, init = {}, allowed = true) {
  const env = {
    ALLOWED_ORIGINS: PAGE + ' https://www.gocoder.io',
    RATE_LIMIT: { limit: async ({ key }) => { visitors.push(key); return { success: allowed } } },
  }
  const headers = { Origin: PAGE, 'CF-Connecting-IP': '192.0.2.7', ...init.headers }
  for (const name in headers) if (headers[name] === null) delete headers[name]
  // Node's Request drops headers that a browser may not set, such as Cookie: so not its own class.
  const request = new Request('https://proxy.gocoder.io/', { method: init.method, body: init.body, duplex: 'half' })
  return worker.fetch({ url: 'https://proxy.gocoder.io/' + address, method: request.method, body: request.body, headers: new Headers(headers) }, env)
}

test('fetches a page and lets the program read the answer', async function () {
  sites['https://example.com/a?b=c&d=https://x.org/'] = () => new Response('hello', { headers: { 'X-Total': '3' } })
  const response = await ask('https://example.com/a?b=c&d=https://x.org/')
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'hello')
  assert.equal(response.headers.get('X-Total'), '3')
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), PAGE)
  assert.equal(response.headers.get('Access-Control-Expose-Headers'), '*')
  assert.match(response.headers.get('Vary'), /Origin/)
})

test('accepts an address with one slash or without https', async function () {
  sites['https://example.com/a'] = () => new Response('ok')
  for (const address of ['https:/example.com/a', 'example.com/a']) {
    assert.equal((await ask(address)).status, 200, address)
  }
})

test('refuses other websites, and requests that do not come from a page', async function () {
  for (const Origin of ['https://evil.example', 'https://gocoder.io.evil.example', 'http://gocoder.io', 'null', null]) {
    for (const method of ['GET', 'OPTIONS']) {
      const response = await ask('https://example.com/', { method, headers: { Origin } })
      assert.equal(response.status, 403, `${method} ${Origin}`)
      assert.equal(response.headers.get('Access-Control-Allow-Origin'), null)
    }
  }
  assert.equal(sent.length, 0)
})

test('passes on what the program sets, but no cookies and nothing about the user', async function () {
  sites['https://api.example.com/v1'] = () => new Response('ok')
  await ask('https://api.example.com/v1', {
    method: 'POST',
    body: '{"a":1}',
    headers: {
      Authorization: 'Bearer secret', 'X-Api-Key': 'secret', 'Content-Type': 'application/json', 'User-Agent': 'Go',
      Cookie: 'session=1', Referer: PAGE + '/app/', 'X-Forwarded-For': '192.0.2.7', 'CF-IPCountry': 'US', 'Sec-Fetch-Mode': 'cors',
    },
  })
  assert.equal(sent[0].method, 'POST')
  assert.equal(sent[0].body, '{"a":1}')
  assert.deepEqual(sent[0].headers, {
    authorization: 'Bearer secret', 'content-type': 'application/json', 'user-agent': 'Go', 'x-api-key': 'secret',
  })
})

test('removes cookies, and headers that would act on proxy.gocoder.io, from the answer', async function () {
  sites['https://example.com/'] = () => new Response('<script>1</script>', {
    headers: [['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2; Domain=gocoder.io'], ['Clear-Site-Data', '"*"'],
      ['Strict-Transport-Security', 'max-age=1'], ['Access-Control-Allow-Origin', 'https://other.example'],
      ['Access-Control-Allow-Credentials', 'true'], ['Content-Security-Policy', 'default-src *'], ['Content-Type', 'text/html']],
  })
  const { headers } = await ask('https://example.com/')
  for (const name of ['Set-Cookie', 'Clear-Site-Data', 'Strict-Transport-Security', 'Access-Control-Allow-Credentials']) {
    assert.equal(headers.get(name), null, name)
  }
  assert.equal(headers.get('Access-Control-Allow-Origin'), PAGE)
  assert.equal(headers.get('Content-Security-Policy'), "sandbox; default-src 'none'")
  assert.equal(headers.get('Content-Type'), 'text/html')
})

const REFUSED = {
  '': 400,
  'http://example.com/': 400,
  'ftp://example.com/': 400,
  'https://': 400,
  'https://user:password@example.com/': 400,
  'https://example.com:8443/': 403,
  'https://localhost/': 403,
  'https://router/': 403,
  'https://nas.local/': 403,
  'https://127.0.0.1/': 403,
  'https://2130706433/': 403,
  'https://0x7f.1/': 403,
  'https://[::1]/': 403,
  'https://gocoder.io/': 403,
  'https://proxy.gocoder.io/https://example.com/': 403,
  'https://PROXY.GoCoder.io./': 403,
}

test('only fetches public https websites, and not itself', async function () {
  for (const [address, status] of Object.entries(REFUSED)) {
    const response = await ask(address)
    assert.equal(response.status, status, address)
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), PAGE, 'the program can read why')
  }
  assert.equal(sent.length, 0)
})

test('checks the addresses a site redirects to', async function () {
  for (const address of Object.keys(REFUSED).slice(1)) {
    sites['https://example.com/go'] = () => new Response(null, { status: 302, headers: { Location: address } })
    if (address === 'https://') continue // not an address
    assert.equal((await ask('https://example.com/go')).status, REFUSED[address], address)
  }
  assert.ok(sent.every((request) => request.url === 'https://example.com/go' && request.redirect === 'manual'))
})

test('follows a redirect, without the keys if it goes to another site', async function () {
  sites['https://example.com/1'] = () => new Response(null, { status: 302, headers: { Location: '/2' } })
  sites['https://example.com/2'] = () => new Response(null, { status: 307, headers: { Location: 'https://cdn.example.net/3' } })
  sites['https://cdn.example.net/3'] = () => new Response('file')
  const response = await ask('https://example.com/1', { headers: { Authorization: 'Bearer secret', 'X-Api-Key': 'secret', Range: 'bytes=0-9' } })
  assert.equal(await response.text(), 'file')
  assert.equal(sent[1].headers.authorization, 'Bearer secret')
  assert.deepEqual(sent[2].headers, { range: 'bytes=0-9' })
})

test('a redirected POST becomes a GET, or is refused when it has to stay a POST', async function () {
  sites['https://example.com/form'] = () => new Response(null, { status: 303, headers: { Location: '/done' } })
  sites['https://example.com/done'] = () => new Response('done')
  assert.equal(await (await ask('https://example.com/form', { method: 'POST', body: 'a=1' })).text(), 'done')
  assert.equal(sent[1].method, 'GET')
  assert.equal(sent[1].body, null)
  sites['https://example.com/form'] = () => new Response(null, { status: 307, headers: { Location: '/done' } })
  assert.equal((await ask('https://example.com/form', { method: 'POST', body: 'a=1' })).status, 502)
})

test('stops after a few redirects', async function () {
  sites['https://example.com/loop'] = () => new Response(null, { status: 302, headers: { Location: '/loop' } })
  assert.equal((await ask('https://example.com/loop')).status, 502)
  assert.equal(sent.length, 6)
})

test('limits the requests of each visitor', async function () {
  sites['https://example.com/'] = () => new Response('ok')
  const response = await ask('https://example.com/', {}, false)
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('Retry-After'), '60')
  assert.equal(sent.length, 0)
  visitors = []
  for (const ip of ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::9', '2001:db8::1', '192.0.2.7']) {
    await ask('https://example.com/', { headers: { 'CF-Connecting-IP': ip } })
  }
  assert.deepEqual(visitors, ['2001:db8:1:2', '2001:db8:1:2', '2001:db8:0:0', '192.0.2.7'])
})

test('passes on PUT, PATCH and DELETE, and no other methods', async function () {
  sites['https://example.com/'] = () => new Response('ok')
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    assert.equal((await ask('https://example.com/', { method, body: 'a=1' })).status, 200, method)
    assert.deepEqual([sent.at(-1).method, sent.at(-1).body], [method, 'a=1'])
  }
  sent.length = 0
  assert.equal((await ask('https://example.com/', { method: 'PROPFIND' })).status, 405)
  assert.equal(sent.length, 0)
  const asked = await ask('https://example.com/', { method: 'OPTIONS' })
  assert.match(asked.headers.get('Access-Control-Allow-Methods'), /PUT, PATCH, DELETE/)
})

test('a redirected PUT is not sent on with its body', async function () {
  sites['https://example.com/old'] = () => new Response(null, { status: 302, headers: { Location: '/new' } })
  assert.equal((await ask('https://example.com/old', { method: 'PUT', body: 'a=1' })).status, 502)
  assert.equal(sent.length, 1)
})

test('answers the question a browser asks first', async function () {
  const response = await ask('https://example.com/', { method: 'OPTIONS', headers: { 'Access-Control-Request-Headers': 'authorization,x-api-key' } })
  assert.equal(response.status, 204)
  assert.equal(response.headers.get('Access-Control-Allow-Headers'), 'authorization,x-api-key')
  assert.equal(sent.length, 0)
})

test('refuses a file that is too large, but tells its size', async function () {
  const size = String(101 * 1024 * 1024)
  sites['https://example.com/big'] = () => new Response('x', { headers: { 'Content-Length': size } })
  assert.equal((await ask('https://example.com/big')).status, 502)
  const head = await ask('https://example.com/big', { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('Content-Length'), size)
  // A site that does not say the size.
  const stream = (n) => new Blob([new Uint8Array(n)]).stream().pipeThrough(limitBytes(1000))
  assert.equal((await new Response(stream(1000)).arrayBuffer()).byteLength, 1000)
  await assert.rejects(new Response(stream(1001)).arrayBuffer())
})

test('never logs, or says in an error, what was asked for', async function () {
  const response = await ask('https://down.example.com/?key=secret', { headers: { Authorization: 'Bearer secret' } })
  assert.equal(response.status, 502)
  assert.doesNotMatch(await response.text(), /secret|down/)
  // afterEach checks that nothing was written to the console, in any test.
  assert.doesNotMatch(readFileSync(new URL('worker.js', import.meta.url), 'utf8').replace(/^ *\/\/.*$/gm, ''), /console/)
  const config = JSON.parse(readFileSync(new URL('wrangler.jsonc', import.meta.url), 'utf8').replace(/^ *\/\/.*$/gm, ''))
  assert.equal(config.observability.enabled, false)
  assert.equal(config.observability.logs.enabled, false)
  assert.equal(config.observability.logs.invocation_logs, false)
  assert.equal(config.observability.traces.enabled, false)
  assert.equal(config.logpush, false)
  assert.equal(config.tail_consumers, undefined)
})
