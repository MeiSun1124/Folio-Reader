import { contextBridge, ipcRenderer } from 'electron'
contextBridge.exposeInMainWorld('ingest', {
  start: (fn: (arg: unknown) => void) => {
    ipcRenderer.once('ingest:start', (_e, arg) => fn(arg))
    ipcRenderer.send('ingest:ready')
  },
  finish: (result: unknown) => ipcRenderer.send('ingest:result', result),
  progress: (n: number) => ipcRenderer.send('ingest:progress', n),
})
