// rules: start
// Only the standalone commit origin can receive this private reply port.
const phonePairing = function (makeSession) {
  let popup, port, session, watch
  function stop() {
    clearInterval(watch)
    session?.revoke()
    port?.close()
    popup?.close()
    popup = port = session = null
  }
  const origin = 'https://commit.gocoder.io'
  window.addEventListener('pagehide', stop)
  window.addEventListener('message', event => {
    if (!popup || event.source !== popup || event.origin !== origin || event.data !== 'phone-ready' || port) return
    const channel = new MessageChannel()
    const local = port = channel.port1
    const active = session = makeSession()
    let busy = false
    local.onmessage = async ({ data }) => {
      if (active !== session || !popup || popup.closed) return
      if (data?.type === 'stop') return stop()
      if (busy) return
      busy = true
      try {
        if (data?.type === 'read') local.postMessage({ snapshot: await active.show() })
        else if (data?.type === 'answer') local.postMessage({ ok: await active.answer(data) })
      } catch { local.postMessage({ ok: false }) }
      finally { busy = false }
    }
    popup.postMessage('phone-start', origin, [channel.port2])
  })
  return function (body, refresh) {
    const button = document.createElement('button')
    button.textContent = popup ? 'Disconnect phone' : 'Pair phone'
    button.type = 'button'
    button.onclick = e => {
      if (!e.isTrusted) return
      if (popup) stop()
      else {
        popup = window.open(origin + '/phone#laptop', '_blank')
        if (!popup) { button.textContent = 'Allow pop-ups to pair phone'; return }
        watch = setInterval(() => { if (popup?.closed) { stop(); refresh() } }, 1000)
      }
      refresh()
    }
    body.appendChild(button)
  }
}
// rules: end
