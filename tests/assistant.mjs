import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import path from 'node:path'
import { selectText } from './interactions.mjs'
import assert from 'node:assert/strict'
export async function language(page, app) {
  await page.getByRole('button', { name: 'At the Tide Line', exact: true }).click()
  await selectText(page, 'quiet')
  await page.getByRole('toolbar').getByRole('button', { name: '查词', exact: true }).click()
  await page.getByText('Folio 原创双语词条', { exact: false }).first().waitFor()
  assert.match(await page.locator('.dictResult').innerText(), /安静的/)
  const offline = await page.evaluate(() =>
    window.folio.call('lookup', { term: 'estuary', online: false }),
  )
  assert.match(offline.english, /river|sea/i)
  assert.ok(offline.chinese)
  assert.match(offline.source, /WordNet/)
  if (process.env.FOLIO_LIVE_DICTIONARY === '1') {
    await app.evaluate(({ dialog }) => {
      const previous = dialog.showMessageBox
      dialog.showMessageBox = async (...args) => {
        if (args.at(-1)?.message === '在线查词 · English Wiktionary') {
          dialog.showMessageBox = previous
          return { response: 1 }
        }
        return previous(...args)
      }
    })
    for (const mode of ['online', 'both']) {
      const online = await page.evaluate(
        (mode) => window.folio.call('lookup', { term: 'showcase', mode }),
        mode,
      )
      assert.match(online.english, /display|present/i)
      assert.match(online.source, /Wiktionary/)
      assert.ok(online.senses.every((s) => s.gloss.trim()))
      assert.ok(online.phonetic && online.forms?.length)
      assert.ok(online.senses.some((s) => s.pos === '动词' && s.grammar?.includes('transitive')))
      if (mode === 'both')
        assert.ok(online.senses.some((s) => s.pos === '动词' && /展示/.test(s.gloss)))
    }
    console.log(
      'PASS live English Wiktionary REST + MediaWiki: showcase noun/verb, transitivity, IPA, inflection, cleaned glosses and joined offline results.',
    )
  }
  await page.getByRole('button', { name: '存入生词本' }).click()
  await page.getByRole('button', { name: '生成可编辑提问' }).click()
  const draft = page.getByLabel('提问预览')
  await page.waitForFunction(() =>
    document.querySelector('textarea[aria-label="提问预览"]')?.value.includes('quiet'),
  )
  const prompt = await draft.inputValue()
  assert.match(prompt, /quiet/)
  assert.match(prompt, /Notes on the Tide/)
  assert.match(prompt, /At the Tide Line/)
  await draft.fill(prompt + '\nExplain the sound of this expression.')
  await page.getByRole('button', { name: 'OpenAI API', exact: true }).click()
  await page
    .getByText(/未配置 API Key/)
    .first()
    .waitFor()
  assert.equal(await page.getByRole('button', { name: '发送', exact: true }).isDisabled(), true)
  const stored = await page.evaluate(async () => {
    const b = (await window.folio.call('list', null))[0]
    return {
      chats: await window.folio.call('messages', b.id),
      usage: await window.folio.call('usage', null),
    }
  })
  assert.equal(stored.chats.length, 0)
  assert.equal(stored.usage.count, 0)
  await page.getByRole('button', { name: 'ChatGPT 网页', exact: true }).click()
  if (process.env.FOLIO_LIVE_WEB === '1') {
    const tool = path.resolve('.work/020-clipboard-guard')
    execFileSync('xcrun', [
      'swiftc',
      '-module-cache-path',
      '.work/020-swift-cache',
      'tests/pasteboard-guard.swift',
      '-o',
      tool,
    ])
    const guard = spawn(tool, [], { stdio: ['pipe', 'pipe', 'inherit'] })
    const done = once(guard, 'exit')
    const ready = await Promise.race([
      once(guard.stdout, 'data').then(([v]) => v.toString().trim() === 'ready'),
      done.then(() => false),
    ])
    assert.ok(ready, 'macOS clipboard could not be preserved')
    const expected = await draft.inputValue()
    try {
      await app.evaluate(({ BrowserWindow, shell }) => {
        const w =
          BrowserWindow.getFocusedWindow() ||
          BrowserWindow.getAllWindows().find((w) => w.isVisible())
        const events = []
        const snap = (event) =>
          events.push({
            event,
            ms: Date.now(),
            id: w.id,
            focused: w.isFocused(),
            full: w.isFullScreen(),
            visible: w.isVisible(),
            bounds: w.getBounds(),
          })
        const focus = () => snap('focus'),
          blur = () => snap('blur')
        w.on('focus', focus).on('blur', blur)
        const open = shell.openExternal
        shell.openExternal = async (...args) => {
          snap('open-external')
          await open.apply(shell, args)
          snap('os-return')
        }
        globalThis.finishHandoffTrace = () => {
          shell.openExternal = open
          w.off('focus', focus).off('blur', blur)
          snap('after')
          return events
        }
        snap('before')
      })
      await page.getByRole('button', { name: '复制并打开 ChatGPT' }).click()
      await page.getByText('已复制，请在浏览器中选择对话并发送').waitFor()
      assert.equal(
        await app.evaluate(({ clipboard }) => clipboard.readText()),
        await draft.inputValue(),
      )
    } finally {
      const trace = await app.evaluate(() => globalThis.finishHandoffTrace?.())
      console.log('BROWSER_HANDOFF', JSON.stringify(trace))
      guard.stdin.end(Buffer.from(expected).toString('base64') + '\n')
      const [code] = await done
      assert.equal(code, 0, 'clipboard restoration failed')
    }
    console.log('PASS real clipboard and OS browser handoff, no message sent.')
  }
  await page.getByRole('button', { name: 'AI 侧栏' }).click()
  console.log(
    'PASS dictionary source and vocabulary, editable selection-specific prompt, unconfigured API and zero requests.',
  )
}
