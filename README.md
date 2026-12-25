# GoCoder

GoCoder — A development environment for AI agents, built into the browser.

Give any browser-capable AI agent a filesystem, runtime, build system, and test environment. Let it write software, evaluate its work, and iteratively improve the result. No installation or development server required.

Try it at **[gocoder.io](https://gocoder.io)**.

## How it works

- **The Go runner** is [yaegi v2](https://github.com/traefik/yaegi), a Go interpreter, compiled to WebAssembly (`gocoder.wasm`). The page downloads it once and runs your programs locally. It uses Go's own parser and type checker, so programs are checked as the Go compiler checks them, and generics and the newer standard library work.
- **Packages** you import are downloaded from the Go module proxy ([proxy.golang.org](https://proxy.golang.org)), which allows requests from any web page, and unpacked into `/home/src`. Run does this for whatever a program imports, and for what those packages import (`modules.go`). You get the latest version, or the one in a `go.mod` in the program's folder. To read a package's code, click the box icon (**Add package**) above the file list, or open it from the address bar: `gocoder.io/app/#github.com/google/uuid`. Packages that need C code do not work.
- **Other websites** can be fetched with `net/http`, but a browser refuses sites that do not allow requests from other pages. For those, put the proxy in front of the address: `http.Get(os.Getenv("PROXY") + "https://example.com/")`. **Options**, next to Run, chooses the proxy: GoCoder's, your own or none (`web/app/js/options.js`). See [proxy/README.md](proxy/README.md).
- **JavaScript**: a program can use `syscall/js` to run JavaScript in the browser and to work with the page (`syscall_js_wasm.go`). It is the GoCoder page itself, with your files, so run JavaScript that you do not trust in a sandboxed iframe.
- **Files** live in memory in the page, in [easyfs.js](https://github.com/gocoderio/easyfs) (`web/app/wasm/easyfs.js`). Go compiled for the browser sends every file operation to it, so programs can use `os.ReadFile`, `os.WriteFile`, `filepath.Walk` and the rest of the standard library as usual.
- **Files**: a program runs in its own folder, so a file that it makes is listed next to `main.go`. GoCoder plays videos and sound and shows pictures (`web/app/js/fileview.js`): after a run there is a button for each one that the program made. Other files that are not text can be downloaded.
- **Share**: the Share button copies a link that opens the program in GoCoder with what it printed (`web/app/js/share.js`). The link holds all of it, in the part after `#`, which a browser does not send to the server. Opening a link does not run the program.
- **Back to the original**: when a program does not compile and the user has changed the file with the error, GoCoder offers to show the changes and to restore that file (`web/app/js/restore.js`). The original is the built-in file, or the one in the version of the module that was downloaded.
- **Saving**: `web/app/wasm/filestore.js` saves the files under `/home` that differ from the built-in examples in the browser's IndexedDB, and puts them back when the page loads. The ↺ button deletes them. They stay in that browser: nothing is sent anywhere.
- **The tour and example code** come from the Git submodules under `home/src` and are built into the binary.
- **Web pages**: Run on a file of a folder with an `index.html` builds a page in TypeScript, React and CSS and shows it in the place of the code, under the tabs **Code** and **Page** (`web/app/js/webpage.js`). [esbuild](https://esbuild.github.io), which is written in Go and compiled to WebAssembly, does that in the browser, which gets it at the first use. npm packages come from [esm.sh](https://esm.sh), in the versions of `package.json`. The page runs in a sandboxed frame that cannot reach GoCoder or your files. Tailwind 3 works; Tailwind 4 and other Vite plugins are not there. Try **Examples**, **Make a web page with React**.
- **Types and tests in TypeScript**: Run also checks the types, as `tsc --noEmit` does (`web/app/js/tscheck.js`), with TypeScript itself in a worker. It keeps what it knows, so a check after an edit takes a moment. **Test** runs the project's [Vitest](https://vitest.dev) tests with Vitest's own runner (`web/app/js/tstest.js`), each file in a worker or a page of its own inside a sandboxed frame without network. The npm packages for both come from the npm registry in the versions of `package-lock.json`, are checked against its checksums, and are kept in the browser (`web/app/js/npm.js`).
- **The page** is plain HTML and JavaScript with a CodeMirror editor, in `web/app`.

## Run tests

The **Test** button is there in a folder that has `_test.go` files. It runs them as `go test -v` does, with Go's own `testing` package: subtests, examples, benchmarks (`-bench .` in the arguments, under Options), the seeds of fuzz tests, `TestMain` and tests in package `x_test`. The keys of Run with Shift do the same. A test that panics ends the run, as in Go. `-race`, `-cover` and `-fuzz` do not work in the browser.

## Run Go from a script

The page has one function for scripts and tools that drive it, such as a browser extension or an AI assistant with a browser. It runs a program and gives back what happened as one value:

```js
await gocoder.run('package main\nfunc main() { println("hi") }')
// { id: "run-k3x9-1", ok: true, running: false, stdout: "", stderr: "hi\n", exitCode: 0, error: null, ms: 6 }
```

| Field | What it holds |
|---|---|
| `id` | Names this run, for `gocoder.wait` and `gocoder.link` |
| `ok` | `true` when the program compiled and ended without a panic or a non-zero exit |
| `running` | `true` when the program has not ended yet; `ok` and `exitCode` are then `null`. See `gocoder.wait` below |
| `stdout`, `stderr` | What the program printed. `stderr` ends with the error text the Run button shows |
| `exitCode` | `0`, or `1` for a compile error, `2` for a panic or a stopped program, or the program's own `os.Exit` code |
| `error` | `null`, or `{ kind, message, line }`. `kind` is `compile`, `panic`, `timeout`, `stopped`, `exit`, `test` or `internal`. `line` is the source line, or `null` when it is not known, and `file` is the file it is in. A `compile` error also has `errors`, a list of `{ file, line, column, message }`. A `timeout` also has a `hint`, which says how to give the program longer |
| `queued` | Only there when the program has not started yet: how many programs it waits for |
| `hint` | What to do next, when there is something: how to wait for the program, how to use the proxy after a browser refused a fetch, or why a string with a line break in it does not compile |
| `files` | The files that the program made or changed in its folder or in `/tmp`, as a list of `{ path, bytes, type }`, and the older `name` and `size` with the same values. See `gocoder.file` below |
| `network` | The requests that the program made, as a list of `{ method, url, status, ms, viaProxy, error }`, at most 100. `url` is without its query, which often holds a key. The list stays in the page (`web/app/wasm/network.js`) |
| `project`, `saved` | Only there for a project: its name, and whether the browser has saved its files |
| `undone` | Only there when a run with `saveOnlyIfOk` failed: `true` when the former files are back, or `false` when some of them were changed while the program ran, and were left alone |
| `ms` | How long it took to compile and run the program, without downloading packages |

A second argument takes options: `{ args: 'a "b c"' }` gives the program a command line, and `{ show: true }` also opens the source in the editor and shows the result on the page. Without `show`, the page stays as it was. `{ timeout: 20000 }` lets the program run for 20 seconds instead of 5. `{ stdin: '42\n' }` is what the program reads from `os.Stdin`; on the page, that is Input under Options.

- `gocoder.ready` is a promise that resolves when the engine has loaded. `gocoder.run` waits for it, so there is no need to.
- For several files, the first argument is an object such as `{ 'go.mod': …, 'main.go': …, 'calc/calc.go': … }`. Packages in folders import each other by the module path in `go.mod`. `{ folder: 'cmd/app' }` runs or tests another folder than the top one.
- `gocoder.format(source)` formats a file as `gofmt` does. `gocoder.version` changes when the page does, `gocoder.info()` gives the Go version and the limits, and `gocoder.help()` gives `llms.txt`. `gocoder.help('quick')` gives its first part, and `gocoder.help({ since: version })` the list of changes at its end, from the day of that version on. Add to that list when something changes for scripts.
- `gocoder.test(source, tests, options)` runs the tests in `tests`, the text of a `_test.go` file, as `go test -v` does. Its result also has `tests`, a list of `{ name, result, ms }` with `pass`, `fail` or `skip` as the result. When tests fail, `error.kind` is `test`. `{ args: '-run TestAdd' }` passes flags of `go test`.
- Calls run one at a time, in the order they were made. A call that waits for its turn says so with `queued`. With `{ replace: true }` it does not wait: the program that runs is stopped, and the ones that wait are dropped.
- Without a project, the files are in `/home/src/gocoder-run`, the source as `main.go` and tests as `main_test.go`. Each call removes the Go files of the one before. See [Projects](#projects) to keep them.
- A program that is still running after `timeout` milliseconds (5000 when not given, at most 600000) is stopped, and `error.kind` is `timeout`. Downloading packages and compiling do not count; compiling has a limit of 30 seconds of its own. What the program printed until then is in `stdout`. The Run button stops a program after 5 seconds, and then offers to run it again with another limit, which it keeps until the page is reloaded.
- `gocoder.stop()` stops the program that is running, whoever started it, and the ones that wait for their turn, and returns whether there were any. Their `gocoder.run` calls then resolve with `error.kind` `stopped`. On the page, the Run button is a Stop button while a program runs.
- Tools that drive a page give up on a call after a while. So `gocoder.run` returns after 25 seconds even when the program has not ended, with `running: true`, what was printed so far and a `hint`. The program goes on: `await gocoder.wait(id)` waits for it again, and gives its result once it has ended, also when other programs were run after it. `gocoder.wait(id, 0)` tells at once how it is doing. Without an `id` it is about the last program. `{ wait: 10000 }` and `gocoder.wait(id, 10000)` return sooner, and `{ wait: Infinity }` waits until the program ends.
- `await gocoder.file('out.png')` gives a file that the last program made: `{ path, bytes, type, text }`, or `base64` instead of `text` when it is not text. `{ files: true }` puts the contents in the result of `gocoder.run` itself. A file that is too large has `tooLarge: true` instead of its contents: the limit is 10 MB for `gocoder.file` and 1 MB for each file in a result.
- `await gocoder.link(id)` gives a web address that opens the program in GoCoder with what it printed (`web/app/js/share.js`). It holds the files, the arguments, the input and the last 4000 characters of `stdout` and of `stderr`, in the part after `#`, which a browser does not send to the server. Opening it does not run the program.
- In a browser with [WebMCP](https://webmachinelearning.github.io/webmcp/), the page offers the same as tools, for AI agents that cannot run JavaScript in a page: `run_go`, `test_go`, `wait_for_go`, `stop_go`, `read_go_file`, `link_to_go`, `list_go_projects`, `read_go_project` and `delete_go_project` (`web/app/js/webmcp.js`). Chrome has it behind `chrome://flags/#enable-webmcp-testing`. For visitors without the flag, the site needs a token of [Google's origin trial](https://developer.chrome.com/blog/ai-webmcp-origin-trial).
- [`llms.txt`](https://gocoder.io/llms.txt) (`web/llms.txt`) describes these calls for AI assistants. The page links to it. Keep it up to date with this section.

### Projects

A script can keep programs, and come back to them after the page is reloaded (`web/app/js/projects.js`). Each project is a folder, `/home/src/projects/<name>`:

```js
await gocoder.run({ 'main.go': source }, { project: 'word-count' })  // saves the files in it, and runs
await gocoder.run({ project: 'word-count' })                          // runs what is saved
await gocoder.projects.list()                                         // [{ name, files, modified, lastRun }]
await gocoder.projects.files('word-count')                            // { 'main.go': '…' }
await gocoder.projects.write('word-count', { 'util.go': util })       // adds or replaces these files only
await gocoder.projects.remove('word-count', ['util.go'])              // without the list: the whole project
```

The files stay in the project when the program fails, and `lastRun` then says so. With `{ project: 'word-count', saveOnlyIfOk: true }` the former files are put back instead.

`gocoder.projects.create(name, files)` makes one without running it. A mistake, such as a wrong name, is in the result as `{ ok: false, error: { kind, message }, hint }`, and is not thrown. [`llms.txt`](web/llms.txt) has the kinds.

What a script runs stays out of the user's own files:

- `gocoder.projects` only changes folders that it has made itself, which `fileStore` remembers. A folder in `/home/src/projects` that the user has made is left alone.
- A program that a script runs can write only in its own folder, which is `gocoder-run` or that of its project, and in `/tmp`. Elsewhere it gets "Permission denied" (`web/app/wasm/fileguard.js`). What the user runs with the Run button has no such limit. It prevents accidents, not attacks: a program that uses `syscall/js` can do what the page can.
- Modules that a program imports are still downloaded into `/home/src`, as for the Run button. One that the user has changed is not replaced by another version (`modules.go`).
- The file list marks these folders with **AI**.

To check all this, and the rest of what scripts get, in a browser, run `await import('/check-projects.js?' + Date.now())` in the console of the page. It is [`scripts/check-projects.js`](scripts/check-projects.js), which the build puts on the site.

## Build GoCoder in GoCoder

**Examples → Build GoCoder in GoCoder** opens GoCoder's own source. **Run** compiles it in the browser, with no server, and links to the GoCoder that comes out. Without a change, it says whether that is the same, byte for byte, as the one you are using. From a script, it is `gocoder.self`: see [llms.txt](web/llms.txt).

- `scripts/selfbuild.go` puts in `./site/self` what that needs: Go's compiler and linker, built for the browser, the source, and the packages that GoCoder uses, such as the standard library and yaegi, already compiled. They are 59 MB, which the browser gets the first time.
- `web/app/wasm/gobuild.js`, a worker, runs the compiler on GoCoder's own Go files, and then the linker, on files in memory.
- `web/preview/sw.js`, a service worker, shows the result at `/preview/app/`. The files it gives are in the cache of the browser, so nobody else sees them. A preview has its own database for the user's files, so it cannot change those of GoCoder itself.
- A change to the page needs no compiler, so its preview is there at once.

The packages are not compiled in the browser. Go's compiler for WebAssembly stops with "memory access out of bounds" on two large ones of yaegi, `stdsyms` and `vm`.

To check it, run `CHECK_BUILD = true` and then the check above.

## Build and run it

You need `git`, `python3`, `perl` and [Go](https://go.dev/dl/) 1.21 or newer. GoCoder builds with Go 1.26, which an older Go downloads by itself the first time. To deploy, you also need Node.js for `npx`.

```bash
git clone --recurse-submodules https://github.com/gocoderio/gocoder.git
cd gocoder
./scripts/build.sh             # builds the site into ./site
./scripts/serve.sh             # serves it at http://localhost:8080/app/
```

If you cloned without `--recurse-submodules`, fetch the example code with `git submodule update --init`.

To only use GoCoder on your own computer, there is no need to build it: `go run github.com/gocoderio/gocoder/local@latest` serves it together with a proxy that uses your own internet connection. See [local/README.md](local/README.md).

## Change it

| To change | Edit | Then |
|---|---|---|
| The page, editor or output | `web/app/index.html`, `web/app/js/wasmin/cc.js` | `./scripts/build.sh` |
| How programs are run | `gocoder.go`, `gocoder_wasm.go` | `./scripts/build.sh`, and test with the command below |
| The tour lessons | the [gocoderio/tour](https://github.com/gocoderio/tour) submodule | `./scripts/build.sh` |
| How files are saved in the browser | `web/app/wasm/filestore.js` | `./scripts/build.sh` |
| How GoCoder makes Mac apps | `web/app/js/macapp.js`, `web/app/wasm/macbuild.js`, `mac/`, `scripts/macbuild.go` | `./scripts/build.sh` |
| How GoCoder builds itself | `web/app/js/self.js`, `web/app/wasm/gobuild.js`, `web/preview/sw.js`, `scripts/selfbuild.go` | `./scripts/build.sh` |
| GitHub: the sign-in, and where GoCoder may commit | `commit/` | `node --test commit/page.test.mjs`, and deploy it as its README says |
| Web pages in TypeScript | `web/app/js/webpage.js`; `scripts/esbuild.sh` has the version of esbuild | `./scripts/build.sh` |
| Types and tests in TypeScript | `web/app/js/tscheck.js`, `web/app/js/typecheck.worker.js`, `web/app/js/tstest.js`, `web/app/js/npm.js`. The versions of TypeScript and Vitest are at the top of the first and third | `./scripts/build.sh` |
| What scripts can call | `window.gocoder` in `web/app/index.html`, `web/app/js/projects.js` | `./scripts/build.sh`, and `scripts/check-projects.js` in the browser |
| The browser file system | `web/app/wasm/easyfs.js`, a copy of [easyfs](https://github.com/gocoderio/easyfs)'s `js/easyfs.js` | `./scripts/build.sh` |
| The Examples menu | `EXAMPLES` in `web/app/index.html` | `./scripts/build.sh` |

Run the Go tests (natively; the example code is unpacked into a temporary folder). They run small programs through the runner and every tour lesson that has an answer. Build first: the tests use the example code and the copy of yaegi that the build makes.

```bash
./scripts/build.sh
go test .
```

### The yaegi copy

yaegi does not support the browser, so GoCoder builds with its own copy of it, in `./.yaegi` (not checked in). `scripts/yaegi.sh` makes the copy from the released yaegi and adds the files in `yaegi_js/`:

| File | Why |
|---|---|
| `go1_26_std_js_wasm.gz`, `zz_gocoder_js_wasm.go.txt` | The types of Go's standard library for the browser. yaegi cannot load a program without them. Made by `scripts/yaegi-jsdata.sh`, with yaegi's own generator |
| `getg_other.go.txt`, `getg_wasm.s.txt` | A fast way to tell goroutines apart. With yaegi's own, `sort.Slice` of 10,000 numbers took 11 seconds in the browser; with this it takes a tenth of a second |
| `yield.go.txt` | Lets timers and the page run while a program computes, so that it can be stopped. `scripts/yaegi.sh` also changes two lines of yaegi's `vm/budget.go` to call it |
| `module.go.txt` | Finds the packages of a module whose folder has another name than the module. `scripts/yaegi.sh` changes one line of yaegi's `vm/gopath.go` to call it |
| `testing.go.txt` | What running tests needs: it loads `_test.go` files, and keeps a test that panics from stopping GoCoder. `scripts/yaegi.sh` adds the calls to it |
| `testlog.go.txt` | Gives the messages of a test the line numbers of the program. This is the fix offered to yaegi in [issue 1788](https://github.com/traefik/yaegi/issues/1788); remove it when a yaegi release has it |

GoCoder is also built with a copy of Go, in `./.goroot`, that has three lines changed: two in the `reflect` package, without which programs that use large packages can crash Go in the browser, and one in `syscall`, which makes printing about five times as fast. `scripts/goroot.sh` makes it and explains why.

To move to a newer yaegi or Go release, change `YAEGI_VERSION` in `scripts/yaegi.sh` or the `go` line in `go.mod`, run `scripts/yaegi-jsdata.sh`, then build.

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
npx wrangler@4 login                                                        # once
npx wrangler@4 pages project create your-project --production-branch main --force  # once. --force makes it a Pages project, not a Worker
PAGES_PROJECT=your-project ./scripts/deploy.sh                              # without PAGES_PROJECT it deploys gocoder.io's project
```

For gocoder.io itself, a change goes to the branch `test` first. `./scripts/deploy-test.sh` then gets the newest commit of that branch, builds it, runs the Go tests, and puts it on https://test.gocoder.io/app/ in under a minute, or leaves that site as it is when something fails. A push alone does not change the site. When the change is good there, it goes to `main`, and `./scripts/build.sh` and `./scripts/deploy.sh` put it on gocoder.io.

Cloudflare keeps earlier deployments, so you can roll back from the dashboard.

## Project layout

| Path | What it is |
|---|---|
| `gocoder.go`, `gocoder_wasm.go` | The Go side: runs programs with yaegi and connects them to the page |
| `testrun.go` | Runs the tests of a folder |
| `syscall_js_wasm.go` | Lets programs use `syscall/js` |
| `modules.go` | Downloads the packages a program imports |
| `proxy` | The proxy at proxy.gocoder.io, for fetching from sites that do not allow requests from a web page |
| `files.go` | Where GoCoder reads and writes files (through Go's `os` package) |
| `gocoder_native.go`, `gocoder_test.go` | A command-line build of the runner, used by the tests |
| `web/` | The site: `web/app` is the page, editor, scripts and styles. The build copies it to `./site` and adds the binary |
| `home/src` | Example code and the Go tour (submodules), built into the binary |
| `yaegi_js/` | The files GoCoder adds to yaegi so that it runs in the browser |
| `scripts/` | Build, serve and deploy scripts |

## History

Go compiled for the browser sends file operations to a JavaScript object, `globalThis.fs`. GoCoder's first file system (2022) filled in the placeholder that Go's `wasm_exec.js` provides, but files were not handled reliably. So GoCoder moved its file system into Go itself, with its own fork of the Go 1.20.1 toolchain:

- [easyfs](https://github.com/gocoderio/easyfs) was vendored into Go's standard library.
- The `os` package was changed so that, in the browser, opening, creating, reading, writing, listing and stat-ing files, and the working directory, all used easyfs. So did `syscall`'s browser file layer, and `io/fs` and `path/filepath` for walking folders.
- Setting `FS=easyfs` switched the same code on natively, so the tests ran against easyfs outside the browser too.
- Tracing of every file system call, including during Go's own bootstrap build, could be switched on for debugging.

The patch touched 22 files in Go's source, and GoCoder ran on this toolchain for several years. That version is tagged [`patched-go-1.20.1`](https://github.com/gocoderio/gocoder/tree/patched-go-1.20.1), with the 1,810-line patch in [`toolchain/go1.20.1-gocoder.patch`](https://github.com/gocoderio/gocoder/blob/patched-go-1.20.1/toolchain/go1.20.1-gocoder.patch).

The cause turned out to be the placeholder's flag constants: they are all `-1`, so every file opened for writing looked as if it should be created, emptied and appended to, all at once. Reported to Go as [golang/go#83965](https://github.com/golang/go/issues/83965). With that understood, the patch was replaced by `easyfs.js`, a complete `globalThis.fs`, and GoCoder now builds with standard Go.

## License

[Apache 2.0](LICENSE)
