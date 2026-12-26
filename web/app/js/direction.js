// Local rounds describe intent. Public workflow runs are separate delivery evidence.
// A deploy head can include earlier commits. Only link the exact head we observe.
const productDirection = (function () {
  function summarize(records, response) {
    const available = Array.isArray(response?.workflow_runs)
    const deployments = (available ? response.workflow_runs : [])
      .filter(run => /^deploy\/[\w-]+$/.test(run.head_branch) && run.event === 'push')
      .map(run => ({ id: run.id, title: run.display_title || '', target: run.head_branch, commit: run.head_sha,
        at: Date.parse(run.run_started_at || run.created_at) || null,
        status: run.status, conclusion: run.conclusion || null, url: run.html_url }))
      .sort((a, b) => a.at - b.at)
    const counts = new Map()
    const rounds = records.filter(r => !r.project && !r.plan?.project && (!r.repo || r.repo === 'gocoderio/gocoder'))
      .map(r => {
        const files = [...new Set((r.files || []).map(f => f.file).filter(Boolean))]
        if (r.state === 'committed') for (const file of files) counts.set(file, (counts.get(file) || 0) + 1)
        return { id: r.id, goal: r.goal, started: r.started, ended: r.ended || null, state: r.state,
          plan: r.plan?.changes || '', summary: r.summary || '', files, branch: r.branch || null,
          commit: r.commit || null, url: r.url || null,
          reviews: (r.reviews || []).map(({ at, answer, note }) => ({ at, answer, note })),
          deployRunIds: deployments.filter(d => r.commit && r.commit === d.commit).map(d => d.id) }
      }).sort((a, b) => a.started - b.started)
    const committed = rounds.filter(r => r.state === 'committed')
    return { ok: true, rounds, deployments,
      coverage: { rounds: 'this browser', deployments: available ? 'recent deploy.yml pushes to deploy/*' : 'unavailable',
        truncated: available ? response.total_count > response.workflow_runs.length : null, match: 'exact head SHA only' },
      summary: { committed: committed.length,
        sentBack: rounds.filter(r => r.reviews.some(v => v.answer === 'send_back')).length,
        reviewerApproved: committed.filter(r => r.reviews.some(v => v.answer === 'approve')).length,
        successfulRuns: deployments.filter(d => d.conclusion === 'success').length,
        changedFiles: Array.from(counts, ([file, rounds]) => ({ file, rounds }))
          .sort((a, b) => b.rounds - a.rounds || a.file.localeCompare(b.file)) } }
  }
  async function history(options = {}) {
    const local = await gocoder.rounds.list()
    if (!local.ok) return local
    const result = summarize(local.rounds, options.offline ? null : await deploys.history())
    if (options.offline) result.coverage.deployments = 'not requested'
    return result
  }
  return { history }
})()
