// The page of an app for Wails 2 calls window.go and window.runtime: here they use the runtime of Wails 3.
import * as v3 from '/wails/runtime.js'
const call = async function (name, args) {
  try { return await v3.Call.ByName(name, ...args) } catch (err) { throw err && err.message !== undefined ? err.message : String(err) } // Wails 2 gives the text
}
window.go = {}
for (const name of Object.keys(bound)) {
  const [pkg, type] = name.split('.')
  window.go[pkg] = window.go[pkg] || {}
  window.go[pkg][type] = new Proxy({}, { get: function (target, method) { return function (...args) { return call(bound[name] + '.' + String(method), args) } } })
}
const offs = new Map()
const on = function (name, fn, most) {
  let left = most
  const off = v3.Events.On('v2:' + name, function (event) {
    if (left > 0 && --left === 0) off()
    fn.apply(null, Array.isArray(event.data) ? event.data : [event.data])
  })
  offs.set(name, (offs.get(name) || []).concat([off]))
  return off
}
const quiet = function () {}
window.runtime = {
  ClipboardGetText: function () { return v3.Clipboard.Text() },
  ClipboardSetText: async function (text) { await v3.Clipboard.SetText(text); return true },
  BrowserOpenURL: function (url) { v3.Browser.OpenURL(url) },
  EventsOnMultiple: on,
  EventsOff: function (...names) { names.forEach(function (name) { (offs.get(name) || []).forEach(function (off) { off() }); offs.delete(name) }) },
  EventsOffAll: function () { window.runtime.EventsOff(...offs.keys()) },
  EventsEmit: function (name, ...data) { v3.Events.Emit('v2:' + name, data) },
  Quit: function () { v3.Application.Quit() },
  WindowSetTitle: function (title) { v3.Window.SetTitle(title) },
  WindowFullscreen: function () { v3.Window.Fullscreen() },
  WindowUnfullscreen: function () { v3.Window.UnFullscreen() },
  WindowMinimise: function () { v3.Window.Minimise() },
  LogPrint: quiet, LogTrace: quiet, LogDebug: quiet, LogInfo: quiet, LogWarning: quiet, LogError: quiet, LogFatal: quiet,
}
