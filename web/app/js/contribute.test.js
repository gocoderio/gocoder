test('contribute is opt-in for one round and leaves trusted mode alone', function (t) {
  t.equal(gocoder.contribute.status().active, false)
  t.equal(contributionMode.consume(), false)
  sessionStorage.setItem('gocoder.contribute.next', 'yes')
  t.equal(contributionMode.consume(), true)
  t.equal(contributionMode.consume(), false)
})

test('contribute accepts only receipts for an upstream pull request', async function (t) {
  await contributionMode.load()
  const receipt = { kind: 'submitted', url: 'https://github.com/gocoderio/gocoder/pull/123', commit: 'a'.repeat(40), author: 'alice' }
  t.ok(contributions.valid(receipt))
  for (const bad of [{kind: 'approved'}, {url: 'https://example.org'}, {commit: ''}, {author: '../x'}]) {
    t.ok(!contributions.valid({ ...receipt, ...bad }))
  }
})

test('contribute freezes the reviewed additions, changes and deletions', async function (t) {
  await contributionMode.load()
  const base = { a: 'old', b: 'gone' }, files = { a: 'changed', c: 'new' }
  t.stub(window, 'selfBase', async () => base)
  t.stub(window, 'selfFiles', () => files)
  const version = await selfVersion(base, files)
  const proposal = await contributions.snapshot({ id: 'round-a' }, 'Title', version)
  t.deepEqual(proposal.changes, [['a', 'old', 'changed'], ['b', 'gone', null], ['c', null, 'new']])
  files.a = 'later'
  let error
  try { await contributions.snapshot({}, 'Title', version) } catch (e) { error = e }
  t.equal(error?.kind, 'changed')
  t.equal(proposal.changes[0][2], 'changed')
})

test('contribute review submits once without an upstream commit or paired approval', async t => {
  await contributionMode.load()
  let commits = 0, checks = 0, submissions = 0
  t.stub(rounds.after, 'chime', () => {})
  t.stub(window, 'checkCommit', async () => { checks++; return true })
  t.stub(gocoder.self, 'commit', async () => { commits++; return { ok:false } })
  t.stub(gocoder.self, 'diff', async () => ({ok:true, files:[], diff:'', version:'reviewed'}))
  t.stub(contributions, 'submit', async (r, text, version) => {
    submissions++
    t.equal(version,'reviewed')
    return { answer:'submitted', author:'alice', commit:'a'.repeat(40), url:'https://github.com/gocoderio/gocoder/pull/42' }
  })
  sessionStorage.setItem('gocoder.contribute.next','yes')
  await gocoder.rounds.start('Contribution test')
  t.after(() => gocoder.rounds.end())
  t.ok(!(await gocoder.rounds.review({message:'premature'})).ok)
  await gocoder.rounds.plan({files:['web/llms.txt'], changes:'Correct docs'})
  press(document.querySelector('#planPanel button'))
  const review = await gocoder.rounds.review({message:'Docs'})
  t.ok(review.ok && !review.reviewer)
  const button = document.querySelector('.rvBar .rvMain')
  t.equal(button.textContent,'Review public PR')
  button.click()
  t.equal(submissions,0)
  const answer = gocoder.rounds.answer({wait:1000})
  press(button)
  t.equal((await answer).answer,'submitted')
  t.equal(submissions,1)
  t.equal(checks,0)
  t.equal(commits,0)
})
