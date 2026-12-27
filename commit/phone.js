// Display the laptop's existing panel. Rebuild only inert, permitted nodes.
export function renderPhone(root, snapshot, decide) {
  const doc = root.ownerDocument
  root.replaceChildren()
  function add(parent, tag, text = '') {
    const el = doc.createElement(tag)
    el.textContent = text
    parent.appendChild(el)
    return el
  }
  root.style.overflowWrap = 'anywhere'
  if (!snapshot || !snapshot.view.panel) {
    add(root, 'p', snapshot?.view.status || 'Waiting for your laptop')
    return
  }
  const { view, nonce, expires } = snapshot
  const panel = add(root, 'div')
  const status = add(root, 'p')
  status.setAttribute('role', 'status')
  let field, timer, used = false, approve
  function clear() {
    used = true
    clearTimeout(timer)
    panel.replaceChildren()
  }
  function expire() {
    clear()
    status.textContent = 'This view expired. Refresh before deciding.'
  }
  if (!Number.isFinite(expires) || expires <= Date.now()) return expire()
  const failed = view.tests?.failed || view.goTest?.failed || view.check?.ok === false
  function copy(parent, item) {
    if (typeof item === 'string') return parent.appendChild(doc.createTextNode(item))
    const { tag, action } = item
    if (!['div','ul','li','span','strong','b','textarea','button','p','br'].includes(tag)) return
    if (tag === 'button') {
      if (!['approve_plan','approve_commit','send_back'].includes(action) || !view.actions.includes(action)) return
      if (action === 'approve_commit' && (failed || !view.verdict || !view.diff || view.state !== 'review')) return
      if (action === 'approve_plan' && (view.state !== 'working' || view.plan?.state !== 'waiting')) return
    }
    const el = add(parent, tag)
    for (const key of ['color','backgroundColor','fontSize','fontWeight','lineHeight','padding','border','borderRadius','gap','flexDirection','whiteSpace']) {
      if (item.style?.[key]) el.style[key] = item.style[key]
    }
    if (item.style?.display === 'flex') { el.style.display = 'flex'; el.style.flexWrap = 'wrap' }
    if (tag === 'textarea') {
      field = el
      el.placeholder = item.placeholder || ''
      el.value = view.message || ''
      el.style.width = '100%'
      el.rows = Math.max(4, el.value.split('\n').length)
      el.addEventListener('input', () => { if (approve) approve.disabled = el.value !== view.message })
    } else if (tag === 'button') {
      el.textContent = item.label
      el.type = 'button'
      el.style.minHeight = '44px'
      if (action === 'approve_commit') approve = el
      el.addEventListener('click', async event => {
        if (!event.isTrusted || used || !root.contains(el)) return
        if (Date.now() >= expires) return expire()
        if (action === 'approve_commit' && field && field.value !== view.message) return
        const feedback = field?.value
        clear()
        status.textContent = 'Waiting for confirmation from your laptop…'
        try {
          const ok = await (action === 'send_back' ? decide(nonce, action, feedback) : decide(nonce, action))
          status.textContent = ok === true ? 'Confirmed by your laptop.' : 'Decision not confirmed. Refresh to check.'
        } catch { status.textContent = 'Connection interrupted. Check the round before trying again.' }
      })
    } else for (const child of item.children || []) copy(el, child)
  }
  copy(panel, view.panel)
  if (view.diff) {
    const changes = add(root, 'details')
    add(changes, 'summary', 'Full diff')
    add(changes, 'pre', view.diff).style.overflowX = 'auto'
  }
  timer = setTimeout(expire, expires - Date.now())
  return clear
}

// Fixed QR version 4-L, byte mode, mask 0. The pairing URL stays on this device.
export function phoneQR(url) {
  const bytes = new TextEncoder().encode(url)
  if (bytes.length > 78) throw Error('Pairing address too long')
  const data = [64 | bytes.length >> 4]
  let low = bytes.length << 4 & 255
  for (const b of bytes) { data.push(low | b >> 4); low = b << 4 & 255 }
  data.push(low)
  for (let pad = 236; data.length < 80; pad ^= 253) data.push(pad)
  function mul(x, y) {
    let z = 0
    for (; y; y >>= 1) {
      if (y & 1) z ^= x
      x = x << 1 ^ (x & 128 ? 285 : 0)
    }
    return z
  }
  let poly = [1], root = 1
  for (let i = 0; i < 20; i++) {
    poly = [...poly, 0].map((v, j) => v ^ mul(poly[j - 1] || 0, root))
    root = mul(root, 2)
  }
  const ecc = Array(20).fill(0)
  for (const b of data) {
    const lead = ecc.shift() ^ b
    ecc.push(0)
    for (let i = 0; i < 20; i++) ecc[i] ^= mul(poly[i + 1], lead)
  }
  data.push(...ecc)
  const grid = Array.from({ length: 33 }, () => Array(33))
  for (let i = 0; i < 33; i++) grid[6][i] = grid[i][6] = !(i % 2)
  for (const [x, y, size] of [[3,3,4],[29,3,4],[3,29,4],[26,26,2]]) {
    for (let i = -size; i <= size; i++) for (let j = -size; j <= size; j++) {
      const d = Math.max(Math.abs(i), Math.abs(j))
      if (grid[y+j] && x+i >= 0 && x+i < 33) grid[y+j][x+i] = size === 2 ? d !== 1 : d !== 2 && d !== 4
    }
  }
  for (let i = 0; i < 15; i++) {
    const bit = !!(0x77c4 & 1 << i)
    if (i <= 7) grid[i < 6 ? i : i+1][8] = bit
    else grid[8][i === 8 ? 7 : 14-i] = bit
    if (i < 8) grid[8][32-i] = bit
    else grid[18+i][8] = bit
  }
  grid[25][8] = true
  let n = 0, up = true
  for (let x = 32; x > 0; x -= 2, up = !up) {
    if (x === 6) x--
    for (let k = 0; k < 33; k++) for (const col of [x,x-1]) {
      const y = up ? 32-k : k
      if (grid[y][col] !== undefined) continue
      grid[y][col] = !!(data[n >> 3] & 128 >> (n % 8)) !== ((col+y)%2 === 0)
      n++
    }
  }
  return grid
}
