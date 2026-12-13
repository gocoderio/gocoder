// Tools for AI agents in the browser, with WebMCP: https://webmachinelearning.github.io/webmcp/
//
// An agent that cannot run JavaScript in the page can call these. Each one is a function of
// window.gocoder, which web/llms.txt describes. Only Chrome has document.modelContext so far, and
// only with its flag, chrome://flags/#enable-webmcp-testing, or on a site with a token of Google's
// origin trial. Elsewhere this file does nothing.

(function () {
  if (!('modelContext' in document)) return

  const text = function (description) { return { type: 'string', description: description } }
  const id = text('The id in the result of the program. The last program when not given.')
  // The input of run_go and test_go: files, and the options of gocoder.run.
  const input = function (files) {
    return {
      type: 'object',
      properties: {
        files: { type: 'object', additionalProperties: { type: 'string' }, description: files },
        args: text('Command line for the program, or flags of go test such as -run TestAdd.'),
        stdin: text('What the program reads from os.Stdin.'),
        folder: text('Folder of the files to run or test, such as cmd/app. The top one when not given.'),
        timeout: { type: 'number', description: 'Milliseconds it may run before it is stopped: 5000 when not given, at most 600000.' },
        show: { type: 'boolean', description: 'true also opens the source in the editor and shows the output, for the user to see.' },
        replace: { type: 'boolean', description: 'true first stops the program that is running. Otherwise this one waits for it.' },
      },
      required: ['files'],
    }
  }
  const LONG = ' If running is true in the result, the program goes on: call wait_for_go with its id.'
  const prints = { untrustedContentHint: true } // a program can print what it fetched from anywhere
  const reads = { untrustedContentHint: true, readOnlyHint: true }

  const tools = [
    {
      name: 'run_go', title: 'Run a Go program', annotations: prints,
      description: 'Compiles and runs a Go program in the browser and returns what it printed, its exit code, its errors with file and line, and the names of the files it made. The standard library works, and public modules are downloaded when the source imports them.' + LONG,
      inputSchema: input('The text of each file by its name, such as {"main.go": "package main\\n..."}. Add go.mod when there are packages in folders.'),
      execute: function (input, signal) { return gocoder.run(input.files, options(input, signal)) },
    },
    {
      name: 'test_go', title: 'Run Go tests', annotations: prints,
      description: 'Runs Go tests as go test -v does, and returns which passed and failed, and why.' + LONG,
      inputSchema: input('The text of each file by its name, such as {"calc.go": "package calc\\n...", "calc_test.go": "package calc\\n..."}.'),
      execute: function (input, signal) { return gocoder.test(input.files, options(input, signal)) },
    },
    {
      name: 'wait_for_go', title: 'Wait for a Go program', annotations: reads,
      description: 'Waits up to 25 seconds for a program of run_go or test_go to end, and returns its result, or what it has printed so far.',
      inputSchema: { type: 'object', properties: { id: id } },
      execute: function (input) { return gocoder.wait(input.id) },
    },
    {
      name: 'stop_go', title: 'Stop Go programs',
      description: 'Stops the Go program that is running, and those that wait for their turn. Returns stopped: whether there were any.',
      inputSchema: { type: 'object', properties: {} },
      execute: async function () { return { stopped: gocoder.stop() } },
    },
    {
      name: 'read_go_file', title: 'Read a file a program made', annotations: reads,
      description: 'Returns a file that a program made: its text, or its type and base64 when it is not text.',
      inputSchema: { type: 'object', properties: { name: text('The name, as in files of the result.') }, required: ['name'] },
      execute: function (input) { return gocoder.file(input.name) },
    },
    {
      name: 'link_to_go', title: 'Make a link to a Go program', annotations: reads,
      description: 'Returns a web address, to give to a person, that opens a program that has ended with what it printed. Whoever has the address can read the source, the arguments and the input.',
      inputSchema: { type: 'object', properties: { id: id } },
      execute: async function (input) { return { link: await gocoder.link(input.id) } },
    },
  ]

  function options(input, signal) {
    const result = Object.assign({}, input, { signal: signal })
    delete result.files
    return result
  }

  // All of them or none: an agent could not use half.
  const registered = new AbortController()
  Promise.all(tools.map(function (tool) {
    const execute = tool.execute
    return document.modelContext.registerTool(Object.assign({}, tool, {
      // An agent is not told why a tool threw, so a mistake in its input is a result too.
      execute: async function (input, call) {
        try {
          return await execute(input || {}, call && call.signal)
        } catch (err) {
          return { ok: false, error: { kind: 'input', message: err.message } }
        }
      },
    }), { signal: registered.signal })
  })).catch(function (err) {
    registered.abort()
    console.warn('GoCoder: could not offer its WebMCP tools:', err)
  })
})()
