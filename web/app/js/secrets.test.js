// Tests of hiding the values of a secrets file (web/app/js/secrets.js): gocoder.self.jsTest() runs them.

test('secretFile: which files hold secrets', function (t) {
  t.ok(secretFile('home/src/projects/app/.env'), '.env')
  t.ok(secretFile('home/src/projects/app/supabase/functions/.env'), '.env in a folder')
  t.ok(secretFile('.env.local') && secretFile('a/.env.production'), '.env.local and others')
  t.ok(secretFile('a/.dev.vars'), '.dev.vars')
  t.ok(!secretFile('a/main.go') && !secretFile('a/env.ts') && !secretFile('a/.envrc.md') && !secretFile(''), 'other files are not')
})

test('secretValues: where the values of a secrets file are', function (t) {
  t.deepEqual(secretValues('A=one\n# B=note\nEMPTY=\n  export C = two words  \nplain line\n'), [
    { line: 0, from: 2, to: 5 },
    { line: 3, from: 13, to: 22 },
  ], 'a value after each name; not comments, empty values or other lines')
  t.deepEqual(secretValues('A=1\nKEY="-----BEGIN KEY-----\nabc\n-----END KEY-----" # mine\nB=\'2\'\nC="not closed\nD=4\n'), [
    { line: 0, from: 2, to: 3 },
    { line: 1, from: 4, to: 25, end: 3 },
    { line: 4, from: 2, to: 5 },
    { line: 5, from: 2, to: 13 },
    { line: 6, from: 2, to: 3 },
  ], 'a value in quotes over several lines, with the comment after it')
})

test('a private key over several lines is hidden whole', async function (t) {
  const box = document.createElement('div')
  document.body.appendChild(box)
  t.after(function () { box.remove() })
  const text = 'KEY="-----BEGIN KEY-----\nbody-of-the-key\n-----END KEY-----"\nB=two\n'
  const cm = CodeMirror(box, { value: text })
  t.equal(hideSecrets(cm), 2)
  await t.wait(30)
  t.ok(!/BEGIN|body-of-the-key|END|two/.test(box.textContent), 'nothing of it is on the page')
  t.ok(box.textContent.includes('KEY=') && box.textContent.includes('B='), 'the names stay')
  t.equal(cm.getValue(), text, 'the file is not changed')
  showSecrets(cm)
  await t.wait(30)
  t.ok(box.textContent.includes('body-of-the-key'), 'shown again')
})

test('a secrets file hides its values, and shows them again', async function (t) {
  const box = document.createElement('div')
  document.body.appendChild(box)
  t.after(function () { box.remove() })
  const text = 'A=one-secret\n# note=kept\nEMPTY=\nB = two secret\nplain line\n'
  const cm = CodeMirror(box, { value: text })
  t.equal(hideSecrets(cm), 2, 'two values hidden')
  await t.wait(30)
  t.ok(!box.textContent.includes('one-secret') && !box.textContent.includes('two secret'), 'the values are not on the page')
  t.ok(box.textContent.includes('A=') && box.textContent.includes('note=kept') && box.textContent.includes('EMPTY='), 'names, comments and empty lines stay')
  t.equal(cm.getValue(), text, 'the file is not changed')
  t.equal(hideSecrets(cm), 2, 'hiding again does not hide twice')
  t.equal(box.querySelectorAll('.secretHidden').length, 2)
  showSecrets(cm)
  await t.wait(30)
  t.ok(box.textContent.includes('one-secret') && box.textContent.includes('two secret'), 'shown again')
  t.equal(box.querySelectorAll('.secretHidden').length, 0)
})

test('the values hide when the person leaves the editor, and show when they come back', async function (t) {
  const box = document.createElement('div')
  document.body.appendChild(box)
  t.after(function () { box.remove() })
  const cm = CodeMirror(box, { value: 'KEY=very-secret\n' })
  let path = 'home/src/projects/app/supabase/functions/.env'
  watchSecrets(cm, function () { return path })
  await t.wait(30)
  t.ok(!box.textContent.includes('very-secret'), 'hidden when the file is opened without typing in it')
  CodeMirror.signal(cm, 'focus', cm)
  await t.wait(30)
  t.ok(!box.textContent.includes('very-secret'), 'the cursor alone does not show them: opening a file puts it in the editor')
  // A panel that GoCoder puts in the editor's box, such as the changes to review: a click on it is not in the file.
  const panel = document.createElement('div')
  panel.innerHTML = '<button type="button">Approve</button>'
  cm.getWrapperElement().appendChild(panel)
  panel.querySelector('button').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  panel.querySelector('button').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await t.wait(30)
  t.ok(!box.textContent.includes('very-secret'), 'a click or a key on a panel over the editor does not show them')
  panel.remove()
  cm.getScrollerElement().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  await t.wait(30)
  t.ok(box.textContent.includes('very-secret'), 'shown when the person clicks in the editor')
  CodeMirror.signal(cm, 'blur', cm)
  await t.wait(30)
  t.ok(!box.textContent.includes('very-secret'), 'hidden when they leave it')
  cm.setValue('OTHER=second-secret\n')
  await t.wait(120)
  t.ok(!box.textContent.includes('second-secret'), 'hidden when a script changes the file')
  // Opening a file from the list puts the cursor in the editor: its values are hidden all the same.
  t.stub(cm, 'hasFocus', function () { return true })
  cm.setValue('THIRD=third-secret\n')
  await t.wait(350)
  t.ok(!box.textContent.includes('third-secret'), 'hidden when first opened, also with the cursor in the editor')
  cm.getInputField().dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
  await t.wait(30)
  t.ok(box.textContent.includes('third-secret'), 'shown when the person types in it')
  path = 'home/src/projects/app/main.go'
  cm.setValue('x := "not-a-secret"\n')
  await t.wait(120)
  CodeMirror.signal(cm, 'blur', cm)
  await t.wait(30)
  t.ok(box.textContent.includes('not-a-secret'), 'another file is never hidden')
})
