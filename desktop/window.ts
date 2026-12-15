import { app, BrowserWindow, protocol, session } from 'electron'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

export const origin = 'folio://studio'
export const uiRoot = path.join(__dirname, '../ui')
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'folio',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: false,
      stream: true,
    },
  },
])
const types: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.bcmap': 'application/octet-stream',
}
const policy =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' blob: data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
export function installProtocol() {
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) =>
    callback(false),
  )
  session.defaultSession.setPermissionCheckHandler(() => false)
  session.defaultSession.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'file://*/*'] },
    (_d, callback) => callback({ cancel: true }),
  )
  protocol.handle('folio', async (request) => {
    try {
      const url = new URL(request.url)
      const name = decodeURIComponent(url.pathname)
      if (
        url.hostname !== 'studio' ||
        !/^\/(?:index\.html|parser\.html|assets\/[\w./-]+|pdf-assets\/[\w./-]+)$/.test(name) ||
        name.includes('..')
      )
        return new Response(null, { status: 403 })
      const data = await readFile(path.join(uiRoot, name))
      return new Response(new Uint8Array(data), {
        headers: {
          'content-type': types[path.extname(name)] || 'application/octet-stream',
          'Content-Security-Policy': policy,
          'X-Content-Type-Options': 'nosniff',
        },
      })
    } catch {
      return new Response(null, { status: 404 })
    }
  })
}
export function newWindow(parser = false) {
  const win = new BrowserWindow({
    show: !parser,
    width: 1240,
    height: 820,
    minWidth: 760,
    minHeight: 520,
    title: 'Folio',
    backgroundColor: '#f8f7f3',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: false,
      preload: path.join(__dirname, parser ? 'parser-preload.cjs' : 'preload.cjs'),
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.on('will-attach-webview', (event) => event.preventDefault())
  return win
}
export function dataRoot() {
  return path.join(app.getPath('userData'), 'library')
}
