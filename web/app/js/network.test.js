// Tests of web/app/wasm/network.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

test('addressOf knows this computer and local networks, however they are written', function (t) {
  const is = function (url, want) { t.equal(localNetwork.addressOf(url), want, url) }
  is('http://localhost:11434/api', 'localhost:11434')
  is('http://LOCALHOST.:11434/', 'localhost:11434')
  is('http://127.0.0.1/', 'localhost:80')
  is('http://2130706433/', 'localhost:80')
  is('https://[::1]/', 'localhost:443')
  is('http://[::]:8080/', 'localhost:8080')
  is('http://[::ffff:127.0.0.1]:8080/', 'localhost:8080')
  is('http://[::ffff:192.168.1.1]/', '192.168.1.1:80')
  is('http://printer.local./', 'printer.local:80')
  is('http://172.20.0.1/', '172.20.0.1:80')
  is('https://example.com/', '')
  is('http://[::ffff:8.8.8.8]/', '')
  is('http://172.32.0.1/', '')
  is('http://localhost.example.com/', '')
})

test('targetOf lets GoCoder and the proxy through, and checks what the proxy fetches', function (t) {
  const before = [PROXY, window.GOCODER_PROXY]
  const is = function (url, want) { t.equal(localNetwork.targetOf(url), want, url + ' with ' + PROXY) }
  try {
    window.GOCODER_PROXY = undefined
    PROXY = 'http://localhost:9999/proxy/'
    is('http://localhost:9999/proxy/https://example.com/', '')
    is('http://localhost:9999/proxy/example.com', '')
    is('http://localhost:9999/proxy/http://localhost:11434/api', 'localhost:11434')
    is('http://localhost:9999/app/../proxy/http:/127.0.0.1:11434/', 'localhost:11434')
    is('http://localhost:9999/proxy/192.168.1.1/', '192.168.1.1:443')
    is('http://localhost:9999/', 'localhost:9999')
    PROXY = 'http://localhost:9999/?url='
    is('http://localhost:9999/?url=http%3A%2F%2Flocalhost%3A11434%2F', 'localhost:11434')
    PROXY = 'https://proxy.gocoder.io/'
    is('https://proxy.gocoder.io/https://example.com/', '')
    is('http://localhost:9999/proxy/https://example.com/', 'localhost:9999')
    // The proxy of the local version is there too when the person has chosen another one, or none.
    PROXY = ''
    window.GOCODER_PROXY = location.origin + '/proxy/'
    is(location.origin + '/app/', '')
    if (localNetwork.addressOf(location.origin) !== '') is(location.origin + '/proxy/http://localhost:11434/', 'localhost:11434')
  } finally {
    PROXY = before[0]
    window.GOCODER_PROXY = before[1]
  }
})

test('two questions are asked one after the other, and the same one once', async function (t) {
  const answer = function (how) { document.querySelector('#localNetworkCard [data-answer=' + how + ']').click() }
  const shown = function () { return document.querySelector('#localNetworkCard code').textContent }
  const asked = [gocoder.network.ask('localhost:1'), gocoder.network.ask('localhost:2'), gocoder.network.ask('localhost:1')]
  t.equal(shown(), 'localhost:1')
  answer('no')
  t.equal(shown(), 'localhost:2')
  answer('session')
  const got = await Promise.all(asked)
  t.deepEqual(got.map(function (a) { return a.address + ' ' + a.answer }), ['localhost:1 no', 'localhost:2 session', 'localhost:1 no'])
  document.querySelector('#localNetworkCard button').click()
  t.ok(!document.querySelector('#localNetworkCard'))
})
