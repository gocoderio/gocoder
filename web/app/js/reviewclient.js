// The side of the second chat (js/reviewer.js), which runs in a tab of its own with none of GoCoder in it. The text that
// the person pastes gets it from here, so that a new version of GoCoder needs no new text (Doug 2026-12-25). It changes
// nothing: it asks, and the tab with the round answers. A question that gets no answer is asked again with the
// same id, and GoCoder then gives the same answer and does nothing twice (js/reviewproto.js).
// rules: start
function reviewClient(code, name) {
  const channel = new BroadcastChannel(name)
  const bytes = function (text) { return new TextEncoder().encode(text) }
  const key = crypto.subtle.importKey('raw', bytes(code), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sign = async function (text) { return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', await key, bytes(text))), function (b) { return b.toString(16).padStart(2, '0') }).join('') }
  const session = sessionStorage.reviewSession = sessionStorage.reviewSession || crypto.randomUUID()
  const waiting = new Map()
  const AGAIN = 6000 // milliseconds after which a question is asked again
  let version = ''
  let round = null // { id, shownAt } of the review that the last status gave
  channel.onmessage = async function (event) {
    const m = event.data
    if (!m || m.to !== 'reviewer' || await sign('reviewer ' + m.body) !== m.mac) return
    const body = JSON.parse(m.body)
    if (waiting.has(body.id)) waiting.get(body.id)(body.result)
  }
  const ask = async function (op, args, ms) {
    const id = crypto.randomUUID()
    const about = round && op !== 'status' && op !== 'next' && op !== 'say' ? { round: round.id, shownAt: round.shownAt } : {}
    const body = JSON.stringify({ id: id, at: Date.now(), session: session, op: op, args: Object.assign({}, args, about) })
    const message = { to: 'gocoder', body: body, mac: await sign('gocoder ' + body) }
    let timer
    const answer = new Promise(function (resolve) {
      waiting.set(id, resolve)
      setTimeout(function () { resolve({ ok: false, error: { kind: 'no_answer', message: 'GoCoder did not answer. It loads again after a commit: try again in 20 seconds. If it stays so, the person may have turned the review off, or closed GoCoder.' } }) }, ms || 25000)
      timer = setInterval(function () { channel.postMessage(message) }, AGAIN)
    })
    channel.postMessage(message)
    const result = await answer
    clearInterval(timer)
    waiting.delete(id)
    if (op === 'status' && result.ok) {
      const now = result.round ? { id: result.round.id, shownAt: result.round.shownAt } : null
      if (!round || !now || round.id !== now.id || round.shownAt !== now.shownAt) version = '' // another review: nothing of it is read
      round = now
    }
    if (result.version) version = result.version
    return result
  }
  window.review = {
    status: function () { return ask('status') },
    // At most 3 seconds: chats that share a browser take turns, and a longer wait keeps the other chat from its work.
    wait: async function (ms) {
      const end = Date.now() + Math.min(ms || 3000, 3000)
      for (;;) {
        const s = await ask('status')
        if (s.ready || Date.now() > end) return s
        await new Promise(function (resolve) { setTimeout(resolve, 2000) })
      }
    },
    diff: function (file, from) { return ask('diff', { file: file, from: from }) },
    read: function (file, options) { return ask('read', { file: file, options: options }) },
    grep: function (pattern, options) { return ask('grep', { pattern: pattern, options: options }) },
    touched: function () { return ask('touched') },
    uses: function (name, options) { return ask('uses', { name: name, options: options }) },
    test: function (pick) { return ask('test', pick) },
    next: function (minutes) { return ask('next', { minutes: minutes }) },
    // say posts words for the person in GoCoder. With { needsMe: true } they also get a notice.
    say: function (text, options) { return ask('say', { text: text, needed: !!(options && options.needsMe), about: round ? round.id : '' }) },
    approve: function (note) { return ask('answer', { answer: 'approve', note: note, version: version }) },
    sendBack: function (note) { return ask('answer', { answer: 'send_back', note: note, version: version }) },
  }
  return 'ready: await review.status()'
}
// rules: end
