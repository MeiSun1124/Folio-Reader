import { _electron as electron } from 'playwright'
import { mkdtemp, mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { language } from './assistant.mjs'
import { extensions } from './extensions.mjs'
import { crossGuide } from './guide.mjs'
import { formats } from './formats.mjs'
import { layouts } from './layouts.mjs'
import { learning } from './learning.mjs'
import { interactions } from './interactions.mjs'
const data = await mkdtemp(path.join(os.tmpdir(), 'folio-ui-'))
const launch = () =>
  electron.launch({
    ...(process.env.FOLIO_EXECUTABLE
      ? { executablePath: process.env.FOLIO_EXECUTABLE, args: [] }
      : { args: ['.'] }),
    env: { ...process.env, FOLIO_DATA_DIR: data },
  })
let app = await launch()
const attach = async () => {
  const page = await app.firstWindow()
  await app.evaluate(({ session }) =>
    session.defaultSession.enableNetworkEmulation({ offline: true }),
  )
  page.on('pageerror', (e) => console.error('page error', e.message))
  return page
}
let page = await attach()
try {
  await page.getByText('Folio', { exact: true }).first().waitFor()
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined')
  if (process.env.FOLIO_LIVE_WEB === '1') {
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByRole('button', { name: 'AI 与隐私', exact: true }).click()
    await page.getByLabel('ChatGPT 项目或对话链接').fill('https://chatgpt.com')
    await page.getByRole('button', { name: '保存网页地址' }).click()
    await page.getByRole('button', { name: '关闭', exact: true }).click()
  }
  await page.getByRole('button', { name: /将样章加入书库/ }).click()
  await page
    .getByRole('button', { name: /Notes on the Tide.*Folio Studio EPUB/ })
    .waitFor({ timeout: 25000 })
    .catch(async (e) => {
      console.log(await page.locator('body').innerText())
      throw e
    })
  await page.getByRole('button', { name: /Notes on the Tide.*Folio Studio EPUB/ }).click()
  await page
    .getByText(/The tide had drawn a quiet line across the sand/)
    .first()
    .waitFor()
  await page.getByRole('button', { name: 'The Measuring Post', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('.jumpNumber')?.value === '2')
  await page.waitForTimeout(200)
  await mkdir('qa-output', { recursive: true })
  await page.screenshot({ path: 'qa-output/reader.png' })
  await app.close()
  app = await launch()
  page = await attach()
  await page.getByRole('button', { name: /Notes on the Tide.*Folio Studio EPUB/ }).click()
  await page.waitForFunction(() => document.querySelector('.jumpNumber')?.value === '2')
  await interactions(page, app)
  const p = await page.evaluate(async () => ({
    books: await window.folio.call('list', null),
    prefs: await window.folio.call('prefs', null),
  }))
  assert.equal(p.books.length, 1)
  assert.ok(p.books[0].hash.length === 64)
  await learning(page)
  await language(page, app)
  await crossGuide(page)
  await formats(page, app)
  const restoredCount = await extensions(page, app)
  await app.close()
  app = await launch()
  page = await attach()
  await page.getByText('Folio', { exact: true }).waitFor()
  assert.equal((await page.evaluate(() => window.folio.call('list', null))).length, restoredCount)
  assert.ok(
    (await page.evaluate(() => window.folio.call('entries', null))).some((e) => e.kind === 'notes'),
  )
  await page.getByRole('button', { name: /Notes on the Tide.*Folio Studio EPUB/ }).click()
  await page.getByRole('button', { name: 'At the Tide Line', exact: true }).click()
  await page.waitForFunction(() =>
    [...(CSS.highlights.get('folio-e7bf57') || [])].some((r) => r.toString() === 'quiet'),
  )
  await page.getByRole('button', { name: '笔记', exact: true }).click()
  await page.getByRole('button', { name: /低潮处的 quiet/ }).click()
  await page.waitForFunction(() =>
    [...(CSS.highlights.get('folio-focus') || [])].some((r) => r.toString() === 'quiet'),
  )
  await page.getByRole('button', { name: '返回书库' }).click()
  await layouts(page)
  console.log(
    'PASS restored library reopened from committed generation pointer, with exact highlights and note jumps.',
  )
  console.log('PASS actual EPUB import, titles, chapter navigation and restart; sandbox active.')
} finally {
  await app.close()
}
