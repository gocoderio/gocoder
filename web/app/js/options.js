// The Options next to Run: the arguments of the program, and the proxy that programs use.

// What programs get as $PROXY, which goes in front of the address to fetch: see
// proxy/README.md. "" means no proxy. Options changes it. GOCODER_PROXY is set when GoCoder
// runs on the user's own computer (local/main.go), which has a proxy of its own.
const DEFAULT_PROXY = window.GOCODER_PROXY || 'https://proxy.gocoder.io/'
var PROXY = DEFAULT_PROXY

const programArgs = new Map() // folder -> the arguments typed for its program. Not saved: they can hold a key.

// What the Arguments field has at first for a program that needs some, so that Run works at once.
const FIRST_ARGS = {
  'home/src/github.com/dougwatson/ytd': 'jNQXAC9IVRw', // a video of 19 seconds
}

// optionsFolder shows the arguments of the program in folder. wasm_fs.js calls it when another
// folder opens.
function optionsFolder(folder) {
  const typed = programArgs.get(folder) // can be empty, when the user has cleared it
  document.querySelector('#argString').value = typed !== undefined ? typed : FIRST_ARGS[trimSlashes(folder)] || ''
  document.querySelector('#stdinText').value = programInput.get(folder) || ''
  showOptionsInUse()
}

const programInput = new Map() // folder -> the input typed for its program. Not saved either.

// showOptionsInUse shows next to the button what is not as usual, as the panel is closed most of the time.
function showOptionsInUse() {
  const args = document.querySelector('#argString').value.trim()
  const proxy = PROXY === DEFAULT_PROXY ? '' : PROXY === '' ? 'no proxy' : 'own proxy'
  const inUse = document.querySelector('#optionsInUse')
  const input = document.querySelector('#stdinText').value === '' ? '' : 'input'
  inUse.textContent = [args, input, proxy].filter(Boolean).join(' · ')
  inUse.title = inUse.textContent
}

function optionsOpen() {
  return document.querySelector('#optionsPanel').style.display !== 'none'
}

// showOptions opens the panel above its button, with the cursor in the field with the id focus.
function showOptions(focus) {
  const panel = document.querySelector('#optionsPanel')
  const button = document.querySelector('#optionsButton')
  const at = document.querySelector('#runMore').getBoundingClientRect()
  panel.style.display = 'block'
  panel.style.bottom = (window.innerHeight - at.top + 6) + 'px'
  panel.style.maxHeight = Math.max(at.top - 12, 120) + 'px'
  panel.style.left = Math.max(8, Math.min(at.left, window.innerWidth - panel.offsetWidth - 8)) + 'px'
  button.setAttribute('aria-expanded', 'true')
  document.querySelector('#' + (focus || 'argString')).focus()
}

function hideOptions() {
  document.querySelector('#optionsPanel').style.display = 'none'
  document.querySelector('#optionsButton').setAttribute('aria-expanded', 'false')
}

// proxyAddress returns a typed address as it goes in front of the address to fetch. It throws
// an Error that says what is wrong with it. proxyPrefix in gocoder.go completes it the same way.
function proxyAddress(text) {
  text = text.trim()
  if (text === '') throw new Error('Type the address of your proxy. Until then, programs have no proxy.')
  if (!/^https?:\/\//i.test(text)) text = (/^(localhost|127\.0\.0\.1)([:/]|$)/i.test(text) ? 'http://' : 'https://') + text
  let url
  try {
    if (/\s/.test(text)) throw new Error()
    url = new URL(text)
  } catch (err) {
    throw new Error('That is not a web address. Until it is, programs have no proxy.')
  }
  if (url.username || url.password) {
    throw new Error('A web page cannot log in to a proxy, so an address with a user name or a password does not work here.')
  }
  if (url.protocol === 'http:' && location.protocol === 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(url.hostname)) {
    throw new Error('A browser only allows https addresses here, or http://localhost for a proxy on this computer.')
  }
  return /[/=]$/.test(text) ? text : text + '/'
}

function proxyMessage(text, kind) {
  const message = document.querySelector('#proxyMessage')
  message.textContent = text
  message.className = kind || ''
}

// chooseProxy uses and remembers what is chosen in the panel.
function chooseProxy() {
  const choice = document.querySelector('input[name=proxy]:checked').value
  const typed = document.querySelector('#proxyAddress').value
  document.querySelector('#ownProxy').style.display = choice === 'own' ? 'block' : 'none'
  document.querySelector('#proxyTest').style.display = choice === 'none' ? 'none' : ''
  proxyMessage('')
  PROXY = choice === 'default' ? DEFAULT_PROXY : ''
  if (choice === 'own') {
    try {
      PROXY = proxyAddress(typed)
    } catch (err) {
      proxyMessage(err.message, 'bad')
    }
  }
  try {
    if (choice === 'default') localStorage.removeItem('gocoder.proxy')
    else localStorage.setItem('gocoder.proxy', PROXY) // "" for none
  } catch (err) {} // the browser keeps nothing: then it is for this visit
  showOptionsInUse()
}

// asksPermission reports whether the browser asks the user first: Chrome does when a website
// fetches from the computer that it is shown on.
function asksPermission(proxy) {
  const local = /^(localhost|127\.0\.0\.1)$/
  return local.test(new URL(proxy).hostname) && !local.test(location.hostname)
}

// Safari, and every browser on an iPhone or iPad, does not let an https page fetch from http://localhost.
function safariRefuses(proxy) {
  return asksPermission(proxy) && location.protocol === 'https:' && /^Apple/.test(navigator.vendor)
}
const SAFARI_REFUSES = 'Safari does not let a website reach a proxy on this computer. Use Chrome, or run GoCoder itself on this computer, which has its own proxy:\n' +
  document.querySelector('#runLocally code').textContent

// testProxy fetches a page through the proxy and says how that went.
async function testProxy() {
  const proxy = PROXY
  if (proxy === '') return // chooseProxy has said what is wrong with the address
  const button = document.querySelector('#proxyTest')
  button.disabled = true
  proxyMessage(asksPermission(proxy) && !safariRefuses(proxy) ? 'Testing… If the browser asks for access to this computer or its network, allow it.' : 'Testing…')
  const result = await tryProxy(proxy)
  button.disabled = false
  if (proxy === PROXY) proxyMessage(result.text, result.ok ? 'good' : 'bad')
}

async function tryProxy(proxy) {
  const site = 'https://example.com/'
  const ask = asksPermission(proxy)
  const seconds = ask ? 60 : 10 // time to answer the browser's question
  const get = function (options) {
    return fetch(proxy + site, Object.assign({ cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(seconds * 1000) }, options))
  }
  const began = performance.now()
  let response, text
  try {
    response = await get()
    text = await response.text()
  } catch (err) {
    if (err.name === 'TimeoutError') return { text: 'No answer after ' + seconds + ' seconds.' + (ask ? ' The browser may still be asking for permission.' : '') }
    // The browser does not say why. Without reading the answer, it does allow a request to
    // any server, so that shows whether there is one.
    try {
      await get({ mode: 'no-cors' })
    } catch (err) {
      if (safariRefuses(proxy)) return { text: SAFARI_REFUSES }
      return { text: 'Could not reach it. Check the address, and that it is running' + (ask ? ', and that the browser lets this page reach your computer.' : '.') }
    }
    return { text: 'It is there, but it does not allow requests from ' + location.origin + '.' }
  }
  if (response.ok && text.includes('<title>Example Domain</title>')) {
    return { ok: true, text: 'Works. It fetched example.com in ' + ((performance.now() - began) / 1000).toFixed(1) + ' seconds.' }
  }
  if (!response.ok) {
    const says = /^text\/plain/.test(response.headers.get('Content-Type')) ? ': ' + text.trim().slice(0, 150) : '.'
    return { text: 'It answered with error ' + response.status + says }
  }
  return { text: 'It answered, but not with the page that was asked for. It has to take the address to fetch after its own, as in ' + proxy + site }
}

// fetchHint returns what to do when the browser refused a fetch of a program, or YouTube the
// proxy, or "" when the output does not say that. Go's error for the browser is: Get "https://example.com/": net/http: fetch() failed: …
function fetchHint(output) {
  // A request to the person's computer that GoCoder stopped: its error says why, and the page how to allow it.
  if (/GoCoder did not let/.test(output)) return ''
  if (PROXY === DEFAULT_PROXY && !window.GOCODER_PROXY) {
    const ownComputer = 'run GoCoder on your own computer, where it uses your own internet connection:\n' +
      document.querySelector('#runLocally code').textContent
    // YouTube answers this to some requests from a data center, where GoCoder's proxy is, and not to others.
    if (/confirm you.re not a bot/i.test(output)) {
      return "YouTube refused GoCoder's proxy, which it does at times. Try again later, or " + ownComputer
    }
    if (/\bstatus(?: code)?:? 429\b|\b429 Too Many Requests\b/i.test(output)) {
      return "Error 429 means too many requests. Everyone who uses GoCoder's proxy shares its addresses, so a site can refuse it because of others. Try again later, or " + ownComputer
    }
  }
  const failed = /(?:\w+ "([^"\s]+)": )?net\/http: fetch\(\) failed/.exec(output)
  if (!failed) return ''
  const address = failed[1] || 'https://example.com/'
  if (PROXY !== '' && safariRefuses(PROXY)) return SAFARI_REFUSES
  if (PROXY !== '' && address.startsWith(PROXY)) {
    return 'The proxy did not answer, or does not allow this page. Test it under Options, next to Run.'
  }
  if (PROXY === '') {
    return 'Many sites do not allow requests from a web page, and there is no proxy. Choose one under Options, next to Run, and put it in front of the address:\n' + proxyExample(address)
  }
  // A program can add the proxy where its errors do not show it.
  return 'Many sites do not allow requests from a web page. Put the proxy in front of the address:\n' + proxyExample(address) +
    '\nIf the program does that already, test the proxy under Options, next to Run.'
}

// requestHint is fetchHint for a program that does not print what went wrong. requests is as in
// wasm/network.js.
function requestHint(requests) {
  const refused = requests.find(function (request) {
    // One that worked in another way, such as through the proxy, needs no advice.
    return request.error !== null && !request.error.startsWith('AbortError') && !/GoCoder did not let/.test(request.error) &&
      !requests.some(function (other) { return other.url === request.url && other.status !== null })
  })
  if (refused) return fetchHint('Get "' + (refused.viaProxy ? PROXY : '') + refused.url + '": net/http: fetch() failed')
  return requests.some(function (request) { return request.viaProxy && request.status === 429 }) ? fetchHint('status 429') : ''
}

function proxyExample(address) {
  return 'http.Get(os.Getenv("PROXY") + "' + address + '")'
}

// showHint adds a hint below the output of a program, with a button that opens the Options.
function showHint(text, focus) {
  const output = document.querySelector('#output')
  const hint = document.createElement('div')
  hint.className = 'hint'
  hint.textContent = text + ' '
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = 'Open Options'
  button.onclick = function () { showOptions(focus) }
  hint.appendChild(button)
  output.appendChild(hint)
  output.scrollTop = output.scrollHeight
}

// showHints is called when a program that Run started has ended, with what it printed.
function showHints(stdout, stderr) {
  const hint = fetchHint(stdout + stderr)
  if (hint !== '') {
    showHint(hint, 'proxyChoice')
  } else if (/^exit status \d+$/m.test(stderr) && !/^panic: /m.test(stderr) && document.querySelector('#argString').value.trim() === '' &&
      /\bos\.Args\b|\bflag\.(Parse|Args?|NArg)\(/.test(editor.getValue())) {
    showHint('This program reads arguments, and got none.', 'argString')
  } else if (document.querySelector('#stdinText').value === '' && /\bos\.Stdin\b|\bfmt\.Scan(f|ln)?\(/.test(editor.getValue())) {
    showHint('This program reads what is typed, and got nothing.', 'stdinText')
  }
}

(function () {
  const button = document.querySelector('#optionsButton')
  const args = document.querySelector('#argString')
  const more = document.querySelector('#runMore')
  const menu = document.querySelector('#runMenu')
  menu.onbeforetoggle = function (event) {
    if (event.newState !== 'open') return
    const at = document.querySelector('#runButton').getBoundingClientRect()
    menu.style.left = at.left + 'px'
    menu.style.bottom = (window.innerHeight - at.top + 5) + 'px'
    menu.style.maxHeight = Math.max(40, at.top - 14) + 'px'
  }
  menu.onclick = function (event) {
    if (event.target !== menu) menu.hidePopover()
  }
  window.addEventListener('resize', () => menu.hidePopover())
  button.onclick = function () { optionsOpen() ? hideOptions() : showOptions() }
  args.oninput = function () {
    programArgs.set(currentPath, args.value)
    showOptionsInUse()
  }
  document.querySelector('#stdinText').oninput = function () {
    programInput.set(currentPath, this.value)
    showOptionsInUse()
  }
  args.onkeydown = function (event) {
    if (event.key !== 'Enter' || running > 0 || document.querySelector('#runButton').disabled) return
    event.preventDefault()
    event.stopPropagation() // the page's own shortcut for Run
    hideOptions()
    runOrStop()
  }
  document.querySelector('#proxyAddress').onkeydown = function (event) {
    if (event.key !== 'Enter') return
    event.preventDefault()
    chooseProxy()
    testProxy()
  }
  document.querySelectorAll('input[name=proxy]').forEach(function (input) {
    input.onchange = function () {
      chooseProxy()
      if (input.value === 'own') document.querySelector('#proxyAddress').focus()
    }
  })
  document.querySelector('#proxyAddress').onchange = chooseProxy
  document.querySelector('#proxyTest').onclick = testProxy
  document.addEventListener('mousedown', function (event) {
    if (optionsOpen() && !event.target.closest('#optionsPanel, #optionsButton, .hint')) hideOptions()
  })
  window.addEventListener('resize', hideOptions)
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && optionsOpen()) {
      event.stopPropagation() // cc.js uses it for the file list
      hideOptions()
      more.focus()
    }
  }, true)

  if (window.GOCODER_PROXY) {
    document.querySelector('#proxyName').textContent = 'This computer'
    document.querySelector('#runLocally').style.display = 'none'
  }

  let saved = null
  try {
    saved = localStorage.getItem('gocoder.proxy')
  } catch (err) {}
  const choice = saved === null ? 'default' : saved === '' ? 'none' : 'own'
  document.querySelector('input[name=proxy][value=' + choice + ']').checked = true
  if (choice === 'own') document.querySelector('#proxyAddress').value = saved
  chooseProxy()
})()
