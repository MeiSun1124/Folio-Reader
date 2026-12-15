import { Worker } from 'node:worker_threads'
import { BrowserWindow, ipcMain } from 'electron'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, open, readFile, rename, rm, stat } from 'node:fs/promises'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import path from 'node:path'
import { Library } from './db'
import { writeFile } from 'node:fs/promises'
import { readLegacyWord } from './office'
import { identify } from './archive'
import { newWindow, origin } from './window'
import { parserSender, parseResult } from './parser-messages'
import type { Format, Job, Parsed } from '../src/model'
export async function parseInWindow(
  file: string,
  format: Format,
  name: string,
  signal: AbortSignal,
  progress: (n: number) => void,
): Promise<Parsed | { pdf: Buffer; title: string; author: string; warning: string }> {
  const parser = newWindow(true)
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      ipcMain.off('ingest:ready', ready)
      ipcMain.off('ingest:result', result)
      ipcMain.off('ingest:progress', notify)
      if (!parser.isDestroyed()) parser.destroy()
      fn()
    }
    const abort = () => finish(() => reject(Error('已取消')))
    const page = origin + '/parser.html'
    const owns = (event: Electron.IpcMainEvent) => parserSender(event, parser.webContents, page)
    let started = false
    const result = (e: Electron.IpcMainEvent, ...args: unknown[]) => {
      if (!owns(e) || !started) return
      started = false
      try {
        if (args.length !== 1) throw Error('文档解析结果参数无效')
        const value = parseResult(args[0], format)
        if ('parsed' in value) {
          finish(() => resolve(value.parsed))
          return
        }
        const { title, author, warning } = value.paper
        parser.webContents
          .printToPDF({
            printBackground: true,
            preferCSSPageSize: true,
            margins: { top: 0, bottom: 0, left: 0, right: 0 },
          })
          .then((pdf) => finish(() => resolve({ pdf, title, author, warning })))
          .catch((err) => finish(() => reject(err)))
      } catch (err) {
        finish(() => reject(err))
      }
    }
    const notify = (e: Electron.IpcMainEvent, ...args: unknown[]) => {
      const n = args[0]
      if (owns(e) && started && args.length === 1 && typeof n === 'number' && n >= 0 && n <= 1)
        progress(n)
    }
    const timer = setTimeout(
      () => finish(() => reject(Error('解析超时，文件可能过大或损坏'))),
      120000,
    )
    let sent = false
    const ready = async (e: Electron.IpcMainEvent, ...args: unknown[]) => {
      if (!owns(e) || sent || args.length) return
      sent = true
      try {
        const bytes = await readFile(file)
        if (!settled) {
          started = true
          parser.webContents.send('ingest:start', { bytes, format, name })
        }
      } catch (error) {
        finish(() => reject(error))
      }
    }
    ipcMain.on('ingest:ready', ready)
    ipcMain.on('ingest:result', result)
    ipcMain.on('ingest:progress', notify)
    signal.addEventListener('abort', abort, { once: true })
    parser.webContents.once('render-process-gone', () =>
      finish(() => reject(Error('文档解析进程退出'))),
    )
    if (signal.aborted) {
      abort()
      return
    }
    parser.loadURL(page).catch((e) => finish(() => reject(e)))
  })
}
export class Imports {
  running = new Map<string, AbortController>()
  private tail: Promise<void> = Promise.resolve()
  constructor(
    private lib: Library,
    private win: BrowserWindow,
  ) {}
  send(job: Job) {
    if (!this.win.isDestroyed()) this.win.webContents.send('folio:job', job)
  }
  queue(files: string[]) {
    for (const file of files) {
      const id = randomUUID(),
        ctrl = new AbortController()
      this.running.set(id, ctrl)
      this.send({ id, name: path.basename(file), stage: '等待导入', percent: 0 })
      this.tail = this.tail
        .then(() => this.run(file, id, ctrl.signal))
        .catch((e) =>
          this.send({
            id,
            name: path.basename(file),
            stage: '导入失败',
            percent: 0,
            done: true,
            error: String(e.message),
          }),
        )
        .finally(() => {
          this.running.delete(id)
        })
    }
  }
  private async run(file: string, id: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const root = this.lib.root,
      name = path.basename(file),
      info = await stat(file)
    if (!info.isFile() || !info.size || info.size > 256 * 1024 ** 2)
      throw Error('请选择 1 字节至 256 MiB 的文档')
    const update = (stage: string, percent: number) => this.send({ id, name, stage, percent })
    const bucket = path.join(root, 'files')
    await mkdir(bucket, { recursive: true })
    const stage = await mkdtemp(path.join(bucket, '.import-'))
    let final = ''
    try {
      const temp = path.join(stage, 'source'),
        digest = createHash('sha256')
      let copied = 0,
        last = -1
      await pipeline(
        createReadStream(file),
        new Transform({
          transform(chunk, _enc, cb) {
            copied += chunk.length
            if (copied > 256 * 1024 ** 2) {
              cb(Error('文件超过导入限制'))
              return
            }
            digest.update(chunk)
            const pct = Math.floor((copied / info.size) * 30)
            if (pct !== last) {
              last = pct
              update('复制并校验原件', pct)
            }
            cb(null, chunk)
          },
        }),
        createWriteStream(temp, { flags: 'wx', mode: 0o600 }),
        { signal },
      )
      const hash = digest.digest('hex'),
        exists = this.lib.db.prepare('SELECT id,archived FROM books WHERE hash=?').get(hash)
      if (exists) {
        if (exists.archived)
          this.lib.db.prepare('UPDATE books SET archived=0 WHERE id=?').run(exists.id)
        this.send({
          id,
          name,
          stage: '已在书库',
          percent: 100,
          done: true,
          book: String(exists.id),
        })
        return
      }
      const fd = await open(temp)
      const head = Buffer.alloc(Math.min(65536, copied))
      try {
        await fd.read(head)
      } finally {
        await fd.close()
      }
      update('识别文档结构', 32)
      const format = await identify(temp, head, path.extname(name).toLowerCase(), signal)
      const sourceName = 'original.' + (format === 'Markdown' ? 'md' : format.toLowerCase()),
        source = path.join(stage, sourceName)
      await rename(temp, source)
      const files = [{ role: 'original', name: sourceName, sha: hash }]
      let readable = source,
        renderFormat = format,
        warning = ''
      const derived = async (name: string, bytes: Buffer) => {
        const f = path.join(stage, name)
        await writeFile(f, bytes)
        files.push({ role: 'derived', name, sha: createHash('sha256').update(bytes).digest('hex') })
        return f
      }
      if (format === 'DOC') {
        update('提取旧版 Word 正文', 36)
        const text = await readLegacyWord(source, signal)
        readable = await derived('content.txt', Buffer.from(text))
        renderFormat = 'TXT'
        warning = '旧版 Word 使用正文重排，图片和原始分页未保留。'
      }
      const report = (n: number) => update('解析内容与目录', Math.round(38 + n * 56))
      let parsed = await parseInWindow(readable, renderFormat, name, signal, report)
      if ('pdf' in parsed) {
        const slides = parsed
        readable = await derived('layout.pdf', slides.pdf)
        parsed = await parseInWindow(readable, 'PDF', name, signal, report)
        if ('pdf' in parsed) throw Error('转换结果无效')
        parsed.title = slides.title
        parsed.author = slides.author
        warning = slides.warning
      }
      if (warning) for (const s of parsed.sections) s.warning = warning
      signal.throwIfAborted()
      const location = path.join(bucket, id)
      await rename(stage, location)
      final = location
      update('写入本地书库', 97)
      try {
        await new Promise<void>((resolve, reject) => {
          const worker = new Worker(path.join(__dirname, 'insert-worker.cjs'), {
            workerData: { root, id, hash, format, parsed, files },
          })
          worker.once('message', (v) => (v.ok ? resolve() : reject(Error(v.error))))
          worker.once('error', reject)
          worker.once('exit', (n) => {
            if (n) reject(Error('写入进程退出'))
          })
        })
      } catch (e) {
        if (!this.lib.db.prepare('SELECT 1 FROM books WHERE id=? AND hash=?').get(id, hash)) throw e
      }
      final = ''
      this.send({ id, name, stage: '已导入', percent: 100, done: true, book: id })
    } finally {
      await rm(final || stage, { recursive: true, force: true })
    }
  }
}
