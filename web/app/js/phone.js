// rules: start
// Keep the QR and its secret on the trusted service origin, outside editor storage.
const phonePairing = function (makeSession) {
  const origin = 'https://commit.gocoder.io'
  let frame, port, session, watch
  const button = document.createElement('button')
  const status = document.createElement('div')
  status.setAttribute('role', 'status')
  button.type = 'button'
  button.textContent = 'Pair phone'
  function stop(message = '') {
    clearTimeout(watch)
    session?.revoke()
    port?.close()
    frame?.remove()
    frame = port = session = null
    button.textContent = 'Pair phone'
    status.textContent = message
  }
  window.addEventListener('pagehide', () => stop())
  window.addEventListener('message', event => {
    if (!event.isTrusted || !frame || event.source !== frame.contentWindow || event.origin !== origin || event.data !== 'phone-ready' || port) return
    clearTimeout(watch)
    frame.hidden = false
    button.textContent = 'Disconnect phone'
    status.textContent = ''
    // The ready message can arrive before the initial load event.
    const channel = new MessageChannel()
    const local = port = channel.port1
    const active = session = makeSession()
    let busy = false
    local.onmessage = async ({ data }) => {
      if (active !== session || !frame?.isConnected) return
      if (data?.type === 'stop') return stop()
      if (busy) return
      busy = true
      try {
        if (data?.type === 'read') local.postMessage({ snapshot: await active.show() })
        else if (data?.type === 'answer') local.postMessage({ ok: await active.answer(data) })
      } catch { local.postMessage({ ok: false }) }
      finally { busy = false }
    }
    frame.contentWindow.postMessage('phone-start', origin, [channel.port2])
  })
  button.addEventListener('click', e => {
    if (!e.isTrusted) return
    if (frame) return stop()
    frame = document.createElement('iframe')
    frame.title = 'Scan to pair your phone'
    frame.referrerPolicy = 'no-referrer'
    frame.hidden = true
    frame.src = origin + '/phone#laptop'
    button.textContent = 'Cancel pairing'
    status.textContent = 'Connecting to the phone service…'
    watch = setTimeout(() => stop('Phone pairing is unavailable. Try again later.'), 5000)
    status.after(frame)
  })
  return function (body) { body.append(button, status) }
}
// rules: end
