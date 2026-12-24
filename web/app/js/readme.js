// Pictures in a README come from the project, as they do on GitHub: the browser would look for a relative
// address, such as build/icon.png, on GoCoder's own site.
const readmePictures = (function () {
  const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', bmp: 'image/bmp' }
  let made = [] // { url, element }: what is given back once the README no longer shows

  // pathOf gives the file that src names in a README of folder, or '' when it is an address or leaves the project.
  function pathOf(folder, src) {
    if (!src || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src)) return ''
    let name = src.replace(/[?#].*$/, '')
    try { name = decodeURIComponent(name) } catch (err) {}
    const parts = trimSlashes(folder).split('/')
    const root = parts[2] === 'projects' ? 4 : 5 // home/src/projects/name, home/src/github.com/user/name
    const path = name.startsWith('/') ? parts.slice(0, root) : parts.slice()
    for (const part of name.split('/')) {
      if (part === '..') {
        if (path.length <= root) return ''
        path.pop()
      } else if (part !== '' && part !== '.') path.push(part)
    }
    return path.join('/')
  }

  // urlOf makes an address for the picture that src names, or '' when the project does not have it.
  function urlOf(folder, src, element) {
    const path = pathOf(folder, src)
    const type = TYPES[path.split('.').pop().toLowerCase()]
    if (!path || !type || !easyfs.exists('/' + path)) return ''
    try {
      const url = URL.createObjectURL(new Blob([easyfs.readFile('/' + path)], { type: type }))
      made.push({ url: url, element: element })
      return url
    } catch (err) { return '' } // a folder with that name
  }

  function show() {
    made = made.filter(function (m) {
      if (!m.element.isConnected) URL.revokeObjectURL(m.url)
      return m.element.isConnected
    })
    const head = document.querySelector('#readmeFolder')
    if (!head || !head.title) return
    document.querySelectorAll('#readmeContent img[src], #readmeContent source[srcset]').forEach(function (element) {
      const name = element.tagName === 'IMG' ? 'src' : 'srcset'
      const url = urlOf(head.title, element.getAttribute(name).trim(), element)
      if (url) element.setAttribute(name, url)
    })
  }

  const panel = document.querySelector('#readmeContent')
  if (panel) new MutationObserver(show).observe(panel, { childList: true })
  return { pathOf: pathOf }
})()
