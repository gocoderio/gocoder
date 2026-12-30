// Tests of web/app/js/projectbar.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

// Snapshot of github.com/gocoderio/mine/main.go with an 8-bit target and bounded search.
test('Mine example finds the first matching toy block', async t => {
  t.equal(projectExamples.mine.module, 'github.com/gocoderio/mine')
  const result = await gocoder.run(String.raw`package main

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"math/big"
	"math/bits"
	"time"
)

type Header struct {
	Version    uint32
	PrevBlock  [32]byte // internal byte order
	MerkleRoot [32]byte // internal byte order
	Time       uint32
	Bits       uint32
	Nonce      uint32
}

// 80-byte serialization exactly as Bitcoin hashes it
func (h *Header) Bytes() []byte {
	b := make([]byte, 80)
	binary.LittleEndian.PutUint32(b[0:], h.Version)
	copy(b[4:], h.PrevBlock[:])
	copy(b[36:], h.MerkleRoot[:])
	binary.LittleEndian.PutUint32(b[68:], h.Time)
	binary.LittleEndian.PutUint32(b[72:], h.Bits)
	binary.LittleEndian.PutUint32(b[76:], h.Nonce)
	return b
}

func dsha(b []byte) [32]byte { a := sha256.Sum256(b); return sha256.Sum256(a[:]) }

func reverse(b []byte) []byte {
	r := make([]byte, len(b))
	for i := range b {
		r[i] = b[len(b)-1-i]
	}
	return r
}

// Block hashes are displayed byte-reversed
func display(h [32]byte) string { return hex.EncodeToString(reverse(h[:])) }

func fromDisplay(s string) (out [32]byte) {
	b, _ := hex.DecodeString(s)
	copy(out[:], reverse(b))
	return
}

// "bits" is a compact float: 1 byte exponent, 3 bytes mantissa
func target(bitsField uint32) *big.Int {
	exp := bitsField >> 24
	mant := big.NewInt(int64(bitsField & 0xffffff))
	if exp < 3 { // small exponents drop low mantissa bytes
		return mant.Rsh(mant, uint(8*(3-exp)))
	}
	return mant.Lsh(mant, uint(8*(exp-3)))
}

func leadingZeroBits(h [32]byte) int {
	n := 0
	for i := 31; i >= 0; i-- { // most significant byte is last
		if h[i] == 0 {
			n += 8
			continue
		}
		return n + bits.LeadingZeros8(h[i])
	}
	return n
}

func main() {
	g := Header{
		Version:    1,
		MerkleRoot: fromDisplay("4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b"),
		Time:       1231006505,
		Bits:       0x1d00ffff,
		Nonce:      2083236893,
	}
	hash := dsha(g.Bytes())
	t := target(g.Bits)
	hv := new(big.Int).SetBytes(reverse(hash[:]))

	fmt.Println("=== Bitcoin genesis block ===")
	fmt.Println("mined at   :", time.Unix(int64(g.Time), 0).UTC().Format(time.RFC1123))
	fmt.Println("header hex :", hex.EncodeToString(g.Bytes()))
	fmt.Println("block hash :", display(hash))
	fmt.Printf("target     : %064x\n", t)
	fmt.Println("hash<target:", hv.Cmp(t) < 0, "  leading zero bits:", leadingZeroBits(hash))
	fmt.Println("matches the known genesis hash:",
		display(hash) == "000000000019d6689c085ae165831e934ff763ae46a2a6c172b3f1b60a8ce26f")

	// Expected work: Satoshi needed ~2^32 hashes on average at difficulty 1
	fmt.Printf("expected hashes at difficulty 1: ~%.2e\n\n", float64(uint64(1)<<32))

	// Now mine our own block on top of genesis, at a toy difficulty
	const want = 8
	b := Header{
		Version:    1,
		PrevBlock:  hash,
		MerkleRoot: dsha([]byte("hello from GoCoder")),
		Time:       uint32(time.Date(2026, 12, 12, 0, 0, 0, 0, time.UTC).Unix()),
		Bits:       0x1f0fffff,
	}
	fmt.Printf("=== Mining a toy block (need %d leading zero bits) ===\n", want)
	start := time.Now()
	buf := b.Bytes()
	var tries uint64
	for nonce := uint32(0); nonce < 2048; nonce++ {
		binary.LittleEndian.PutUint32(buf[76:], nonce)
		tries++
		h := dsha(buf)
		if leadingZeroBits(h) >= want {
			el := time.Since(start)
			fmt.Println("found nonce:", nonce)
			fmt.Println("block hash :", display(h))
			fmt.Printf("tries      : %d in %v (%.0f hashes/s)\n", tries, el.Round(time.Millisecond), float64(tries)/el.Seconds())
			fmt.Printf("at this speed, one real genesis-difficulty block would take ~%.1f hours\n",
				float64(uint64(1)<<32)/(float64(tries)/el.Seconds())/3600)
			break
		}
	}
}
`)
  t.ok(result.ok, result.error?.message)
  t.ok(result.stdout.includes('matches the known genesis hash: true'))
  t.ok(result.stdout.includes('found nonce: 701\nblock hash : 008b03c1d7613995526342a45839e71d4865e71ff0049d7be0c7f7817d9ba91c\ntries      : 702 '))
})

// github.com/dougwatson/ytd/main.go fetch and progress with a local stream client.
// Never run the live downloader as a prerequisite for a commit.
test('Downloader accepts complete bytes and rejects short streams and rate limits offline', async t => {
  t.equal(projectExamples.ytd.module, 'github.com/dougwatson/ytd')
  const result = await gocoder.run(String.raw`package main
import ("bytes"; "context"; "errors"; "fmt"; "io"; "net/http"; "strings")
type Client struct{ size int64; err error }
type Video struct{}
type Format struct{}
func (c *Client) GetStreamContext(ctx context.Context, v *Video, f *Format) (io.ReadCloser,int64,error) {
 return io.NopCloser(strings.NewReader("clip")),c.size,c.err
}
func ErrUnexpectedStatusCode(code int) error { return fmt.Errorf("status %d",code) }
func fetch(ctx context.Context, client *Client, video *Video, format *Format, what string) ([]byte, error) {
	stream, size, err := client.GetStreamContext(ctx, video, format)
	if err != nil {
		return nil, fmt.Errorf("downloading the %s: %w", what, err)
	}
	defer stream.Close()
	var data bytes.Buffer
	n, err := io.Copy(&data, io.TeeReader(stream, &progress{what: what, size: size}))
	fmt.Println()
	if errors.Is(err, ErrUnexpectedStatusCode(http.StatusForbidden)) {
		return nil, fmt.Errorf("YouTube stopped sending the %s after %.1f of %.1f MB. It does this after about one minute of a longer video", what, float64(n)/1e6, float64(size)/1e6)
	}
	if err != nil {
		return nil, fmt.Errorf("downloading the %s: %w", what, err)
	}
	if size > 0 && n != size {
		return nil, fmt.Errorf("downloading the %s: got %d of %d bytes", what, n, size)
	}
	return data.Bytes(), nil
}

// progress shows on one line how much was written to it.
type progress struct {
	what       string
	size, done int64
}

func (p *progress) Write(b []byte) (int, error) {
	p.done += int64(len(b))
	fmt.Printf("\r%-8s %.1f of %.1f MB", p.what, float64(p.done)/1e6, float64(p.size)/1e6)
	return len(b), nil
}


func main(){
 for _, c := range []Client{{4,nil},{7,nil},{0,errors.New("429 Too Many Requests")}} {
 data, err := fetch(context.Background(), &c, &Video{}, &Format{}, "picture")
 if err != nil { fmt.Println("rejected", len(data),err); continue }
 fmt.Println("received",string(data))
 }
}`)
  t.ok(result.ok, result.error?.message)
  t.deepEqual(result.stdout.split('\n').filter(line=>/^(received|rejected)/.test(line)), [
    'received clip',
    'rejected 0 downloading the picture: got 4 of 7 bytes',
    'rejected 0 downloading the picture: 429 Too Many Requests'
  ])
})


test('Examples offers every demo and routes each selection through checkout', async function(t) {
  const pick = document.querySelector('#activeProject')
  pick.dispatchEvent(new Event('focus'))
  const options = Array.from(pick.querySelectorAll('optgroup[label="Examples"] option'))
  const repos = ['gocoderio/tour','google/uuid','shopspring/decimal','xlab/treeprint','mitchellh/go-wordwrap','gocoderio/mine','Go standard library','dougwatson/ytd','gocoderio/gocoder']
  t.deepEqual(options.map(o=>o.title), repos.map(r=>r.includes('/') ? 'github.com/'+r : r))
  const expected = {
    hello: /^Hello, World!$/,
    uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    decimal: /^decimal: 0\.3\nfloat64: 0\.30000000000000004$/,
    treeprint: /src[\s\S]+main\.go[\s\S]+go\.mod[\s\S]+README\.md/,
    wordwrap: /^The quick brown\nfox jumps over\nthe lazy dog$/
  }
  for (const option of options) {
    const id = option.value.slice(8), item = projectExamples[id]
    t.equal(option.text, item.text)
    let calls = 0
    await selectExample(id, async (name, remote, request, demo)=>{
      calls++
      if (expected[id]) {
        t.equal(name,id)
        if (id !== 'hello') t.ok(demo.code.includes('"'+option.title+'"'))
        const result = await gocoder.run(demo.code)
        t.ok(result.ok && expected[id].test(result.stdout.trim()), id + ': ' + (result.error?.message || result.stdout))
      } else if (id === 'self') {
        t.equal(name,'gocoder')
        t.ok(demo === projectExamples.self)
      } else t.deepEqual(remote,{host:'github.com',repo:option.title.slice(11)})
    })
    t.equal(calls,1)
  }
})

test('YouTube prompt validates input and drops stale submissions without network access', t => {
  const calls = []
  let state = 'original'
  const form = videoPrompt(() => state, video => calls.push(video))
  const input = form.querySelector('input')
  function submit(value) {
    input.value = value
    input.dispatchEvent(new Event('input'))
    form.dispatchEvent(new Event('submit', {cancelable:true}))
  }
  submit('https://example.org/wrong')
  t.equal(calls.length, 0)
  t.ok(!input.validity.valid)
  submit(' abcdefghijk ')
  submit('https://youtu.be/abcdefghijk')
  t.equal(calls.join(','), 'abcdefghijk,https://youtu.be/abcdefghijk')
  state = 'changed'
  submit('abcdefghijk')
  t.equal(calls.length, 2)
})

test('Example settings only affect Mine and YTD on GitHub', t => {
  const opts = (repo, args = '', timeout = DEFAULT_TIMEOUT, host = 'github.com') => exampleRunOptions({host, repo}, args, timeout)
  t.equal(opts('gocoderio/mine').timeout, 120000)
  t.equal(opts('gocoderio/mine', '', 30000).timeout, 30000)
  t.equal(opts('gocoderio/mine', '', DEFAULT_TIMEOUT, 'gitlab.com').timeout, DEFAULT_TIMEOUT)
  t.ok(opts('dougwatson/ytd').needsVideo)
  t.ok(!opts('dougwatson/ytd', 'abcdefghijk').needsVideo)
  t.ok(!opts('other/ytd').needsVideo)
})

test('Example trust cancellation, fresh demo files and non-destructive GoCoder reopen', async function(t) {
  const bound = [], opened = [], fresh = []
  t.stub(checkout, 'bind', name => bound.push(name))
  t.stub(window, 'showCheckout', (name, path) => opened.push([name,path]))
  t.stub(window, 'openSelf', async reset => fresh.push(reset))
  let answer = ''
  t.stub(HTMLDialogElement.prototype, 'showModal', function() { this.returnValue = answer; this.onclose() })
  const before = easyfs.exists('/' + projectFolder('uuid'))
  await selectExample('uuid')
  t.equal(bound.length,0)
  t.equal(opened.length,0)
  answer = 'open'
  await selectExample('uuid')
  const name = bound[0]
  t.match(name, /^uuid-[0-9a-f]{8}$/)
  t.after(() => gocoder.projects.remove(name))
  const path = projectFolder(name) + '/main.go'
  t.deepEqual(opened, [[name,path]])
  t.equal(easyfs.readTextFile('/'+path), projectExamples.uuid.code)
  t.equal(easyfs.exists('/' + projectFolder('uuid')),before)
  await selectExample('self')
  t.deepEqual(fresh,[false])
  t.deepEqual(bound,[name,'gocoder'])
})

test('a simulated selection stays in this test', function (t) {
  projectBar.selectPath(PROJECTS + '/fixture-only')
  t.equal(projectBar.active(), 'fixture-only')
})

test('the next test starts without a simulated project', function (t) {
  t.equal(projectBar.active(), '')
})

test('repository picker displays the resolved branch before importing', async function(t) {
  let calls = 0
  const pending = chooseCheckout('',repositoryAddress('github.com/team/demo'),async url=>{
    calls++
    t.equal(url,'https://api.github.com/repos/team/demo')
    return {ok:true,json:async()=>({default_branch:'next'})}
  })
  await t.until(()=>document.querySelector('dialog[open] strong')?.textContent === 'github.com/team/demo · next',3000,'branch is visible')
  document.querySelector('dialog[open] button').click()
  await pending
  t.equal(calls,1)
  t.ok(!checkout.locked)
})

test('checkout owner survives reload and repository resume', t => {
  const store = new MapStore(), records = new MapStore(), remote = repositoryAddress('github.com/team/demo')
  const open = tab => projectSession(tab, name => ({name, ...remote, ref:'test'}), records, null, remote)
  const first = open(store)
  t.ok(first.verifyOwner('alice'))
  first.bind('demo')
  first.remember()
  for (const tab of [store, new MapStore()]) {
    const next = open(tab)
    t.ok(!next.verifyOwner('bob') && !next.allows('demo'))
    t.ok(next.verifyOwner('alice') && next.allows('demo'))
  }
})

test('confirmed project survives reload and rejects a different checkout or branch', function(t) {
  const store = new MapStore()
  let ref = 'test'
  const identify = name => ({name, host:'github.com', repo:'example/demo', ref})
  const records = new MapStore(), remote = repositoryAddress('github.com/example/demo')
  const old = '12345678-1111-4444-8888-123456789012', local = name => ({name})
  records.setItem('gocoder.project.v1.' + old, JSON.stringify(local('local')))
  const original = new URL('https://example.org/app/?resume=' + old)
  const opened = projectSession(new MapStore(), local, records, old)
  original.hash = 'github.com/other/project'
  const address = checkoutURL(local(opened.name), original)
  t.equal(address.hash, '')
  const mixed = projectSession(new MapStore(), local, records, old, remote)
  t.ok(mixed.locked && mixed.allows('local'))
  const again = projectSession(new MapStore(), local, records, address.searchParams.get('resume'))
  t.ok(again.locked && again.allows('local'))
  t.equal(checkoutURL(identify('demo'), original).href, 'https://example.org/app/#github.com/example/demo')
  const first = projectSession(store, identify, records)
  first.bind('demo')
  first.remember()
  const open = tab => projectSession(tab, identify, records, null, remote)
  const fresh = new MapStore(), resumed = open(fresh)
  t.ok(resumed.reopened && resumed.allows('demo') && !resumed.allows('other'))
  t.ok(open(fresh).locked && !open(fresh).reopened)
  t.ok(!projectSession(new MapStore(), identify, records).locked)
  t.ok(!projectSession(new MapStore(), identify, records, null, repositoryAddress('github.com/new/project')).locked)
  const clash = projectSession(store, identify, records, null, repositoryAddress('github.com/other/repo'))
  t.ok(clash.conflict && !clash.allows('demo'))
  const second = projectSession(new MapStore(), name => ({...identify(name),ref:'other'}), records)
  second.bind('demo')
  second.remember()
  t.ok(!open(new MapStore()).allows('demo') && open(store).allows('demo'))
  const restored = projectSession(store,identify)
  t.ok(restored.contains(PROJECTS + '/demo/main.go'))
  t.ok(!restored.contains(PROJECTS + '/demo-other'))
  t.ok(!restored.contains(PROJECTS + '/demo/../other'))
  restored.destination('example/demo','test')
  for (const action of [()=>restored.bind('other'),()=>restored.destination('example/demo','main'),()=>restored.destination('example/other','test')]) {
    let blocked = false
    try { action() } catch (_) { blocked = true }
    t.ok(blocked)
  }
  ref = 'main'
  t.ok(!restored.allows('demo'))
  t.ok(!projectSession(new MapStore(),identify).locked)
})
test('a commit may go to a gocoder/ branch of the same repository, and the tab stays with the project there', function (t) {
  const store = new MapStore(), records = new MapStore(), remote = repositoryAddress('github.com/example/demo')
  let ref = 'main', repo = 'example/demo'
  const identify = name => ({name, host:'github.com', repo, ref})
  const tab = projectSession(store, identify, records)
  tab.verifyOwner('alice')
  tab.bind('demo')
  tab.remember()
  const refused = function (action) { try { action() } catch (_) { return true } return false }
  tab.commitTo('example/demo', 'main') // GitHub's side refuses a default branch
  tab.commitTo('example/demo', 'gocoder/faster')
  for (const [r, b] of [['example/demo','dev'], ['example/demo','gocoder/'], ['example/demo','gocoder-x'], ['example/demo','x/gocoder/y'], ['example/other','gocoder/faster']]) t.ok(refused(() => tab.commitTo(r, b)), r + ' ' + b)
  t.ok(refused(() => tab.destination('example/demo', 'gocoder/faster')), 'another branch does not open in this tab')
  t.ok(!tab.moved('demo'), 'it is still on main')
  ref = 'dev'
  t.ok(!tab.moved('demo') && !tab.allows('demo'), 'a branch that no commit went to')
  ref = 'gocoder/faster'
  t.ok(!tab.moved('other'))
  repo = 'example/other'
  t.ok(!tab.moved('demo'))
  repo = 'example/demo'
  t.ok(tab.moved('demo') && tab.allows('demo'))
  for (const again of [projectSession(store, identify, records), projectSession(new MapStore(), identify, records, null, remote)]) {
    t.ok(again.verifyOwner('alice') && again.allows('demo'), 'after a reload, and from its address')
  }
  repo = 'gocoderio/gocoder'
  ref = 'test'
  const own = projectSession(new MapStore(), identify)
  own.bind('gocoder')
  own.commitTo('gocoderio/gocoder', 'test')
  t.ok(refused(() => own.commitTo('gocoderio/gocoder', 'gocoder/x')))
})
test('only background tabs waiting for a person blink and keep their project name', function (t) {
  const before = { ...tabParts }, title = document.title
  t.after(() => { Object.assign(tabParts, before); document.title = title })
  let tick
  t.stub(window, 'setInterval', (fn, ms) => { t.equal(ms, 1000); tick = fn; return 99 })
  t.stub(window, 'clearInterval', id => { if (id === 99) tick = null })
  for (const words of ['Plan ready', 'Commit this?', 'You are needed']) {
    tabTitle({ words, project: 'demo' }, true)
    tick()
    t.ok(document.title.startsWith('🔴 ' + words + ' · demo · '))
    tick()
    t.ok(document.title.startsWith('⚪ '))
    tabTitle({}, false)
    t.ok(!tick && document.title.startsWith('● ' + words))
  }
  tabTitle({ words: 'Review required' }, true)
  for (const words of ['Second chat reviews', 'Committed', '']) {
    tabTitle({ words }, true)
    t.ok(!tick)
  }
})

test('the title of the tab has the status, then the project, and GoCoder last', function (t) {
  const before = Object.assign({}, tabParts), title = document.title
  t.after(function () { Object.assign(tabParts, before); document.title = title })
  const whole = 'GoCoder - Go web assembly development in your web browser'
  Object.assign(tabParts, { words: '', project: '', site: null })
  document.title = whole
  tabTitle({})
  t.equal(document.title, whole, 'nothing is open')
  tabTitle({ words: 'Committed' })
  t.equal(document.title, '\u25cf Committed \u00b7 GoCoder')
  tabTitle({ project: 'stockExchange' })
  t.equal(document.title, '\u25cf Committed \u00b7 stockExchange \u00b7 GoCoder')
  tabTitle({ words: 'Plan ready' })
  t.equal(document.title, '\u25cf Plan ready \u00b7 stockExchange \u00b7 GoCoder', 'a new status takes the place of the old one')
  tabTitle({ words: '' })
  t.equal(document.title, 'stockExchange \u00b7 GoCoder')
  tabTitle({ project: '' })
  t.equal(document.title, whole)
  Object.assign(tabParts, { site: null })
  document.title = 'GoCoder: trial version'
  tabTitle({ project: 'a - b' })
  t.equal(document.title, 'a - b \u00b7 GoCoder: trial version')
})
test('a project that opens gives the tab the name of its repository, or its own', async function (t) {
  const before = Object.assign({}, tabParts), title = document.title
  t.after(function () { Object.assign(tabParts, before); document.title = title })
  tabTitle({ words: '' })
  for (const [name, meta, want] of [['jstest-title-a', { repo: 'example/stockExchange', ref: 'main', commit: 'c', base: {} }, 'stockExchange'], ['jstest-title-b', null, 'jstest-title-b']]) {
    await gocoder.projects.create(name, { 'a.txt': 'a\n' })
    t.after(function () { easyfs.remove('/' + PROJECTS + '/' + name) })
    if (meta) easyfs.writeFile('/' + PROJECTS + '/' + name + '/.gocoder/repo.json', JSON.stringify(meta))
    showCheckout(name)
    t.ok(document.title.startsWith(want + ' \u00b7 '), document.title)
  }
})
test('project search accepts only supported hosts and pins GitLab downloads', async function(t) {
  t.equal(repositoryAddress('https://gitlab.com/org/group/demo.git').repo,'org/group/demo')
  for (const url of ['github.com/../x','https://user@github.com/x/y','gitlab.com.evil/x/y','github.com/a/b?token=x']) t.ok(!repositoryAddress(url))
  const matches = await searchRepositories('demo',async url=>({ok:true,json:async()=>url.includes('gitlab.com') ? [{path_with_namespace:'org/demo'}] : {items:[{full_name:'team/demo'}]}}))
  t.equal(matches.length,2)
  const files = await gitlabFiles('org/demo','fixture', async (url,options)=>{
    t.ok(url.startsWith('https://gitlab.com/api/v4/projects/org%2Fdemo') && !url.includes('fixture'))
    t.equal(options.redirect,'error')
    t.equal(options.headers.Authorization,'Bearer fixture')
    if (url.includes('/tree?')) t.ok(url.includes('ref=abc'))
    return {ok:true,json:async()=>url.includes('/tree?') ? [] : url.includes('/branches/') ? {commit:{id:'abc'}} : {path_with_namespace:'org/demo',default_branch:'main'}}
  })
  t.ok(!JSON.stringify(files).includes('fixture'))
})

test('project selection scopes activity and hides controls outside projects', async function (t) {
  const controls = document.querySelector('#roundButtons')
  t.after(() => projectBar.selectPath(PROJECTS))
  projectBar.selectPath(PROJECTS)
  t.ok(controls.hidden)
  projectBar.selectPath(PROJECTS + '/alpha/dir')
  t.equal(projectBar.active(), 'alpha')
  t.ok(!controls.hidden)
  await gocoder.rounds.start('Keep this round with alpha')
  t.after(() => gocoder.rounds.end())
  gocoder.say('Activity from alpha')
  await t.wait(10)
  const row = document.querySelector('#agentActivity ol li')
  t.ok(!row.hidden)
  projectBar.selectPath(PROJECTS + '/beta')
  t.ok(row.hidden)
  t.match(document.querySelector('#roundStrip span').textContent, /^alpha · /)
  t.equal(rounds.currentRound().scope, 'alpha')
  projectBar.selectPath(PROJECTS + '/alpha')
  t.ok(!row.hidden)
})

test('parseTests reads go test -v, where the logs come first', function (t) {
  const got = parseTests('=== RUN   TestA\n    a_test.go:6: got 1, want 2\n--- FAIL: TestA (0.00s)\n=== RUN   TestB\n--- PASS: TestB (0.00s)\n=== RUN   TestC\n    c_test.go:9: not here\n--- SKIP: TestC (0.00s)\nFAIL\n')
  t.deepEqual(got.failed, [{ name: 'TestA', notes: ['a_test.go:6: got 1, want 2'] }])
  t.deepEqual(got.passed, [{ name: 'TestB', notes: [] }])
  t.deepEqual(got.skipped, [{ name: 'TestC', notes: ['c_test.go:9: not here'] }])
})

test('parseTests reads the logs after a test too, and subtests', function (t) {
  const got = parseTests('--- FAIL: TestD (0.00s)\n    --- FAIL: TestD/one (0.00s)\n        d_test.go:3: after\nFAIL\n')
  t.deepEqual(got.failed.map(function (x) { return x.name + ' ' + x.notes.join('|') }), ['TestD ', 'TestD/one d_test.go:3: after'])
})

test('parseTests is null without tests', function (t) {
  t.equal(parseTests('hello\n'), null)
})

test('linkSources leaves a file that is not there as it is', function (t) {
  t.equal(linkSources('nothere_xyz.go:12: bad', 'home/src/projects/none'), 'nothere_xyz.go:12: bad')
})

test('linkSources links module diagnostics only for existing files', function (t) {
  for (const ext of ['mts', 'cts', 'cjs', 'mjs']) {
    const file = 'jstest_module.' + ext
    const diagnostic = '(' + file + ':12:4)'
    easyfs.writeFile('/tmp/' + file, '')
    try {
      t.equal(linkSources(diagnostic, 'tmp'),
        '(<a href="#" class="srcLink" data-file="tmp/' + file + '" data-line="12">' + file + ':12:4</a>)')
    } finally {
      easyfs.remove('/tmp/' + file)
    }
    t.equal(linkSources(diagnostic, 'tmp'), diagnostic)
  }
})

test('linkSources opens only existing Go module and workspace diagnostics', function (t) {
  const dir = 'jstest-' + crypto.randomUUID()
  easyfs.mkdir('/tmp/' + dir)
  try {
    for (const name of ['go.mod', 'go.work', 'other.mod', 'other.work']) {
      const path = dir + '/' + name
      const diagnostic = path + ':7: error'
      t.equal(linkSources(diagnostic, 'tmp'), diagnostic)
      easyfs.writeFile('/tmp/' + path, '')
      try {
        const linked = '<a href="#" class="srcLink" data-file="tmp/' + path + '" data-line="7">' + path + ':7</a>: error'
        t.equal(linkSources(diagnostic, 'tmp'), name.startsWith('go.') ? linked : diagnostic)
      } finally {
        easyfs.remove('/tmp/' + path)
      }
    }
  } finally {
    easyfs.remove('/tmp/' + dir)
  }
})

test('linkSources links a file that is there', function (t) {
  easyfs.writeFile('/tmp/jstest_a_test.go', 'package a\n')
  try {
    const html = linkSources('    jstest_a_test.go:3:5: oops', 'tmp')
    t.match(html, /<a href="#" class="srcLink" data-file="tmp\/jstest_a_test.go" data-line="3">jstest_a_test.go:3:5<\/a>: oops/)
  } finally {
    easyfs.remove('/tmp/jstest_a_test.go')
  }
})

test('the bar refreshes when a call of gocoder ends, such as a commit', async function (t) {
  let refreshed = 0
  t.stub(projectBar, 'refresh', function () { refreshed++ })
  const name = 'jstest-bar-' + Date.now().toString(36)
  t.after(function () { return gocoder.projects.remove(name) })
  await gocoder.projects.write(name, { 'main.go': 'package main\n\nfunc main() {}\n' })
  t.ok(refreshed > 0, 'refreshed after projects.write')
})

test('Rounds opens the diff and the top bar has no run, sync or diff controls', async t => {
  const file = document.querySelector('#fileName'), title = file.title
  t.after(() => { file.title = title; projectBar.refresh() })
  file.title = '/' + SELF + '/main.go'
  const revision = localStorage.getItem('gocoder.selfCommit') || 'current'
  t.stub(window, 'isSelf', () => true)
  t.stub(window, 'selfBase', async () => ({}))
  let files = {'one.go':'edit','two.go':'added'}, shown = false
  t.stub(window, 'selfFiles', () => files)
  t.stub(window, 'projectFiles', () => []) // the preview need not have the project gocoder
  t.stub(window, 'fetch', async () => new Response(revision))
  t.stub(window, 'diffSelf', options => { shown = options.show })
  const drawer = document.querySelector('#roundsDrawer')
  if (drawer) drawer.hidden = true
  t.click('#roundsButton')
  t.after(() => { document.querySelector('#roundsDrawer').hidden = true })
  projectBar.ran(SELF, 'run', '', 'Program compile error=[x]')
  const diff = () => document.querySelector('#roundsDrawer #roundChanges button')
  await t.until(() => diff()?.textContent === '2 files changed', 2000)
  t.ok(!/last run|Sync tests|files? changed/.test(document.querySelector('#projectBar').textContent))
  diff().click()
  t.ok(shown)
  files = {}
  projectBar.refresh()
  await t.until(() => !diff(), 2000)
})

test('newer is only about commits that change files the project has', async function (t) {
  const answers = {
    'https://api.github.com/repos/o/r/compare/a1...b1': { status: 'ahead', files: [{ filename: 'commit/page.html' }] },
    'https://api.github.com/repos/o/r/compare/a2...b2': { status: 'ahead', files: [{ filename: 'web/app/js/self.js' }] },
    'https://api.github.com/repos/o/r/compare/a3...b3': { status: 'behind', files: [] },
  }
  t.stub(window, 'fetch', async function (url) {
    const body = answers[url]
    return { ok: Boolean(body), json: async function () { return body } }
  })
  const mine = function (file) { return file.startsWith('web/') }
  t.equal(await projectBar.newer('o/r', 'a1', 'b1', mine), false, 'only a file outside the project')
  t.equal(await projectBar.newer('o/r', 'a2', 'b2', mine), true, 'a file of the project')
  t.equal(await projectBar.newer('o/r', 'a3', 'b3', mine), false, 'GitHub is behind')
})

test('a folder without tests is not shown as passed', async function (t) {
  const dir = PROJECTS + '/jstest-none'
  projectBar.ran(dir, 'test', '?   \tprojects/jstest-none\t[no test files]\n', '')
  t.equal(projectBar.lastTests(dir), undefined)
  projectBar.ran(dir, 'test', '', 'Program compile error=[x]')
  t.deepEqual(projectBar.lastTests(dir), { error: true })
})

test('a verified creation closes the popup and opens once without trusting later retries', async t => {
  const button = document.querySelector('#createRepo'), field = document.querySelector('#repoSearch')
  let closed = 0, reads = 0
  const popup = {close(){ closed++ }}
  t.stub(window,'github',async () => { reads++; throw Error('Simulated checkout failure') })
  const remove = repositoryActions('me', chooseCheckout, () => popup)
  t.after(()=>{ remove(); button.textContent = 'Create repository'; field.setCustomValidity(''); field.hidden = true })
  button.click()
  const send = origin => window.dispatchEvent(Object.assign(new Event('message'),{source:popup,origin,data:{type:'repoCreated',repo:'me/demo',ref:'main'}}))
  send('https://example.org')
  t.equal(closed,0)
  send(GITHUB_PAGE)
  t.equal(closed,1)
  t.ok(!document.querySelector('dialog:modal'))
  await t.until(()=>reads && !selectingProject,3000,'checkout attempted without a prompt')
  button.click()
  const dialog = document.querySelector('dialog:modal')
  t.equal(dialog?.querySelector('strong')?.textContent,'github.com/me/demo · main')
  dialog.querySelector('button').click()
  await t.until(()=>!selectingProject,3000,'retry cancelled')
  t.equal(reads,1)
})

test('repository creation accepts only the trusted popup and retries open without creating twice', function(t) {
  const button = document.querySelector('#createRepo'), popup = {focus() {}}, opened = []
  let launches = 0
  const remove = repositoryActions('me', (_,repo)=>opened.push(repo), url=>{
    t.equal(new URL(url).origin, GITHUB_PAGE)
    t.equal(new URL(url).searchParams.get('owner'),'me')
    launches++
    return popup
  })
  t.after(()=>{ remove(); button.textContent = 'Create repository' })
  button.click()
  button.click()
  const data = {type:'repoCreated',repo:'me/demo',ref:'trunk'}
  const event = {source:popup,origin:GITHUB_PAGE,data}
  t.ok(!createdRepository({...event,origin:'https://example.org'},popup,'me'))
  t.ok(!createdRepository({...event,source:window},popup,'me'))
  t.ok(!createdRepository(event,popup,'someone'))
  const message = new Event('message')
  Object.assign(message,event)
  window.dispatchEvent(message)
  window.dispatchEvent(message)
  t.equal(opened.length,1)
  button.click()
  t.equal(launches,1)
  t.equal(opened.length,2)
  t.deepEqual(opened[1],{host:'github.com',repo:'me/demo',ref:'trunk'})
})
