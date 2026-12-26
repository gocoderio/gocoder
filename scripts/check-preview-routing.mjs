// Run with Node from the repository root. Optionally pass a deployed origin to check Pages too.
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const read = path => readFile('web/' + path, 'utf8')
async function check(read, assert) {
  const root = await read('index.html')
  assert(root.includes('url=/app/') && root.includes('href="/app/"'))
  assert((await read('404.html')).includes('Page not found'))
  const missing = await read('preview/404.html')
  assert(missing.includes('This preview is not in this browser'))
  assert(!/refresh|<script|location|href=|src=/i.test(missing))
  const loader = await read('preview/app/index.html')
  assert(loader.includes('gocoder-preview') && !/http-equiv=.refresh/i.test(loader))
  const events = {}, origin = 'https://example.invalid', cache = new Map(), calls = []
  const worker = { addEventListener(name, fn) { events[name] = fn }, skipWaiting() {}, clients: { claim() {} } }
  const fetchFile = async path => {
    calls.push(path)
    return path === '/preview/app/' ? new Response(loader) : new Response(missing, { status: 404 })
  }
  new Function('self', 'location', 'caches', 'fetch', await read('preview/sw.js'))(worker, { origin }, {
    async open(name) { assert(name === 'gocoder-preview'); return { match: path => cache.get(path) } }
  }, fetchFile)
  events.install()
  let activation
  events.activate({ waitUntil(p) { activation = p } })
  await activation
  function request(path) {
    let result
    events.fetch({ request: { url: origin + path }, respondWith(p) { result = p } })
    return result
  }
  const reviewer = '/preview/app/reviewer.html'
  cache.set(reviewer, new Response(await read('app/reviewer.html')))
  cache.set('/preview/app/index.html', new Response('built editor'))
  assert((await (await request(reviewer + '#dummy')).text()).includes('data-gocoder-reviewer'))
  assert(await (await request('/preview/app/')).text() === 'built editor')
  assert(calls.length === 0)
  cache.clear()
  const absent = await request(reviewer + '#dummy')
  assert(absent.status === 404 && await absent.text() === missing && calls[0] === reviewer)
  assert(await (await request('/preview/app/')).text() === loader)
  for (const path of ['/preview/', '/preview/app/app/', '/preview/not-found']) assert((await request(path)).status === 404)
}
await check(read, assert)
if (process.argv[2]) {
  const get = path => fetch(new URL(path, process.argv[2]), { redirect: 'manual' })
  for (const path of ['/preview/', '/preview/app/app/', '/preview/not-found', '/preview/app/reviewer.html#dummy']) {
    const r = await get(path)
    assert.equal(r.status, 404, path)
    const html = await r.text()
    assert(!/refresh/i.test(html))
    if (path.includes('reviewer')) assert(html.includes('This preview is not in this browser'))
  }
  assert((await (await get('/preview/app/')).text()).includes('gocoder-preview'))
  assert((await (await get('/')).text()).includes('url=/app/'))
}
