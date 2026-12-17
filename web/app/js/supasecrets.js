// Secrets from a project's own Supabase (Doug 2026-12-17). A project's Supabase functions read their keys
// with Deno.env.get. Here those came only from supabase/functions/.env, a file that lives in this browser
// and was once lost, keys and all, when its project was opened again from GitHub. Now a project can name
// its Supabase project and the key that opens it, in GoCoder's own storage, not in a file of the project,
// so no pull, reset or commit touches it. GoCoder asks that project's function gocoder-secrets for the
// secrets its deployed functions have, keeps the answer in memory only, and gives it to the functions it
// runs here. A line of supabase/functions/.env with a value still wins, and the file is no longer needed.
// The pages of projects run without this page's origin, so they cannot read this storage. A program that
// runs in GoCoder itself can, so the dialog says to run only programs that the person trusts.

const SUPA_SECRETS_PREFIX = 'gocoder.supabaseSecrets:'
const supaSecretsCache = new Map()

// supaSecretsSetting gives { url, key, functions } for the project in the folder dir, or null.
function supaSecretsSetting(dir) {
  try {
    const s = JSON.parse(localStorage.getItem(SUPA_SECRETS_PREFIX + dir))
    return s && s.url && s.key ? s : null
  } catch (err) {
    return null
  }
}

// saveSupaSecretsSetting keeps the setting, or with null removes it, and forgets what was asked before.
function saveSupaSecretsSetting(dir, setting) {
  supaSecretsCache.delete(dir)
  if (!setting) {
    localStorage.removeItem(SUPA_SECRETS_PREFIX + dir)
    return null
  }
  const url = String(setting.url || '').trim().replace(/\/+$/, '')
  if (!/^https:\/\/[^/\s]+$/.test(url)) throw new Error('The address of the Supabase project must be https://… with nothing after its name')
  const key = String(setting.key || '').trim()
  if (!key) throw new Error('The key is needed: the service role key, from the Supabase project\'s API settings')
  const saved = { url: url, key: key, functions: String(setting.functions == null ? '*' : setting.functions).trim() }
  localStorage.setItem(SUPA_SECRETS_PREFIX + dir, JSON.stringify(saved))
  return saved
}

// dropSupaSecrets forgets the setting of a project that is deleted, or whose folder gets another project:
// the key must not go to the functions of that one. A preview has files of its own, but the storage of
// the person's tab, so what happens to a project there does not count.
function dropSupaSecrets(dir) {
  if (IN_PREVIEW && !globalThis.gocoderUsesRealFiles) return
  saveSupaSecretsSetting(dir, null)
}

// supaSecretsOf asks the project's Supabase for its secrets: { env, names, functions, url, at, error }, or
// null when the project names no Supabase. Asked once while this page is open; fresh asks again. A failed
// ask is not kept, so the next build asks again.
async function supaSecretsOf(dir, fresh, fetcher) {
  const s = supaSecretsSetting(dir)
  if (!s) return null
  const kept = supaSecretsCache.get(dir)
  if (kept && !fresh && kept.url === s.url) return kept
  const got = { url: s.url, functions: s.functions, env: null, names: [], at: Date.now(), error: null }
  try {
    const res = await (fetcher || fetch)(s.url + '/functions/v1/gocoder-secrets', { method: 'POST', headers: { Authorization: 'Bearer ' + s.key } })
    const text = await res.text()
    let body = null
    try { body = JSON.parse(text) } catch (err) {}
    if (res.ok && body && body.secrets && typeof body.secrets === 'object') {
      got.env = body.secrets
      got.names = Object.keys(body.secrets).sort()
    } else if (res.status === 401 || res.status === 403) {
      got.error = 'the key was refused: copy the service role key again from the Supabase project\'s API settings'
    } else if (res.status === 404) {
      got.error = 'that Supabase project has no function gocoder-secrets (deploy it there), or it is not one that hands its secrets out'
    } else {
      got.error = 'Supabase answered ' + res.status + (body && body.error ? ': ' + body.error : '')
    }
  } catch (err) {
    got.error = 'Supabase could not be reached: ' + (err && err.message ? err.message : String(err))
  }
  if (!got.error) supaSecretsCache.set(dir, got)
  return got
}

// openSupaSecrets opens the setting for the project in dir: the address, the key, and which functions run
// here. The key is never shown again: an empty box keeps the saved one, for the same address only.
function openSupaSecrets(dir) {
  const old = document.getElementById('supaSecrets')
  if (old) old.remove()
  const saved = supaSecretsSetting(dir)
  const d = document.createElement('dialog')
  d.id = 'supaSecrets'
  const form = document.createElement('form')
  const field = function (label, name, type, placeholder, value) {
    const l = document.createElement('label')
    l.style.display = 'block'
    l.style.margin = '0.5em 0'
    l.append(label, document.createElement('br'))
    const input = document.createElement('input')
    input.name = name
    input.type = type
    input.placeholder = placeholder
    input.autocomplete = 'off'
    input.spellcheck = false
    input.style.width = '36em'
    input.value = value || ''
    l.append(input)
    return l
  }
  const h = document.createElement('h3')
  h.textContent = 'Secrets from Supabase'
  const p = document.createElement('p')
  p.textContent = 'This project\'s Supabase functions get the secrets of its Supabase project, from its function gocoder-secrets, in place of supabase/functions/.env. A line with a value in that file still wins. This stays in this browser, and is never in the project\'s files.'
  const trust = document.createElement('p')
  trust.textContent = 'The key is stored as plain text in this browser, where any program that you run in GoCoder can read it. Run only programs that you trust.'
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  const button = function (text, value, type) {
    const b = document.createElement('button')
    b.textContent = text
    b.value = value
    b.type = type || 'button'
    return b
  }
  const save = button('Save and check', 'save', 'submit') // Enter saves too
  const remove = button('Remove', 'remove')
  const close = button('Close', 'close')
  form.append(h, p, trust,
    field('Supabase project address', 'url', 'url', 'https://abcdefghijklmnopqrst.supabase.co', saved && saved.url),
    field('Service role key', 'key', 'password', saved ? 'Saved. Type a new key to replace it.' : 'From the Supabase project\'s API settings'),
    field('Functions to run here', 'functions', 'text', '* for all, or their names', saved ? saved.functions : '*'),
    status, save, ' ', remove, ' ', close)
  d.append(form)
  document.body.append(d)
  close.onclick = function () { d.close() }
  form.onsubmit = async function (event) {
    event.preventDefault()
    const now = supaSecretsSetting(dir)
    const url = form.elements.url.value.trim().replace(/\/+$/, '')
    try {
      if (now && now.url !== url && !form.elements.key.value) throw new Error('This is another address than the saved key is for: give the key of this project too')
      saveSupaSecretsSetting(dir, { url: url, key: form.elements.key.value || (now ? now.key : ''), functions: form.elements.functions.value })
    } catch (err) {
      status.textContent = err.message
      return
    }
    form.elements.key.value = ''
    form.elements.key.placeholder = 'Saved. Type a new key to replace it.'
    status.textContent = 'Checking…'
    const got = await supaSecretsOf(dir, true)
    status.textContent = got.error ? 'Saved, but it does not work yet: ' + got.error + '.'
      : got.names.length + ' secrets from Supabase: ' + got.names.join(', ') + '. Build again to give them to the functions.'
  }
  remove.onclick = function () {
    saveSupaSecretsSetting(dir, null)
    form.elements.url.value = ''
    form.elements.key.value = ''
    form.elements.key.placeholder = 'From the Supabase project\'s API settings'
    status.textContent = 'Removed. The functions use supabase/functions/.env again, when there is one.'
  }
  d.showModal()
  return d
}
