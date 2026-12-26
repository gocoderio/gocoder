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
