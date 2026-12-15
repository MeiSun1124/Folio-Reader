import { test, expect, vi, afterEach } from 'vitest'
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import OpenAI from 'openai'
import { defaults } from '../src/model'
import { aiEndpoint, profileFor, selectionKind, languageDefaults } from '../src/services/language'
import { calls, prefSchema } from '../src/contracts'
import { cloudBatch, segmentText, Translations } from '../desktop/translation'
import { credentialFile, ServiceAccess } from '../desktop/service-access'
import { LocalTranslation } from '../desktop/local-translation'
import { wiktionary } from '../desktop/wiktionary'
import { Library } from '../desktop/db'
import { ChatCompletionsProvider } from '../desktop/ai-provider'
const storage = vi.hoisted(() => ({ root: '', consents: 0 }))
vi.mock('electron', () => ({
  app: { getPath: () => storage.root },
  dialog: {
    showMessageBox: async () => {
      storage.consents++
      return { response: 1 }
    },
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (v: string) => Buffer.from(v).reverse(),
    decryptString: (v: Buffer) => Buffer.from(v).reverse().toString(),
  },
}))
afterEach(() => {
  vi.unstubAllGlobals()
})
test('selection types allow short sentences, extended phrases, multiple sentences and paragraph boundaries', () => {
  expect(['Go!', 'He left', '“Why?”', 'She had been waiting'].map(selectionKind)).toEqual(
    Array(4).fill('句子'),
  )
  expect(['be proud to', 'be involved in', 'from time to time'].map(selectionKind)).toEqual(
    Array(3).fill('短语'),
  )
  expect(selectionKind('This is it. Go!')).toBe('多句')
  expect(selectionKind('First.\n\nSecond.')).toBe('段落')
  const text = 'Long-form '.repeat(900) + 'tail.'
  const parts = segmentText('Wait.\n\n' + text)
  expect(parts[0]).toEqual(['Wait.'])
  expect(parts[1].join(' ').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''))
  expect(parts[1].every((x) => x.length <= 1800)).toBe(true)
})
test('Wiktionary keeps original empty source fields but only displays meaningful, attributed senses', () => {
  const result = wiktionary(
    'sample',
    {
      en: [
        {
          partOfSpeech: 'Noun',
          definitions: [
            { definition: '' },
            { definition: '<span></span>&nbsp;' },
            { definition: 'A <b>small</b> sample.' },
          ],
        },
        {
          partOfSpeech: 'Verb',
          definitions: [
            { definition: 'To sample.', parsedExamples: [{ example: 'We sample it.' }] },
          ],
        },
      ],
    },
    {
      text: '<h2 id="English">English</h2><h3>Pronunciation</h3><span class="IPA">/a/</span><h3>Noun</h3><span class="headword-line">sample (plural samples)</span><ol><li>(countable) A small sample.</li></ol><h4>Translations</h4><table class="translations" data-gloss="a specimen"><tr><td><span lang="cmn" class="Hans">样本</span></td></tr></table><h2>French</h2><span class="IPA">/wrong/</span>',
      revid: 123,
    },
  )
  expect(result.senses).toHaveLength(3)
  expect(result.phonetic).toBe('/a/')
  expect(result.chinese).toBe('样本')
  expect(result.forms).toContain('名词 · sample (plural samples)')
  expect(result.raw[0].text).toContain('"definition": ""')
  expect(result.example).toBe('We sample it.')
  expect(result.senses[0].grammar).toBe('countable')
})
test('credentials bind to a canonical provider and endpoint; old preferences and OpenAI key name are preserved', async () => {
  const legacy = { ...defaults } as Partial<typeof defaults>
  delete legacy.language
  expect(prefSchema.parse(legacy).language).toEqual(languageDefaults)
  const profile = profileFor(defaults)
  expect(() =>
    aiEndpoint('moonshotCN', { ...profile, base: 'https://api.moonshot.ai/v1' }),
  ).toThrow()
  for (const url of [
    'http://example.org',
    'https://u:p@example.org',
    'https://example.org/?key=secret',
  ])
    expect(() => aiEndpoint('custom', { ...profile, base: url })).toThrow()
  expect(credentialFile('openai', profile.base)).toBe('openai.bin')
  storage.root = await mkdtemp(path.join(os.tmpdir(), 'folio-key-'))
  const lib = new Library(path.join(storage.root, 'library')),
    vault = new ServiceAccess(lib, {} as any)
  try {
    const p = lib.prefs()
    p.language = {
      ...p.language,
      ai: 'custom',
      profiles: { custom: { ...profile, base: 'https://first.example/v1' } },
    }
    lib.savePrefs(p)
    const marker = 'synthetic-endpoint-credential'
    await vault.save('custom', 'https://first.example/v1', marker)
    expect(await vault.key('custom', 'https://first.example/v1')).toBe(marker)
    expect(await vault.has('custom', 'https://second.example/v1')).toBe(false)
    expect(await vault.has('deepseek', 'https://first.example/v1')).toBe(false)
    await expect(vault.save('custom', 'https://second.example/v1', marker)).rejects.toThrow('地址')
    const files = await readdir(path.join(storage.root, 'credentials'))
    expect(
      (await readFile(path.join(storage.root, 'credentials', files[0]))).includes(marker),
    ).toBe(false)
    expect(JSON.stringify(lib.prefs())).not.toContain(marker)
    expect(
      calls.serviceKey.safeParse({ service: 'made-up', base: 'https://a', key: 'x' }).success,
    ).toBe(false)
  } finally {
    lib.db.close()
  }
})
test('official Google v2, DeepL and Libre request/response shapes and per-service authentication', async () => {
  for (const engine of ['google', 'deepl', 'libre'] as const) {
    const key = 'synthetic-' + engine,
      recorded: any[] = []
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      recorded.push([url, init])
      return Response.json(
        engine === 'google'
          ? { data: { translations: [{ translatedText: '甲 &amp; 乙' }] } }
          : engine === 'deepl'
            ? { translations: [{ text: '甲', billed_characters: 9 }] }
            : { translatedText: ['甲'] },
      )
    })
    const got = await cloudBatch(
      engine,
      defaults,
      'https://example.org',
      key,
      ['A test.'],
      new AbortController().signal,
    )
    expect(got.parts[0]).toBe(engine === 'google' ? '甲 & 乙' : '甲')
    const [url, init] = recorded[0],
      body = JSON.parse(init.body)
    expect(url).not.toContain(key)
    expect(init.redirect).toBe('error')
    if (engine === 'google') {
      expect(init.headers['X-Goog-Api-Key']).toBe(key)
      expect(body).toMatchObject({ target: 'zh-CN', format: 'text' })
    }
    if (engine === 'deepl') {
      expect(got.billed).toBe(9)
      expect(init.headers.Authorization).toBe('DeepL-Auth-Key ' + key)
      expect(body.target_lang).toBe('ZH-HANS')
    }
    if (engine === 'libre') expect(body).toMatchObject({ api_key: key, q: ['A test.'] })
  }
})
test('auth errors, rate limits, network failure and incomplete replies stay errors', async () => {
  for (const [code, reason] of [
    [401, '认证'],
    [429, '限流'],
    [456, '额度'],
    [500, '不可用'],
  ] as const) {
    vi.stubGlobal('fetch', async () => new Response('sensitive-provider-body', { status: code }))
    await expect(
      cloudBatch(
        'google',
        defaults,
        'https://example.org',
        'dummy',
        ['x'],
        new AbortController().signal,
      ),
    ).rejects.toThrow(reason)
  }
  vi.stubGlobal('fetch', async () => {
    throw Error('network')
  })
  await expect(
    cloudBatch('libre', defaults, 'http://localhost', '', ['x'], new AbortController().signal),
  ).rejects.toThrow('连接')
  vi.stubGlobal('fetch', async () => Response.json({ translations: [] }))
  await expect(
    cloudBatch(
      'deepl',
      defaults,
      'https://example.org',
      'dummy',
      ['x'],
      new AbortController().signal,
    ),
  ).rejects.toThrow('不完整')
})
test.each(['openai', 'moonshotCN', 'moonshotGlobal', 'deepseek', 'ollama', 'custom'] as const)(
  'AI protocol %s sends only applicable parameters and reports usage',
  async (kind) => {
    const bodies: any[] = []
    const client = new OpenAI({
      apiKey: 'synthetic-fixture',
      maxRetries: 0,
      fetch: async (_, init) => {
        bodies.push(JSON.parse(String(init?.body)))
        return Response.json({
          model: 'available',
          choices: [{ message: { content: '译文' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 4, completion_tokens: 2 },
        })
      },
    })
    const profile = {
      ...profileFor(defaults, kind),
      stream: false,
      thinking: kind === 'openai' ? ('low' as const) : ('enabled' as const),
    }
    const out = []
    for await (const event of new ChatCompletionsProvider(client, kind, profile).stream(
      {
        model: 'available',
        instructions: 'Test',
        input: [{ role: 'user', content: 'original test' }],
      },
      new AbortController().signal,
    ))
      out.push(event)
    expect(out.at(-1)).toMatchObject({ input: 4, output: 2, incomplete: false })
    const b = bodies[0]
    expect('reasoning_effort' in b).toBe(kind === 'openai')
    expect('thinking' in b).toBe(['moonshotCN', 'moonshotGlobal', 'deepseek'].includes(kind))
    expect(b.temperature).toBeUndefined()
    expect(b.stream).toBe(false)
  },
)
test('model installation failure can be retried without accepting an incomplete directory', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'folio-model-'))
  const model = new LocalTranslation(path.join(dir, 'missing'), path.join(dir, 'installed'))
  expect((await model.status()).installed).toBe(false)
  await expect(model.install()).rejects.toThrow('安装失败')
  expect((await model.status()).installed).toBe(false)
  expect(await readdir(path.join(dir, 'installed'))).toEqual([])
  await expect(model.install()).rejects.toThrow('安装失败')
})
test('translations isolate engine, endpoint, model and source while local survives the cloud limit', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'folio-cache-')),
    lib = new Library(dir)
  const vault = new ServiceAccess(lib, {} as any)
  const a = {
    access: vault,
    describe: (e: Error) => e.message,
    provider: async () => ({
      async *stream() {
        yield { type: 'text', text: '甲' }
        yield { type: 'finish', model: 'fake', input: 2, output: 1, incomplete: false }
      },
    }),
  }
  const local = {
    version: 'v1',
    source: 'local fixture',
    run: async (s: string[]) => s.map((x) => '本 ' + x),
  }
  const service = new Translations(lib, a as any, local as any)
  const run = (engine: 'local' | 'ai', text = 'A sentence.') =>
    service.run(crypto.randomUUID(), text, engine, false)
  try {
    let p = lib.prefs()
    p.language = {
      ...p.language,
      ai: 'custom',
      profiles: { custom: { ...profileFor(p), model: 'M1', base: 'https://one.example' } },
    }
    lib.savePrefs(p)
    expect((await run('local')).cached).toBe(false)
    expect((await run('local')).cached).toBe(true)
    expect((await run('ai')).cached).toBe(false)
    expect((await run('ai')).cached).toBe(true)
    p.language.profiles.custom!.base = 'https://two.example'
    lib.savePrefs(p)
    expect((await run('ai')).cached).toBe(false)
    p.language.profiles.custom!.model = 'M2'
    lib.savePrefs(p)
    expect((await run('ai')).cached).toBe(false)
    p.limit = 3
    lib.savePrefs(p)
    await expect(run('ai', 'New text')).rejects.toThrow('上限')
    expect((await run('local', 'New text')).text).toBe('本 New text')
    expect(vault.usage()).toMatchObject({ count: 3, input: 6, output: 3 })
  } finally {
    lib.db.close()
  }
})
test('chat streaming handles a usage-only final chunk and keeps reasoning separate from the answer', async () => {
  const chunks = [
    { choices: [{ delta: { reasoning_content: 'private reasoning' }, finish_reason: null }] },
    { choices: [{ delta: { content: '正文' }, finish_reason: null }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
    { choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 } },
  ]
  const client = new OpenAI({
    apiKey: 'synthetic',
    maxRetries: 0,
    fetch: async () =>
      new Response(
        chunks.map((c) => 'data: ' + JSON.stringify({ model: 'test', ...c }) + '\n\n').join('') +
          'data: [DONE]\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
  })
  const events = []
  for await (const e of new ChatCompletionsProvider(
    client,
    'moonshotCN',
    profileFor(defaults, 'moonshotCN'),
  ).stream(
    { model: 'test', instructions: 'Test', input: [{ role: 'user', content: 'sample' }] },
    new AbortController().signal,
  ))
    events.push(e)
  expect(events).toEqual([
    { type: 'text', text: '正文' },
    { type: 'finish', model: 'test', input: 7, output: 3, incomplete: false },
  ])
})

test('the application sends only endpoint-scoped headers on catalog, inference and AI translation', async () => {
  const { Assistant } = await import('../desktop/ai')
  const dir = await mkdtemp(path.join(os.tmpdir(), 'folio-provider-'))
  const lib = new Library(dir)
  const ai = new Assistant(lib, {} as any)
  const requests: { url: URL; headers: Headers; redirect?: RequestRedirect }[] = []
  const logs = (['debug', 'info', 'log', 'warn', 'error'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  )
  for (const [name, value] of Object.entries({
    OPENAI_ORG_ID: 'fixture-org',
    OPENAI_PROJECT_ID: 'fixture-project',
    OPENAI_API_KEY: 'fixture-env-key',
    OPENAI_ADMIN_KEY: 'fixture-admin',
    OPENAI_WEBHOOK_SECRET: 'fixture-webhook',
    OPENAI_BASE_URL: 'https://unused.invalid',
    OPENAI_CUSTOM_HEADERS: 'X-Account: fixture-extra\nAuthorization: Bearer fixture-override',
    OPENAI_LOG: 'debug',
  }))
    vi.stubEnv(name, value)
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input)
    requests.push({ url, headers: new Headers(init.headers), redirect: init.redirect })
    if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: 'fixture' }] })
    if (url.pathname.endsWith('/responses'))
      return Response.json({
        object: 'response',
        model: 'fixture',
        status: 'completed',
        output: [
          { type: 'message', content: [{ type: 'output_text', text: '测试', annotations: [] }] },
        ],
      })
    return Response.json({
      model: 'fixture',
      choices: [{ message: { content: '测试' }, finish_reason: 'stop' }],
    })
  })
  const vault = vi
    .spyOn(ai.access, 'key')
    .mockImplementation(async (kind) => (kind === 'ollama' ? '' : 'fixture-' + kind))
  try {
    for (const kind of [
      'moonshotCN',
      'moonshotGlobal',
      'deepseek',
      'ollama',
      'custom',
      'openai',
    ] as const) {
      const p = lib.prefs()
      const profile = { ...profileFor(p, kind), model: 'fixture', stream: false }
      if (kind === 'custom') profile.base = 'https://api.openai.com/v1'
      p.language = {
        ...p.language,
        ai: kind,
        profiles: { ...p.language.profiles, [kind]: profile },
      }
      lib.savePrefs(p)
      const start = requests.length
      expect(await ai.models()).toEqual(['fixture'])
      {
        const provider = await ai.provider(p)
        const events = []
        for await (const event of provider.stream(
          {
            model: 'fixture',
            instructions: 'Test',
            input: [{ role: 'user', content: 'Synthetic request text' }],
          },
          new AbortController().signal,
        ))
          events.push(event)
        expect(events[0]).toEqual({ type: 'text', text: '测试' })
        const translator = new Translations(lib, ai, {} as LocalTranslation)
        expect((await translator.run(crypto.randomUUID(), 'A fixture.', 'ai', true)).text).toBe(
          '测试',
        )
      }
      expect(requests.length - start).toBe(3)
      expect(vault).toHaveBeenCalledWith(kind, profile.base)
      for (const { url, headers, redirect } of requests.slice(start)) {
        expect(url.href.startsWith(profile.base + '/')).toBe(true)
        expect(redirect).toBe('error')
        expect(headers.get('openai-organization')).toBe(kind === 'openai' ? 'fixture-org' : null)
        expect(headers.get('openai-project')).toBe(kind === 'openai' ? 'fixture-project' : null)
        const allowed = [
          'accept',
          'content-type',
          'authorization',
          ...(kind === 'openai' ? ['openai-organization', 'openai-project'] : []),
        ]
        expect([...headers.keys()].every((name) => allowed.includes(name))).toBe(true)
        expect(headers.has('x-account')).toBe(false)
        expect(headers.get('authorization')).toBe(
          kind === 'ollama' ? null : 'Bearer fixture-' + kind,
        )
      }
    }
    const blocked = vi.fn(async (_url, init: RequestInit) => {
      expect(init.redirect).toBe('error')
      throw new TypeError('fixture redirect refused')
    })
    vi.stubGlobal('fetch', blocked)
    await expect(ai.models()).rejects.toThrow()
    expect(blocked).toHaveBeenCalledOnce()
    for (const sink of logs) expect(sink).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllEnvs()
    for (const sink of logs) sink.mockRestore()
    lib.db.close()
  }
})

test('cloud JSON budget counts streamed bytes at the limit and cancels an oversized reply', async () => {
  const { jsonRequest } = await import('../desktop/translation')
  const max = 1024 * 1024
  const bounded = '"' + 'a'.repeat(max - 2) + '"'
  vi.stubGlobal('fetch', async () => new Response(bounded))
  expect((await jsonRequest('https://fixture.invalid', {})).length).toBe(max - 2)
  const cancel = vi.fn()
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(max))
            controller.enqueue(new Uint8Array(1))
          },
          cancel,
        }),
        { headers: { 'Content-Length': '20' } },
      ),
  )
  await expect(jsonRequest('https://fixture.invalid', {})).rejects.toThrow('过大')
  expect(cancel).toHaveBeenCalledOnce()
  vi.stubGlobal('fetch', async () => new Response('合成的应答正文'))
  await expect(jsonRequest('https://fixture.invalid', {})).rejects.toThrow(
    /^服务返回了无效 JSON，请重试$/,
  )
})
