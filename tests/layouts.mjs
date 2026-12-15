import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export async function layouts(page) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'folio-layout-'))
  const file = path.join(dir, 'Layout study.md')
  const sections = Array.from(
    { length: 70 },
    (_, i) =>
      'Observation ' +
      (i + 1) +
      '. Shallow water covered the pebbles beside the marker until the morning tide receded.',
  )
  const text = [
    '# Field notebook',
    '<script>document.title="Folio sample script"</script>',
    '[Printed reference](https://example.invalid/reference)',
    '<img src="https://example.invalid/fixture.png" alt="remote fixture">',
    ...sections,
  ].join('\n\n')
  await writeFile(file, text)
  await page.evaluate(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.id = 'file-drop-test'
    input.hidden = true
    document.body.appendChild(input)
  })
  await page.locator('#file-drop-test').setInputFiles(file)
  await page.locator('#file-drop-test').evaluate((input) => {
    const transfer = new DataTransfer()
    transfer.items.add(input.files[0])
    document
      .querySelector('.application')
      .dispatchEvent(
        new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }),
      )
    input.remove()
  })
  await page.getByRole('button', { name: /Layout study.*Markdown/ }).click({ timeout: 15000 })
  await page.getByText('Printed reference', { exact: true }).waitFor()
  assert.equal(
    await page.locator('.prose script,.prose a[href],.prose img[src^="https:"]').count(),
    0,
  )
  assert.notEqual(await page.title(), 'Folio sample script')
  const appearance = page.getByRole('button', { name: '阅读设置', exact: true })
  const close = page.getByRole('button', { name: '关闭', exact: true })
  await appearance.click()
  await page.getByLabel('页面布局').selectOption('分页')
  await page.getByRole('slider', { name: '行数', exact: true }).fill('2')
  await page.getByRole('slider', { name: '上下文遮罩强度', exact: true }).fill('0.4')
  await close.click()
  const scroll = page.locator('.readingScroll')
  await page.waitForFunction(() => {
    const el = document.querySelector('.readingScroll.paged')
    return el && el.scrollWidth > el.clientWidth * 2
  })
  await page.getByRole('button', { name: '下一页', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.readingScroll').scrollLeft > 100)
  await page.waitForTimeout(200)
  await page.getByRole('button', { name: '添加书签' }).click()
  const bookmark = await page.evaluate(async () =>
    (await window.folio.call('entries', null)).find((e) => e.kind === 'bookmarks'),
  )
  assert.ok(bookmark?.anchor.start && bookmark.anchor.start !== 'b0')
  await page.getByRole('button', { name: 'Line Guide', exact: true }).click()
  await page.locator('.guideLine').nth(1).waitFor()
  assert.equal(await page.locator('.guideLayer .mask').count(), 2)
  const pt = await scroll.evaluate((el) => {
    const panel = el.getBoundingClientRect()
    for (const b of el.querySelectorAll('[data-block]')) {
      for (const n of b.childNodes) {
        if (n.nodeType !== Node.TEXT_NODE) continue
        const r = document.createRange()
        r.selectNodeContents(n)
        for (const rect of r.getClientRects()) {
          if (
            rect.left < panel.left ||
            rect.left > panel.right - 30 ||
            rect.top < panel.top + panel.height * 0.4 ||
            rect.bottom > panel.bottom - 22
          )
            continue
          return { x: rect.left + 10, y: (rect.top + rect.bottom) / 2, block: b.dataset.block }
        }
      }
    }
    throw Error('No visible paragraph for mouse positioning')
  })
  await page.mouse.click(pt.x, pt.y)
  await page.waitForFunction((p) => {
    const line = document.querySelector('.guideLine')
    if (!line || line.dataset.sourceBlock !== p.block) return false
    const r = line.getBoundingClientRect()
    return p.y >= r.top && p.y <= r.bottom
  }, pt)
  const start = await scroll.evaluate((el) => el.scrollLeft)
  for (let i = 0; i < 45; i++) {
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(25)
    if ((await scroll.evaluate((el) => el.scrollLeft)) > start + 100) break
  }
  assert.ok(
    (await scroll.evaluate((el) => el.scrollLeft)) > start + 100,
    'guide follows next horizontal page',
  )
  await appearance.click()
  await page.getByLabel('页面布局').selectOption('双页')
  await close.click()
  await page.waitForFunction(
    () =>
      document.querySelector('.readingScroll.spread') &&
      parseFloat(getComputedStyle(document.querySelector('.spread .prose')).columnWidth) <
        document.querySelector('.readingScroll').clientWidth * 0.55,
  )
  await page.getByRole('button', { name: 'Line Guide', exact: true }).click()
  await appearance.click()
  await page.getByLabel('页面布局').selectOption('滚动')
  await close.click()
  await page.getByRole('button', { name: '返回书库' }).click()
  console.log(
    'PASS real file drag-and-drop; external markup inert; click on a visual line, two-line mask, cross-page keys and two-column reflow.',
  )
}
