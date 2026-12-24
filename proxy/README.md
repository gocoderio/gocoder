# proxy.gocoder.io

A browser only lets a page fetch from sites that allow it. This proxy lets Go programs that run in GoCoder fetch from the others. It is a Cloudflare Worker. Put the address after the slash:

```
https://proxy.gocoder.io/https://example.com/data.csv
```

A program finds the first part in the environment variable `PROXY`:

```go
resp, err := http.Get(os.Getenv("PROXY") + "https://example.com/data.csv")
```

Outside the browser GoCoder does not set `PROXY`, so the same line fetches directly. The address is `DEFAULT_PROXY` in `web/app/js/options.js`.

Many APIs allow requests from any page. Those do not need the proxy.

## Use another proxy

The easiest is to run GoCoder on your own computer, which comes with a proxy: see [local/README.md](../local/README.md). It works in Safari too.

**Options**, next to Run in GoCoder, has a field for the address of your own proxy, and a button that tests it. The browser remembers it. Any proxy works that:

- takes the address to fetch after its own, like this one, also when its own ends in `=`, as in `https://my-proxy.example/?url=`
- answers with `Access-Control-Allow-Origin` for https://gocoder.io
- uses https, or runs on your own computer (`http://localhost:8787/`): then Chrome asks for permission the first time, and Safari does not allow it

Proxies that a browser or a computer is set up to use, with a port and a password, do not work: a web page cannot use those.

## Privacy

**The proxy never logs headers, addresses or request contents.** They can hold people's passwords and API keys. `worker.js` writes nothing to the console, `wrangler.jsonc` keeps Cloudflare's logs and traces off, and a test checks both. Do not turn them on in the Cloudflare dashboard either.

What a program sends through the proxy does pass through Cloudflare on its way, API keys included.

## Rules

- Only for pages on gocoder.io and test.gocoder.io (`ALLOWED_ORIGINS` in `wrangler.jsonc`). This stops other websites. A script can pretend to be a page, which is what the limits are for.
- 120 requests a minute for each IP address (`ratelimits` in `wrangler.jsonc`). Cloudflare counts this separately in each of its locations, and roughly.
- 100 MB for each response, and only `GET`, `HEAD`, `POST`, `PUT`, `PATCH` and `DELETE`.
- Only public websites over https, on the standard port. `BLOCKED_SITES` in `worker.js` is the place for sites that should not be fetched.
- Cookies are removed in both directions. Other headers a program sets, such as `Authorization`, are passed on, but not when the site redirects to another one.

The proxy's own errors have the header `X-Proxy-Error: 1` and say what is wrong.

## Test and deploy

```
node --test proxy/worker.test.mjs
cd proxy && npx wrangler@4 dev       # runs it on your machine
cd proxy && npx wrangler@4 deploy    # to your Cloudflare account
```

`deploy` replaces the Worker called `gocoder-proxy` and connects proxy.gocoder.io to it.
