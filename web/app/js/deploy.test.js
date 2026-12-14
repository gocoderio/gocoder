// Tests of what a commit leaves to deploy, in web/app/js/github.js: gocoder.self.jsTest() runs them in a
// preview of GoCoder.

const DEPLOY_TEXTS = {
  'supabase/functions/a/index.ts': 'import { x } from "../_shared/x.ts"\nimport "./local.ts"\n',
  'supabase/functions/a/local.ts': '',
  'supabase/functions/a/a.test.ts': 'import { z } from "../_shared/z.ts"\n',
  'supabase/functions/b/index.ts': "import { y } from '../_shared/y.ts'\n",
  'supabase/functions/c/index.ts': 'import { z } from "../_shared/z.ts"\nexport { w } from "../_shared/w.ts"\n',
  'supabase/functions/_shared/x.ts': 'import { y } from "./y.ts"\n',
  'supabase/functions/_shared/y.ts': '',
  'supabase/functions/_shared/z.ts': '',
  'supabase/functions/_shared/w.ts': '',
}

test('toDeployOf names the Supabase functions that a commit changes', function (t) {
  t.equal(toDeployOf(['src/App.tsx', 'README.md'], DEPLOY_TEXTS), null)
  t.deepEqual(toDeployOf(['supabase/functions/a/local.ts', 'src/App.tsx', 'supabase/functions/b/index.ts'], DEPLOY_TEXTS), { functions: ['a', 'b'], migrations: [] })
})

test('toDeployOf follows a shared file to every function that imports it, also through another shared file', function (t) {
  t.deepEqual(toDeployOf(['supabase/functions/_shared/y.ts'], DEPLOY_TEXTS), { functions: ['a', 'b'], migrations: [] }, 'a has it through x')
  t.deepEqual(toDeployOf(['supabase/functions/_shared/w.ts'], DEPLOY_TEXTS), { functions: ['c'], migrations: [] }, 'an export from counts')
  t.deepEqual(toDeployOf(['supabase/functions/_shared/new-and-unused.ts'], DEPLOY_TEXTS), null)
})

test('toDeployOf leaves tests out, and names migrations', function (t) {
  t.equal(toDeployOf(['supabase/functions/a/a.test.ts', 'supabase/functions/_shared/z.test.ts', 'supabase/functions/_shared/fake-db.test-helper.ts'], DEPLOY_TEXTS), null)
  t.deepEqual(toDeployOf(['supabase/functions/_shared/z.ts'], DEPLOY_TEXTS), { functions: ['c'], migrations: [] }, 'a test that imports it is not the function')
  t.deepEqual(toDeployOf(['supabase/migrations/20261214_b.sql', 'supabase/migrations/20261214_a.sql'], DEPLOY_TEXTS), { functions: [], migrations: ['20261214_a.sql', '20261214_b.sql'] })
})

test('toDeployNote says it in a sentence', function (t) {
  t.equal(toDeployNote(null), '')
  t.equal(toDeployNote({ functions: ['a'], migrations: [] }), 'A commit does not deploy. After it, deploy the Supabase function a.')
  t.equal(toDeployNote({ functions: ['a', 'b', 'c'], migrations: ['m.sql'] }), 'A commit does not deploy. After it, deploy the Supabase functions a, b and c, and push the migration m.sql.')
  t.equal(toDeployNote({ functions: [], migrations: ['m.sql', 'n.sql'] }), 'A commit does not deploy. After it, push the migrations m.sql and n.sql.')
  // A shared file can reach a hundred functions: the sentence counts them, and toDeploy has them all.
  const many = Array.from({ length: 12 }, function (x, i) { return 'f' + (i + 1) })
  t.equal(toDeployNote({ functions: many, migrations: [] }), 'A commit does not deploy. After it, deploy the 12 Supabase functions that the changes reach: f1, f2, f3, f4, f5 and 7 more.')
})
