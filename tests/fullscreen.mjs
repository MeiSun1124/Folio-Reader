import assert from 'node:assert/strict'

// Playwright targets the BrowserWindow that owns this page, even if a browser took focus.
export async function fullscreen(app, page, desired) {
  const handle = await app.browserWindow(page)
  try {
    const trace = await handle.evaluate(async (win, desired) => {
      const events = []
      const snap = (event) =>
        events.push({
          event,
          ms: Date.now(),
          id: win.id,
          focused: win.isFocused(),
          visible: win.isVisible(),
          full: win.isFullScreen(),
          max: win.isMaximized(),
          bounds: win.getBounds(),
        })
      const listeners = new Map()
      for (const name of ['focus', 'blur', 'enter-full-screen', 'leave-full-screen']) {
        const fn = () => snap(name)
        listeners.set(name, fn)
        win.on(name, fn)
      }
      try {
        snap('before')
        if (win.isFullScreen() === desired) throw Error('Unexpected initial fullscreen state')
        const expected = desired ? 'enter-full-screen' : 'leave-full-screen'
        await new Promise((resolve, reject) => {
          let onDone
          const cleanup = () => {
            clearTimeout(timer)
            win.off(expected, onDone)
          }
          const timer = setTimeout(() => {
            cleanup()
            reject(Error('Missing ' + expected + ' ' + JSON.stringify(events)))
          }, 6000)
          onDone = () => {
            cleanup()
            resolve()
          }
          win.once(expected, onDone)
          win.focus()
          // Exercise the same renderer IPC operation as the reader's fullscreen control.
          win.webContents
            .executeJavaScript("window.folio.call('fullscreen', null)")
            .catch((err) => {
              cleanup()
              reject(err)
            })
        })
        snap('assertion')
        return events
      } finally {
        for (const [name, fn] of listeners) win.off(name, fn)
      }
    }, desired)
    console.log('FULLSCREEN', JSON.stringify(trace))
    assert.ok(trace.some((e) => e.event === (desired ? 'enter-full-screen' : 'leave-full-screen')))
    const result = trace.at(-1)
    assert.equal(result.full, desired)
    return result
  } finally {
    await handle.dispose()
  }
}
