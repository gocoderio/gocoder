// Tests of web/app/js/tscode.js: gocoder.self.jsTest() runs them in a preview of GoCoder. The first of
// them gets TypeScript 7 from npm, which the browser keeps.

test('gocoder.code.uses finds what uses a function, a method and a component of TypeScript', async function (t) {
  const name = 'jstest-tscode'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  await gocoder.projects.create(name, {
    'tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }',
    'src/lib/store.ts': '// save is in this comment\nexport class Store {\n  save(x: string) { return "save" + x }\n}\nexport function save(n: number) { return n }\n',
    'src/App.tsx': 'import { Store, save as keep } from "@/lib/store"\nimport { other } from "some-package"\n\nconst App = () => {\n  const store = new Store()\n  store.save("a")\n  other().save(1)\n  const standIn = { save: 1 }\n  return keep(2)\n}\nexport const Page = () => <App />\nexport const Take = () => {\n  const { save } = other()\n  const { save: again } = other()\n  const { save: known } = new Store()\n}\nexport function Put() {\n  let save;\n  ({ save } = other())\n}\n',
    'supabase/functions/_shared/log.ts': 'export async function log(text: string) { console.log(text) }\n',
    'supabase/functions/send/index.ts': 'import { createClient } from "npm:@supabase/supabase-js@2"\nimport { log } from "../_shared/log.ts"\nDeno.serve(async () => { await log("sent"); return new Response("log") })\n',
  })
  t.after(function () { tsCode.stop(); return gocoder.projects.remove(name) })
  const short = function (result) { return result.found.map(function (f) { return [f.kind, f.name, f.file, f.line, f.imports].concat(f.uses.map(function (u) { return u.file + ':' + u.line + ' in ' + u.in + (u.call ? ' call' : '') })) }) }
  const both = await gocoder.code.uses(name, 'save')
  t.ok(both.ok, JSON.stringify(both.error))
  t.deepEqual(short(both), [
    ['method', 'Store.save', 'src/lib/store.ts', 3, 0, 'src/App.tsx:6 in App call', 'src/App.tsx:15 in Take'],
    ['func', 'save', 'src/lib/store.ts', 5, 1, 'src/App.tsx:9 in App call'],
  ])
  t.deepEqual(both.unsure.map(function (u) { return u.file + ':' + u.line }), [7, 8, 13, 14, 19].map(function (line) { return 'src/App.tsx:' + line }), 'what comes from a package, and a stand-in')
  t.equal((await gocoder.code.uses(name, 'Store.save')).found.length, 1)
  t.deepEqual(short(await gocoder.code.uses(name, 'log')), [['func', 'log', 'supabase/functions/_shared/log.ts', 1, 1, 'supabase/functions/send/index.ts:3 in  call']])
  t.deepEqual(short(await gocoder.code.uses(name, 'App')), [['func', 'App', 'src/App.tsx', 4, 0, 'src/App.tsx:11 in Page call']])
  // A change to a file counts at the next question.
  await gocoder.projects.edit(name, [{ file: 'src/App.tsx', old: 'return keep(2)', new: 'keep(1)\n  return keep(2)' }])
  t.equal((await gocoder.code.uses(name, 'save', { file: 'src/lib/store.ts' })).found[1].count, 2)
  await gocoder.projects.edit(name, [{ file: 'src/App.tsx', old: 'keep(1)\n', new: 'keep(1) + keep(3)\n' }])
  t.equal((await gocoder.code.uses(name, 'save', { file: 'src/lib/store.ts' })).found[1].count, 2, 'a line counts once')
  const one = await gocoder.code.uses(name, 'save', { max: 1 })
  t.deepEqual([one.truncated, one.found[1].uses.length, one.found[1].count], [true, 1, 2])
  t.match((await gocoder.code.uses(name, 'nothingHere')).hint, /gocoder\.projects\.where/)
  // One that takes too long ends, and the next question starts it again.
  const limit = tsCode.limit
  t.after(function () { tsCode.limit = limit })
  tsCode.limit = 0
  await gocoder.projects.edit(name, [{ file: 'src/App.tsx', old: 'keep(1)', new: 'keep(4)' }])
  t.match((await gocoder.code.uses(name, 'save')).error.message, /took more than/)
  t.equal(tsCode.running(), false)
  tsCode.limit = limit
  t.ok((await gocoder.code.uses(name, 'save')).ok)
  t.ok(tsCode.running())
  tsCode.stop()
  t.equal(tsCode.running(), false)
})
