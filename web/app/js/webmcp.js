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
        project: text('Name of a project, such as word-count: 1 to 64 of a-z, 0-9, - and _. The files are written into it, and it is kept. It is made when it is not there. With a project and no files, what is saved in it runs. Without a project, the files are gone after the next call.'),
        files: { type: 'object', additionalProperties: { type: 'string' }, description: files },
        args: text('Command line for the program, or flags of go test such as -run TestAdd.'),
        stdin: text('What the program reads from os.Stdin.'),
        folder: text('Folder of the files to run or test, such as cmd/app. The top one when not given.'),
        timeout: { type: 'number', description: 'Milliseconds it may run before it is stopped: 5000 when not given, at most 600000.' },
        show: { type: 'boolean', description: 'true also opens the source in the editor and shows the output, for the user to see.' },
        saveOnlyIfOk: { type: 'boolean', description: 'For a project: true puts back the files it had when the program does not compile, or fails.' },
        edits: edits,
        output: { type: ['integer', 'string'], description: 'How many characters of stdout and of stderr to return: 8000 when not given, or "all". When there was more, truncated says so, and read_go_output gives the rest.' },
        replace: { type: 'boolean', description: 'true first stops the program that is running. Otherwise this one waits for it.' },
      },
    }
  }
  const project = text('Name of the project, as list_go_projects gives it.')
  // edits change parts of files of a project, instead of giving them whole.
  const edits = {
    type: 'array',
    description: 'For a project: changes to make to its files before it runs, all or none. Each is { file, old, new } (new in place of old, which must be in the file exactly once; all: true for each place), or { file, lines: [first, last], new }. file is main.go when not given. Copy old exactly, with its tabs.',
    items: {
      type: 'object',
      properties: {
        file: text('The file to change, such as main.go.'),
        old: text('The text to replace, exactly as it is in the file.'),
        new: text('The text to put in its place. "" removes it.'),
        all: { type: 'boolean', description: 'true replaces each place where old is.' },
        lines: { type: ['integer', 'array'], items: { type: 'integer' }, description: 'Instead of old: a line, or [first, last], to replace with new.' },
      },
      required: ['new'],
    },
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
      description: 'Returns a file that a program made: its type, and its text, or base64 when it is not text. A file of more than 10000000 bytes has tooLarge instead.',
      inputSchema: {
        type: 'object',
        properties: { name: text('The path, as in files of the result.'), project: text('The project it is in. The last program when not given.') },
        required: ['name'],
      },
      execute: function (input) { return gocoder.file(input.name, { project: input.project }) },
    },
    {
      name: 'link_to_go', title: 'Make a link to a Go program', annotations: reads,
      description: 'Returns a web address, to give to a person, that opens a program that has ended with what it printed. Whoever has the address can read the source, the arguments and the input.',
      inputSchema: { type: 'object', properties: { id: id } },
      execute: async function (input) { return { link: await gocoder.link(input.id) } },
    },
    {
      name: 'list_go_projects', title: 'List saved Go projects', annotations: reads,
      description: 'Returns the projects that were saved with run_go or test_go, each with its name, its files, when it was last changed, and how its last run ended. They are kept until they are deleted, also when the page is reloaded.',
      inputSchema: { type: 'object', properties: {} },
      execute: async function () {
        const projects = await gocoder.projects.list()
        return Array.isArray(projects) ? { ok: true, projects: projects } : projects
      },
    },
    {
      name: 'read_go_project', title: 'Read a saved Go project', annotations: reads,
      description: 'Returns the files of a project by their paths: the text of each, or its type and base64 when it is not text. A file of more than 1000000 bytes has only its type and bytes: use read_go_file.',
      inputSchema: { type: 'object', properties: { project: project }, required: ['project'] },
      execute: async function (input) {
        const files = await gocoder.projects.files(input.project)
        return files.ok === false ? files : { ok: true, project: input.project, files: files }
      },
    },
    {
      name: 'edit_go_project', title: 'Change part of a Go project', // it changes files, so it has no readOnlyHint
      description: 'Changes parts of the files of a project, without giving them whole, and does not run it. To change and run in one call, give edits to run_go or test_go. If one edit cannot be made (old is not there, or more than once), none is, and the error says where.',
      inputSchema: { type: 'object', properties: { project: project, edits: edits }, required: ['project', 'edits'] },
      execute: function (input) { return gocoder.projects.edit(input.project, input.edits) },
    },
    {
      name: 'read_go_output', title: 'Read what a Go program printed', annotations: reads,
      description: 'Returns part of what a program printed, also what its result left out: the lines that match grep, with context lines around them, or the characters from to to.',
      inputSchema: {
        type: 'object',
        properties: {
          id: id,
          stream: text('stdout or stderr. stdout when not given.'),
          grep: text('A regular expression, such as (error|panic). Each line that matches is returned with its line number.'),
          context: { type: 'integer', description: 'With grep: how many lines around each match. 0 when not given.' },
          from: { type: 'integer', description: 'The first character, from 0.' },
          to: { type: 'integer', description: 'The character after the last.' },
        },
      },
      execute: function (input) { return gocoder.output(input.id, input) },
    },
    {
      name: 'go_status', title: 'What GoCoder is doing', annotations: { readOnlyHint: true },
      description: 'In one call: the version, the programs that run or wait, the saved projects with how their last run ended and whether their files changed since, and the storage used.',
      inputSchema: { type: 'object', properties: {} },
      execute: function () { return gocoder.status() },
    },
    {
      name: 'delete_go_project', title: 'Delete a saved Go project', // it changes something, so it has no readOnlyHint
      description: 'Deletes a project with all its files, or only the files in paths. This cannot be undone.',
      inputSchema: {
        type: 'object',
        properties: {
          project: project,
          paths: { type: 'array', items: { type: 'string' }, description: 'Files to delete, such as ["old.go"]. When not given, the whole project is deleted.' },
        },
        required: ['project'],
      },
      execute: function (input) { return gocoder.projects.remove(input.project, input.paths) },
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
