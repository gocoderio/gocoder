// Browser-only benchmark. The UI consumes the handler's JSON snapshot, not a live service.
test('SQ4 eight-seat quote survives a price change from Go through React', async function (t) {
  const project = 'jstest-seat-' + crypto.randomUUID()
  t.after(async function () {
    await gocoder.web.close()
    await gocoder.projects.remove(project)
  })
  async function save(files) {
    const result = await gocoder.projects.write(project, files)
    t.ok(result.ok, JSON.stringify(result.error))
  }
  const handler = `package billing
import ("encoding/json"; "net/http"; "strconv")
const price = 1600
func Quote(w http.ResponseWriter, r *http.Request) {
  n, err := strconv.Atoi(r.URL.Query().Get("seats"))
  if err != nil || n < 1 || n > 1000 { http.Error(w,"bad seats",400); return }
  w.Header().Set("Content-Type","application/json")
  json.NewEncoder(w).Encode(map[string]int{"seats": n, "monthlyCents": n*price})
}
`
  // Compact braces exercise compiled test discovery.
  const tests = `package billing
import ("testing"; "net/http/httptest"; "encoding/json")
func TestQuote(t *testing.T){
  w := httptest.NewRecorder()
  Quote(w, httptest.NewRequest("GET", "/quote?seats=8", nil))
  var q map[string]int
  if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &q) != nil || q["monthlyCents"] != 12800 || q["seats"] != 8 { t.Fatal(w.Body.String()) }
}
func TestBounds(t *testing.T){
  for _, s := range []string{"0", "1001", "bad"} {
    w := httptest.NewRecorder()
    Quote(w, httptest.NewRequest("GET", "/quote?seats="+s, nil))
    if w.Code != 400 { t.Fatal(s) }
  }
}
`
  await save({
    'go.mod': 'module example.com/seatquote\n\ngo 1.22\n',
    'billing/quote.go': handler,
    'billing/quote_test.go': tests,
    'main.go': `package main
import ("example.com/seatquote/billing"; "net/http/httptest"; "os")
func main() {
  w := httptest.NewRecorder()
  billing.Quote(w, httptest.NewRequest("GET", "/quote?seats=8", nil))
  w.Body.WriteTo(os.Stdout)
}
`,
    'index.html': '<!doctype html><div id="root"></div><script type="module" src="./main.tsx"></script>',
    'package.json': JSON.stringify({dependencies: {
      react: '18.3.1', 'react-dom': '18.3.1', '@types/react': '18.3.12', '@types/react-dom': '18.3.1'
    }})
  })
  async function checkBilling(stale) {
    const result = await gocoder.test(undefined, {project, folder: 'billing', compiled: true})
    t.ok(result.compiled, JSON.stringify(result.error))
    t.equal(result.ok, !stale)
    t.deepEqual(result.tests.map(x => [x.name, x.result]).sort(), [
      ['TestBounds', 'pass'], ['TestQuote', stale ? 'fail' : 'pass']
    ])
    if (stale) t.match(result.stdout, /13600/)
  }
  await checkBilling(false)
  await save({'billing/quote.go': handler.replace('1600', '1700')})
  await checkBilling(true)
  await save({'billing/quote_test.go': tests.replace('12800', '13600')})
  await checkBilling(false)
  const output = await gocoder.run(undefined, {project})
  t.ok(output.ok, JSON.stringify(output.error))
  const quote = JSON.parse(output.stdout)
  t.deepEqual(quote, {monthlyCents: 13600, seats: 8})
  await save({'main.tsx': `import React, {useState} from 'react'
import {createRoot} from 'react-dom/client'
const q = ${JSON.stringify(quote)}
function Plan() {
  const [annual, setAnnual] = useState(false)
  const cents = q.monthlyCents * (annual ? 12 : 1)
  return <main><h1>Team plan</h1><p>{q.seats} seats</p>
    <h2>{'$'}{(cents / 100).toFixed(2)} / {annual ? 'year' : 'month'}</h2>
    <button onClick={() => setAnnual(!annual)}>{annual ? 'Show monthly' : 'Show annual'}</button>
  </main>
}
createRoot(document.getElementById('root')!).render(<Plan/>)
`})
  const types = await gocoder.web.check({project})
  t.ok(types.ok, JSON.stringify(types.error))
  const ui = await gocoder.web.show({project, check: async function () {
    const amount = () => document.querySelector('h2').textContent
    const values = [document.querySelector('p').textContent, amount()]
    for (const label of ['Show annual', 'Show monthly']) {
      const button = document.querySelector('button')
      if (button.textContent !== label) throw Error('expected ' + label)
      button.click()
      await Promise.resolve()
      values.push(amount())
    }
    return values
  }})
  t.ok(ui.ok && ui.check.ok, JSON.stringify(ui.error || ui.check))
  t.deepEqual(ui.check.value, ['8 seats', '$136.00 / month', '$1632.00 / year', '$136.00 / month'])
})
