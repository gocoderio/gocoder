// Secrets from a project's own Supabase (Doug 2026-12-17): the setting, the ask, and how the functions
// run here get them. The setting is in this browser's storage, never a file of the project.

const SECRETS_DIR = 'home/src/projects/zz-supabase-secrets-test'
const answer = function (status, body) { return async function () { return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: status }) } }

test('the Supabase secrets setting stays in this browser, apart from the project\'s files', function (t) {
  t.after(function () { saveSupaSecretsSetting(SECRETS_DIR, null) })
  t.equal(supaSecretsSetting(SECRETS_DIR), null, 'none at first')
  const saved = saveSupaSecretsSetting(SECRETS_DIR, { url: ' https://abcdefghijklmnopqrst.supabase.co/ ', key: ' svc ', functions: ' * ' })
  t.deepEqual(saved, { url: 'https://abcdefghijklmnopqrst.supabase.co', key: 'svc', functions: '*' })
  t.deepEqual(supaSecretsSetting(SECRETS_DIR), saved, 'read back')
  t.throws(function () { saveSupaSecretsSetting(SECRETS_DIR, { url: 'http://abc.supabase.co', key: 'k' }) }, /https/)
  t.throws(function () { saveSupaSecretsSetting(SECRETS_DIR, { url: 'https://abc.supabase.co/rest', key: 'k' }) }, /https/)
  t.throws(function () { saveSupaSecretsSetting(SECRETS_DIR, { url: 'https://abc.supabase.co', key: ' ' }) }, /key/)
  saveSupaSecretsSetting(SECRETS_DIR, null)
  t.equal(supaSecretsSetting(SECRETS_DIR), null, 'removed')
})

test('GoCoder asks the project\'s gocoder-secrets once, with the key, and keeps the answer in memory only', async function (t) {
  t.after(function () { saveSupaSecretsSetting(SECRETS_DIR, null) })
  saveSupaSecretsSetting(SECRETS_DIR, { url: 'https://abcdefghijklmnopqrst.supabase.co', key: 'svc', functions: 'hello' })
  const calls = []
  const fetcher = async function (url, init) { calls.push([url, init]); return answer(200, { success: true, names: ['A', 'B'], secrets: { A: 'value-a', B: '' } })() }
  const got = await supaSecretsOf(SECRETS_DIR, false, fetcher)
  t.deepEqual(got.env, { A: 'value-a', B: '' })
  t.deepEqual(got.names, ['A', 'B'])
  t.equal(got.functions, 'hello')
  t.equal(got.error, null)
  t.equal(calls[0][0], 'https://abcdefghijklmnopqrst.supabase.co/functions/v1/gocoder-secrets')
  t.equal(calls[0][1].method, 'POST')
  t.equal(calls[0][1].headers.Authorization, 'Bearer svc')
  await supaSecretsOf(SECRETS_DIR, false, fetcher)
  t.equal(calls.length, 1, 'asked once')
  await supaSecretsOf(SECRETS_DIR, true, fetcher)
  t.equal(calls.length, 2, 'again when asked afresh')
  t.ok(!/value-a/.test(JSON.stringify(Object.assign({}, localStorage))), 'no value is ever stored')
})

test('a refusal, a missing function or no answer is said in plain words, and asked again next time', async function (t) {
  t.after(function () { saveSupaSecretsSetting(SECRETS_DIR, null) })
  saveSupaSecretsSetting(SECRETS_DIR, { url: 'https://abcdefghijklmnopqrst.supabase.co', key: 'wrong', functions: '*' })
  t.match((await supaSecretsOf(SECRETS_DIR, true, answer(403, { success: false, error: 'Forbidden' }))).error, /key was refused/)
  t.match((await supaSecretsOf(SECRETS_DIR, true, answer(404, { success: false }))).error, /gocoder-secrets/)
  t.match((await supaSecretsOf(SECRETS_DIR, true, async function () { throw new TypeError('Failed to fetch') })).error, /could not be reached/)
  let asked = 0
  await supaSecretsOf(SECRETS_DIR, false, async function () { asked++; return answer(200, { secrets: { A: '1' } })() })
  t.equal(asked, 1, 'a failed answer is not kept')
  t.equal(await supaSecretsOf('home/src/projects/zz-none', false, answer(200, {})), null, 'nothing for a project with no setting')
})

test('the functions run here get Supabase\'s secrets; a line of supabase/functions/.env with a value wins', function (t) {
  const page = { '.env': 'VITE_SUPABASE_URL=https://x.supabase.co/\nVITE_SUPABASE_ANON_KEY=anon\n' }
  const remote = { env: { SUPABASE_SERVICE_ROLE_KEY: 'svc', GEMINI_API_KEY: 'from-supabase', EMAIL_INTAKE_SECRET: 'e', GOCODER_FUNCTIONS: 'x' }, functions: 'hello', error: null }
  t.deepEqual(edgeEnvOf(page, remote), { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'svc', GEMINI_API_KEY: 'from-supabase', EMAIL_INTAKE_SECRET: 'e' }, 'no file needed')
  const both = edgeEnvOf(Object.assign({ 'supabase/functions/.env': 'GEMINI_API_KEY=mine\nEMAIL_INTAKE_SECRET=\nONLY_HERE=\n' }, page), remote)
  t.equal(both.GEMINI_API_KEY, 'mine', 'a value in the file wins')
  t.equal(both.EMAIL_INTAKE_SECRET, 'e', 'an empty line does not wipe a value from Supabase')
  t.equal(both.ONLY_HERE, '', 'an empty line for a name Supabase lacks still counts as given')
  t.equal(edgeEnvOf(page, null), null, 'with neither, the functions are not run here')
  t.equal(edgeEnvOf(page, { env: null, functions: '*', error: 'x' }), null, 'nor when the ask failed and there is no file')
  const files = Object.assign({ 'supabase/functions/hello/index.ts': '', 'supabase/functions/bye/index.ts': '' }, page)
  t.deepEqual(edgeChosenOf(files, remote), ['hello'], 'the setting names those that run here')
  t.deepEqual(edgeChosenOf(Object.assign({ 'supabase/functions/.env': 'GOCODER_FUNCTIONS=bye\n' }, files), remote), ['bye'], 'the file\'s line wins')
  t.deepEqual(edgeChosenOf(files, { env: {}, functions: '*' }), ['bye', 'hello'])
  t.deepEqual(edgeChosenOf(files), [], 'none without either, as before')
})

// Keep dummy keys out of password managers while exercising the real save handler.
async function saveTestSecrets(t, dialog, key = '') {
  const form = dialog.querySelector('form')
  const save = form.querySelector('button[value=save]')
  t.ok(save && save.form === form, 'Save belongs to the Secrets form')
  t.equal(save.type, 'submit')
  t.ok(save.matches(':enabled'), 'Save is enabled')
  const input = form.elements.key
  t.equal(input.type, 'password')
  t.equal(input.value, '')
  const fixture = document.createElement('input')
  fixture.type = 'hidden'
  fixture.name = 'key'
  fixture.value = key
  input.replaceWith(fixture)
  try {
    const event = new Event('submit', { cancelable: true })
    await form.onsubmit(event)
    t.ok(event.defaultPrevented)
  } finally {
    fixture.replaceWith(input)
  }
}

test('the Secrets dialog saves the setting, checks it, and never shows the key again', async function (t) {
  t.after(function () { saveSupaSecretsSetting(SECRETS_DIR, null); const d = document.getElementById('supaSecrets'); if (d) d.remove() })
  t.stub(window, 'fetch', answer(200, { success: true, names: ['A', 'MS_CLIENT_ID'], secrets: { A: '1', MS_CLIENT_ID: 'cid' } }))
  openSupaSecrets(SECRETS_DIR)
  const d = document.getElementById('supaSecrets')
  t.ok(d && d.open, 'open')
  d.querySelector('[name=url]').value = 'https://abcdefghijklmnopqrst.supabase.co'
  d.querySelector('[name=functions]').value = '*'
  await saveTestSecrets(t, d, 'svc')
  await t.until(function () { return /2 secrets/.test(d.textContent) }, 3000)
  t.match(d.textContent, /A, MS_CLIENT_ID/)
  t.ok(!/cid/.test(d.textContent), 'names only, never values')
  t.equal(supaSecretsSetting(SECRETS_DIR).key, 'svc')
  openSupaSecrets(SECRETS_DIR)
  const again = document.getElementById('supaSecrets')
  t.equal(again.querySelector('[name=key]').value, '', 'the saved key is not shown')
  t.equal(again.querySelector('[name=url]').value, 'https://abcdefghijklmnopqrst.supabase.co')
  await saveTestSecrets(t, again)
  await t.until(function () { return /2 secrets/.test(again.textContent) }, 3000)
  t.equal(supaSecretsSetting(SECRETS_DIR).key, 'svc', 'saving with the key box empty keeps the saved key')
})

test('the saved key does not go to another address', async function (t) {
  t.after(function () { saveSupaSecretsSetting(SECRETS_DIR, null); const d = document.getElementById('supaSecrets'); if (d) d.remove() })
  const asked = []
  t.stub(window, 'fetch', async function (url, init) { asked.push(url); return answer(200, { secrets: { A: '1' } })() })
  const saved = saveSupaSecretsSetting(SECRETS_DIR, { url: 'https://production.supabase.co', key: 'svc', functions: '*' })
  openSupaSecrets(SECRETS_DIR)
  const d = document.getElementById('supaSecrets')
  d.querySelector('[name=url]').value = 'https://other.supabase.co'
  await saveTestSecrets(t, d)
  await t.until(function () { return /give the key/.test(d.textContent) })
  t.deepEqual(asked, [], 'nothing is asked')
  t.deepEqual(supaSecretsSetting(SECRETS_DIR), saved, 'and the setting is as it was')
  await saveTestSecrets(t, d, 'other')
  await t.until(function () { return /1 secrets/.test(d.textContent) })
  t.equal(supaSecretsSetting(SECRETS_DIR).key, 'other')
})

test('Enter in the Secrets dialog saves, and Close closes it', function (t) {
  t.after(function () { const d = document.getElementById('supaSecrets'); if (d) d.remove() })
  openSupaSecrets(SECRETS_DIR)
  const d = document.getElementById('supaSecrets')
  // A browser clicks the first submit button of a form for Enter.
  t.equal(d.querySelector('button[type=submit]').value, 'save')
  t.match(d.textContent, /programs that you trust/)
  d.querySelector('[name=url]').value = 'not an address'
  d.querySelector('button[value=close]').click()
  t.ok(!d.open, 'closed')
})

test('the setting goes with its project, and a preview leaves the person\'s as it is', async function (t) {
  const name = 'jstest-supasecrets'
  const dir = PROJECTS + '/' + name
  const set = function () { saveSupaSecretsSetting(dir, { url: 'https://abc.supabase.co', key: 'svc' }) }
  t.after(async function () { saveSupaSecretsSetting(dir, null); if (easyfs.exists('/' + dir)) await gocoder.projects.remove(name) })
  t.stub(window, 'gocoderUsesRealFiles', true)
  if (easyfs.exists('/' + dir)) await gocoder.projects.remove(name)
  set() // left by a project of that name before
  await gocoder.projects.create(name, { 'a.ts': 'x' })
  t.equal(supaSecretsSetting(dir), null, 'a new project does not get it')
  set()
  await gocoder.projects.remove(name, 'a.ts')
  t.ok(supaSecretsSetting(dir), 'a file that is deleted leaves it')
  window.gocoderUsesRealFiles = false
  await gocoder.projects.remove(name)
  t.ok(supaSecretsSetting(dir), 'nor does what a preview deletes count')
  window.gocoderUsesRealFiles = true
  await gocoder.projects.create(name, { 'a.ts': 'x' })
  set()
  await gocoder.projects.remove(name)
  t.equal(supaSecretsSetting(dir), null, 'gone with the project')
})
