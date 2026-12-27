import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Relay, phoneRoute, phoneSocket } from './relay.js'
import { renderPhone, phoneQR } from './phone.js'

function screen() {
  const doc = { createElement(tag) {
    return { tag, ownerDocument: doc, style: {}, children: [], setAttribute() {},
      appendChild(el) { this.children.push(el) }, replaceChildren() { this.children = [] },
      addEventListener(type, fn) { this[type] = fn },
      contains(el) { return el === this || this.children.some(child => child.contains(el)) },
      buttons() { return tag === 'button' ? [this] : this.children.flatMap(child => child.buttons()) }
    }
  } }
  return doc.createElement('main')
}

const sample = () => ({ nonce: 'fixture', expires: Date.now() + 60000, view: {
  panel: { tag: 'div', children: [
    { tag: 'button', action: 'approve_commit', label: 'Laptop commit' },
    { tag: 'button', action: 'send_back', label: 'Laptop feedback' },
    { tag: 'button', action: 'approve_plan', label: 'Laptop plan' },
    { tag: 'button', action: 'deploy', label: 'Forbidden' }] },
  state: 'review', goal: 'Example', diff: '+text', verdict: { note: 'Checked' },
  actions: ['approve_commit', 'send_back', 'deploy'] } })

test('phone hides unsafe choices and removes stale controls', () => {
  const root = screen()
  for (const change of [{ verdict: null }, { diff: '' }, { tests: { failed: 1 } },
    { goTest: { failed: 1 } }, { check: { ok: false } }]) {
    const snapshot = sample()
    Object.assign(snapshot.view, change)
    const clear = renderPhone(root, snapshot)
    assert.deepEqual(root.buttons().map(b => b.textContent), ['Laptop feedback'])
    clear()
    assert.equal(root.buttons().length, 0)
  }
  renderPhone(root, { ...sample(), expires: 0 })
  assert.equal(root.buttons().length, 0)
  renderPhone(root, null)
  assert.equal(root.buttons().length, 0)
})

test('phone ignores scripted clicks and buttons from a replaced view', async () => {
  const root = screen()
  const calls = []
  const clear = renderPhone(root, sample(), (...args) => calls.push(args))
  const [button] = root.buttons()
  await button.click({ isTrusted: false })
  clear()
  renderPhone(root, null)
  await button.click({ isTrusted: true })
  assert.equal(calls.length, 0)
})

test('phone sends only the displayed decision once, even on a slow connection', async () => {
  const root = screen()
  const calls = []
  const snapshot = sample()
  renderPhone(root, snapshot, async (...args) => { calls.push(args); return true })
  const [button] = root.buttons()
  const pending = button.click({ isTrusted: true })
  assert.equal(root.buttons().length, 0)
  await button.click({ isTrusted: true })
  await pending
  assert.deepEqual(calls, [['fixture', 'approve_commit']])
})

test('only a waiting plan offers approval and an interrupted reply cannot be retried', async () => {
  const root = screen()
  const snapshot = sample()
  Object.assign(snapshot.view, { state: 'working', plan: { files: [], state: 'approved' },
    actions: ['approve_plan', 'approve_commit', 'deploy'] })
  const clear = renderPhone(root, snapshot)
  assert.equal(root.buttons().length, 0)
  clear()
  snapshot.view.plan.state = 'waiting'
  renderPhone(root, snapshot, async () => { throw Error('offline') })
  assert.deepEqual(root.buttons().map(b => b.textContent), ['Laptop plan'])
  await root.buttons()[0].click({ isTrusted: true })
  assert.equal(root.buttons().length, 0)
})

test('pairing refuses other accounts, expired rooms, used rooms and incorrect tickets', () => {
  const state = { account: '12', joinBy: Date.now() + 60000 }
  const ctx = { getWebSockets: () => [{ deserializeAttachment: () => state }] }
  const url = 'https://commit.gocoder.io/phone-link/' + 'a'.repeat(32) + '/phone'
  const join = account => phoneSocket(ctx, new Request(url, { method: 'POST', headers: { account } }))
  assert.equal(join('13').status, 403)
  assert.equal(join('12').status, 204)
  assert.equal(phoneSocket(ctx, new Request(url, { headers: { ticket: 'wrong' } })).status, 403)
  state.paired = true
  assert.equal(join('12').status, 403)
  state.paired = false
  state.joinBy = 0
  assert.equal(join('12').status, 403)
})

test('phone endpoints reject foreign origins and caller-selected laptop addresses', async () => {
  const url = new URL('https://commit.gocoder.io/phone-link/' + 'a'.repeat(32) + '/laptop')
  for (const origin of [url.origin, 'https://example.org']) {
    const request = new Request(url, { method: 'POST', headers: { Origin: origin } })
    assert.equal((await phoneRoute(request, {}, url)).status, 403)
  }
})

test('QR layout reserves the alignment pattern and quiet-zone boundary', () => {
  const grid = phoneQR('https://commit.gocoder.io/phone#' + 'a'.repeat(32))
  assert.equal(grid.length, 33)
  assert.equal(grid.flat().length, 1089)
  assert.deepEqual(grid[26].slice(24,29), [true,false,true,false,true])
})

// Use two in-memory endpoints. No real credential, network request or repository write.
test('a matched pair forwards decisions once and disconnects together', () => {
  const sockets = new Map()
  const ctx = { getWebSockets: side => sockets.has(side) ? [sockets.get(side)] : [] }
  const endpoint = (side, account) => {
    const messages = []
    const state = { side, account, from: Date.now(), count: 0, until: Date.now() + 30000 }
    const socket = { messages, deserializeAttachment: () => state, serializeAttachment() {},
      send: message => messages.push(message), close() { this.closed = true } }
    sockets.set(side, socket)
    return socket
  }
  const laptop = endpoint('laptop', '1'), phone = endpoint('phone', '1')
  const relay = Object.create(Relay.prototype)
  relay.ctx = ctx
  relay.webSocketMessage(laptop, 'round')
  relay.webSocketMessage(phone, 'answer')
  assert.deepEqual(phone.messages, ['round'])
  assert.deepEqual(laptop.messages, ['answer'])
  relay.webSocketClose(phone, 1000)
  assert.equal(laptop.closed, true)
  const other = endpoint('phone', '2')
  relay.webSocketMessage(other, 'answer')
  assert.equal(other.closed, true)
  assert.deepEqual(laptop.messages, ['answer'])
})
