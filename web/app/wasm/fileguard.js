// fileguard.js keeps a program that a script runs, through window.gocoder, away from the user's
// files: it can read them all, but write only in the folder of its own, and in /tmp.
//
// Go (gocoder_wasm.go) calls goLimitWrites(folder) when such a program starts and goLimitWrites('')
// when it has ended. A write elsewhere then fails as it does on a disk, with "Permission denied".
// What GoCoder itself writes meanwhile, such as a file that the user saves, is between
// goOwnWrite(true) and goOwnWrite(false).
//
// It is there to prevent accidents. A program that uses syscall/js can use the page, and so do all
// that the page can.
const fileGuard = (function () {
  const { O_WRONLY, O_RDWR, O_CREAT, O_TRUNC, O_APPEND } = fs.constants
  let own = ''         // the folder, or '' when there is no limit
  let exempt = 0       // how many goOwnWrite(true) have not ended
  let refused = ''     // the first path that the last limited program could not write
  const readOnly = new Set() // open files elsewhere

  function absolute(path) {
    const parts = []
    for (const part of (path.startsWith('/') ? path : process.cwd() + '/' + path).split('/')) {
      if (part === '..') parts.pop()
      else if (part !== '' && part !== '.') parts.push(part)
    }
    return '/' + parts.join('/')
  }
  const limited = function () { return own !== '' && exempt === 0 }
  const allowed = function (path) {
    path = absolute(path)
    return path === own || path.startsWith(own + '/') || path.startsWith('/tmp/')
  }
  const fsError = function (code, path) { return Object.assign(new Error(code + ': ' + path), { code: code }) }
  // refuse gives an error to the callback, which is the last argument.
  const refuse = function (args, path) {
    if (refused === '') refused = absolute(path)
    args[args.length - 1](fsError('EACCES', path))
  }

  const open = fs.open
  fs.open = function (path, flags, mode, callback) {
    if (!limited() || allowed(path)) return open(path, flags, mode, callback)
    if (flags & (O_WRONLY | O_RDWR | O_CREAT | O_TRUNC | O_APPEND)) return refuse(arguments, path)
    return open(path, flags, mode, function (err, fd) {
      if (!err) readOnly.add(fd) // easyfs would let it be written
      callback(err, fd)
    })
  }
  const close = fs.close
  fs.close = function (fd, callback) {
    readOnly.delete(fd)
    return close(fd, callback)
  }
  for (const name of ['write', 'ftruncate', 'fchmod']) {
    const original = fs[name]
    fs[name] = function (fd) {
      if (readOnly.has(fd)) return arguments[arguments.length - 1](fsError('EBADF', 'file descriptor ' + fd))
      return original.apply(fs, arguments)
    }
  }
  const writeSync = fs.writeSync // Go writes with this one too: see scripts/goroot.sh
  fs.writeSync = function (fd, buf) {
    if (readOnly.has(fd)) throw fsError('EBADF', 'file descriptor ' + fd)
    return writeSync(fd, buf)
  }
  for (const name of ['unlink', 'rmdir', 'truncate', 'chmod', 'utimes', 'mkdir', 'rename']) {
    const original = fs[name]
    fs[name] = function (path, to) {
      if (limited() && !(name === 'mkdir' && easyfs.exists(path))) { // that one fails by itself, and Go expects how
        if (!allowed(path)) return refuse(arguments, path)
        if (name === 'rename' && !allowed(to)) return refuse(arguments, to)
      }
      return original.apply(fs, arguments)
    }
  }

  return {
    limit: function (folder) {
      own = folder === '' ? '' : absolute('/' + folder)
      exempt = 0
      if (own === '') readOnly.clear()
      else refused = ''
    },
    exempt: function (start) { exempt = Math.max(0, exempt + (start ? 1 : -1)) },
    // refused returns the path that the last limited program could not write, or ''.
    refused: function () { return refused },
  }
})()

// Go finds functions of the page by their names.
function goLimitWrites(folder) {
  fileGuard.limit(folder)
  if (folder === '') requestLog.stop() // network.js
  else requestLog.start()
}
function goOwnWrite(start) { fileGuard.exempt(start) }
