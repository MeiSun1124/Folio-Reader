import assert from 'node:assert/strict'
import { mkdtemp, cp, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fullscreen } from './fullscreen.mjs'
import { _electron as electron } from 'playwright'
import { navigationFixture } from './navigation-fixtures.mjs'
import { chooseFiles } from './formats.mjs'
import { selectText } from './interactions.mjs'

const profile = await mkdtemp(path.join(tmpdir(), 'folio-011-ux-'))
const privateCopy = process.env.FOLIO_QA_V1_COPY
const evidence = path.resolve(process.env.FOLIO_QA_EVIDENCE || 'qa-output/v0.1.1')
await mkdir(evidence, { recursive: true })
if (privateCopy)
  await cp(privateCopy, path.join(profile, 'library'), { recursive: true, errorOnExist: true })
const launch = () =>
  electron.launch({
    ...(process.env.FOLIO_EXECUTABLE
      ? { executablePath: process.env.FOLIO_EXECUTABLE, args: [] }
      : { args: ['.'] }),
    env: { ...process.env, FOLIO_DATA_DIR: profile },
  })
let app = await launch(),
  page
async function attach() {
  page = await app.firstWindow()
  await app.evaluate(({ session }) =>
    session.defaultSession.enableNetworkEmulation({ offline: true }),
  )
  await page.locator('.libTop').waitFor()
  page.setDefaultTimeout(8500)
}
const button = (name) => page.getByRole('button', { name, exact: true })
const call = (op, input = null) =>
  page.evaluate(([op, input]) => window.folio.call(op, input), [op, input])
const card = (id) => page.locator('.bookCard[data-book-id="' + id + '"]')
const waitMark = (color, word) =>
  page.waitForFunction(
    ([c, w]) => Array.from(CSS.highlights.get(c) || []).some((r) => r.toString() === w),
    ['folio-' + color, word],
    { timeout: 7500 },
  )
const menu = () => page.getByRole('toolbar', { name: '选区操作' })
const area = () => page.locator('.readingScroll')
const close = () =>
  page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()
const marks = async (id) =>
  (await call('entries')).filter((e) => e.book_id === id && e.kind === 'highlights' && !e.issue)
async function geometry(collapsed = false) {
  await page.waitForFunction((c) => {
    const nav = document.querySelector('.navigation'),
      main = document.querySelector('.libraryMain'),
      r = nav.getBoundingClientRect(),
      m = main.getBoundingClientRect()
    return c
      ? m.left === 0 && m.width === innerWidth
      : r.top === 0 && r.bottom === innerHeight && m.left === r.right
  }, collapsed)
  const info = await page.evaluate(() => {
    const nav = document.querySelector('.navigation'),
      settings = document.querySelector('.settingsLink').getBoundingClientRect(),
      menu = document.querySelector('.navScroll'),
      sc = document.querySelector('.libScroll')
    return {
      size: [innerWidth, innerHeight],
      settingsBottom: settings.bottom,
      settingsTop: settings.top,
      menuBottom: menu.getBoundingClientRect().bottom,
      navScroll: getComputedStyle(menu).overflowY,
      mainScroll: getComputedStyle(sc).overflowY,
      rootScroll: document.documentElement.scrollHeight - innerHeight,
      top: nav.getBoundingClientRect().top,
    }
  })
  assert.equal(info.rootScroll, 0)
  if (!collapsed) {
    assert.ok(info.settingsBottom <= info.size[1] && info.menuBottom <= info.settingsTop + 1)
    assert.equal(info.navScroll, 'auto')
    assert.equal(info.mainScroll, 'auto')
  }
  return info.size
}
async function theme(value) {
  await button('设置').click()
  await page.getByLabel('主题', { exact: true }).selectOption(value)
  await close()
  await page.waitForFunction((t) => document.documentElement.dataset.theme === t, value)
}
async function native(action, arg) {
  if (action === 'full') return fullscreen(app, page, arg)
  return app.evaluate(
    async ({ BrowserWindow }, [action, arg]) => {
      const w = BrowserWindow.getAllWindows().find((w) => w.isVisible())
      if (action === 'size') w.setSize(...arg)
      else if (action === 'max') w.maximize()
      else if (action === 'normal') w.unmaximize()
      return { max: w.isMaximized(), full: w.isFullScreen(), bounds: w.getBounds() }
    },
    [action, arg],
  )
}
async function sidebar() {
  for (const mode of ['日间', '夜间']) {
    await theme(mode)
    for (const state of ['普通', '最小', '最大化', '全屏']) {
      if (state === '普通') await native('size', [1100, 720])
      if (state === '最小') await native('size', [760, 520])
      if (state === '最大化') assert.ok((await native('max')).max)
      if (state === '全屏') assert.ok((await native('full', true)).full)
      await geometry()
      for (const dest of ['阅读统计', '生词本', '全部书籍']) {
        await page
          .locator('.navGroup button')
          .filter({ has: page.getByText(dest, { exact: true }) })
          .click()
        await page.getByRole('heading', { name: dest, exact: true }).first().waitFor()
        await geometry()
      }
      await button('设置').click()
      await geometry()
      await close()
      await button('切换导航栏').click()
      await geometry(true)
      await button('切换导航栏').click()
      await geometry()
      const observed = await geometry()
      if (state === '全屏' || state === '最大化') assert.ok(observed[0] > 760 && observed[1] > 520)
      if (state === '全屏') {
        await page.screenshot({ path: path.join(evidence, 'sidebar-full-' + mode + '.png') })
        await native('full', false)
      }
      if (state === '最大化') {
        await native('normal')
        await page.waitForTimeout(500)
      }
      console.log(
        'PASS sidebar',
        mode,
        state,
        observed,
        'settings, stats, vocabulary, library, collapse',
      )
    }
  }
  for (let i = 0; i <= 8; i++) {
    await native('size', [780 + i * 42, 540 + i * 24])
    await geometry()
  }
  await theme('纸张')
  await native('size', [1240, 820])
}
async function clickMark(color, word) {
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await waitMark(color, word)
  const p = await page.evaluate(
    ([c, w]) => {
      const range = Array.from(CSS.highlights.get('folio-' + c) || []).find(
        (r) => r.toString() === w,
      )
      const b = range.getClientRects()[0]
      return { x: b.x + Math.min(6, b.width / 2), y: b.y + b.height / 2 }
    },
    [color, word],
  )
  await page.mouse.click(p.x, p.y)
  await menu()
    .getByText('修改高亮颜色')
    .waitFor()
    .catch(async (e) => {
      console.log(
        'Highlight click',
        p,
        await page.evaluate(
          (p) => ({
            hit: document.elementFromPoint(p.x, p.y)?.outerHTML.slice(0, 160),
            selection: getSelection()?.toString(),
            menu: document.querySelector('[role=toolbar]')?.textContent,
            scroll: document.querySelector('.readingScroll').scrollTop,
          }),
          p,
        ),
      )
      throw e
    })
}
async function assertRanges(id) {
  const entries = await marks(id)
  const all = await page.evaluate(() =>
    Array.from(CSS.highlights.entries())
      .filter(([k]) => /^folio-[a-f\d]{6}$/.test(k))
      .flatMap(([k, v]) => Array.from(v, (r) => [k, r.toString()])),
  )
  assert.equal(all.length, entries.length)
  for (const e of entries)
    assert.ok(all.some(([k, q]) => k === 'folio-' + e.color.slice(1) && q === e.anchor.quote))
}
async function highlights(book) {
  await card(book.id).locator('.bookOpen').click()
  await button('Field day').first().click()
  await selectText(page, 'barge into')
  await menu().getByRole('button', { name: '生词与慢词' }).click()
  await waitMark('e7bf57', 'barge into')
  const original = (await marks(book.id))[0]
  await clickMark('e7bf57', 'barge into')
  await menu().getByRole('button', { name: '添加笔记' }).click()
  await page.getByLabel('记录内容').fill('Keep this note at the first occurrence.')
  await button('保存记录').click()
  await clickMark('e7bf57', 'barge into')
  await menu().getByRole('button', { name: '易误解的搭配' }).click()
  await waitMark('78a9d0', 'barge into')
  await selectText(page, 'barge into')
  await menu().getByRole('button', { name: '易误解的搭配' }).click()
  assert.deepEqual(
    (await marks(book.id)).map((x) => [x.id, x.color]),
    [[original.id, '#78a9d0']],
  )
  assert.ok((await call('entries')).some((e) => e.kind === 'notes' && e.parent === original.id))
  await selectText(page, 'barge into', 1)
  await menu().getByRole('button', { name: '值得仿写' }).click()
  await waitMark('d396aa', 'barge into')
  const equalWords = await marks(book.id)
  assert.equal(equalWords.length, 2)
  assert.equal(new Set(equalWords.map((h) => h.anchor.start)).size, 2)
  await button('笔记').click()
  await button('撤销上次修改').click()
  await page.waitForFunction(() => !CSS.highlights.has('folio-d396aa'))
  await button('目录').last().click()
  await selectText(page, 'into the')
  await menu().getByRole('button', { name: '句法与结构' }).click()
  await waitMark('80ae89', 'into the')
  assert.deepEqual((await marks(book.id)).map((e) => e.anchor.quote).sort(), ['barge ', 'into the'])
  await assertRanges(book.id)
  await button('笔记').click()
  await button('撤销上次修改').click()
  await waitMark('78a9d0', 'barge into')
  await assertRanges(book.id)
  await clickMark('78a9d0', 'barge into')
  await menu().getByRole('button', { name: '取消高亮' }).click()
  await page.waitForFunction(() => !CSS.highlights.get('folio-78a9d0')?.size)
  await button('撤销上次修改').click()
  await waitMark('78a9d0', 'barge into')
  assert.ok((await call('entries')).some((e) => e.kind === 'notes' && e.parent === original.id))
  await button('阅读设置').click()
  await page.getByLabel('字号', { exact: true }).fill('25')
  await page.getByLabel('主题', { exact: true }).selectOption('夜间')
  await close()
  await waitMark('78a9d0', 'barge into')
  await button('Line Guide').click()
  await page.locator('.guideLine').first().waitFor()
  await page.screenshot({ path: path.join(evidence, 'highlight-night.png') })
  await button('Line Guide').click()
  await button('目录').last().click()
  await page.locator('.readerSide').getByRole('button', { name: 'Margin notes' }).click()
  await page.waitForFunction(() => {
    const root = document.querySelector('.readingScroll').getBoundingClientRect(),
      b = [...document.querySelectorAll('[data-block]')].find((n) =>
        n.textContent.includes('Footnote begins'),
      )
    return b && Math.abs(b.getBoundingClientRect().top - root.top) < 50
  })
  const slider = page.getByRole('slider', { name: '阅读进度' })
  await page.waitForFunction(() => {
    const value = Number(document.querySelector('[aria-label="阅读进度"]').value)
    return value > 20 && value < 950
  })
  const middle = Number(await slider.inputValue())
  assert.ok(middle > 20 && middle < 950)
  await native('size', [1040, 690])
  await button('阅读设置').click()
  await page.getByLabel('字号', { exact: true }).fill('30')
  await close()
  await page.waitForTimeout(250)
  assert.ok(
    Math.abs(Number(await slider.inputValue()) - middle) <= 18,
    'text progress stays within 1.8 percentage points through resize and reflow',
  )
  await page.getByLabel('完整原始目录').check()
  assert.equal(await page.locator('.readerSide .tocItem:visible').count(), 3)
  await page.getByLabel('完整原始目录').uncheck()
  await button('Field day').nth(1).click()
  await page.waitForFunction(() => document.querySelector('.jumpNumber').value === '3')
  await slider.fill('1000')
  await page.waitForTimeout(300)
  assert.equal((await call('list')).find((b) => b.id === book.id).status, '正在阅读')
  await button('返回书库').click()
  console.log(
    'PASS real EPUB mouse repaint/idempotence, partial overlap, note links, delete/undo, dark reflow, native nested fragment and identical titles',
  )
}
async function dictionaryAndPDF(pdf) {
  await card(pdf.id).locator('.bookOpen').click()
  await page.locator('.textLayer[data-rendered=yes] [data-block]').first().waitFor()
  await selectText(page, 'evidence')
  await menu().getByRole('button', { name: '生词与慢词' }).click()
  await waitMark('e7bf57', 'evidence')
  const id = (await marks(pdf.id))[0].id
  await selectText(page, 'evidence')
  await menu().getByRole('button', { name: '易误解的搭配' }).click()
  await waitMark('78a9d0', 'evidence')
  assert.equal((await marks(pdf.id))[0].id, id)
  await selectText(page, 'dence')
  await menu().getByRole('button', { name: '句法与结构' }).click()
  await waitMark('80ae89', 'dence')
  await waitMark('78a9d0', 'evi')
  await selectText(page, 'evidence')
  await menu().getByRole('button', { name: '查词', exact: true }).click()
  const cardEl = page.locator('.dictResult')
  await cardEl.getByRole('heading', { name: 'evidence', exact: true }).waitFor()
  const handle = page.locator('.resizeHandle').last(),
    rect = await handle.boundingBox()
  const width = await page.locator('.readerSide.right').evaluate((n) => n.offsetWidth)
  await page.mouse.move(rect.x + 2, rect.y + 60)
  await page.mouse.down()
  await page.mouse.move(rect.x - 45, rect.y + 60, { steps: 6 })
  await page.mouse.up()
  assert.ok((await page.locator('.readerSide.right').evaluate((n) => n.offsetWidth)) > width)
  const before = await call('prefs')
  await page.getByLabel('词典字号').selectOption('18')
  assert.equal((await call('prefs')).size, before.size)
  for (const term of [
    'progress',
    'run',
    'barge into',
    'take over',
    'show off',
    'be about to',
    'taking over',
    'xqzjvzzq',
  ]) {
    await page.getByLabel('查询文本').fill(term)
    await button('本地查询').click()
    await cardEl.getByRole('heading', { name: term, exact: true }).waitFor()
    if (term === 'xqzjvzzq') assert.match(await cardEl.innerText(), /未找到/)
    else {
      assert.ok((await cardEl.locator('.senseGroup li:visible').count()) > 0)
      assert.match(await cardEl.innerText(), /来源 ·/)
      assert.match(await cardEl.innerText(), /未配置 AI/)
      if (term === 'run') assert.ok((await cardEl.locator('.senseGroup details').count()) > 0)
      if (term === 'barge into') {
        const visible = await cardEl.innerText()
        assert.match(visible, /闯进|闯入/)
        assert.doesNotMatch(visible, /大型平底船|jiànzàitǐng/)
        await page.screenshot({ path: path.join(evidence, 'dictionary-phrase.png') })
        await cardEl.locator('summary').filter({ hasText: '查看完整原始词条' }).click()
        assert.ok((await cardEl.locator('pre:visible').count()) > 0)
      }
    }
  }
  await button('返回书库').click()
  console.log(
    'PASS real text-layer PDF recolor and split; 8 local lookups, grouped senses, raw source, separate font and draggable sidebar',
  )
}
async function metadata(book, docx, epub) {
  for (const row of [book, docx, epub]) {
    const edit = async () => {
      await card(row.id).getByRole('button', { name: /管理 / }).click()
      return page.getByRole('dialog')
    }
    const countries =
      row.id === book.id ? ['哲学与心理', '文学小说', '科普与自然', '学术文献'] : ['历史与文化']
    for (const c of countries) {
      const dialog = await edit()
      await dialog.getByLabel('内容分类').selectOption(c)
      await dialog.getByLabel('作者', { exact: true }).fill('Test author ' + row.format)
      await dialog.getByRole('button', { name: '保存', exact: true }).click()
      await card(row.id)
        .getByText('Test author ' + row.format, { exact: true })
        .waitFor()
      assert.equal((await call('list')).find((b) => b.id === row.id).category, c)
    }
  }
  await card(book.id).getByRole('button', { name: /管理 / }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('自定义分类', { exact: true }).click()
  await dialog.getByLabel('分类名称', { exact: true }).fill('Test shelf')
  await button('创建分类').click()
  await dialog.getByLabel('管理分类').selectOption('Test shelf')
  await dialog.getByLabel('分类名称', { exact: true }).fill('Renamed shelf')
  await button('重命名分类').click()
  await dialog.getByLabel('新书单名称').fill('List A')
  await button('加入书单').click()
  await dialog.getByLabel('新书单名称').fill('List B')
  await dialog.getByLabel('标签（逗号分隔）').fill('one,two')
  await dialog.getByLabel('阅读状态').selectOption('已读完')
  await dialog.getByLabel('书名', { exact: true }).fill('Revised coastal observations')
  await dialog.getByLabel('封面图片').setInputFiles(path.resolve('tests/fixtures/tides.png'))
  await dialog.locator('.coverPreview').waitFor()
  await dialog.getByLabel('加入收藏').check()
  await button('保存').click()
  await card(book.id).getByRole('heading', { name: 'Revised coastal observations' }).waitFor()
  await card(book.id).getByRole('button', { name: /管理 / }).click()
  await dialog.getByText('自定义分类', { exact: true }).click()
  await dialog.getByLabel('管理分类').selectOption('Renamed shelf')
  await dialog.getByLabel('删除后书籍转入').selectOption('哲学与心理')
  await button('删除分类并转移书籍').click()
  await button('保存').click()
  const result = (await call('list')).find((b) => b.id === book.id)
  assert.deepEqual(result.collections, ['List A', 'List B'])
  assert.deepEqual(
    [result.hash, result.format, result.category, result.status, result.favorite, result.tags],
    [book.hash, 'PDF', '哲学与心理', '已读完', 1, 'one,two'],
  )
  assert.match(result.cover, /^data:image\/png/)
  await card(book.id).locator('.bookOpen').click()
  assert.match(await page.locator('.readerTop strong').innerText(), /Revised/)
  assert.match(await page.locator('.readerFoot').innerText(), /Test author PDF/)
  await button('返回书库').click()
  console.log(
    'PASS PDF four categories, EPUB/PDF/DOCX author; title, cover, two lists, tags, favorite, explicit state, custom category create/rename/delete and reader header',
  )
}

try {
  await attach()
  if (privateCopy) {
    const { privateMigration } = await import('./private/legacy.mjs')
    await privateMigration({
      privateCopy,
      profile,
      page,
      call,
      marks,
      card,
      waitMark,
      clickMark,
      menu,
      button,
    })
  } else {
    if (!process.env.FOLIO_QA_READER_ONLY) await sidebar()
    const fixtures = await Promise.all(
      ['3', '2', 'spine', 'invalid'].map((t) => navigationFixture(profile, t)),
    )
    await chooseFiles(app, page, [
      ...fixtures,
      path.resolve('tests/fixtures/Columns.pdf'),
      path.resolve('tests/fixtures/Harbour.docx'),
    ])
    await page
      .locator('.bookCard')
      .filter({ hasText: 'DOCX' })
      .first()
      .waitFor({ timeout: 40000 })
      .catch(async (e) => {
        console.error(await page.locator('.jobs').innerText())
        throw e
      })
    console.log('Imported fixture formats', (await call('list')).map((b) => b.format).join(', '))
    const books = await call('list'),
      find = (title) => books.find((b) => b.title === title),
      epub = find('Folio navigation 3'),
      pdf = find('Coastal Observations'),
      docx = books.find((b) => b.format === 'DOCX')
    for (const [v, source] of [
      ['3', 'nav'],
      ['2', 'NCX'],
      ['invalid', 'NCX'],
      ['spine', 'spine'],
    ]) {
      const d = await call('detail', find('Folio navigation ' + v).id)
      assert.equal(d.navigation.source, source)
      assert.equal(d.toc.length, 4)
      if (v === '3') {
        assert.deepEqual(
          d.navigation.nodes.map((n) => n.title),
          ['Field day', 'Field day'],
        )
        assert.equal(d.navigation.nodes[0].children[0].offset, 9)
      }
      if (source === 'NCX')
        assert.deepEqual(
          d.navigation.nodes.map((n) => n.section),
          [1, 2],
        )
    }
    console.log(
      'PASS real EPUB 2 / 3 priority, invalid nav fallback to NCX, no-TOC headings, nested inline target offsets',
    )
    await highlights(epub)
    await dictionaryAndPDF(pdf)
    await metadata(pdf, docx, epub)
    await app.close()
    app = await launch()
    await attach()
    const reopened = (await call('list')).find((b) => b.id === pdf.id)
    assert.equal(reopened.status, '已读完')
    assert.equal(reopened.author, 'Test author PDF')
    assert.deepEqual(reopened.collections, ['List A', 'List B'])
    await card(pdf.id).locator('.bookOpen').click()
    await waitMark('78a9d0', 'evi')
    await waitMark('80ae89', 'dence')
    await button('返回书库').click()
    await card(epub.id).locator('.bookOpen').click()
    await button('Field day').first().click()
    await waitMark('78a9d0', 'barge into')
    console.log(
      'PASS restart persisted PDF/EPUB marks, reader state and edited multi-list metadata',
    )
  }
} finally {
  await app.close()
}
