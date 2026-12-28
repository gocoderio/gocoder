// Tests of web/app/js/reviewlink.js, the way to a reviewer in another app. The relay of a test is in this page: it
// passes what one side sends to the other, as commit/relay.js does, and keeps it to look at.
function testRelay(t) {
  const relay = { sockets: [], sent: [], refuse: false }
  t.stub(window, 'WebSocket', function (url) {
    const m = /^wss:\/\/commit\.gocoder\.io\/relay\/([0-9a-f]{64})\?side=(editor|reviewer)$/.exec(url)
    if (!m) throw new Error('not an address of the relay: ' + url)
    const socket = { room: m[1], side: m[2], readyState: 0 }
    socket.close = function (code) { if (socket.readyState === 3) return; socket.readyState = 3; setTimeout(function () { if (socket.onclose) socket.onclose({ code: code || 1000 }) }) }
    socket.send = function (words) {
      if (words === 'ping') return
      relay.sent.push(words)
      relay.sockets.filter(function (s) { return s.readyState === 1 && s.room === socket.room && s.side !== socket.side }).forEach(function (s) { setTimeout(function () { s.onmessage({ data: words }) }) })
    }
    relay.sockets.push(socket)
    setTimeout(function () { if (relay.refuse) return socket.close(1006); if (socket.readyState === 0) { socket.readyState = 1; socket.onopen() } })
    return socket
  })
  return relay
}
const linkCode = function (digit) { return 'app-' + digit.repeat(32) }
// linkSide is one browser: a channel of its own, and what comes on it.
function linkSide(t, code, side) {
  const name = 'jstest-link-' + side + Math.random()
  const channel = new BroadcastChannel(name)
  const one = { got: [], states: [], say: function (to, body) { channel.postMessage({ to: to, body: body, mac: 'mac' }) } }
  channel.onmessage = function (event) { one.got.push(event.data.to + ' ' + event.data.body) }
  one.link = reviewLink(code, name, side, function (now) { one.states.push(now) })
  t.after(function () { one.link.close(); channel.close() })
  return one
}

test('two browsers with one code talk through the relay, which cannot read it', async function (t) {
  const relay = testRelay(t)
  const editor = linkSide(t, linkCode('a'), 'editor')
  const reviewer = linkSide(t, linkCode('a'), 'reviewer')
  reviewer.say('gocoder', 'a question of the reviewer') // before the connection is there
  await t.until(function () { return editor.got.length }, 2000)
  editor.say('reviewer', 'an answer')
  editor.say('gocoder', 'between two tabs of the editor')
  await t.until(function () { return reviewer.got.length }, 2000)
  await t.wait(30)
  t.deepEqual([editor.got, reviewer.got], [['gocoder a question of the reviewer'], ['reviewer an answer']], 'each side hears what is for it, once')
  t.equal(relay.sent.length, 2, 'what is for its own browser stays there')
  const seen = relay.sent.map(function (s) { return atob(s) }).join() + relay.sockets[0].room
  t.ok(!/question|answer|app-|aaaa/.test(seen), 'neither the words nor the code')
})

test('another code, a changed message and one that is sent back do nothing', async function (t) {
  const relay = testRelay(t)
  const editor = linkSide(t, linkCode('a'), 'editor')
  linkSide(t, linkCode('b'), 'reviewer').say('gocoder', 'of another code')
  const reviewer = linkSide(t, linkCode('a'), 'reviewer')
  await t.until(function () { return relay.sockets.length === 3 && relay.sent.length === 1 }, 2000)
  t.ok(relay.sockets[1].room !== relay.sockets[0].room || relay.sockets[2].room !== relay.sockets[0].room, 'another code is another address')
  editor.say('reviewer', 'hello')
  await t.until(function () { return reviewer.got.length === 1 }, 2000)
  const sealed = relay.sent[relay.sent.length - 1]
  const mine = relay.sockets.find(function (s) { return s.side === 'editor' })
  mine.onmessage({ data: sealed }) // the relay sends the editor its own words
  mine.onmessage({ data: sealed.slice(0, 30) + (sealed[30] === 'A' ? 'B' : 'A') + sealed.slice(31) })
  mine.onmessage({ data: 'not a message' })
  await t.wait(60)
  t.deepEqual(editor.got, [])
})

test('a lost connection is made again, and one that another page took is not', async function (t) {
  const relay = testRelay(t)
  const schedule = window.setTimeout
  let retries = 0
  t.stub(window, 'setTimeout', (fn, ms, ...args) => {
    if (fn.name === 'connect') { retries++; ms = 0 }
    return schedule.call(window, fn, ms, ...args)
  })
  const editor = linkSide(t, linkCode('c'), 'editor')
  await t.until(function () { return editor.states.includes('on') }, 2000)
  relay.sockets[0].close(1006)
  await t.until(function () { return relay.sockets.length === 2 && editor.states.filter(function (s) { return s === 'on' }).length === 2 }, 4000)
  relay.sockets[1].close(4000)
  await t.until(function () { return editor.states.includes('replaced') }, 2000)
  t.equal(retries, 1, 'replacement must not schedule another reconnect')
  t.equal(relay.sockets.length, 2, 'two pages do not take it from each other again and again')
})

test('only the code of a reviewer in another app leaves this browser, and turning off ends it', async function (t) {
  const relay = testRelay(t)
  t.after(function () { reviewer.turnOff() })
  reviewer.turnOn('jstest-link-' + Math.random())
  await t.wait(50)
  t.deepEqual([relay.sockets.length, reviewer.info().app], [0, false], 'a reviewer in this browser needs no relay')
  reviewer.turnOff()
  const body = document.createElement('div')
  const button = function () { body.textContent = ''; reviewer.panel(body, function () {}); return body.querySelector('button') }
  t.equal(button().textContent, 'Enable cross-app review')
  t.equal(body.querySelectorAll('button')[1].textContent, 'Use this browser only')
  button().click()
  t.equal(reviewer.info().on, false, 'a click of a script does not turn it on')
  press(button())
  await t.until(function () { return relay.sockets.length === 1 && relay.sockets[0].readyState === 1 }, 2000)
  t.equal(reviewer.info().app, true)
  button()
  t.match(body.textContent, /separate Claude or ChatGPT chat/)
  t.match(reviewer.text(), /\nhttps?:\/\/[^/]+\/app\/reviewer\.html#app-[0-9a-f]{32}\n/, 'the deployed page, as another app has no trial version')
  t.ok(!/app-[0-9a-f]{32}/.test(body.textContent + JSON.stringify((await gocoder.rounds.status()).reviewer)), 'the code is not shown, and agents do not get it')
  reviewer.turnOff()
  t.equal(relay.sockets[0].readyState, 3)
  t.deepEqual(['app-' + 'a'.repeat(32), 'a'.repeat(32), 'app-x', ''].map(appCode), [true, false, false, false])
})

test('a reviewer in another app reads a round and sends it back', async function (t) {
  testRelay(t)
  const o = await openRound(t, 'a.js')
  reviewer.turnOn('jstest-editor-' + Math.random(), true) // the editor's browser
  const name = 'jstest-far-' + Math.random() // and the other one
  let code = ''
  t.stub(navigator.clipboard, 'writeText', async function (text) { code = text })
  const body = document.createElement('div')
  reviewer.panel(body, function () {})
  press(Array.from(body.querySelectorAll('button')).find(function (b) { return b.textContent === 'Copy reviewer instructions' }))
  await t.until(function () { return code }, 2000)
  code = /#(app-[0-9a-f]{32})\n/.exec(code)[1]
  const far = reviewLink(code, name, 'reviewer')
  t.after(function () { far.close() })
  reviewer.client(code, name)
  const status = await window.review.wait({ timeout: 5000 })
  t.ok(status.ready, JSON.stringify(status))
  t.match((await window.review.diff()).diff, /\+b/)
  t.ok((await window.review.sendBack('The b should be a c.')).ok)
  t.equal((await gocoder.rounds.answer({ wait: 10 })).feedback, 'The b should be a c.')
  t.equal(o.commits.length, 0)
})
