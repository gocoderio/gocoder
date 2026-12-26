test('direction evidence links experiments to dated sources and isolates snapshots', async function (t) {
  let reads = 0
  t.stub(gocoder.rounds, 'list', async () => { reads++; return { ok: false } })
  const result = await gocoder.direction.evidence({ local: false })
  t.equal(reads, 0)
  t.ok(result.sources.length && result.checked && result.experiments.length)
  for (const s of result.sources) t.ok(s.url.startsWith('https://') && s.published && s.finding && s.limitation)
  for (const e of result.experiments) t.ok(e.sourceIds.length && e.sourceIds.every(id => result.sources.some(s => s.id === id && s.topic === e.topic)))
  result.sources[0].title = 'changed'
  const next = await gocoder.direction.evidence({ topic: 'verification' })
  t.ok(next.sources.every(s => s.topic === 'verification' && s.title !== 'changed'))
  t.equal(next.local.available, false)
  t.equal((await gocoder.direction.evidence({ topic: 'unknown' })).error.kind, 'input')
})

test('direction evidence counts completed review sequences locally without disclosing notes', async function (t) {
  let requests = 0
  t.stub(deploys, 'history', async () => { requests++ })
  const reviews = [{ answer: 'send_back', note: 'private-note' }, { answer: 'approve' }]
  t.stub(gocoder.rounds, 'list', async () => ({ ok: true, rounds: [
    { state: 'committed', reviews }, { state: 'committed', reviews: [...reviews].reverse() },
    { state: 'working', reviews }, { state: 'committed', project: 'other', reviews }] }))
  const result = await gocoder.direction.evidence()
  t.equal(requests, 0)
  t.equal(result.local.committed, 2)
  t.equal(result.local.reviewerApproved, 2)
  t.equal(result.local.revisedBeforeApproval, 1)
  t.ok(!JSON.stringify(result).includes('private-note'))
})

test('direction history separates local GoCoder rounds from public deploy evidence', async function (t) {
  const records = [{ id: 'later', started: 3, state: 'working' },
    { id: 'other', project: 'private', started: 1 }, { id: 'planned', plan: { project: 'private' } },
    { id: 'first', started: 2, state: 'committed', commit: 'abc', files: [{ file: 'a.js' }],
      reviews: [{ answer: 'send_back' }, { answer: 'approve' }], diff: 'unused' }]
  const before = JSON.stringify(records)
  t.stub(gocoder.rounds, 'list', async () => ({ ok: true, rounds: records }))
  const run = { id: 1, event: 'push', head_branch: 'deploy/test', head_sha: 'abc', conclusion: 'success' }
  t.stub(deploys, 'history', async () => ({ total_count: 5, workflow_runs: [run,
    { ...run, id: 2, head_branch: 'main' }, { ...run, id: 3, head_sha: 'abcdef', conclusion: 'failure' }] }))
  const result = await gocoder.direction.history()
  t.deepEqual(result.rounds.map(r => r.id), ['first', 'later'])
  t.deepEqual(result.rounds[0].deployRunIds, [1])
  t.equal(result.rounds[0].diff, undefined)
  t.equal(result.deployments.length, 2)
  t.ok(result.coverage.truncated)
  t.deepEqual(result.summary, { committed: 1, sentBack: 1, reviewerApproved: 1, successfulRuns: 1, changedFiles: [{ file: 'a.js', rounds: 1 }] })
  t.equal(JSON.stringify(records), before)
})

test('direction history keeps local evidence offline and reports missing deployment data', async function (t) {
  let calls = 0
  t.stub(gocoder.rounds, 'list', async () => ({ ok: true, rounds: [{ id: 'local' }] }))
  t.stub(deploys, 'history', async () => { calls++; return null })
  const local = await gocoder.direction.history({ offline: true })
  t.equal(calls, 0)
  t.equal(local.coverage.deployments, 'not requested')
  const report = await gocoder.direction.history()
  t.equal(report.coverage.deployments, 'unavailable')
  t.equal(report.rounds.length, 1)
  t.equal(calls, 1)
})
