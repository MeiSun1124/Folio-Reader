import { fullscreen } from './fullscreen.mjs'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, mkdir, cp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright'
import { chooseFiles } from './formats.mjs'
import { navigationFixture } from './navigation-fixtures.mjs'

const profile = await mkdtemp(path.join(tmpdir(), 'folio-012-ui-'))
const privateCopy = process.env.FOLIO_QA_CONTINUITY_COPY
const legacy = privateCopy ? (await import('./private/legacy.mjs')).legacy : undefined
const evidence = privateCopy
  ? profile
  : path.resolve(process.env.FOLIO_012_EVIDENCE || 'qa-output/v0.1.2')
await mkdir(evidence, { recursive: true })
if (privateCopy) await cp(privateCopy, path.join(profile, 'library'), { recursive: true })
let app, page
async function launch() {
  app = await electron.launch({
    ...(process.env.FOLIO_EXECUTABLE
      ? { executablePath: process.env.FOLIO_EXECUTABLE, args: [] }
      : { args: ['.'] }),
    env: { ...process.env, FOLIO_DATA_DIR: profile },
  })
  page = await app.firstWindow()
  page.setDefaultTimeout(9000)
  await app.evaluate(({ session }) =>
    session.defaultSession.enableNetworkEmulation({ offline: true }),
  )
  await page.locator('.libTop').waitFor()
  page.on('pageerror', (e) => console.error('Renderer error:', e.message))
}
const button = (name) => page.getByRole('button', { name, exact: true })
const card = (id) => page.locator('.bookCard[data-book-id="' + id + '"]')
const close = () => page.getByRole('dialog').getByRole('button', { name: '关闭' }).click()
const open = async (id) => {
  await card(id).locator('.bookOpen').click()
  await page.locator('.readingScroll').waitFor()
}
const back = () => button('返回书库').click()
const catalog = (name) =>
  page.locator('#categoryItems button').filter({ has: page.getByText(name, { exact: true }) })
async function edit(id, category) {
  await card(id).locator('.iconButton').click()
  await page.getByLabel('内容分类').selectOption(category)
  await button('保存').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
}
async function settings(fn) {
  await button('阅读设置').click()
  await fn()
  await close()
}
async function nativeSize(width, height) {
  await app.evaluate(
    ({ BrowserWindow }, [w, h]) =>
      BrowserWindow.getAllWindows()
        .find((v) => v.isVisible())
        .setSize(w, h),
    [width, height],
  )
  await page.waitForFunction((w) => innerWidth === w, width)
}
async function group(expanded) {
  if ((await button('书籍分类').getAttribute('aria-expanded')) !== String(expanded))
    await button('书籍分类').click()
}
async function selectCategory(name, ids) {
  await catalog(name).click()
  await page.getByRole('heading', { name, exact: true, level: 1 }).waitFor()
  assert.equal(await catalog(name).getAttribute('aria-current'), 'page')
  assert.deepEqual(
    (await page.locator('.bookCard').evaluateAll((es) => es.map((e) => e.dataset.bookId))).sort(),
    [...ids].sort(),
  )
  assert.equal(await catalog(name).locator('small').innerText(), String(ids.length))
}
async function categoryChecks(epub, second) {
  await group(true)
  await edit(epub, '文学小说')
  await edit(second, '哲学与心理')
  await selectCategory('文学小说', [epub])
  await selectCategory('哲学与心理', [second])
  await edit(second, '科普与自然')
  await page.getByText('这个分类还没有书籍').waitFor()
  await selectCategory('科普与自然', [second])
  await button('列表视图').click()
  await page.locator('.shelf.rows').waitFor()
  await page.getByLabel('排序').selectOption('书名')
  await page.getByLabel('书库搜索').fill('impossible-test-title')
  await page.getByText('没有符合条件的书籍').waitFor()
  await page.getByLabel('书库搜索').fill('')
  await card(second).waitFor()
  await button('网格视图').click()
  await catalog('科普与自然').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '新建分类' }).click()
  await page.getByLabel('分类名称').fill('田野阅读')
  await button('创建分类').click()
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await edit(second, '田野阅读')
  await selectCategory('田野阅读', [second])
  await catalog('田野阅读').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '重命名或删除分类' }).click()
  await page.getByLabel('分类名称').fill('研究笔记')
  await button('重命名分类').click()
  await selectCategory('研究笔记', [second])
  assert.equal(await catalog('田野阅读').count(), 0)
  await catalog('研究笔记').click({ button: 'right' })
  await page.getByRole('menuitem', { name: '重命名或删除分类' }).click()
  await page.getByLabel('删除后书籍转入').selectOption('哲学与心理')
  await button('删除分类并转移书籍').click()
  await selectCategory('哲学与心理', [second])
  assert.equal(await catalog('研究笔记').count(), 0)
  await button('分类选项').click()
  await page.getByRole('menuitemcheckbox', { name: '隐藏空分类' }).click()
  assert.equal(await catalog('艺术与摄影').count(), 0)
  await button('分类选项').click()
  await page.getByRole('menuitemcheckbox', { name: '隐藏空分类' }).click()
  await selectCategory('艺术与摄影', [])
  await selectCategory('文学小说', [epub])
  for (const theme of ['日间', '夜间']) {
    await button('设置').click()
    await page.getByLabel('主题', { exact: true }).selectOption(theme)
    await close()
    for (const mode of ['normal', 'minimum', 'fullscreen']) {
      if (mode === 'fullscreen') await fullscreen(app, page, true)
      else await nativeSize(...(mode === 'minimum' ? [760, 520] : [1100, 710]))
      await catalog('文学小说').scrollIntoViewIfNeeded()
      assert.ok(
        await page.evaluate(() => {
          const nav = document.querySelector('.navScroll'),
            footer = document.querySelector('.settingsLink').getBoundingClientRect()
          return (
            nav.getBoundingClientRect().bottom <= footer.top + 1 &&
            footer.bottom <= innerHeight + 1 &&
            getComputedStyle(nav).overflowY === 'auto' &&
            document.documentElement.scrollHeight === innerHeight
          )
        }),
      )
      if ((theme === '日间' && mode === 'normal') || (theme === '夜间' && mode === 'minimum'))
        await page.screenshot({
          path: path.join(
            evidence,
            theme === '日间' ? 'categories-day.png' : 'categories-night-minimum.png',
          ),
        })
      if (mode === 'fullscreen') await fullscreen(app, page, false)
    }
  }
  await button('设置').click()
  await page.getByLabel('主题', { exact: true }).selectOption('纸张')
  await close()
  await group(false)
  await app.close()
  await launch()
  // The library shell is mounted before its saved SQLite preferences finish loading.
  await page.waitForFunction(
    () =>
      document
        .querySelector('button[aria-controls="categoryItems"]')
        ?.getAttribute('aria-expanded') === 'false',
  )
  await group(true)
  await selectCategory('文学小说', [epub])
  await page
    .locator('.navGroup button')
    .filter({ has: page.getByText('全部书籍', { exact: true }) })
    .click()
  console.log(
    'PASS categories: two books, live counts, move, context menu create/rename/delete/transfer, empty filter, search, sort, list/grid, themes × three window modes, relaunch collapse.',
  )
}

// All text checks compare a real character rectangle to the visible line and scroll viewport.
async function source(section, phrase) {
  const slot = page.locator('[data-section="' + section + '"]')
  const el = slot.locator('[data-block]').filter({ hasText: phrase }).first()
  await el.waitFor({ state: 'attached' })
  return el.evaluate(
    (b, [section, phrase]) => ({
      section,
      block: b.dataset.block,
      offset: b.textContent.indexOf(phrase),
    }),
    [section, phrase],
  )
}
function probe(pos) {
  const root = document.querySelector('.readingScroll')
  const block = root?.querySelector(
    '[data-section="' + pos.section + '"] [data-block="' + CSS.escape(pos.block) + '"]',
  )
  if (!block) return null
  const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  let at = pos.offset,
    node
  while ((node = walk.nextNode())) {
    if (at >= node.length) {
      at -= node.length
      continue
    }
    const r = document.createRange()
    r.setStart(node, at)
    r.setEnd(node, at + 1)
    const ch = r.getBoundingClientRect(),
      view = root.getBoundingClientRect(),
      x = ch.left + ch.width * 0.35,
      y = ch.top + ch.height / 2
    const guide = document.querySelector('.guideLine'),
      g = guide?.getBoundingClientRect()
    return {
      x,
      y,
      hit:
        !!g &&
        guide.dataset.sectionIndex === String(pos.section) &&
        x >= view.left &&
        x < view.left + root.clientWidth &&
        y >= view.top &&
        y < view.bottom &&
        x >= g.left - 1 &&
        x < g.right + 1 &&
        y >= g.top &&
        y <= g.bottom,
    }
  }
  return null
}
async function aligned(pos) {
  // Poll from the test process so the same character geometry routine is used for clicks and assertions.
  for (let i = 0; i < 90; i++) {
    if ((await page.evaluate(probe, pos))?.hit) return
    await page.waitForTimeout(65)
  }
  throw Error(
    'Visible guide missed ' +
      JSON.stringify(pos) +
      ' ' +
      JSON.stringify(await page.evaluate(probe, pos)) +
      ' guide=' +
      JSON.stringify(
        await page
          .locator('.guideLine')
          .first()
          .evaluate((e) => ({ ...e.dataset }))
          .catch(() => null),
      ),
  )
}
async function clickSource(pos) {
  const el = page.locator('[data-section="' + pos.section + '"] [data-block="' + pos.block + '"]')
  await el.scrollIntoViewIfNeeded()
  const pt = await page.evaluate(probe, pos)
  assert.ok(pt)
  await page.mouse.click(pt.x, pt.y)
  await aligned(pos)
}
async function band(mode) {
  await page.waitForFunction((mode) => {
    const line = document.querySelector('.guideLine'),
      root = document.querySelector('.readingScroll')
    if (!line || !root) return false
    const r = line.getBoundingClientRect(),
      v = root.getBoundingClientRect()
    const block = root.querySelector(
      '[data-section="' +
        line.dataset.sectionIndex +
        '"] [data-block="' +
        line.dataset.sourceBlock +
        '"]',
    )
    if (!block) return false
    const bb = block.getBoundingClientRect(),
      panel = root.clientWidth
    let left = bb.left,
      right = bb.right
    if (block.closest('.pdfPage')) {
      const side = block.textContent.trim().split(' ')[0]
      const spans = [...block.closest('.textLayer').querySelectorAll('[data-block]')].filter((b) =>
        b.textContent.startsWith(side),
      )
      left = Math.min(...spans.map((b) => b.getBoundingClientRect().left))
      right = Math.max(...spans.map((b) => b.getBoundingClientRect().right))
    } else if (root.classList.contains('paged')) {
      const frag = [...block.getClientRects()].find(
        (b) => b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top,
      )
      if (!frag) return false
      left = frag.left
      right = frag.right
    }
    left = Math.max(v.left, left)
    right = Math.min(v.left + panel, right)
    const expected =
      mode === 'panel'
        ? panel
        : mode === 'custom'
          ? Math.max(right - left, 0.72 * panel)
          : right - left
    const start =
      mode === 'panel'
        ? v.left
        : Math.max(v.left, Math.min(v.left + panel - expected, (left + right - expected) / 2))
    const masks = [...document.querySelectorAll('.guideLayer .mask')]
    return (
      r.width > 0 &&
      Math.abs(r.width - expected) < 3 &&
      Math.abs(r.left - start) < 3 &&
      masks.length >= 2 &&
      masks.every(
        (m) =>
          Math.abs(m.getBoundingClientRect().left - r.left) < 2 &&
          Math.abs(m.getBoundingClientRect().width - r.width) < 2,
      )
    )
  }, mode)
}
async function configuredGuide() {
  const toggle = button('Line Guide')
  if (!(await toggle.getAttribute('class')).includes('active')) await toggle.click()
  await settings(async () => {
    await page.getByLabel('辅助区域宽度').selectOption('body')
    await page.getByLabel('正文宽度', { exact: true }).fill('540')
    await page.getByLabel('上下文遮罩强度', { exact: true }).fill('0.35')
    await page.getByLabel('行数', { exact: true }).fill('1')
    await page.getByLabel('页面布局').selectOption('滚动')
  })
}
async function readerChecks(epub, pdf) {
  const sec = legacy?.section ?? 1,
    chapter = legacy?.chapter ?? 'Field day'
  await nativeSize(1160, 700)
  await open(epub)
  await configuredGuide()
  await page
    .locator('.readerSide')
    .getByRole('button', { name: chapter, exact: true })
    .first()
    .click()
  const pos = await source(sec, 'barge into')
  await clickSource(pos)
  await page.keyboard.press('ArrowUp')
  const previous = await page
    .locator('.guideLine')
    .first()
    .evaluate((e) => ({
      section: +e.dataset.sectionIndex,
      block: e.dataset.sourceBlock,
      offset: +e.dataset.sourceOffset,
    }))
  assert.notEqual(previous.block + ':' + previous.offset, pos.block + ':' + pos.offset)
  await back()
  await open(epub)
  await aligned(previous)
  await page.keyboard.press('ArrowDown')
  await back()
  await open(epub)
  await aligned(pos)
  await band('body')
  const width = (await page.locator('.guideLine').first().boundingBox()).width
  await page.keyboard.press('ArrowDown')
  await band('body')
  assert.ok(Math.abs((await page.locator('.guideLine').first().boundingBox()).width - width) < 1)
  await clickSource(pos)
  for (const mode of ['panel', 'custom', 'body']) {
    await settings(async () => {
      await page.getByLabel('辅助区域宽度').selectOption(mode)
      if (mode === 'custom') await page.getByLabel('自定义宽度百分比').fill('72')
    })
    await aligned(pos)
    await band(mode)
  }
  await button('AI 侧栏').click()
  await aligned(pos)
  await band('body')
  await page.screenshot({ path: path.join(evidence, 'epub-body-sidebar.png') })
  await page.locator('.readerSide.right').getByRole('button', { name: '词典', exact: true }).click()
  await aligned(pos)
  await band('body')
  await button('AI 侧栏').click()
  await page.locator('.readerTop').getByRole('button', { name: '目录', exact: true }).click()
  await aligned(pos)
  await band('body')
  await page.locator('.readerTop').getByRole('button', { name: '目录', exact: true }).click()
  await fullscreen(app, page, true)
  await aligned(pos)
  await band('body')
  await fullscreen(app, page, false)
  // Scroll without moving the guide; the two saved positions must be independent.
  const distant = sec + 1
  await page
    .locator('[data-section="' + distant + '"]')
    .evaluate((s) => s.scrollIntoView({ block: 'start', behavior: 'instant' }))
  await page.waitForFunction(
    (n) => document.querySelector('.jumpNumber').value === String(n + 1),
    distant,
  )
  await back()
  await open(epub)
  await aligned(pos)
  await button('Line Guide').click()
  await page.locator('.guideLine').waitFor({ state: 'hidden' })
  await back()
  await open(epub)
  assert.equal(await page.locator('.guideLine').count(), 0)
  await button('Line Guide').click()
  await aligned(pos)
  await settings(async () => {
    await page.getByLabel('字号', { exact: true }).fill('29')
    await page.getByLabel('行距', { exact: true }).fill('2.2')
    await page.getByLabel('字体', { exact: true }).fill('Palatino')
    await page.getByLabel('辅助区域宽度').selectOption('custom')
    await page.getByLabel('自定义宽度百分比').fill('72')
  })
  await nativeSize(870, 650)
  await aligned(pos)
  await band('custom')
  await settings(() => page.getByLabel('页面布局').selectOption('双页'))
  await aligned(pos)
  await settings(() => page.getByLabel('页面布局').selectOption('滚动'))
  await aligned(pos)
  // Close the native window immediately after the final pointer gesture.
  await clickSource(pos)
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.isVisible())
      .close(),
  )
  await app.close().catch(() => {})
  await launch()
  await open(epub)
  await aligned(pos)
  await band('custom')
  await settings(async () => {
    assert.equal(await page.getByLabel('辅助区域宽度').inputValue(), 'custom')
    assert.equal(await page.getByLabel('自定义宽度百分比').inputValue(), '72')
    await page.getByLabel('辅助区域宽度').selectOption('body')
  })
  await page.screenshot({ path: path.join(evidence, 'epub-restored.png') })
  await back()
  await open(pdf)
  await settings(async () => {
    await page.getByLabel('页面布局').selectOption('分页')
    await page.getByLabel('固定版式缩放', { exact: true }).fill('0.75')
  })
  const last = await source(0, 'Right column evidence 8.')
  await clickSource(last)
  await band('body')
  await page.keyboard.press('ArrowDown')
  const firstNext = await source(1, 'Left column observation 1.')
  await aligned(firstNext)
  await band('body')
  const right = await source(1, 'Right column evidence 3.')
  await clickSource(right)
  await band('body')
  await page.screenshot({ path: path.join(evidence, 'pdf-right-column.png') })
  await back()
  await open(epub)
  await aligned(pos)
  await back()
  await open(pdf)
  await aligned(right)
  await band('body')
  await settings(() => page.getByLabel('固定版式缩放', { exact: true }).fill('1.05'))
  await aligned(right)
  await band('body')
  await app.close()
  await launch()
  await open(pdf)
  await aligned(right)
  await back()
  await open(epub)
  await aligned(pos)
  const other = legacy?.otherChapter ?? 'Field day'
  const links = page.locator('.readerSide').getByRole('button', { name: other, exact: true })
  await (privateCopy ? links.first() : links.last()).click()
  await page.waitForFunction((sec) => {
    const g = document.querySelector('.guideLine')
    return (
      g &&
      Number(g.dataset.sectionIndex) !== sec &&
      document.querySelector('.jumpNumber').value === String(Number(g.dataset.sectionIndex) + 1)
    )
  }, sec)
  const moved = await page.locator('.guideLine').first().getAttribute('data-section-index')
  await back()
  await open(epub)
  await page.waitForFunction(
    (i) => document.querySelector('.guideLine')?.dataset.sectionIndex === i,
    moved,
  )
  await back()
  console.log(
    'PASS visible character under guide: ' +
      (privateCopy ? 'local fixture' : 'original EPUB') +
      ', barge into, arrows, immediate exit and reopen, native close and relaunch, hide/reopen/show, font/spacing/window/double-page reflow, manual TOC and per-book independence.',
  )
  console.log(
    'PASS panel/body/custom, masks, stable short-line width, sidebars and fullscreen; two-column text-layer PDF across pages, zoom, switching and cold relaunch.',
  )
}
async function extraLayouts() {
  const mixed = path.join(profile, 'Folio sparse pages.pdf')
  const { PDFDocument } = await import('pdf-lib')
  const doc = await PDFDocument.create()
  doc.setTitle('Folio sparse pages')
  doc
    .addPage([400, 500])
    .drawText('A single line on the original page.', { x: 40, y: 400, size: 14 })
  doc.addPage([400, 500])
  await writeFile(mixed, await doc.save())
  await chooseFiles(app, page, [mixed, path.resolve('tests/fixtures/Harbour.docx')])
  await page.waitForFunction(() => document.querySelectorAll('.bookCard').length === 4)
  const shelf = await page.evaluate(() => window.folio.call('list', null))
  const fixed = shelf.find((b) => b.title === 'Folio sparse pages').id
  await open(shelf.find((b) => b.format === 'DOCX').id)
  await configuredGuide()
  const word = await source(0, 'narrow channel')
  await clickSource(word)
  await band('body')
  await back()
  await open(fixed)
  await settings(() => page.getByLabel('页面布局').selectOption('分页'))
  const line = await source(0, 'single line')
  await clickSource(line)
  await page.waitForFunction(() => {
    const r = document.querySelector('.guideLine')?.getBoundingClientRect(),
      p = document.querySelector('.pdfPage')?.getBoundingClientRect()
    return r && p && Math.abs(r.left - p.left) < 2 && Math.abs(r.width - p.width) < 2
  })
  await button('第 2 页').click()
  await page.waitForFunction(
    () =>
      document.querySelector('.jumpNumber')?.value === '2' &&
      !!document.querySelector('.textLayer[data-rendered=yes]') &&
      !document.querySelector('.guideLine'),
  )
  await back()
  await open(fixed)
  await page.locator('.textLayer[data-rendered=yes]').waitFor()
  assert.equal(await page.locator('.jumpNumber').inputValue(), '2')
  assert.equal(await page.locator('.guideLine').count(), 0)
  await back()
  console.log(
    'PASS DOCX text container, page-width fallback on sparse text PDF, explicit navigation to a textless page and reopen.',
  )
}

async function navigationAndFallback(epub) {
  await open(epub)
  await settings(() => page.getByLabel('页面布局').selectOption('滚动'))
  await button('书内搜索').click()
  await page.getByPlaceholder('在本书中搜索').fill('barge into')
  await page.locator('.readerSide .tocItem').first().click()
  const word = await source(1, 'barge into')
  await aligned(word)
  await button('添加书签').click()
  const mark = await page.evaluate(async () =>
    (await window.folio.call('entries', null)).find((e) => e.kind === 'bookmarks'),
  )
  assert.ok(mark?.anchor.start)
  await page.getByLabel('阅读进度', { exact: true }).fill('850')
  await page.waitForFunction(
    () => document.querySelector('.guideLine')?.dataset.sectionIndex === '2',
  )
  await page.locator('.readerSide').getByRole('button', { name: '书签', exact: true }).click()
  await page.locator('.readerSide .tocItem').first().click()
  await aligned({ section: mark.anchor.section, block: mark.anchor.start, offset: mark.anchor.a })
  const target = await source(1, 'barge into')
  await clickSource(target)
  await back()
  await app.close()
  const db = new DatabaseSync(path.join(profile, 'library', 'folio.sqlite'))
  const row = db.prepare('SELECT anchor FROM guide_positions WHERE book_id=?').get(epub)
  const a = JSON.parse(row.anchor)
  db.prepare('UPDATE guide_positions SET anchor=? WHERE book_id=?').run(
    JSON.stringify({ ...a, start: 'old-id', end: 'old-id' }),
    epub,
  )
  db.close()
  await launch()
  await open(epub)
  await aligned(target)
  // Establish a separate ordinary position well below the guide by scrolling alone.
  const near = await source(1, 'At post 18')
  await page
    .locator('[data-section="1"] [data-block="' + near.block + '"]')
    .evaluate((b) => b.scrollIntoView({ block: 'start' }))
  await page.waitForFunction(
    (id) => document.querySelector('.guideLine')?.dataset.sourceBlock === id,
    near.block,
  )
  await back()
  await app.close()
  const altered = new DatabaseSync(path.join(profile, 'library', 'folio.sqlite'))
  // This quote exists in chapter 2 only. Searching across chapters would give a wrong positive.
  const wrong = {
    ...a,
    start: 'retired',
    end: 'retired',
    a: 0,
    b: 15,
    quote: 'The return path',
    before: '',
    after: '',
  }
  altered
    .prepare('UPDATE guide_positions SET anchor=? WHERE book_id=?')
    .run(JSON.stringify(wrong), epub)
  altered.close()
  await launch()
  await open(epub)
  await aligned(near)
  await back()
  console.log(
    'PASS explicit search, bookmark and progress navigation; on-screen quote/context repair after a block ID changed, and nearby text fallback without matching another chapter.',
  )
}
try {
  await launch()
  const fixtures = [path.resolve('tests/fixtures/Columns.pdf')]
  if (!privateCopy) fixtures.push(await navigationFixture(profile, '3'))
  await chooseFiles(app, page, fixtures)
  await page.waitForFunction(
    (n) => document.querySelectorAll('.bookCard').length === n,
    privateCopy ? 3 : 2,
  )
  if (await button('清除完成提示').count()) await button('清除完成提示').click()
  const books = await page.evaluate(() => window.folio.call('list', null))
  const epub = books.find((b) => b.format === 'EPUB').id,
    pdf = books.find((b) => b.title === 'Coastal Observations').id
  const second = privateCopy ? books.find((b) => b.title === legacy.secondTitle).id : pdf
  await categoryChecks(epub, second)
  await readerChecks(epub, pdf)
  if (!privateCopy) {
    await navigationAndFallback(epub)
    await extraLayouts()
  }
  console.log('Screenshots:', evidence)
} catch (error) {
  console.error(
    'Window at failure',
    await page
      .evaluate(() => {
        const button = document.querySelector('[aria-label="分类选项"]'),
          box = button?.getBoundingClientRect()
        return {
          guide: document.querySelector('.guideLine')?.outerHTML,
          view: document.querySelector('.jumpNumber')?.value,
          box: box?.toJSON(),
          at:
            box &&
            document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.tagName,
          elements:
            box &&
            document
              .elementsFromPoint(box.x + box.width / 2, box.y + box.height / 2)
              .slice(0, 4)
              .map((e) => e.className),
          navWidth: document.querySelector('.navScroll')?.clientWidth,
          status: document.querySelector('.toast')?.textContent,
        }
      })
      .catch(() => null),
  )
  throw error
} finally {
  await app?.close().catch(() => {})
}
