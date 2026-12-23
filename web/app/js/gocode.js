// What uses what in the Go code of a project: gocoder.code, which web/llms.txt describes. whouses.go
// does the work, with Go's own parser and types.
async function codeUses(project, name, options) {
  const dir = ownProject(project)
  if (typeof name !== 'string' || !/^[\p{L}_][\p{L}\p{N}_]*(\.[\p{L}_][\p{L}\p{N}_]*){0,2}$/u.test(name)) {
    throw new TypeError('gocoder.code.uses: give a name of the Go code, such as "get", or "fetcher.get" for that of a type')
  }
  const max = options && options.max !== undefined ? options.max : 50
  if (!Number.isInteger(max) || max < 0) throw new TypeError('gocoder.code.uses: max is a number of uses')
  const began = performance.now()
  fileStore.saveEditor() // the person may be changing a file
  const answer = JSON.parse(await goWhoUses(dir, name))
  if (answer.error) throw new ApiError('missing', answer.error)
  const result = { ok: true, error: null, found: answer.found, ms: Math.round(performance.now() - began) }
  result.found.forEach(function (thing) {
    thing.count = thing.uses.length
    if (thing.uses.length > max) { thing.uses = thing.uses.slice(0, max); result.truncated = true }
  })
  if (answer.unsure.length > 0) {
    result.unsure = answer.unsure.slice(0, max)
    result.hint = 'unsure has places with this name whose type is not known, as it comes from another module: look at them.'
  }
  if (result.found.length === 0) result.hint = 'Nothing in the Go files of the project defines this name. For other files, use gocoder.projects.where.'
  return result
}
