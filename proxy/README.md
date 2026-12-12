# proxy.gocoder.io

A browser only lets a page fetch from sites that allow it. This proxy lets Go programs that run in GoCoder fetch from the others. It is a Cloudflare Worker. Put the address after the slash:

```
https://proxy.gocoder.io/https://example.com/data.csv
```

A program finds the first part in the environment variable `PROXY`:

```go
resp, err := http.Get(os.Getenv("PROXY") + "https://example.com/data.csv")
```

Outside the browser GoCoder does not set `PROXY`, so the same line fetches directly. The address is the global variable `PROXY` in `web/app/index.html`.

Many APIs allow requests from any page. Those do not need the proxy.

## Privacy

**The proxy never logs headers, addresses or request contents.** They can hold people's passwords and API keys. `worker.js` writes nothing to the console, `wrangler.jsonc` keeps Cloudflare's logs and traces off, and a test checks both. Do not turn them on in the Cloudflare dashboard either.

What a program sends through the proxy does pass through Cloudflare on its way, API keys included.

## Rules

- Only for pages on gocoder.io (`ALLOWED_ORIGINS` in `wrangler.jsonc`). This stops other websites. A script can pretend to be a page, which is what the limits are for.
- 120 requests a minute for each IP address (`ratelimits` in `wrangler.jsonc`). Cloudflare counts this separately in each of its locations, and roughly.
- 100 MB for each response, and only `GET`, `HEAD` and `POST`.
- Only public websites over https, on the standard port. `BLOCKED_SITES` in `worker.js` is the place for sites that should not be fetched.
- Cookies are removed in both directions. Other headers a program sets, such as `Authorization`, are passed on, but not when the site redirects to another one.

The proxy's own errors have the header `X-Proxy-Error: 1` and say what is wrong.

## Test and deploy

```
node --test proxy/worker.test.mjs
cd proxy && npx wrangler@4 dev       # runs it on your machine
cd proxy && npx wrangler@4 deploy    # to your Cloudflare account
```

`deploy` makes or replaces the Worker called `gocoder-proxy`. The domain is connected to a Worker in the Cloudflare dashboard.
