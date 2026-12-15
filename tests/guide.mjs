import assert from 'node:assert/strict'
export async function crossGuide(page) {
  await page.getByRole('button', { name: 'At the Tide Line', exact: true }).click()
  await page.getByRole('button', { name: 'Line Guide', exact: true }).click()
  await page.locator('.guideLine').first().waitFor()
  const block = page.locator('[data-section="0"] [data-block]').first()
  await block.click({ position: { x: 15, y: 18 } })
  let crossed = false
  for (let i = 0; i < 36; i++) {
    await page.keyboard.press('ArrowDown')
    await page.waitForTimeout(35)
    if ((await page.locator('.guideLine').first().getAttribute('data-section-index')) === '1') {
      crossed = true
      break
    }
  }
  assert.ok(crossed, 'guide reached the following chapter')
  await page.getByRole('button', { name: '书内搜索', exact: true }).click()
  const search = page.getByPlaceholder('在本书中搜索')
  await search.fill('shore')
  await page.waitForTimeout(450)
  const marker = () =>
    page
      .locator('.guideLine')
      .first()
      .evaluate((e) => [e.dataset.sectionIndex, e.dataset.sourceBlock, e.dataset.sourceOffset])
  const before = await marker()
  await search.press('ArrowDown')
  assert.deepEqual(await marker(), before)
  const lastChapter = page
    .locator('.readerSide .tocItem')
    .filter({ hasText: /A Change of Weather.*shore/ })
  await lastChapter.click()
  await page.waitForFunction(() => {
    const b = [...document.querySelectorAll('[data-section="2"] [data-block]')].find((e) =>
      e.innerText.includes('shore'),
    )
    if (!b) return false
    const r = b.getBoundingClientRect(),
      view = document.querySelector('.readingScroll').getBoundingClientRect()
    return r.top < view.bottom && r.bottom > view.top
  })
  await page.getByRole('button', { name: 'Line Guide', exact: true }).click()
  await page.getByRole('button', { name: '目录', exact: true }).last().click()
  console.log(
    'PASS guide crossed a chapter on real wrapped lines; focused search retained arrow keys.',
  )
}
