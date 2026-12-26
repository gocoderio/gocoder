// The way to a reviewer in the browser of another app (Doug 2026-12-25: GoCoder in the panel of Claude, the reviewer in that
// of ChatGPT, and nothing to install). A BroadcastChannel ends at the browser, so each side carries the messages of its own
// channel to the other through commit.gocoder.io (commit/relay.js). They are the signed messages of js/reviewer.js
// and js/reviewclient.js, which know nothing of this, and here they are also encrypted. What is lost is asked again, and
// what comes twice counts once: see js/reviewproto.js.
// rules: start
const RELAY = 'wss://commit.gocoder.io/relay/'
// A code that starts so is for a reviewer in another app: only then does a page connect to the relay.
const APP_CODE = 'app-'
const appCode = function (code) { return /^app-[0-9a-f]{32}$/.test(code) }

// reviewLink connects the channel name of this browser with that of the other side. side is editor or reviewer. onState hears
// connecting, on, or replaced: another page took this side, and this one stays away. It gives { close }.
function reviewLink(code, name, side, onState) {
  const takes = side === 'editor' ? 'gocoder' : 'reviewer' // who the messages are for that come from the other side
  const gives = side === 'editor' ? 'reviewer' : 'gocoder'
  const channel = new BroadcastChannel(name)
  const text = new TextEncoder()
  let socket = null
  let over = false
  let tries = 0
  let timer = null
  let beat = null
  let heard = 0
  const tell = function (words) { if (onState && !over) onState(words) }

  let early = [] // what was said before the connection was there: sent once it is

  const secrets = (async function () {
    const from = await crypto.subtle.importKey('raw', text.encode(code), 'HKDF', false, ['deriveBits', 'deriveKey'])
    const how = function (what) { return { name: 'HKDF', hash: 'SHA-256', salt: text.encode('gocoder relay 1'), info: text.encode(what) } }
    const room = new Uint8Array(await crypto.subtle.deriveBits(how('room'), from, 256))
    return {
      room: Array.from(room, function (b) { return b.toString(16).padStart(2, '0') }).join(''),
      key: await crypto.subtle.deriveKey(how('key'), from, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
    }
  })()
  const seal = async function (message) {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    // Who it is for is part of the seal, so that a message cannot be sent back to where it came from.
    const box = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: text.encode(gives) }, (await secrets).key, text.encode(JSON.stringify(message))))
    let raw = ''
    for (const part of [iv, box]) for (let i = 0; i < part.length; i += 8192) raw += String.fromCharCode.apply(null, part.subarray(i, i + 8192))
    return btoa(raw)
  }
  const open = async function (sealed) {
    const raw = Uint8Array.from(atob(sealed), function (c) { return c.charCodeAt(0) })
    const words = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: text.encode(takes) }, (await secrets).key, raw.subarray(12))
    return JSON.parse(new TextDecoder().decode(words))
  }

  channel.onmessage = async function (event) {
    const m = event.data
    if (!m || m.to !== gives || typeof m.body !== 'string' || typeof m.mac !== 'string') return
    const sealed = await seal({ to: m.to, body: m.body, mac: m.mac })
    if (over) return
    if (socket && socket.readyState === 1) socket.send(sealed)
    else early = early.concat([sealed]).slice(-20)
  }
  const again = function () {
    if (over) return
    clearTimeout(timer)
    timer = setTimeout(connect, Math.min(30000, 1000 * Math.pow(2, tries++)) * (0.75 + Math.random() / 2))
  }
  async function connect() {
    const room = (await secrets).room
    if (over) return
    tell('connecting')
    const mine = socket = new WebSocket(RELAY + room + '?side=' + side)
    mine.onopen = function () {
      if (over) return mine.close()
      tries = 0
      heard = Date.now()
      tell('on')
      early.splice(0).forEach(function (sealed) { mine.send(sealed) })
      clearInterval(beat)
      beat = setInterval(function () { // a connection that broke may not say so: with no answer it is made again
        if (Date.now() - heard > 70000) return mine.close()
        if (mine.readyState === 1) mine.send('ping')
      }, 25000)
    }
    mine.onmessage = async function (event) {
      heard = Date.now()
      if (event.data === 'pong' || typeof event.data !== 'string') return
      let m
      try { m = await open(event.data) } catch (err) { return } // not from who has the code
      if (!over && m && m.to === takes) channel.postMessage(m)
    }
    mine.onclose = function (event) {
      if (mine !== socket) return
      clearInterval(beat)
      if (event.code !== 4000) {
        tell('connecting')
        return again()
      }
      tell('replaced')
      stop()
    }
  }
  function stop() {
    over = true
    clearTimeout(timer)
    clearInterval(beat)
    channel.close()
    if (socket) socket.close()
  }
  connect()
  return { close: stop }
}
// rules: end
