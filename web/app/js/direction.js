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
  // Reviewed snapshots travel with the source. Search is done by the researching
  // agent, never by transmitting private goals or reviewer notes to a provider.
  const checked = '2026-12-25'
  const sources = [
    { id: 'go-2025', topic: 'verification', kind: 'survey', published: '2026-01-21',
      title: 'Go Developer Survey 2025', url: 'https://go.dev/blog/survey2025',
      finding: 'In the AI tools question, 53% cited nonfunctional code and 30% cited poor quality even when code worked. Generating tests was a frequently reported benefit.',
      limitation: 'Self-reported experiences do not measure GoCoder defects or demand.' },
    { id: 'so-2026', topic: 'verification', kind: 'survey', published: '2026',
      title: 'Stack Overflow Developer Survey 2026, AI trust', url: 'https://survey.stackoverflow.co/2026/ai/data',
      finding: 'Of 14,304 respondents, 48% chose trust when verification is easy. Only 6.6% extended trust to important work decisions.',
      limitation: 'These are stated attitudes across developer tools, not adoption data.' },
    { id: 'chrome-webmcp', topic: 'portability', kind: 'guidance', published: '2026-05-18',
      title: 'Chrome WebMCP best practices', url: 'https://developer.chrome.com/docs/ai/webmcp/best-practices',
      finding: 'Chrome recommends sharing validation and permissions between UI, tools and tests, and evaluating agent behavior on repeatable tasks.',
      limitation: 'Vendor guidance does not establish support in any particular agent host.' },
    { id: 'metr-2026', topic: 'measurement', kind: 'research update', published: '2026-02-24',
      title: 'METR developer productivity experiment update', url: 'https://metr.org/blog/2026-02-24-uplift-update/',
      finding: 'Task selection and concurrent agents made time-based estimates of productivity unreliable in the follow-up experiment.',
      limitation: 'This study cannot supply a speedup estimate for GoCoder.' }
  ]
  const experiments = [
    { topic: 'verification', proposal: 'Show a reproducible failing check before a fix and the same passing check after it, tied to the reviewed revision.',
      metric: 'Share of seeded defects caught before approval and correct fixes accepted.' },
    { topic: 'portability', proposal: 'Run the same external project tasks in two browser agent hosts with host messaging off.',
      metric: 'Correct completions, failed handoffs and human interventions per host.' },
    { topic: 'measurement', proposal: 'Preselect tasks and compare guided verification with the current workflow. Count abandoned tasks.',
      metric: 'Accepted fixes passing independent checks per attempted task, alongside human review time.' }
  ]
  async function evidence({ topic, local = true } = {}) {
    const selected = sources.filter(s => topic === undefined || s.topic === topic)
    if (!selected.length) return { ok: false, error: { kind: 'input', message: 'Choose verification, portability or measurement.' } }
    const report = { ok: true, checked, sources: selected.map(s => ({ ...s })),
      experiments: experiments.filter(e => topic === undefined || e.topic === topic).map(e => ({ ...e,
        sourceIds: selected.filter(s => s.topic === e.topic).map(s => s.id) })), local: null }
    if (local) {
      const h = await history({ offline: true })
      if (!h.ok) report.local = { available: false }
      else {
        const done = h.rounds.filter(r => r.state === 'committed')
        const reviewed = done.filter(r => r.reviews.some(v => v.answer === 'approve'))
        report.local = { available: true, scope: 'GoCoder commits in this browser only', committed: done.length,
          reviewerApproved: reviewed.length,
          revisedBeforeApproval: reviewed.filter(r => r.reviews.some((v, i) => v.answer === 'send_back' &&
            r.reviews.slice(i + 1).some(later => later.answer === 'approve'))).length }
      }
    }
    return report
  }
  return { history, evidence }
})()
