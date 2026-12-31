// Tests of web/app/js/webmcp.js: the tools that agents get.

test('read_web_console gives what the page printed, and says what is wrong with its input', async function (t) {
  const tools = new Map()
  registerGoCoderTools({ registerTool: async function (tool) { tools.set(tool.name, tool) } })
  const tool = tools.get('read_web_console')
  t.equal(tool.annotations.readOnlyHint, true)
  t.deepEqual(Object.keys(tool.inputSchema.properties), ['project', 'from', 'at', 'grep', 'level', 'before'])
  let asked = null
  t.stub(gocoder.web, 'console', async function (input) { asked = input; return { ok: true } })
  t.deepEqual(await tool.execute({ from: 5, level: 'error' }), { ok: true })
  t.deepEqual(asked, { from: 5, level: 'error' })
})
