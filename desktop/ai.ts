import { clipboard, shell, type BrowserWindow } from 'electron'
import { randomUUID, createHash } from 'node:crypto'
import { ServiceAccess, address, loopback } from './service-access'
import { aiPresets, profileFor } from '../src/services/language'
import type { Prefs } from '../src/model'
import OpenAI from 'openai'
import { ChatCompletionsProvider, OpenAIProvider, type AIProvider } from './ai-provider'
import type { Library } from './db'
import type { Chat } from '../src/model'
import { chatUrl, guard } from '../src/services/prompts'
export class Assistant {
  private active = new Map<string, AbortController>()
  readonly access: ServiceAccess
  constructor(
    private lib: Library,
    private win: BrowserWindow,
  ) {
    this.access = new ServiceAccess(lib, win)
    lib.db.prepare("UPDATE chat_messages SET status='上次运行中断' WHERE status='生成中'").run()
    lib.db.prepare("UPDATE api_usage SET status='中断' WHERE status='请求中'").run()
  }
  async configured() {
    const p = this.lib.prefs(),
      kind = p.language.ai
    try {
      const base = address(p, kind)
      return (
        !!profileFor(p).model &&
        ((await this.access.has(kind, base)) ||
          kind === 'ollama' ||
          (kind === 'custom' && loopback(base)))
      )
    } catch {
      return false
    }
  }
  async setKey(key: string) {
    return this.access.save('openai', 'https://api.openai.com/v1', key)
  }
  private async client(p: Prefs) {
    const kind = p.language.ai,
      base = address(p, kind),
      key = await this.access.key(kind, base)
    const endpoint = new URL(base)
    const official = kind === 'openai' && base === aiPresets.openai.base
    const organization = official && process.env.OPENAI_ORG_ID
    const project = official && process.env.OPENAI_PROJECT_ID
    return new OpenAI({
      // SDK defaults include ambient custom headers. Only our transport handles real credentials.
      apiKey: 'folio-scoped-transport',
      organization: null,
      project: null,
      adminAPIKey: null,
      webhookSecret: null,
      logLevel: 'off',
      baseURL: base,
      timeout: profileFor(p).timeout * 1000,
      maxRetries: 0,
      fetch: (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input))
        const prefix = endpoint.pathname.replace(/\/$/, '') + '/'
        if (
          url.origin !== endpoint.origin ||
          !url.pathname.startsWith(prefix) ||
          url.username ||
          url.password
        )
          throw Error('服务请求与已授权端点不符')
        const headers = new Headers({ Accept: 'application/json' })
        if (init?.body != null) headers.set('Content-Type', 'application/json')
        if (key) headers.set('Authorization', 'Bearer ' + key)
        if (organization) headers.set('OpenAI-Organization', organization)
        if (project) headers.set('OpenAI-Project', project)
        return fetch(url, { ...init, headers, credentials: 'omit', redirect: 'error' })
      },
    })
  }
  async provider(p: Prefs): Promise<AIProvider> {
    const client = await this.client(p),
      profile = profileFor(p)
    if (!profile.model.trim()) throw Error('请先配置模型 ID')
    return p.language.ai === 'openai'
      ? new OpenAIProvider(client, profile)
      : new ChatCompletionsProvider(client, p.language.ai, profile)
  }
  async models(p = this.lib.prefs()) {
    const kind = p.language.ai,
      base = address(p, kind)
    await this.access.consent(
      kind,
      base,
      '获取可用模型',
      '仅请求服务的模型目录，并向此地址提交其专用凭据。',
    )
    try {
      return (await (await this.client(p)).models.list()).data.map((m) => m.id).slice(0, 1000)
    } catch (e) {
      throw Error(this.describe(e))
    }
  }
  async test() {
    const p = this.lib.prefs(),
      models = await this.models(p),
      model = profileFor(p).model
    if (model && !models.includes(model)) throw Error('服务已响应，当前模型 ID 未出现在列表中。')
    return model || models[0] || '服务已连接'
  }
  describe(e: unknown) {
    if (e instanceof OpenAI.APIError) {
      const reason =
        e.status === 401 || e.status === 403
          ? '认证或权限错误'
          : e.status === 429
            ? '服务限流或额度不足'
            : e.status === 404
              ? '接口或模型不可用'
              : e.status === 400
                ? '模型不支持当前参数'
                : '连接或服务异常'
      return reason + '（' + (e.status || '网络') + '）'
    }
    return e instanceof Error && /[\u4e00-\u9fff]/u.test(e.message)
      ? e.message
      : '请求未完成，请检查网络后重试。'
  }
  usage() {
    return this.access.usage()
  }
  messages(book: string): Chat[] {
    return this.lib.db
      .prepare(
        'SELECT m.id,m.role,m.body,m.created,m.status FROM chat_messages m JOIN chat_threads t ON t.id=m.thread_id WHERE t.book_id=? ORDER BY m.created,m.rowid',
      )
      .all(book) as unknown as Chat[]
  }
  async send(book: string, prompt: string, cacheRequested: boolean) {
    if (this.active.has(book)) throw Error('本书正在生成回答')
    const ctrl = new AbortController()
    this.active.set(book, ctrl)
    let apiId = '',
      assistantId = '',
      reply = '',
      usageIn = 0,
      usageOut = 0,
      model = '',
      version = '',
      cacheKey = '',
      status = '完成',
      saved = 0
    const broadcast = (delta: string, done = false) => {
      if (!this.win.isDestroyed()) this.win.webContents.send('folio:chat', { book, delta, done })
    }
    try {
      const p = this.lib.prefs(),
        profile = profileFor(p),
        base = address(p, p.language.ai),
        provider = await this.provider(p)
      model = profile.model
      if (!model.trim()) throw Error('请先填写模型 ID')
      const history = cacheRequested
        ? []
        : this.messages(book)
            .filter((m) => m.status === '完成' || m.status === '已发送')
            .slice(-8)
      const input = [
        ...history.map((m) => ({ role: m.role, content: m.body.slice(-5000) })),
        { role: 'user' as const, content: prompt },
      ]
      const instructions = p.system + '\n\n' + guard
      cacheKey =
        'context:' +
        createHash('sha256')
          .update(
            JSON.stringify({
              schema: 2,
              provider: provider.name,
              base,
              profile,
              model,
              instructions,
              input,
            }),
          )
          .digest('hex')
      const hit = cacheRequested
        ? this.lib.db.prepare('SELECT body FROM dictionary_cache WHERE id=?').get(cacheKey)
        : undefined
      if (!hit)
        await this.access.consent(
          profile.name,
          base,
          cacheRequested ? 'AI 语境解释' : 'AI 对话',
          cacheRequested
            ? '将发送预览中的选区、书名、章节和所选上下文。云端 API 可能计费。'
            : '将发送当前提问、预览中的选区和上下文，以及本书最近八条对话。云端 API 可能计费。',
        )
      ctrl.signal.throwIfAborted()
      const now = Date.now(),
        thread = book
      this.lib.tx(() => {
        this.lib.db
          .prepare('INSERT OR IGNORE INTO chat_threads VALUES(?,?,?)')
          .run(thread, book, now)
        const insert = this.lib.db.prepare('INSERT INTO chat_messages VALUES(?,?,?,?,?,?)')
        assistantId = randomUUID()
        insert.run(randomUUID(), thread, 'user', prompt, '已发送', now)
        insert.run(assistantId, thread, 'assistant', '', '生成中', now + 1)
        if (!hit) apiId = this.access.reserve(p.language.ai + '/' + model, !loopback(base))
      })
      if (hit) {
        const cached = JSON.parse(String(hit.body))
        reply = cached.text
        status = '语境缓存'
        broadcast(reply)
        return
      }
      for await (const event of provider.stream({ model, instructions, input }, ctrl.signal)) {
        if (event.type === 'text') {
          reply += event.text
          broadcast(event.text)
          if (Date.now() - saved > 450) {
            this.lib.db
              .prepare('UPDATE chat_messages SET body=? WHERE id=?')
              .run(reply, assistantId)
            saved = Date.now()
          }
        } else {
          version = event.model
          usageIn = event.input
          usageOut = event.output
          if (event.incomplete) status = '输出未完整'
        }
      }
      if (ctrl.signal.aborted) status = '已停止'
      if (cacheRequested && version && reply && status === '完成') {
        this.lib.db
          .prepare('INSERT OR REPLACE INTO dictionary_cache VALUES(?,?,?)')
          .run(cacheKey, JSON.stringify({ text: reply, modelVersion: version }), Date.now())
      }
    } catch (e) {
      status = ctrl.signal.aborted ? '已停止' : '失败'
      if (!ctrl.signal.aborted)
        throw Error(apiId ? this.describe(e) : e instanceof Error ? e.message : '无法发送请求')
    } finally {
      if (assistantId)
        this.lib.db
          .prepare('UPDATE chat_messages SET body=?,status=? WHERE id=?')
          .run(reply, status, assistantId)
      if (apiId) this.access.finish(apiId, usageIn, usageOut, status)
      this.active.delete(book)
      broadcast('', true)
    }
  }
  stop(book: string) {
    this.active.get(book)?.abort()
  }
  stopAll() {
    for (const c of this.active.values()) c.abort()
  }
  busy() {
    return !!this.active.size
  }
  async handoff(prompt: string) {
    const url = chatUrl(this.lib.prefs().webUrl)
    await clipboard.writeText(prompt)
    await shell.openExternal(url)
  }
}
