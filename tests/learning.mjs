import assert from 'node:assert/strict'
import { selectText } from './interactions.mjs'
export async function learning(page) {
  await page.getByRole('button', { name: 'At the Tide Line', exact: true }).click()
  const quote = 'The tide had drawn a quiet line across the sand.'
  await selectText(page, quote)
  await page.getByLabel('选区类型').selectOption('句子')
  await page.getByRole('toolbar').getByRole('button', { name: '句库', exact: true }).click()
  await page.getByRole('button', { name: '保存记录' }).click()
  await page.getByRole('button', { name: '笔记', exact: true }).click()
  const highlight = page
    .locator('.entryItem')
    .filter({ has: page.getByRole('button', { name: '关联笔记' }) })
    .first()
  await highlight.getByRole('button', { name: '关联笔记' }).click()
  await page.getByLabel('记录内容').fill('**Quiet** shows how the water moved.')
  await page.getByRole('button', { name: '保存记录' }).click()
  const join = await page.evaluate(async () => {
    const es = await window.folio.call('entries', null),
      n = es.find((e) => e.body.includes('shows how'))
    return n?.parent && es.some((e) => e.id === n.parent && e.kind === 'highlights')
  })
  assert.ok(join)
  await highlight.getByRole('button', { name: '删除' }).click()
  await page.waitForFunction(() => !CSS.highlights.get('folio-e7bf57')?.size)
  await page.getByRole('button', { name: '撤销上次修改' }).click()
  await page.waitForFunction(() =>
    [...(CSS.highlights.get('folio-e7bf57') || [])].some((r) => r.toString() === 'quiet'),
  )
  const es = await page.evaluate(() => window.folio.call('entries', null))
  assert.ok(es.find((e) => e.body.includes('shows how'))?.parent)
  const grammar = es.find((e) => e.kind === 'grammar_entries')
  assert.equal(grammar.anchor.quote, quote)
  assert.equal(grammar.detail['原句'].trim(), quote)
  await page.getByRole('button', { name: '目录', exact: true }).last().click()
  console.log(
    'PASS sentence selection and grammar entry, associated Markdown note, highlight deletion and undo with note parent restored.',
  )
}
