// commit.gocoder.io: the page through which GoCoder reads from and commits to GitHub (page.html), and
// the one thing that page cannot do itself: swap the code of a GitHub sign-in, or a refresh token, for
// tokens, which needs the GitHub App's client secret. It also asks Cloudflare whether the check "are you a
// person?" of a deploy was passed (check). It keeps nothing, and logs nothing: no tokens, no
// codes, no addresses. See README.md.

import page from './page.html'
import { phoneQR, renderPhone } from './phone.js'
import { relay, phoneRoute } from './relay.js'
export { Relay } from './relay.js' // the way to a reviewer in another app: apart from the sign-in, and without its secrets

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (request.method === 'POST' && (url.pathname === '/api/token' || url.pathname === '/api/refresh')) {
      return swap(request, env, url)
    }
    if (url.pathname.startsWith('/phone-link/')) return phoneRoute(request, env, url)
    if (request.method === 'POST' && url.pathname === '/api/check') return check(request, env, url)
    if (request.method === 'GET' && url.pathname.startsWith('/relay/')) return relay(request, { RELAY: env.RELAY, RELAY_LIMIT: env.RELAY_LIMIT }, url, parents(env))
    if ((request.method === 'GET' || request.method === 'HEAD') && ['/', '/phone', '/signin', '/callback', '/allow', '/deploy', '/merge'].includes(url.pathname)) {
      return showPage(env, url.pathname === '/phone', url.host)
    }
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } })
  },
}

function parents(env) {
  return String(env.PARENTS || '').split(/\s+/).filter(Boolean)
}

function showPage(env, phone, host) {
  const nonce = crypto.randomUUID().replace(/-/g, '')
  const body = page
    .replace('/*PHONE_MODULE*/', () => phone ? 'const drawQR = ' + phoneQR.toString() + '; const drawRound = ' + renderPhone.toString() + ';' : '')
    .replaceAll('{{NONCE}}', nonce)
    .replace('{{CLIENT_ID}}', String(env.GITHUB_CLIENT_ID || ''))
    .replace('{{APP_URL}}', String(env.GITHUB_APP_URL || ''))
    .replace('{{CHECK}}', String(env.TURNSTILE_SITE_KEY || ''))
    .replace('{{PARENTS}}', JSON.stringify(parents(env)).replace(/'/g, "\\'"))
  return new Response(body, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      // Only the GoCoder sites may show it in a frame, and it talks only to GitHub and to itself.
      'Content-Security-Policy': [
        "default-src 'none'",
        "script-src 'nonce-" + nonce + "'" + (env.TURNSTILE_SITE_KEY ? ' https://challenges.cloudflare.com' : ''),
        'frame-src ' + (env.TURNSTILE_SITE_KEY ? 'https://challenges.cloudflare.com' : "'none'"),
        "style-src 'unsafe-inline'",
        "connect-src 'self' https://api.github.com https://raw.githubusercontent.com" + (phone ? ' wss://' + host : ''),
        "base-uri 'none'",
        "form-action 'none'",
        'frame-ancestors ' + (phone ? "'none'" : parents(env).join(' ') || "'none'"),
      ].join('; '),
    },
  })
}

// check asks Cloudflare about the token that its widget gave the page for a deploy. A token counts once.
async function check(request, env, url) {
  if (request.headers.get('Origin') !== url.origin) return answer({ error: 'forbidden' }, 403)
  const body = await request.json().catch(function () { return null })
  if (!body || typeof body.token !== 'string' || body.token === '' || body.token.length > 2048) return answer({ error: 'bad_request' }, 400)
  if (!env.TURNSTILE_SECRET) return answer({ error: 'no_secret' }, 503)
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: body.token }),
  })
  const data = await response.json().catch(function () { return null })
  if (!data) return answer({ error: 'unavailable' }, 502)
  if (data.success === true && data.hostname === url.hostname && data.action === 'deploy') return answer({ ok: true }, 200)
  return answer({ error: (data['error-codes'] || []).includes('invalid-input-secret') ? 'wrong_secret' : 'not_passed' }, 403)
}

async function swap(request, env, url) {
  // Only the page itself may ask: not another site, and not a GoCoder page directly.
  if (request.headers.get('Origin') !== url.origin) return answer({ error: 'forbidden' }, 403)
  let body
  try {
    body = await request.json()
  } catch (err) {
    return answer({ error: 'bad_request' }, 400)
  }
  const params = { client_id: env.GITHUB_CLIENT_ID, client_secret: env.GITHUB_CLIENT_SECRET }
  if (url.pathname === '/api/token') {
    if (typeof body.code !== 'string' || body.code === '') return answer({ error: 'bad_request' }, 400)
    params.code = body.code
    params.redirect_uri = url.origin + '/callback'
  } else {
    if (typeof body.refresh_token !== 'string' || body.refresh_token === '') return answer({ error: 'bad_request' }, 400)
    params.grant_type = 'refresh_token'
    params.refresh_token = body.refresh_token
  }
  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'commit.gocoder.io' },
    body: JSON.stringify(params),
  })
  const data = await response.json().catch(function () { return null })
  if (!response.ok || !data) return answer({ error: 'github_unavailable' }, 502)
  if (data.error) return answer({ error: data.error, error_description: data.error_description }, 400)
  return answer({
    access_token: data.access_token,
    expires_in: data.expires_in,
    refresh_token: data.refresh_token,
    refresh_token_expires_in: data.refresh_token_expires_in,
  }, 200)
}

function answer(data, status) {
  return new Response(JSON.stringify(data), {
    status: status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  })
}
