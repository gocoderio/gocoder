# GoCoder on your own computer

```
go run github.com/gocoderio/gocoder/local@latest
```

Then open http://localhost:7878/app/. You need [Go](https://go.dev/dl/) 1.22 or newer, and nothing else.

It is the same GoCoder as on [gocoder.io](https://gocoder.io/app/), with one difference: `$PROXY` is a proxy on your own computer. So what your programs fetch goes out through your own internet connection, and not through proxy.gocoder.io. This works in every browser, Safari included.

Programs still run inside the browser, and cannot reach the files on your computer. The files you make in GoCoder are saved in the browser, separately from those on gocoder.io.

| Option | |
|---|---|
| `-port 8000` | Another port than 7878. The browser keeps separate files for each port |
| `-site ./site` | Use a build of GoCoder in this folder (`./scripts/build.sh` makes one) instead of the page on gocoder.io |
| `-private` | Let programs also fetch from your own computer and its private network |

To go through a proxy that your company or a provider gives you, with a port and maybe a password, set `HTTPS_PROXY` before you start it, and `HTTP_PROXY` for addresses that start with `http://`. The browser and the programs do not see the password.

## Safety

- **It never logs headers, addresses or request contents.** They can hold passwords and API keys.
- Only your own computer can reach it, and the proxy only answers GoCoder's own page. Other websites that you have open cannot use it.
- Programs cannot fetch from your own computer or your private network, such as a router, unless you start it with `-private`. When `HTTPS_PROXY` is set, that proxy looks up the names of sites, so it decides where they lead.
- Cookies are removed in both directions. When a site redirects to another one, only harmless headers go along.
- The page itself comes from gocoder.io each time, unless you use `-site`.

## Test and release

```
cd local && go test ./...
```

This folder is a Go module of its own, as `go run …@latest` does not work for GoCoder's own module, which replaces one of its dependencies. A release is a tag that starts with the folder: `local/v0.1.0`.
