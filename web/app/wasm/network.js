// network.js notes the requests that a program of a script makes, for network in the result of
// gocoder.run. They are kept in this page only, until the next program of a script starts.
//
// Go fetches with the page's fetch, looked up at each request, so this one gets them all.
const requestLog = (function () {
  const MAX_REQUESTS = 100
  const MAX_ADDRESS = 200 // characters
  let recording = false
  let requests = [] // { method, url, status, ms, viaProxy, error }

  const original = window.fetch
  window.fetch = function (input, options) {
    const answer = original.apply(window, arguments)
    const address = input instanceof Request ? input.url : String(input)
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
