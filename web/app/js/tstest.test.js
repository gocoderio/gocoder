// Tests of web/app/js/tscheck.js and tstest.js: gocoder.self.jsTest() runs them in a preview of GoCoder.
// They get TypeScript and Vitest from the npm registry, the first time.

async function tsProject(t, files) {
  const name = 'jstest-types'
  if (easyfs.exists('/' + PROJECTS + '/' + name)) await gocoder.projects.remove(name)
  const made = await gocoder.projects.create(name, files)
  t.ok(made.ok, 'create')
  t.after(function () { return gocoder.projects.remove(name) })
  return name
}

test('check finds a wrong type, and sees that it was corrected', async function (t) {
  const project = await tsProject(t, { 'a.ts': 'import { b } from "./b"\nexport const a: string = b\n', 'b.ts': 'export const b = 1\n' })
  const wrong = await gocoder.web.check({ project: project })
  t.equal(wrong.error && wrong.error.kind, 'types')
  t.deepEqual(wrong.errors, [{ file: 'a.ts', line: 2, column: 14, code: 'TS2322', message: "Type 'number' is not assignable to type 'string'." }])
  const right = await gocoder.web.check({ project: project, edits: [{ file: 'b.ts', old: '= 1', new: '= "1"' }] }) // in another file
  t.equal(right.ok, true)
  t.equal(right.checked, 2)
  await gocoder.projects.remove(project, ['b.ts'])
  const gone = await gocoder.web.check({ project: project })
  t.equal(gone.errors[0] && gone.errors[0].code, 'TS2307')
})

test('check uses the configs that tsconfig.json references', async function (t) {
  const project = await tsProject(t, { 'tsconfig.json': '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }', 'tsconfig.app.json': '{ "compilerOptions": { "strict": false, "types": [] }, "include": ["src"] }', 'src/a.ts': 'export const f = (x) => x\n', 'other.ts': 'const x: string = 1\n' })
  const got = await gocoder.web.check({ project: project })
  t.deepEqual(got.errors, [])
  t.equal(got.checked, 1)
})

test('tests pass, fail with their line, and are skipped', async function (t) {
  const project = await tsProject(t, { 'a.test.ts': 'import { describe, expect, it } from "vitest"\n\ninterface N { n: number }\ndescribe("a", () => {\n  it("passes", () => { expect(1).toBe(1) })\n  it("fails", () => {\n    const got: N = { n: 1 }\n    expect(got).toEqual({ n: 2 })\n  })\n  it.skip("waits", () => {})\n})\n' })
  const got = await gocoder.web.test({ project: project })
  t.deepEqual([got.ok, got.passed, got.failed, got.skipped], [false, 1, 1, 1])
  t.equal(got.failures[0].line, 8)
  t.equal(got.failures[0].test, 'a > fails')
  t.match(got.failures[0].diff, /-\s+"n": 2/)
  const one = await gocoder.web.test({ project: project, run: 'passes', all: true })
  t.equal(one.ok, true)
  t.deepEqual(one.files[0].tests.map(function (x) { return x.state }), ['passed', 'skipped', 'skipped'])
})

test('vi.mock and vi.hoisted come before the imports, and keep the lines', async function (t) {
  const project = await tsProject(t, {
    'tsconfig.json': '{ "compilerOptions": { "paths": { "@/*": ["./*"] } } }',
    'real.ts': 'export const one = () => 1\nexport const two = () => 2\n', 'use.ts': 'import { one, two } from "@/real"\nexport const three = () => one() + two()\n',
    'a.test.ts': 'import { expect, it, vi } from "vitest"\nimport { three } from "./use"\n\nconst { ten } = vi.hoisted(() => ({\n  ten: 10,\n}))\nvi.mock("./real", async (original) => ({\n  ...(await original<object>()),\n  one: () => ten,\n}))\n\nit("uses it", () => {\n  expect(three()).toBe(12)\n})\nit("fails", () => {\n  expect(three()).toBe(3)\n})\n' })
  const got = await gocoder.web.test({ project: project })
  t.deepEqual([got.passed, got.failed], [1, 1])
  t.equal(got.failures[0].line, 16)
})

test('a test with a page has one, with storage and history of its own', async function (t) {
  const project = await tsProject(t, { 'a.test.ts': '// @vitest-environment jsdom\nimport { expect, it } from "vitest"\nit("page", async () => {\n  document.body.innerHTML = "<b>x</b>"\n  localStorage.setItem("a", "1")\n  history.pushState({ n: 1 }, "")\n  expect([document.querySelector("b")!.textContent, localStorage.getItem("a"), history.length]).toEqual(["x", "1", 2])\n  const back = new Promise(r => addEventListener("popstate", r, { once: true }))\n  history.back()\n  await back\n  expect(history.state).toBe(null)\n})\n' })
  const before = history.length
  for (let i = 0; i < 2; i++) t.deepEqual((await gocoder.web.test({ project: project })).failures, [])
  t.equal(history.length, before)
})

test('tests cannot reach GoCoder or the network, and can encrypt and read files', async function (t) {
  const project = await tsProject(t, { 'note.txt': 'hi', 'a.test.ts': 'import { readFileSync } from "node:fs"\nimport { expect, it } from "vitest"\nit("apart", async () => {\n  for (const url of ["https://registry.npmjs.org/a", "http://localhost:1/", "' + location.origin + '/"]) await expect(fetch(url)).rejects.toThrow()\n  expect(() => (globalThis as any).indexedDB.open("x")).toThrow()\n})\nit("works", async () => {\n  const key = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, true, ["sign", "verify"])\n  const data = new TextEncoder().encode(readFileSync("note.txt", "utf8"))\n  const signed = await crypto.subtle.sign("HMAC", key, data)\n  expect(await crypto.subtle.verify("HMAC", key, signed, data)).toBe(true)\n  expect(new Request("https://a.b/", { headers: { "user-agent": "me" } }).headers.get("user-agent")).toBe("me")\n})\n' })
  const got = await gocoder.web.test({ project: project })
  t.deepEqual(got.failures, [])
  t.equal(got.passed, 2)
})

test('Buffer in tests knows base64url, as in Node', async function (t) {
  const project = await tsProject(t, { 'a.test.ts': 'import { Buffer as same } from "node:buffer"\nimport { expect, it } from "vitest"\nit("writes and reads it", () => {\n  const bytes = Buffer.from([251, 255, 254, 1])\n  expect(bytes.toString("base64url")).toBe("-__-AQ")\n  expect(bytes.toString("base64")).toBe("+//+AQ==")\n  expect(Array.from(Buffer.from("-__-AQ", "base64url"))).toEqual([251, 255, 254, 1])\n  expect([Buffer.byteLength("-__-AQ", "base64url"), Buffer.isEncoding("base64url"), Buffer.isEncoding("x")]).toEqual([4, true, false])\n  const to = Buffer.alloc(4)\n  expect([to.write("-__-AQ", "base64url"), to.toString("hex")]).toEqual([4, "fbfffe01"])\n  expect([Buffer.from("h\u00e9").toString(), String(Buffer.from("base64url")), same.from("a", "utf8").length]).toEqual(["h\u00e9", "base64url", 1])\n})\n' })
  const got = await gocoder.web.test({ project: project })
  t.deepEqual(got.failures, [])
  t.equal(got.passed, 1)
})

test('a file that does not end is stopped, and one that cannot load fails by itself', async function (t) {
  const project = await tsProject(t, { 'loop.test.ts': 'test("x", () => { for (;;); })\n', 'bad.test.ts': 'import "./nothere"\ntest("x", () => {})\n', 'good.test.ts': 'test("x", () => {})\n' })
  const got = await gocoder.web.test({ project: project, timeout: 1500 })
  t.equal(got.passed, 1)
  t.deepEqual(got.failures.map(function (f) { return f.file }), ['bad.test.ts', 'loop.test.ts'])
  t.match(got.failures[0].message, /there is no file "\.\/nothere"/)
  t.match(got.failures[1].message, /stopped after 1\.5 s/)
})

test('vi.stubEnv sets import.meta.env, for the test and the code it imports, and unstubAllEnvs puts it back', async function (t) {
  const project = await tsProject(t, { '.env': 'VITE_X=dotenv\n', 'a.ts': 'export const read = () => import.meta.env.VITE_X\n',
    'a.test.ts': 'import { afterEach, expect, it, vi } from "vitest"\nimport { read } from "./a"\nafterEach(() => { vi.unstubAllEnvs() })\nit("stubs", () => {\n  expect(read()).toBe("dotenv")\n  vi.stubEnv("VITE_X", "stubbed")\n  expect(import.meta.env.VITE_X).toBe("stubbed")\n  expect(read()).toBe("stubbed")\n  expect(import.meta.env.MODE).toBe("test")\n})\nit("is put back", () => {\n  expect(read()).toBe("dotenv")\n})\n',
    'page.test.ts': '// @vitest-environment jsdom\nimport { expect, it, vi } from "vitest"\nit("in a page too", async () => {\n  vi.stubEnv("VITE_X", "page")\n  const m = await import("./a")\n  expect(m.read()).toBe("page")\n})\n' })
  const got = await gocoder.web.test({ project: project })
  t.deepEqual(got.failures, [])
  t.equal(got.passed, 3)
})


test('a test reads files through a helper, and through a setup file', async function (t) {
  const project = await tsProject(t, { 'fixtures/a.json': '{"n":1}', 'src/load.ts': 'import { readFileSync } from "node:fs"\nexport const load = (name: string) => JSON.parse(readFileSync("fixtures/" + name, "utf8"))\n',
    'src/a.test.ts': 'import { expect, it } from "vitest"\nimport { load } from "./load"\nit("reads", () => { expect(load("a.json")).toEqual({ n: 1 }) })\n' })
  const got = await gocoder.web.test({ project: project })
  t.deepEqual(got.failures, [])
  t.equal(got.passed, 1)
  const other = await tsProject(t, { 'fixtures/a.json': '{"n":1}', 'vitest.config.ts': 'import { defineConfig } from "vitest/config"\nexport default defineConfig({ test: { setupFiles: ["./setup.ts"] } })\n',
    'setup.ts': 'import { readFileSync } from "node:fs"\n;(globalThis as any).fixture = readFileSync("fixtures/a.json", "utf8")\n', 'a.test.ts': 'import { expect, it } from "vitest"\nit("has it", () => { expect((globalThis as any).fixture).toBe("{\\"n\\":1}") })\n' })
  t.deepEqual((await gocoder.web.test({ project: other })).failures, [])
})

test('timers in the pages of tests run at their own speed, also with several at once', async function (t) {
  const one = '// @vitest-environment jsdom\nimport { expect, it } from "vitest"\nit("timers", async () => {\n  const began = performance.now()\n  for (let i = 0; i < 6; i++) await new Promise(r => setTimeout(r, 20))\n  expect(performance.now() - began).toBeLessThan(1500)\n})\n'
  const project = await tsProject(t, { 'a.test.ts': one, 'b.test.ts': one, 'c.test.ts': one })
  t.deepEqual((await gocoder.web.test({ project: project })).failures, [])
})

test('check gets the package that tsconfig.json extends', async function (t) {
  const project = await tsProject(t, { 'package.json': '{ "devDependencies": { "@tsconfig/node20": "20.1.4" } }', 'tsconfig.json': '{ "extends": "@tsconfig/node20/tsconfig.json", "compilerOptions": { "types": [] } }', 'a.ts': 'export const f = (x) => x\n' })
  const got = await gocoder.web.check({ project: project })
  t.deepEqual(got.errors.map(function (e) { return e.code }), ['TS7006'], 'only what its option strict finds: ' + JSON.stringify(got.errors))
})
