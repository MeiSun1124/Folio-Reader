import assert from 'node:assert/strict'
export async function selectText(page, word, occurrence = 0) {
  await page.waitForTimeout(180)
  const pt = await page.evaluate(
    ([w, occurrence]) => {
      let seen = 0
      const root = document.querySelector('.readingScroll'),
        r = root.getBoundingClientRect()
      for (const block of root.querySelectorAll('[data-block]')) {
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
        let t
        while ((t = walker.nextNode())) {
          const i = t.textContent.indexOf(w)
          if (i < 0) continue
          if (seen++ < occurrence) continue
          const range = document.createRange()
          range.setStart(t, i)
          range.setEnd(t, i + w.length)
          const rect = range.getBoundingClientRect()
          if (
            rect.top < r.top ||
            rect.bottom > r.bottom ||
            rect.left < r.left ||
            rect.right > r.right
          )
            continue
          const bounds = Array.from(range.getClientRects()).filter((b) => b.width > 0),
            first = bounds[0],
            last = bounds.at(-1)
          if (!first || !last) continue
          const y = (first.top + first.bottom) / 2,
            y2 = (last.top + last.bottom) / 2
          const xFor = (offset, edge, atY) => {
            const xs = []
            for (let x = Math.floor(edge) - 5; x <= Math.ceil(edge) + 5; x++) {
              const cp = document.caretRangeFromPoint(x, atY)
              if (cp?.startContainer === t && cp.startOffset === offset) xs.push(x)
            }
            return xs[Math.floor(xs.length / 2)]
          }
          const x = xFor(i, first.left, y),
            x2 = xFor(i + w.length, last.right, y2)
          if (x !== undefined && x2 !== undefined) return { x, x2, y, y2 }
        }
      }
      throw Error('Word has no visible hit-testable range: ' + w)
    },
    [word, occurrence],
  )
  await page.mouse.move(pt.x, pt.y)
  await page.mouse.down()
  // A real drag needs a frame past the OS drag threshold before moving to the final glyph.
  for (let i = 1; i <= 8; i++) {
    await page.mouse.move(pt.x + ((pt.x2 - pt.x) * i) / 8, pt.y + ((pt.y2 - pt.y) * i) / 8)
    await page.waitForTimeout(18)
  }
  // macOS can coalesce the last drag frame. Finish within the same caret cell.
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(24)
    if (await page.evaluate((w) => getSelection()?.toString() === w, word)) break
    await page.mouse.move(pt.x2 + (i % 2 ? -0.3 : 0.3), pt.y2 + (i % 2 ? 0.4 : -0.4))
  }
  await page.mouse.up()
  // A reader can fine-tune a native drag with Shift+Arrow. Only correct a prefix
  // in the chosen source block; an unexpected start location remains a failure.
  const selected = await page.evaluate(() => getSelection()?.toString() || '')
  if (selected !== word && (word.startsWith(selected) || selected.startsWith(word))) {
    const delta = Array.from(word).length - Array.from(selected).length
    for (let i = 0; i < Math.min(12, Math.abs(delta)); i++)
      await page.keyboard.press(delta > 0 ? 'Shift+ArrowRight' : 'Shift+ArrowLeft')
  }
  await page
    .waitForFunction((w) => getSelection()?.toString() === w, word, { timeout: 2500 })
    .catch(async (e) => {
      console.log(
        'Drag did not land',
        word,
        pt,
        await page.evaluate((p) => {
          const s = getSelection(),
            el = document.elementFromPoint(p.x, p.y)
          return {
            quote: s?.toString(),
            focus: document.hasFocus(),
            hit: el?.tagName,
            block: el?.closest('[data-block]')?.getAttribute('data-block'),
            at: document.caretRangeFromPoint(p.x, p.y)?.startOffset,
            scroll: document.querySelector('.readingScroll').scrollTop,
            start: s?.anchorOffset,
            end: s?.focusOffset,
            section: document.querySelector('.jumpNumber')?.value,
          }
        }, pt),
      )
      throw e
    })
  await page.getByRole('toolbar', { name: '选区操作' }).waitFor({ timeout: 4000 })
}
export async function interactions(page, app) {
  await page.getByRole('button', { name: 'At the Tide Line', exact: true }).click()
  await page.getByRole('button', { name: 'Line Guide', exact: true }).click()
  const line = page.locator('.guideLine').first()
  await line.waitFor()
  const first = await line.boundingBox()
  await page.keyboard.press('ArrowDown')
  await page.waitForTimeout(110)
  const second = await line.boundingBox()
  assert.notEqual(first.y, second.y)
  await selectText(page, 'quiet')
  const menu = await page.getByRole('toolbar').boundingBox(),
    range = await page.evaluate(() => {
      const r = getSelection().getRangeAt(0).getBoundingClientRect()
      return { top: r.top, bottom: r.bottom, text: getSelection().toString() }
    })
  assert.equal(range.text, 'quiet')
  assert.ok(menu.y + menu.height <= range.top || menu.y >= range.bottom)
  await page.getByRole('button', { name: '生词与慢词', exact: true }).click()
  await page.waitForFunction(() => CSS.highlights.has('folio-e7bf57'))
  const anchor = await page.evaluate(
    async () =>
      (await window.folio.call('entries', null)).find((e) => e.kind === 'highlights').anchor,
  )
  assert.equal(anchor.cfi, 'epubcfi(/6/2!/4/4/1:21)')
  assert.equal(anchor.endCfi, 'epubcfi(/6/2!/4/4/1:26)')
  await selectText(page, 'quiet')
  await page.getByRole('toolbar').getByRole('button', { name: '笔记', exact: true }).click()
  await page.getByLabel('记录内容').fill('低潮处的 quiet')
  await page.getByRole('button', { name: '保存记录' }).click()
  await page.getByRole('button', { name: '阅读设置', exact: true }).click()
  await page.getByLabel('字号', { exact: true }).fill('28')
  await page.getByLabel('行距', { exact: true }).fill('2.2')
  await page.getByLabel('字体', { exact: true }).fill('Palatino')
  await page.getByLabel('主题', { exact: true }).selectOption('夜间')
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.isVisible())
      .setSize(1000, 720),
  )
  await page.waitForTimeout(250)
  const anchored = await page.evaluate(() =>
    [...(CSS.highlights.get('folio-e7bf57') || [])].map((r) => r.toString()),
  )
  assert.deepEqual(anchored, ['quiet'])
  const actual = await page.evaluate(() => {
    const l = document.querySelector('.guideLine').getBoundingClientRect(),
      r = document.caretRangeFromPoint(l.left + 6, l.top + l.height / 2)
    return !!r?.startContainer.parentElement.closest('[data-block]')
  })
  assert.ok(actual)
  await page.getByRole('button', { name: '笔记', exact: true }).click()
  await page.getByRole('button', { name: /低潮处的 quiet/ }).click()
  await page
    .waitForFunction(
      () => [...(CSS.highlights.get('folio-focus') || [])].some((r) => r.toString() === 'quiet'),
      null,
      { timeout: 5000 },
    )
    .catch(async (err) => {
      console.log(
        'note jump',
        await page.evaluate(async () => ({
          records: (await window.folio.call('entries', null)).map((e) => [
            e.kind,
            e.anchor.quote,
            e.anchor.a,
            e.anchor.b,
          ]),
          focus: [...(CSS.highlights.get('folio-focus') || [])].map((r) => r.toString()),
          status: document.querySelector('.toast')?.textContent,
        })),
      )
      throw err
    })
  await page.getByRole('button', { name: '目录', exact: true }).last().click()
  await page.getByRole('button', { name: 'Line Guide', exact: true }).click()
  console.log(
    'PASS keyboard guide, drag selection and menu geometry, note navigation and highlight after reflow.',
  )
}
