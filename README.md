# GoCoder

GoCoder is a Go development environment that runs entirely in your web browser. Write Go, run it, and work through the Go tour without installing anything and without a server: the code runs on your own machine, and keeps working offline once the page has loaded.

Try it at **[gocoder.io](https://gocoder.io)**.

## How it works

- **The Go runner** is [yaegi](https://github.com/traefik/yaegi), a Go interpreter, compiled to WebAssembly (`gocoder.wasm`). The page downloads it once and runs your programs locally.
- **Files** live in an in-memory file system ([easyfs](https://github.com/gocoderio/easyfs)), so programs can use `os.ReadFile`, `os.WriteFile`, `filepath.Walk` and the rest of the standard library as usual.
- **A patched Go 1.20.1** makes that possible: its `os`, `syscall` and `io/fs` packages are changed to use easyfs when running in the browser. The changes are in [`toolchain/go1.20.1-gocoder.patch`](toolchain/go1.20.1-gocoder.patch).
- **The tour and example code** come from the Git submodules under `home/src` and are built into the binary.
- **The page** is plain HTML and JavaScript with a CodeMirror editor, in `server/www/app`.

## Build and run it

You need `git`, `zip`, `python3` and an installed Go (any version from 1.17.13 on; it is only used to build the patched Go). To deploy, you also need Node.js for `npx`.

```bash
git clone --recurse-submodules https://github.com/dougwatson/gocoder.git
cd gocoder
./scripts/build-toolchain.sh   # builds the patched Go 1.20.1 into ./goroot (once, about a minute)
./scripts/build.sh             # builds the site into ./site
./scripts/serve.sh             # serves it at http://localhost:8080/app/
```

If you cloned without `--recurse-submodules`, fetch the example code with `git submodule update --init`.

## Change it

| To change | Edit | Then |
|---|---|---|
| The page, editor or output | `server/www/app/index.html`, `server/www/app/js/wasmin/cc.js` | `./scripts/build.sh` |
| How programs are run | `gocoder.go`, `gocoder_wasm.go` | `./scripts/build.sh` |
| The tour lessons | the [gocoderio/tour](https://github.com/gocoderio/tour) submodule | `./scripts/build.sh` |
| The patched Go itself | files in `goroot/src` | see below |

To change the patched Go, edit `goroot/src`, rebuild it with `(cd goroot/src && ./make.bash)`, and save your changes back into the patch so others get them:

```bash
git -C goroot diff --binary > toolchain/go1.20.1-gocoder.patch
```

`./scripts/build-toolchain.sh` rebuilds `goroot` from scratch whenever the patch changes.

The "Help" box, which answers questions about your code with AI, is turned off because the static site has no AI backend. It is controlled by `AI_ENABLED` in `server/www/app/js/wasmin/cc.js`.

## Deploy it

The site is static, so it can be hosted anywhere. The scripts deploy it to [Cloudflare Pages](https://pages.cloudflare.com):

```bash
npx wrangler login                              # once
PAGES_PROJECT=your-project ./scripts/deploy.sh  # without PAGES_PROJECT it deploys gocoder.io's project
```

Cloudflare keeps earlier deployments, so you can roll back from the dashboard.

## Project layout

| Path | What it is |
|---|---|
| `gocoder.go`, `gocoder_wasm.go` | The Go side: runs programs with yaegi and connects them to the page |
| `server/www/app` | The web app: page, editor, scripts and styles |
| `home/src` | Example code and the Go tour (submodules), built into the binary |
| `toolchain/` | The patch that turns Go 1.20.1 into GoCoder's toolchain |
| `scripts/` | Build, serve and deploy scripts |
| `server/main.go` | An older server version with accounts and payments, not used by the static site |
| `NOTES.md` | Development notes |

## License

[Apache 2.0](LICENSE)
