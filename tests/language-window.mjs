import { _electron as electron } from 'playwright'
import { mkdtemp, readFile, writeFile, mkdir, readdir, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { selectText } from './interactions.mjs'
const profile = await mkdtemp(path.join(os.tmpdir(), 'folio-020-')),
  evidence = path.resolve(
    'qa-output',
    process.env.FOLIO_EXECUTABLE ? '021-packaged' : '021-development',
  )
const samples = JSON.parse(await readFile('tests/fixtures/language.json', 'utf8'))
await mkdir(evidence, { recursive: true })
async function launch() {
  const app = await electron.launch({
    ...(process.env.FOLIO_EXECUTABLE
      ? { executablePath: process.env.FOLIO_EXECUTABLE, args: [] }
      : { args: ['.'] }),
    env: { ...process.env, FOLIO_DATA_DIR: profile },
  })
  const page = await app.firstWindow()
  await app.evaluate(async ({ session }) => {
    await session.defaultSession.enableNetworkEmulation({ offline: true })
    globalThis.folioNetworkAttempts = 0
    globalThis.fetch = async () => {
      globalThis.folioNetworkAttempts++
      throw Error('Test network disabled')
    }
  })
  await page.getByText('Folio', { exact: true }).first().waitFor()
  return { app, page }
}
let { app, page } = await launch()
const call = (op, data = null) => page.evaluate(([o, v]) => window.folio.call(o, v), [op, data])
const translate = (text, force = false) =>
  call('translate', { id: crypto.randomUUID(), text, engine: 'local', force })
const report = { words: [], sentences: [] }
try {
  assert.equal((await call('modelStatus')).installed, false)
  assert.equal(await call('keyStatus'), false)
  await assert.rejects(translate('Wait.'), /安装/)
  for (const term of samples.words) {
    const r = await call('lookup', { term, mode: 'local' })
    assert.ok(r.found && r.senses.every((s) => s.gloss.trim()), term)
    assert.doesNotMatch(r.source, /macOS/)
    const pos = [...new Set(r.senses.map((s) => s.pos))]
    if (
      ['showcase', 'progress', 'present', 'conduct', 'record', 'address', 'hold'].includes(term)
    ) {
      assert.ok(pos.includes('名词') && pos.includes('动词'), term)
    }
    if (term === 'showcase')
      assert.ok(
        r.senses.some((s) => s.lang === 'zh' && s.pos === '动词' && /展示|展现/.test(s.gloss)),
      )
    if (term === 'progress')
      assert.ok(r.senses.some((s) => s.pos === '名词' && /uncountable/.test(s.grammar || '')))
    if (term === 'ran' || term === 'written')
      assert.ok(
        !r.senses.some(
          (s) =>
            s.pos === '名词' &&
            /setting in which|a score in baseball|an act of running/i.test(s.gloss),
        ),
      )
    if (['ran', 'written', 'children'].includes(term))
      assert.equal(r.lemma, { ran: 'run', written: 'write', children: 'child' }[term])
    report.words.push({
      term,
      lemma: r.lemma,
      pos,
      senses: r.senses.length,
      zh: r.senses.filter((s) => s.lang === 'zh').length,
    })
  }
  assert.equal((await call('lookup', { term: 'zyzzxqqz', mode: 'local' })).found, false)
  await assert.rejects(call('lookup', { term: 'Leave now. She waited.', mode: 'local' }), /翻译/)
  await page.getByRole('button', { name: /将样章加入书库/ }).click()
  await page.getByRole('button', { name: /Notes on the Tide.*Folio Studio EPUB/ }).click()
  await page.getByRole('button', { name: 'At the Tide Line', exact: true }).click()
  const quote = 'The tide had drawn a quiet line across the sand.'
  await selectText(page, quote)
  const menu = page.getByRole('toolbar')
  assert.equal(await page.getByLabel('选区类型').inputValue(), '句子')
  assert.equal(await menu.locator('button.sel').innerText(), '翻译')
  await menu.getByRole('button', { name: '翻译', exact: true }).click()
  await page.getByRole('button', { name: '安装本地模型并翻译' }).click()
  await page.getByRole('region', { name: '译文' }).waitFor({ timeout: 60000 })
  assert.match(await page.getByRole('region', { name: '译文' }).innerText(), /OPUS-MT/)
  await page.screenshot({ path: path.join(evidence, 'translation.png') })
  await page.getByRole('button', { name: '存为关联笔记' }).click()
  const body = page.getByLabel('记录内容')
  assert.match(await body.inputValue(), /OPUS-MT/)
  await page.getByRole('button', { name: '保存记录' }).click()
  await page.getByRole('button', { name: '询问 ChatGPT', exact: true }).click()
  await page.waitForFunction(() =>
    document.querySelector('[aria-label="提问预览"]')?.value.includes('quiet'),
  )
  for (const s of samples.sentences) {
    const r = await translate(s)
    assert.match(r.text, /\p{Script=Han}/u)
    assert.equal(r.cached, false)
    report.sentences.push({ input: s, output: r.text, ms: r.elapsed })
  }
  const joined = await translate(samples.sentences[0] + '\n\n' + samples.sentences[3])
  assert.equal(joined.text, report.sentences[0].output + '\n\n' + report.sentences[3].output)
  assert.equal((await translate(samples.sentences[0])).cached, true)
  const long = await translate(
    'A gull crossed the sea. '.repeat(28) + '\n\n' + samples.sentences[0],
  )
  assert.equal(long.text.split('\n\n').at(-1), report.sentences[0].output)
  const cancelled = await page.evaluate(async () => {
    const id = crypto.randomUUID()
    const first = window.folio
      .call('translate', {
        id,
        engine: 'local',
        text: 'A long afternoon walk. '.repeat(400),
        force: true,
      })
      .then(
        () => false,
        () => true,
      )
    await window.folio.call('cancelLanguage', id)
    return first
  })
  assert.ok(cancelled)
  await selectText(page, 'quiet')
  assert.equal(await menu.locator('button.sel').innerText(), '查词')
  await menu.getByRole('button', { name: '查词', exact: true }).click()
  await page.getByLabel('查询文本').fill('showcase')
  await page.getByRole('button', { name: '本地查询', exact: true }).click()
  await page.locator('.dictResult').getByRole('heading', { name: 'showcase' }).waitFor()
  assert.match(await page.locator('.dictResult').innerText(), /展示|展现/)
  await page.screenshot({ path: path.join(evidence, 'dictionary.png') })
  assert.equal(await app.evaluate(() => globalThis.folioNetworkAttempts), 0)
  // A deliberately late online response must never replace a subsequent local selection.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1 })
    globalThis.fetch = async (url) => {
      await new Promise((r) => setTimeout(r, 600))
      return Response.json(
        String(url).includes('definition')
          ? {
              en: [
                { partOfSpeech: 'Noun', definitions: [{ definition: 'original race fixture' }] },
              ],
            }
          : { parse: { text: '<h2>English</h2>' } },
      )
    }
  })
  await page.getByLabel('查询文本').fill('firstfixture')
  await page.getByRole('button', { name: '在线词典', exact: true }).click()
  await page.getByLabel('查询文本').fill('mysterious')
  await page.getByRole('button', { name: '本地查询', exact: true }).click()
  await page.locator('.dictResult h2').filter({ hasText: 'mysterious' }).waitFor()
  await page.waitForTimeout(800)
  assert.equal(await page.locator('.dictResult h2').innerText(), 'mysterious')
  if (process.env.FOLIO_TEST_KEYCHAIN === '1') {
    const marker = 'qa-' + crypto.randomUUID(),
      base = 'https://api.moonshot.cn/v1'
    await call('serviceKey', { service: 'moonshotCN', base, key: marker })
    assert.equal(await call('serviceStatus', 'moonshotCN'), true)
    assert.equal(await call('serviceStatus', 'moonshotGlobal'), false)
    const dir = path.join(profile, 'credentials'),
      names = await readdir(dir)
    assert.equal(names.length, 1)
    const file = path.join(dir, names[0]),
      bytes = await readFile(file)
    assert.ok(!bytes.includes(marker))
    assert.equal((await stat(file)).mode & 0o777, 0o600)
    report.safeStorage = await app.evaluate(
      ({ app, safeStorage }, [data, expected]) => ({
        encrypted:
          safeStorage.isEncryptionAvailable() &&
          safeStorage.decryptString(Buffer.from(data, 'base64')) === expected,
        mockKeychain: app.commandLine.hasSwitch('use-mock-keychain'),
      }),
      [bytes.toString('base64'), marker],
    )
    assert.ok(report.safeStorage.encrypted)
    if (process.env.FOLIO_EXECUTABLE) assert.equal(report.safeStorage.mockKeychain, false)
    await call('serviceKey', { service: 'moonshotCN', base, key: '' })
    assert.equal(await call('serviceStatus', 'moonshotCN'), false)
  }
  const preferences = await call('prefs')
  preferences.language.ai = 'moonshotGlobal'
  await call('savePrefs', preferences)
  await app.close()
  ;({ app, page } = await launch())
  assert.equal((await call('prefs')).language.ai, 'moonshotGlobal')
  assert.ok((await call('modelStatus')).installed)
  assert.ok((await translate(samples.sentences[0])).cached)
  assert.ok((await call('entries')).some((n) => n.kind === 'notes' && n.body.includes('OPUS-MT')))
  assert.equal((await call('usage')).count, 0)
  assert.equal(await app.evaluate(() => globalThis.folioNetworkAttempts), 0)
  // Hold the first server reply until a different endpoint has been saved.
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 1 })
    globalThis.fetch = async (url) => {
      const mock = new URL(url)
      if (
        mock.origin !== 'http://localhost:11434' ||
        !['/first/models', '/second/models'].includes(mock.pathname)
      )
        throw Error('Unexpected mock model request')
      if (mock.pathname === '/first/models')
        await new Promise((resolve) => {
          globalThis.finishOldModelList = resolve
        })
      return Response.json({
        data: [{ id: mock.pathname === '/first/models' ? 'old-fixture' : 'new-fixture' }],
      })
    }
  })
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('button', { name: '语言服务', exact: true }).click()
  const kind = page.getByLabel('AI 服务商'),
    base = page.getByLabel('API Base URL')
  const list = page.getByRole('button', { name: '获取模型列表', exact: true })
  await kind.selectOption('custom')
  await base.fill('http://localhost:11434/first')
  await page.waitForFunction(async () =>
    (await window.folio.call('prefs', null)).language.profiles.custom?.base.endsWith('/first'),
  )
  await list.click()
  await app.evaluate(async () => {
    const deadline = Date.now() + 4000
    while (!globalThis.finishOldModelList && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 16))
    if (!globalThis.finishOldModelList) throw Error('First model list did not start')
  })
  await kind.selectOption('ollama')
  await kind.selectOption('custom')
  await base.fill('http://localhost:11434/second')
  await page.waitForFunction(async () =>
    (await window.folio.call('prefs', null)).language.profiles.custom?.base.endsWith('/second'),
  )
  await app.evaluate(() => globalThis.finishOldModelList())
  await page.waitForFunction(
    () =>
      !Array.from(document.querySelectorAll('button')).find((b) => b.textContent === '获取模型列表')
        .disabled,
  )
  assert.equal(await page.locator('#folio-ai-models option').count(), 0)
  await list.click()
  await page.waitForFunction(
    () => document.querySelector('#folio-ai-models option')?.value === 'new-fixture',
  )
  assert.deepEqual(await page.locator('#folio-ai-models option').allTextContents(), ['new-fixture'])
  console.log('PASS delayed mock catalog discarded across provider and endpoint changes.')
  await writeFile(path.join(evidence, 'results.json'), JSON.stringify(report, null, 2))
  console.log(
    'PASS 18 real offline lookups, six neural translations, cold model install, multi-paragraph order, cancellation, race, saved note, editable handoff and restart. Zero paid calls.',
  )
} finally {
  await app.close()
}
