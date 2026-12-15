import { app, safeStorage, dialog, type BrowserWindow } from 'electron'
import { randomUUID, createHash } from 'node:crypto'
import { readFile, access, writeFile, rename, mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import type { Library } from './db'
import type { Prefs } from '../src/model'
import { aiEndpoint, profileFor, endpoint, type AIKind } from '../src/services/language'
export type Service = AIKind | 'google' | 'deepl' | 'libre'
export function address(p: Prefs, service: Service) {
  if (service === 'google') return 'https://translation.googleapis.com/language/translate/v2'
  if (service === 'deepl')
    return p.language.deeplTier === 'free'
      ? 'https://api-free.deepl.com/v2'
      : 'https://api.deepl.com/v2'
  if (service === 'libre') return endpoint(p.language.libreUrl)
  return aiEndpoint(service, profileFor(p, service))
}
export const loopback = (url: string) =>
  ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname)
export function credentialFile(service: Service, base: string) {
  if (service === 'openai' && base === 'https://api.openai.com/v1') return 'openai.bin'
  return service + '-' + createHash('sha256').update(base).digest('hex') + '.bin'
}
export class ServiceAccess {
  private accepted = new Set<string>()
  private prompts = new Map<string, Promise<void>>()
  constructor(
    private lib: Library,
    private win: BrowserWindow,
  ) {}
  private file(service: Service, base: string) {
    return path.join(app.getPath('userData'), 'credentials', credentialFile(service, base))
  }
  async has(service: Service, base: string) {
    try {
      await access(this.file(service, base))
      return true
    } catch {
      return false
    }
  }
  async save(service: Service, base: string, key: string) {
    if (address(this.lib.prefs(), service) !== base) throw Error('服务地址已改变，请重新保存密钥')
    const file = this.file(service, base)
    if (!key) {
      await rm(file, { force: true })
      return
    }
    if (!safeStorage.isEncryptionAvailable()) throw Error('macOS 安全存储不可用')
    await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
    const temp = file + '.' + randomUUID()
    try {
      await writeFile(temp, safeStorage.encryptString(key), { mode: 0o600, flag: 'wx' })
      await rename(temp, file)
    } finally {
      await rm(temp, { force: true })
    }
  }
  async key(service: Service, base: string) {
    if (!(await this.has(service, base))) {
      if (service === 'libre' || service === 'ollama' || (service === 'custom' && loopback(base)))
        return ''
      throw Error('尚未配置此服务地址的 API Key')
    }
    if (!safeStorage.isEncryptionAvailable()) throw Error('macOS 安全存储不可用')
    return safeStorage.decryptString(await readFile(this.file(service, base)))
  }
  async consent(service: string, base: string, purpose: string, detail: string) {
    const key = JSON.stringify([service, base, purpose])
    if (this.accepted.has(key)) return
    if (!this.prompts.has(key)) {
      const task = dialog
        .showMessageBox(this.win, {
          type: 'question',
          message: purpose + ' · ' + service,
          detail: base + '\n\n' + detail,
          buttons: ['取消', '允许本次使用期间发送'],
          defaultId: 0,
          cancelId: 0,
        })
        .then((r) => {
          if (r.response !== 1) throw Error('已取消发送')
          this.accepted.add(key)
        })
        .finally(() => this.prompts.delete(key))
      this.prompts.set(key, task)
    }
    return this.prompts.get(key)
  }
  usage() {
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    return this.lib.db
      .prepare(
        `SELECT count(*) count,
      coalesce(sum(CASE WHEN model NOT LIKE 'char/%' THEN input ELSE 0 END),0) input,
      coalesce(sum(CASE WHEN model NOT LIKE 'char/%' THEN output ELSE 0 END),0) output,
      coalesce(sum(CASE WHEN model LIKE 'char/%' THEN input ELSE 0 END),0) characters
      FROM api_usage WHERE created>=? AND model NOT LIKE 'local/%'`,
      )
      .get(start.getTime()) as unknown as {
      count: number
      input: number
      output: number
      characters: number
    }
  }
  reserve(model: string, paid: boolean) {
    if (paid && this.usage().count >= this.lib.prefs().limit)
      throw Error('已达到今天配置的云端请求次数上限')
    const id = randomUUID()
    this.lib.db
      .prepare('INSERT INTO api_usage(id,created,model,status) VALUES(?,?,?,?)')
      .run(id, Date.now(), paid ? model : 'local/' + model, '请求中')
    return id
  }
  finish(id: string, input: number, output: number, status: string) {
    this.lib.db
      .prepare('UPDATE api_usage SET input=?,output=?,status=? WHERE id=?')
      .run(input, output, status, id)
  }
}
