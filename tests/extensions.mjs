import assert from 'node:assert/strict'
import { mkdtemp, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
export async function extensions(page, app) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'folio-transfers-')),
    pack = path.join(dir, 'Reader.folio')
  const before = await page.evaluate(async () => ({
    books: await window.folio.call('list', null),
    entries: await window.folio.call('entries', null),
  }))
  await page.getByRole('button', { name: '生词本', exact: true }).click()
  const bank = page.locator('.bankGroup').filter({ hasText: 'quiet' }).first()
  await bank.waitFor()
  await bank.getByLabel('熟悉程度').selectOption('认识')
  await bank.getByRole('button', { name: '返回原文' }).click()
  await page.waitForFunction(() =>
    [...(CSS.highlights.get('folio-focus') || [])].some((r) => r.toString() === 'quiet'),
  )
  await page.getByRole('button', { name: '影视配对', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('作品名').fill('Tide Study Film')
  await dialog.getByLabel('对应章节').fill('At the Tide Line')
  await dialog.getByRole('button', { name: '保存配对' }).click()
  await dialog.getByRole('button', { name: /Tide Study Film/ }).waitFor()
  await dialog.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '朗读设置' }).click()
  const voices = await page.evaluate(() => window.folio.call('voices', null))
  assert.ok(voices.length > 0)
  const speech = page.locator('.speechBar')
  await speech.getByRole('button', { name: '朗读', exact: true }).click()
  await page.waitForFunction(() => CSS.highlights.get('folio-speaking')?.size > 0)
  await speech.getByRole('button', { name: '暂停', exact: true }).click()
  await speech.getByRole('button', { name: '继续', exact: true }).click()
  await speech.getByRole('button', { name: '停止', exact: true }).click()
  await page.waitForFunction(() => !CSS.highlights.has('folio-speaking'))
  console.log(
    'PASS system speech starts from the page, highlights text and responds to pause, continue and stop.',
  )
  await page.getByRole('button', { name: '关闭朗读' }).click()
  await page.getByRole('button', { name: '阅读设置', exact: true }).click()
  await page.getByLabel('考试模拟').click()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  assert.ok(await page.getByRole('button', { name: 'AI 侧栏' }).isDisabled())
  await page.getByRole('button', { name: '返回书库' }).click()
  await page.getByRole('button', { name: '阅读统计', exact: true }).click()
  await page.getByText('近七日阅读速度').waitFor()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '导出与备份', exact: true }).click()
  for (const [name, ext] of [
    ['Markdown', 'md'],
    ['CSV', 'csv'],
    ['JSON', 'json'],
    ['Anki TSV', 'tsv'],
  ]) {
    const out = path.join(dir, 'record.' + ext)
    await app.evaluate(({ dialog }, p) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: p })
    }, out)
    await page.getByRole('button', { name: '导出 ' + name, exact: true }).click()
    await page.getByText('已导出 ' + name, { exact: true }).waitFor()
    const text = await readFile(out, 'utf8')
    assert.match(text, /quiet/)
    assert.match(text, /Notes on the Tide/)
  }
  await app.evaluate(({ dialog }, p) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: p })
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [p] })
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false })
  }, pack)
  await page.getByRole('button', { name: '创建本地备份' }).click()
  await page.getByText('已保存备份', { exact: true }).waitFor({ timeout: 20000 })
  const archiveStat = await stat(pack)
  assert.ok(archiveStat.size > 4096)
  assert.equal(archiveStat.mode & 0o777, 0o600)
  const recorded = await page.evaluate(() => window.folio.call('entries', null))
  await page.evaluate(async () => {
    const x = (await window.folio.call('entries', null)).find((e) => e.kind === 'notes')
    await window.folio.call('removeEntry', { kind: 'notes', id: x.id })
  })
  await page.getByRole('button', { name: '从备份恢复' }).click()
  await page.getByText(/已恢复 \d+ 本书及关联记录/).waitFor()
  const after = await page.evaluate(async () => ({
    books: await window.folio.call('list', null),
    entries: await window.folio.call('entries', null),
  }))
  assert.equal(after.books.length, before.books.length)
  assert.deepEqual(
    after.entries.map((e) => [e.id, e.anchor, e.parent, e.body]),
    recorded.map((e) => [e.id, e.anchor, e.parent, e.body]),
  )
  console.log(
    'PASS bank review and return to source, media records, system voices, exam restrictions, four real exports and transactional backup replacement.',
  )
  return after.books.length
}
