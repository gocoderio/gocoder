// network.js notes the requests that a program of a script makes, for network in the result of
// gocoder.run. They are kept in this page only, until the next program of a script starts.
//
// Go fetches with the page's fetch, looked up at each request, so this one gets them all.
// localNetwork keeps programs from reaching the person's own computer and local network: localhost,
// 127.x, 10.x, 192.168.x and the like. Code from anywhere runs here, from an agent or a shared link,
// and could reach a router or a server that trusts its own network. The person allows an address,
// such as localhost:11434 for a model that Ollama serves, in a card that shows when a program is
// stopped, or in Options. A script or an agent can only ask: gocoder.network.ask.
const localNetwork = (function () {
  const KEY = 'gocoder.localNetwork' // the addresses that are always allowed, as JSON
  const PRESETS = [
    { name: 'Ollama', address: 'localhost:11434' },
    { name: 'LM Studio', address: 'localhost:1234' },
    { name: 'a server you are writing', address: 'localhost:8080' },
  ]
  const session = new Set() // allowed while this page is open
  let runDir = '' // the folder of the program that runs, or ran last
  let card = null
  const asks = [] // what gocoder.network.ask waits for: { address, reason, answers }. The card shows the first.
  const shown = new Set() // addresses that the card has been shown for, in this run

  function saved() {
    try { return JSON.parse(localStorage.getItem(KEY)) || [] } catch (err) { return [] }
  }
  function save(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)) } catch (err) {}
    showList()
  }

  // addressOf is host:port of url when its host is this computer or a local network, or ''. The
  // names of this computer are all localhost.
  function addressOf(url) {
    let u
    try { u = new URL(url) } catch (err) { return '' }
    let host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.+$/, '')
    const v4 = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host) // IPv4, written as IPv6
    if (v4) host = [v4[1], v4[2]].map(function (part) { const n = parseInt(part, 16); return (n >> 8) + '.' + (n & 255) }).join('.')
    const local = host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '::1' || host === '::' || host === '0.0.0.0' ||
      /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe80:/.test(host)
    if (!local) return ''
    if (host === '::1' || host === '::' || host === '0.0.0.0' || /^127\./.test(host) || host.endsWith('.localhost')) host = 'localhost'
    const port = u.port || (u.protocol === 'https:' ? '443' : '80')
    return (host.includes(':') ? '[' + host + ']' : host) + ':' + port
  }

  // normal gives an address that a person typed as host:port, or '' when it is not a local one.
  function normal(text) {
    text = String(text || '').trim()
    if (!/^[a-z]+:\/\//i.test(text)) text = 'http://' + text
    return addressOf(text)
  }

  // targetOf is addressOf for what a request to url reaches in the end. GoCoder's own site and the
  // proxy that the person has chosen can be on this computer (local/main.go), and programs may use them.
  // What such a proxy is asked to fetch is checked instead. A proxy on the internet cannot reach the
  // person's network.
  function targetOf(url) {
    let u
    try { u = new URL(url) } catch (err) { return '' }
    for (const proxy of [PROXY, window.GOCODER_PROXY]) {
      if (!proxy) continue
      const start = new URL(proxy, location.href).href
      if (!u.href.startsWith(start)) continue
      if (addressOf(start) === '') return ''
      let wanted = u.href.slice(start.length)
      if (/^https?%3a/i.test(wanted)) try { wanted = decodeURIComponent(wanted) } catch (err) {}
      return addressOf(/^https?:/i.test(wanted) ? wanted : 'https://' + wanted)
    }
    return u.origin === location.origin ? '' : addressOf(url)
  }

  const fromLink = function () { return /^\/?home\/src\/shared(\/|$)/.test(runDir) }
  const presetName = function (address) {
    const preset = PRESETS.find(function (p) { return p.address === address })
    return preset ? preset.name : ''
  }
  const allowed = function (address) { return session.has(address) || saved().includes(address) }

  // refused is the error for a request to url, or null when it may go.
  function refused(url) {
    const address = targetOf(url)
    if (address === '' || allowed(address) && !fromLink()) return null
    setTimeout(function () { showCard(address, '') }, 0)
    return new TypeError(fromLink()
      ? 'GoCoder did not let a program from a shared link reach ' + address + ', on your computer or local network. Save it as your own project to allow that.'
      : 'GoCoder did not let the program reach ' + address + ', on your computer or local network. Allow it in the card in the page, or in Options, then run the program again.')
  }

  const style = function () {
    if (document.querySelector('#localNetworkStyle')) return
    const css = document.createElement('style')
    css.id = 'localNetworkStyle'
    css.textContent = [
      '#localNetworkCard { position: fixed; left: 12px; bottom: 64px; z-index: 80; width: min(420px, 90vw); padding: 12px 14px;',
      '  background: #fff; border: 1px solid #c9d7f0; border-left: 4px solid #1a73e8; border-radius: 6px; box-shadow: 0 4px 16px rgba(0,0,0,.18);',
      '  font: 13px/1.45 system-ui, sans-serif; color: #222 }',
      '#localNetworkCard b { display: block; margin-bottom: 4px; font-size: 14px }',
      '#localNetworkCard p { margin: 0 0 8px }',
      '#localNetworkCard .lnButtons { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px }',
      '#localNetworkCard button, #localNetworkOptions button { font: inherit; padding: 3px 10px; border-radius: 4px; border: 1px solid #aaa; background: #f8f8f8; cursor: pointer }',
      '#localNetworkCard button.lnMain { background: #1a73e8; border-color: #1a73e8; color: #fff }',
      '#localNetworkCard code, #localNetworkOptions code { font: 12px ui-monospace, Menlo, monospace; background: #f1f3f4; padding: 0 3px; border-radius: 3px }',
      '#localNetworkOptions { margin-top: 10px; padding-top: 8px; border-top: 1px solid #ddd; font: 13px/1.45 system-ui, sans-serif }',
      '#localNetworkOptions ul { list-style: none; margin: 4px 0; padding: 0 }',
      '#localNetworkOptions li { display: flex; gap: 8px; align-items: center; margin: 2px 0 }',
      '#localNetworkOptions .lnAdd { display: flex; gap: 6px; margin-top: 4px }',
      '#localNetworkOptions input { font: inherit; width: 12em; padding: 2px 4px }',
    ].join('\n')
    document.head.appendChild(css)
  }

  // showCard shows, in the page, that address was not reached, with buttons to allow it. With a
  // reason, a script or an agent asks: answer is called with how the person answered.
  function showCard(address, reason, answer) {
    if (!answer && (shown.has(address) || card)) return // once in a run is enough, and one card at a time
    shown.add(address)
    style()
    if (card) card.remove()
    card = document.createElement('div')
    card.id = 'localNetworkCard'
    card.setAttribute('role', 'alertdialog')
    card.setAttribute('aria-label', 'A program wants to reach ' + address)
    const name = presetName(address)
    const what = '<code></code>' + (name ? ' (' + name + ')' : '')
    if (fromLink() && !answer) {
      card.innerHTML = '<b>Your computer stays out of reach</b><p>A program from a shared link tried to reach ' + what +
        ', on your computer or local network. Programs from links never can. Save it as your own project first, if you trust it.</p>' +
        '<div class="lnButtons"><button type="button" class="lnMain" data-answer="no">OK</button></div>'
    } else {
      card.innerHTML = '<b>' + (answer ? 'Allow a program to reach your computer?' : 'GoCoder stopped a request to your computer') + '</b>' +
        '<p>' + (answer ? 'A script or an agent asks to reach ' : 'A program tried to reach ') + what +
        ', on your computer or local network. Allow it if you run that server yourself, for example a local AI model, and trust the program.</p>' +
        (reason ? '<p class="lnReason"></p>' : '') +
        '<div class="lnButtons"><button type="button" class="lnMain" data-answer="session">Allow while this page is open</button>' +
        '<button type="button" data-answer="always">Always allow</button><button type="button" data-answer="no">Not now</button></div>'
    }
    card.querySelector('code').textContent = address
    if (reason) card.querySelector('.lnReason').textContent = 'Why: ' + reason
    card.addEventListener('click', function (event) {
      const how = event.target.dataset && event.target.dataset.answer
      if (!how || how === 'close') return
      if (how === 'session') session.add(address)
      if (how === 'always') save(saved().concat([address]).filter(function (a, i, all) { return all.indexOf(a) === i }))
      if (answer && answer(how)) return // the card shows the next question
      if (how === 'no') {
        card.remove()
        card = null
        return
      }
      card.innerHTML = '<b>Allowed: <code></code></b><p>' + (answer ? 'The script can go on.' : 'Run the program again.') +
        (how === 'always' ? ' Options, Local network, takes it back.' : '') + '</p><div class="lnButtons"><button type="button" data-answer="close">OK</button></div>'
      card.querySelector('code').textContent = address
      card.querySelector('button').onclick = function () { card.remove(); card = null }
    })
    document.body.appendChild(card)
    card.querySelector('button').focus()
  }

  // showAsk shows the card for the first of asks. When the person answers, the next one gets its turn.
  function showAsk() {
    const ask = asks[0]
    showCard(ask.address, ask.reason, function (how) {
      asks.shift()
      ask.answers.forEach(function (answer) { answer(how) })
      if (asks.length > 0) showAsk()
      return asks.length > 0
    })
  }

  // showList puts the allowed addresses in the Options panel, with presets to add.
  function showList() {
    const panel = document.querySelector('#optionsPanel')
    if (!panel) return
    style()
    let box = document.querySelector('#localNetworkOptions')
    if (!box) {
      box = document.createElement('div')
      box.id = 'localNetworkOptions'
      panel.appendChild(box)
    }
    const list = saved()
    box.innerHTML = '<b>Local network</b><div>Programs cannot reach this computer or your local network, except these addresses:</div><ul></ul>' +
      '<div class="lnAdd"><input type="text" placeholder="localhost:11434" aria-label="address to allow, host:port"><button type="button">Allow</button></div>' +
      '<div class="lnPresets"></div><div class="lnMessage" role="status"></div>'
    const ul = box.querySelector('ul')
    if (list.length === 0) ul.innerHTML = '<li><i>none</i></li>'
    list.forEach(function (address) {
      const li = document.createElement('li')
      li.innerHTML = '<code></code><button type="button">Remove</button>'
      li.querySelector('code').textContent = address + (presetName(address) ? ' (' + presetName(address) + ')' : '')
      li.querySelector('button').onclick = function () { session.delete(address); save(saved().filter(function (a) { return a !== address })) }
      ul.appendChild(li)
    })
    const presets = box.querySelector('.lnPresets')
    PRESETS.filter(function (p) { return !list.includes(p.address) }).forEach(function (p) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = '+ ' + p.name + ' (' + p.address + ')'
      button.onclick = function () { save(saved().concat([p.address])) }
      presets.appendChild(button)
      presets.appendChild(document.createTextNode(' '))
    })
    const input = box.querySelector('input')
    const add = function () {
      const address = normal(input.value)
      if (address === '') {
        box.querySelector('.lnMessage').textContent = 'That is not an address on this computer or a local network. Write it as host:port, such as localhost:11434.'
        return
      }
      save(saved().concat([address]).filter(function (a, i, all) { return all.indexOf(a) === i }))
    }
    box.querySelector('.lnAdd button').onclick = add
    input.addEventListener('keydown', function (event) { if (event.key === 'Enter') add() })
  }
  document.addEventListener('DOMContentLoaded', showList)

  return {
    refused: refused,
    addressOf: addressOf,
    targetOf: targetOf,
    // running notes the folder of the program that starts.
    running: function (dir) {
      runDir = String(dir || '')
      shown.clear()
    },
    // api is gocoder.network: allowed tells what may be reached, and ask shows the person the card,
    // and resolves when they have answered.
    api: function () {
      return {
        allowed: async function () {
          return { ok: true, error: null, always: saved(), whileOpen: Array.from(session), presets: PRESETS }
        },
        ask: function (address, reason) {
          const wanted = normal(address)
          if (wanted === '') {
            return Promise.resolve({ ok: false, error: { kind: 'input', message: JSON.stringify(address) + ' is not an address on this computer or a local network, such as localhost:11434' } })
          }
          if (allowed(wanted)) return Promise.resolve({ ok: true, error: null, address: wanted, allowed: true, answer: 'already' })
          return new Promise(function (resolve) {
            const answer = function (how) { resolve({ ok: true, error: null, address: wanted, allowed: how !== 'no', answer: how }) }
            const same = asks.find(function (a) { return a.address === wanted })
            if (same) return same.answers.push(answer)
            asks.push({ address: wanted, reason: typeof reason === 'string' ? reason.slice(0, 300) : '', answers: [answer] })
            if (asks.length === 1) showAsk()
          })
        },
      }
    },
  }
})()

const requestLog = (function () {
  const MAX_REQUESTS = 100
  const MAX_ADDRESS = 200 // characters
  let recording = false
  let requests = [] // { method, url, status, ms, viaProxy, error }

  const original = window.fetch
  window.fetch = function (input, options) {
    const address = input instanceof Request ? input.url : String(input)
    // Not to this computer or a local network, unless the person allows it: localNetwork, above.
    const stopped = /^https?:/i.test(address) ? localNetwork.refused(address) : null
    const answer = stopped ? Promise.reject(stopped) : original.apply(window, arguments).then(function (response) {
      // The browser follows redirects by itself. The program does not get what one to a local address gave.
      const refused = response.redirected && /^https?:/i.test(address) ? localNetwork.refused(response.url) : null
      if (refused) throw refused
      return response
    })
    // Go gives whole addresses. The page itself fetches its own files with relative ones.
    if (recording && requests.length < MAX_REQUESTS && /^https?:/i.test(address)) {
      note(address, (options && options.method) || input.method || 'GET', answer)
    }
    return answer
  }

  function note(address, method, answer) {
    const viaProxy = PROXY !== '' && address.startsWith(PROXY)
    const request = { method: method, url: shorten(viaProxy ? address.slice(PROXY.length) : address), status: null, ms: null, viaProxy: viaProxy, error: null }
    const began = performance.now()
    requests.push(request)
    answer.then(function (response) {
      request.status = response.status
    }, function (err) {
      request.error = String(err).replace(/https?:\/\/\S+/gi, shorten) // some browsers repeat the address
    }).finally(function () { request.ms = Math.round(performance.now() - began) })
  }

  // shorten leaves out what often holds a key or a password: the query, and a user before the host.
  function shorten(address) {
    const short = address.replace(/[?#].*$/s, '').replace(/^(https?:\/\/)[^/]*@/i, '$1')
    return short.length > MAX_ADDRESS ? short.slice(0, MAX_ADDRESS) + '…' : short
  }

  return {
    start: function () {
      recording = true
      requests = []
    },
    stop: function () { recording = false },
    // list returns copies: one that is not answered yet can change.
    list: function () { return requests.map(function (request) { return Object.assign({}, request) }) },
  }
})()
