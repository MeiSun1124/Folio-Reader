import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import path from 'node:path'
import manifest from '../resources/translation/model.json'
import type { InstallState } from '../src/services/language'

async function matches(root: string) {
  try {
    for (const f of manifest.files) {
      const file = path.join(root, f.name)
      if ((await stat(file)).size !== f.size) return false
      const hash = createHash('sha256')
      for await (const data of createReadStream(file)) hash.update(data)
      if (hash.digest('hex') !== f.sha256) return false
    }
    return true
  } catch {
    return false
  }
}

export class LocalTranslation {
  readonly version = manifest.id
  readonly source = manifest.source
  private installed?: Promise<boolean>
  private installing?: Promise<void>
  private copied = 0
  private root: string
  private readonly size = manifest.files.reduce((n, f) => n + f.size, 0)
  constructor(
    private resources: string,
    private base: string,
  ) {
    this.root = path.join(base, manifest.id)
  }
  async status(): Promise<InstallState> {
    this.installed ??= matches(this.root)
    return {
      installed: await this.installed,
      installing: !!this.installing,
      size: this.size,
      progress: this.copied,
      version: this.version,
    }
  }
  install() {
    this.installing ??= this.copy().finally(() => {
      this.installing = undefined
    })
    return this.installing
  }
  private async copy() {
    this.copied = 0
    await mkdir(this.base, { recursive: true, mode: 0o700 })
    const temp = path.join(this.base, '.stage-' + randomUUID())
    try {
      if (await matches(this.root)) {
        this.installed = Promise.resolve(true)
        return
      }
      for (const f of manifest.files) {
        const dest = path.join(temp, f.name)
        await mkdir(path.dirname(dest), { recursive: true, mode: 0o700 })
        const input = createReadStream(path.join(this.resources, 'model', f.name))
        input.on('data', (chunk) => {
          this.copied += chunk.length
        })
        await pipeline(input, createWriteStream(dest, { flags: 'wx', mode: 0o600 }))
      }
      if (!(await matches(temp))) throw Error('模型文件校验失败')
      // Replace only an absent or already-invalid installation, after verifying its replacement.
      await rm(this.root, { recursive: true, force: true })
      await rename(temp, this.root)
      this.installed = Promise.resolve(true)
    } catch {
      this.installed = undefined
      throw Error('本地模型安装失败，请检查可用空间或重新解压完整发行包，然后重试。')
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  }
  async remove() {
    if (this.installing) throw Error('模型正在安装')
    await rm(this.root, { recursive: true, force: true })
    this.installed = undefined
    this.copied = 0
  }
  async run(segments: string[], signal: AbortSignal): Promise<string[]> {
    if (!(await this.status()).installed) throw Error('请先安装本地英译中模型')
    signal.throwIfAborted()
    return new Promise((resolve, reject) => {
      const child = execFile(
        path.join(this.resources, 'folio-translate/folio-translate'),
        [this.root],
        { signal, timeout: 300000, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' },
        (e, out, err) => {
          if (e) {
            reject(
              Error(
                signal.aborted ? '已取消翻译' : err.trim().slice(-180) || '本地推理未完成，请重试',
              ),
            )
            return
          }
          try {
            const result: unknown = JSON.parse(out)
            if (
              !Array.isArray(result) ||
              result.length !== segments.length ||
              !result.every((s) => typeof s === 'string' && s.trim())
            )
              throw Error('本地模型返回了不完整的译文')
            resolve(result)
          } catch (err) {
            reject(err)
          }
        },
      )
      child.stdin?.on('error', () => {})
      child.stdin?.end(JSON.stringify(segments))
    })
  }
}
