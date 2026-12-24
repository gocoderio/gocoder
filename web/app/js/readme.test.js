// Tests of web/app/js/readme.js: gocoder.self.jsTest() runs them in a preview of GoCoder.

test('a README shows the pictures of its project, and leaves other addresses alone', async function (t) {
  const name = 'jstest-readme'
  const dir = '/' + PROJECTS + '/' + name
  if (easyfs.exists(dir)) await gocoder.projects.remove(name)
  await gocoder.projects.create(name, { 'README.md': '# x\n', 'docs/dot.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="5"/>' })
  const panel = document.querySelector('#readmeContent')
  const before = panel.innerHTML
  t.after(function () { panel.innerHTML = before; return gocoder.projects.remove(name) })
  panel.innerHTML = '<b id="readmeFolder" title="' + dir + '"></b><img id="a" src="docs/dot.svg?raw=true"><img id="b" src="docs/none.svg"><img id="c" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">'
  const image = panel.querySelector('#a')
  await t.until(function () { return image.naturalWidth === 7 }, 3000, 'the picture shows')
  t.match(image.src, /^blob:/)
  t.equal(panel.querySelector('#b').getAttribute('src'), 'docs/none.svg')
  t.match(panel.querySelector('#c').src, /^data:/)
})

test('an address in a README is a file of its project only', function (t) {
  const dir = 'home/src/projects/x/docs'
  t.equal(readmePictures.pathOf(dir, 'a%20b.png'), dir + '/a b.png')
  t.equal(readmePictures.pathOf(dir, './../build/i.png#x'), 'home/src/projects/x/build/i.png')
  t.equal(readmePictures.pathOf(dir, '/build/i.png'), 'home/src/projects/x/build/i.png')
  t.equal(readmePictures.pathOf(dir, '../../y/i.png'), '')
  t.equal(readmePictures.pathOf('home/src/github.com/u/r', '../s/i.png'), '')
  t.equal(readmePictures.pathOf(dir, 'https://example.com/i.png'), '')
  t.equal(readmePictures.pathOf(dir, '//example.com/i.png'), '')
})
