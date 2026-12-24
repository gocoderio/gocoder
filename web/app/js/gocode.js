// What uses what in the code of a project: gocoder.code, which web/llms.txt describes. For Go whouses.go
// does the work, with Go's own parser and types, and for TypeScript and JavaScript tscode.js, with TypeScript 7.
async function codeUses(project, name, options) {
  const dir = ownProject(project)
  options = options || {}
  if (typeof name !== 'string' || !/^[\p{L}_$][\p{L}\p{N}_$]*(\.[\p{L}_$][\p{L}\p{N}_$]*){0,2}$/u.test(name)) {
    throw new TypeError('gocoder.code.uses: give a name of the code, such as "get", or "fetcher.get" for that of a type')
  }
  if (options.max !== undefined && (!Number.isInteger(options.max) || options.max < 0)) throw new TypeError('gocoder.code.uses: max is a number of uses')
  if (options.file !== undefined && typeof options.file !== 'string') throw new TypeError('gocoder.code.uses: file is the file that defines the name')
  const began = performance.now()
  fileStore.saveEditor() // the person may be changing a file
  const hasGo = projectFiles(dir).some(function (file) { return file.endsWith('.go') })
  const hasTs = tsCode.has(dir)
  if (!hasGo && !hasTs) throw new ApiError('missing', 'the project has no Go, TypeScript or JavaScript files', 'gocoder.projects.where searches the text of other files.')
  const result = { ok: true, error: null, found: [] }
  let unsure = []
  // One language that fails does not take the answer of the other: missing says so.
  const failed = []
  let answers = 0
  const ask = async function (language, work) {
    try {
      await work()
      answers++
    } catch (err) { failed.push({ language: language, error: err }) }
  }
  const ofFile = function (ending) { return !options.file || ending.test(options.file) } // a question about a Go file does not need TypeScript
  if (hasGo && ofFile(/\.go$/)) {
    await ask('Go', async function () {
      const answer = JSON.parse(await goWhoUses(dir, name))
      if (answer.error) throw new ApiError('missing', answer.error)
      result.found = answer.found
      unsure = answer.unsure
    })
  }
  // In a project of Go, the scripts of a page are asked when Go has no such name: they rarely share one.
  if (hasTs && ofFile(/\.([cm]?[jt]sx?|html)$/) && (options.file || result.found.length === 0 || !tsCode.plain(dir))) {
    await ask('TypeScript', async function () {
      const parts = name.split('.')
      const answer = await tsCode.uses(dir, { name: parts[parts.length - 1], owner: parts.length > 1 ? parts[parts.length - 2] : '', file: options.file })
      result.found = result.found.concat(answer.found)
      unsure = unsure.concat(answer.unsure)
      if (answer.more > 0) result.more = answer.more
      result.memory = answer.memory
    })
  }
  if (answers === 0) throw failed.length > 0 ? failed[0].error : new ApiError('missing', 'the project has no Go, TypeScript or JavaScript file ' + options.file)
  if (options.file) result.found = result.found.filter(function (thing) { return thing.file === options.file })
  result.ms = Math.round(performance.now() - began)
  // A name of many things, such as link, gets a few uses of each: the one who asks can then say which.
  const max = options.max !== undefined ? options.max : result.found.length > 3 ? 5 : 50
  const lines = function (uses) { // a line that uses it twice counts once
    const kept = []
    uses.forEach(function (use) {
      const last = kept[kept.length - 1]
      if (last && last.file === use.file && last.line === use.line) last.call = last.call || use.call
      else kept.push(use)
    })
    return kept
  }
  unsure = lines(unsure)
  result.found.forEach(function (thing) {
    thing.uses = lines(thing.uses)
    thing.count = thing.uses.length
    const some = options.max === undefined && max === 5 && /^(field|var|const)$/.test(thing.kind) ? 1 : max
    if (thing.uses.length > some) { thing.uses = thing.uses.slice(0, some); result.truncated = true }
  })
  if (unsure.length > 0) {
    result.unsure = unsure.slice(0, Math.min(max, 10))
    result.unsureCount = unsure.length
    result.hint = 'unsure has ' + (unsure.length > result.unsure.length ? 'the first ' + result.unsure.length + ' of ' + unsure.length + ' ' : '') + 'places with this name of which it cannot tell what they are, such as something of another module or a part of an object: look at them.'
  }
  if (result.more) result.hint = 'There are ' + result.more + ' more things with this name: give that of its type too, such as "Store.' + name + '", or { file } of the one that you mean.' + (result.hint ? ' ' + result.hint : '')
  if (result.truncated) result.hint = 'Some uses are left out: count says how many lines there are. Give { max }, or { file } of the thing that you mean.' + (result.hint ? ' ' + result.hint : '')
  if (result.found.length === 0) result.hint = 'Nothing in the Go, TypeScript and JavaScript files of the project defines this name. For other files, use gocoder.projects.where.'
  if (failed.length > 0) {
    result.missing = failed.map(function (one) { return { language: one.language, why: one.error.message } })
    result.hint = 'This is not complete: the ' + failed[0].language + ' files were not searched, as ' + failed[0].error.message + '.' + (result.found.length > 0 && result.hint ? ' ' + result.hint : '')
  }
  return result
}
