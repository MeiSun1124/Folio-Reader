import assert from 'node:assert/strict'
import { selectText } from './interactions.mjs'
import { access, mkdtemp, writeFile, copyFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
export async function chooseFiles(app, page, files) {
  await app.evaluate(({ dialog }, paths) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: paths })
  }, files)
  await page.getByRole('button', { name: '导入文件', exact: true }).click()
}
export async function formats(page, app) {
  await page.getByRole('button', { name: '返回书库' }).click()
  const list = [
    'Field.fb2',
    'Field.txt',
    'Field.md',
    'Columns.pdf',
    'Harbour.docx',
    'Harbour.doc',
    'Shore.pptx',
    'Scan.pdf',
    'Tide.mobi',
    'Tide.azw3',
  ]
  const paths = []
  for (const file of list) {
    try {
      const f = path.resolve('tests/fixtures', file)
      await access(f)
      paths.push(f)
    } catch {
      console.log('NOT TESTED missing fixture', file)
    }
  }
  await chooseFiles(app, page, paths)
  await page.waitForFunction(
    (n) =>
      document.querySelectorAll('.jobs>div small').length >= n &&
      [...document.querySelectorAll('.jobs>div small')].every(
        (el) =>
          ![
            '复制并校验原件',
            '识别文档结构',
            '等待导入',
            '解析内容与目录',
            '本地转换原始版式',
            '提取旧版 Word 正文',
            '写入本地书库',
          ].includes(el.textContent),
      ),
    paths.length,
    { timeout: 150000 },
  )
  const jobs = await page.locator('.jobs').innerText()
  console.log(jobs)
  const all = await page.evaluate(() => window.folio.call('list', null))
  for (const f of paths) {
    const ext = path.extname(f).slice(1).toUpperCase()
    assert.ok(
      all.some((b) => b.format === (ext === 'MD' ? 'Markdown' : ext)),
      f + ' should import',
    )
  }
  for (const b of all) {
    const text = await page.evaluate(
      async (id) =>
        (await window.folio.call('section', { id, index: 0 })).blocks.map((b) => b.text).join(' '),
      b.id,
    )
    if (b.title === 'Scan') assert.equal(text, '')
    else if (!text.trim() && ['MOBI', 'AZW3'].includes(b.format)) {
      assert.ok(
        (await page.evaluate(
          async (id) => (await window.folio.call('detail', id)).toc.length,
          b.id,
        )) > 1,
      )
    } else assert.ok(text.trim(), b.title)
  }
  for (const b of all.filter((b) => b.title !== 'Coastal Observations')) {
    await page.locator('.bookCard[data-book-id="' + b.id + '"] .bookOpen').click()
    if (b.fixed) {
      await page.locator('.pdfPage canvas').first().waitFor()
      if (b.title === 'Scan') {
        await page
          .getByText(/OCR 尚未支持/)
          .first()
          .waitFor()
        assert.equal(await page.locator('.textLayer [data-block]').count(), 0)
      } else await page.locator('.textLayer [data-block]').first().waitFor()
    } else {
      const match = await page.evaluate(async (id) => {
        const d = await window.folio.call('detail', id)
        let fallback
        for (let i = 0; i < d.toc.length; i++) {
          const s = await window.folio.call('section', { id, index: i })
          for (const b of s.blocks) {
            if (b.text.trim().length > 20) {
              fallback ??= { idx: i, text: b.text.trim().slice(0, 20) }
              if (/tide had drawn/i.test(b.text))
                return { idx: i, text: b.text.trim().slice(0, 20) }
            }
          }
        }
        return fallback
      }, b.id)
      assert.ok(match, b.title)
      await page.locator('.tocItem').nth(match.idx).click()
      await page.locator('.readingScroll').getByText(match.text, { exact: false }).first().waitFor()
    }
    await page.getByRole('button', { name: '返回书库' }).click()
  }
  await page.getByRole('button', { name: /Coastal Observations.*Folio Studio/ }).click()
  await page.locator('.textLayer [data-block]').first().waitFor()
  const spans = await page.locator('.textLayer').first().locator('[data-block]').allTextContents()
  assert.match(spans[0], /Left/)
  assert.match(spans[7], /Left/)
  assert.match(spans[8], /Right/)
  assert.ok((await page.locator('.pdfPage canvas').first().boundingBox()).width > 100)
  await selectText(page, 'evidence')
  await page.getByRole('button', { name: '易误解的搭配', exact: true }).click()
  const anchor = await page.evaluate(
    async () =>
      (await window.folio.call('entries', null)).find((e) => e.anchor.quote === 'evidence').anchor,
  )
  assert.ok(anchor.rects?.length)
  assert.ok(anchor.rects.flat().every((n) => n >= 0 && n <= 1))
  await page.getByRole('button', { name: '阅读设置', exact: true }).click()
  await page.getByLabel('固定版式缩放', { exact: true }).fill('1.2')
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await page.waitForFunction(() =>
    [...(CSS.highlights.get('folio-78a9d0') || [])].some((r) => r.toString() === 'evidence'),
  )
  await page.getByRole('button', { name: '阅读设置', exact: true }).click()
  await page.getByLabel('固定版式缩放', { exact: true }).fill('0.65')
  await page.getByLabel('页面布局').selectOption('分页')
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  const lastLine = page.locator('[data-section="0"] .textLayer [data-block]').last()
  await lastLine.waitFor()
  await page.getByRole('button', { name: 'Line Guide', exact: true }).click()
  await lastLine.click()
  await page.waitForFunction(
    (id) => document.querySelector('.guideLine')?.dataset.sourceBlock === id,
    await lastLine.getAttribute('data-block'),
  )
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(
    () => document.querySelector('.guideLine')?.dataset.sectionIndex === '1',
  )
  await page.keyboard.press('ArrowUp')
  await page
    .waitForFunction(
      () => document.querySelector('.guideLine')?.dataset.sectionIndex === '0',
      null,
      { timeout: 6000 },
    )
    .catch(async (error) => {
      console.log(
        'PDF return position',
        await page.evaluate(() => ({
          page: document.querySelector('.jumpNumber').value,
          guide: { ...document.querySelector('.guideLine')?.dataset },
          first: document.querySelector('.textLayer [data-block]')?.dataset.block,
          scroll: document.querySelector('.readingScroll').scrollTop,
        })),
      )
      throw error
    })
  await page.getByRole('button', { name: 'Line Guide', exact: true }).click()
  await page.getByRole('button', { name: '阅读设置', exact: true }).click()
  await page.getByLabel('页面布局').selectOption('滚动')
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  console.log('PASS keyboard guide crosses fixed PDF pages in both directions.')
  console.log(
    'PASS',
    all.length,
    'actual documents; PDF text layer in column order, local Office conversion.',
  )
  await page.getByRole('button', { name: '返回书库' }).click()
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'folio-invalid-'))
  const bad = path.join(tmp, 'Broken.pdf'),
    unsupported = path.join(tmp, 'Unknown.bin'),
    renamed = path.join(tmp, 'Renamed.txt')
  await writeFile(bad, '%PDF-1.4\ntruncated')
  await writeFile(unsupported, Buffer.from([0, 1, 2, 3]))
  await copyFile(path.resolve('tests/fixtures/Columns.pdf'), renamed)
  await chooseFiles(app, page, [
    bad,
    unsupported,
    path.resolve('tests/fixtures/Locked.pdf'),
    renamed,
  ])
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.jobs small')].some((el) => el.textContent === '已在书库'),
  )
  assert.equal((await page.evaluate(() => window.folio.call('list', null))).length, all.length)
  assert.match(await page.locator('.jobs').innerText(), /PDF 已加密/)
  console.log(
    'PASS invalid and unsupported inputs rejected; duplicate content under another suffix deduplicated.',
  )
}
