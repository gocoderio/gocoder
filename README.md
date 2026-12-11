# GoCoder

GoCoder is a Go development environment that runs entirely in your web browser. Write Go, run it, and work through the Go tour without installing anything and without a server: the code runs on your own machine, and keeps working offline once the page has loaded.

Try it at **[gocoder.io](https://gocoder.io)**.

## How it works

- **The Go runner** is [yaegi](https://github.com/traefik/yaegi), a Go interpreter, compiled to WebAssembly (`gocoder.wasm`). The page downloads it once and runs your programs locally.
- **Files** live in memory in the page, in [easyfs.js](https://github.com/gocoderio/easyfs) (`web/app/wasm/easyfs.js`). Go compiled for the browser sends every file operation to it, so programs can use `os.ReadFile`, `os.WriteFile`, `filepath.Walk` and the rest of the standard library as usual, with an unmodified Go.
- **The tour and example code** come from the Git submodules under `home/src` and are built into the binary.
- **The page** is plain HTML and JavaScript with a CodeMirror editor, in `web/app`.

## Build and run it

You need `git`, `zip`, `python3` and [Go](https://go.dev/dl/) (tested with Go 1.24). To deploy, you also need Node.js for `npx`.

```bash
git clone --recurse-submodules https://github.com/gocoderio/gocoder.git
cd gocoder
./scripts/build.sh             # builds the site into ./site
./scripts/serve.sh             # serves it at http://localhost:8080/app/
```

If you cloned without `--recurse-submodules`, fetch the example code with `git submodule update --init`.

## Change it

| To change | Edit | Then |
|---|---|---|
| The page, editor or output | `web/app/index.html`, `web/app/js/wasmin/cc.js` | `./scripts/build.sh` |
| How programs are run | `gocoder.go`, `gocoder_wasm.go` | `./scripts/build.sh`, and test with the command below |
| The tour lessons | the [gocoderio/tour](https://github.com/gocoderio/tour) submodule | `./scripts/build.sh` |
| The browser file system | `web/app/wasm/easyfs.js`, a copy of [easyfs](https://github.com/gocoderio/easyfs)'s `js/easyfs.js` | `./scripts/build.sh` |

Run the Go tests (natively; the example code is unpacked into a temporary folder):

```bash
GOFLAGS=-mod=vendor go test .
```

### Debug logging and switches

Diagnostic logging is built in but off, so the browser console stays quiet. Turn it on where you need it:

| Switch | Where | Logs |
|---|---|---|
| `DEBUG` | `web/app/js/wasmin/cc.js` | what the page does: runs, file loads, menu and editor events |
| `debug` | `debug.go` | the Go side: how each program is loaded and run |

The "Help" box, which answers questions about your code with AI, is turned off because the static site has no AI backend. It is controlled by `AI_ENABLED` in `web/app/js/wasmin/cc.js`.

## Deploy it

The site is static, so it can be hosted anywhere. The scripts deploy it to [Cloudflare Pages](https://pages.cloudflare.com):

```bash
npx wrangler@4 login                            # once
PAGES_PROJECT=your-project ./scripts/deploy.sh  # without PAGES_PROJECT it deploys gocoder.io's project
```

Cloudflare keeps earlier deployments, so you can roll back from the dashboard.

## Project layout

| Path | What it is |
|---|---|
| `gocoder.go`, `gocoder_wasm.go` | The Go side: runs programs with yaegi and connects them to the page |
| `files.go` | Where GoCoder reads and writes files (through Go's `os` package) |
| `gocoder_native.go`, `gocoder_test.go` | A command-line build of the runner, used by the tests |
| `web/` | The site: `web/app` is the page, editor, scripts and styles. The build copies it to `./site` and adds the binary |
| `home/src` | Example code and the Go tour (submodules), built into the binary |
| `scripts/` | Build, serve and deploy scripts |
| `NOTES.md` | Development notes |

## License

[Apache 2.0](LICENSE)
