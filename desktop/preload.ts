import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Api } from '../src/contracts'
function listen<T>(channel: string, fn: (v: T) => void) {
  const handler = (_e: unknown, v: T) => fn(v)
  ipcRenderer.on(channel, handler)
  return () => {
    ipcRenderer.removeListener(channel, handler)
  }
}
const api: Api = {
  call: (op, input) => ipcRenderer.invoke('folio:call', op, input),
  flushPosition: (input) => ipcRenderer.sendSync('folio:flush', 'position', input),
  flushGuide: (input) => ipcRenderer.sendSync('folio:flush', 'saveGuide', input),
  pick: () => ipcRenderer.invoke('folio:pick'),
  onJob: (fn) => listen('folio:job', fn),
  onChat: (fn) => listen('folio:chat', fn),
  onCommand: (fn) => listen('folio:command', fn),
}
contextBridge.exposeInMainWorld('folio', api)

window.addEventListener('dragover', (e) => e.preventDefault())
window.addEventListener('drop', (e) => {
  e.preventDefault()
  const paths = Array.from(e.dataTransfer?.files || [])
    .map((f) => webUtils.getPathForFile(f))
    .filter(Boolean)
  if (paths.length) void ipcRenderer.invoke('folio:drop', paths)
})
