import { dialog, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { Worker } from 'node:worker_threads'
import path from 'node:path'
import { connect, Library } from './db'
export async function activeRoot(base: string) {
  try {
    const key = (await readFile(path.join(base, 'ACTIVE'), 'utf8')).trim()
    if (!/^gen-[a-f0-9-]{36}$/.test(key)) throw Error('书库版本指针损坏')
    return path.join(base, key)
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return base
    throw e
  }
}
function background<T>(data: Record<string, unknown>): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'transfer-worker.cjs'), { workerData: data })
    worker.once('message', (m) => (m.error ? reject(Error(m.error)) : resolve(m.value)))
    worker.once('error', reject)
    worker.once('exit', (n) => {
      if (n) reject(Error('备份工作进程退出'))
    })
  })
}
const cell = (s: string) => (/^[\s]*[=+@-]/.test(s) ? "'" + s : s)
export function exportText(lib: Library, format: string) {
  const books = new Map(lib.list().map((b) => [b.id, b])),
    getChapter = lib.db.prepare('SELECT title FROM sections WHERE book_id=? AND idx=?')
  const rows = lib.entries().map((e) => ({
    ...e,
    book: books.get(e.book_id)?.title || '',
    chapter: String(getChapter.get(e.book_id, e.anchor.section)?.title || ''),
    source: e.anchor.quote,
  }))
  if (format === 'JSON') return JSON.stringify({ version: 1, entries: rows }, null, 2)
  if (format === 'Markdown')
    return (
      '# Folio 阅读记录\n\n' +
      rows
        .map(
          (e) =>
            '## ' +
            e.book +
            ' · ' +
            e.chapter +
            '\n\n> ' +
            e.source.replaceAll('\n', '\n> ') +
            '\n\n' +
            e.body +
            '\n\n' +
            Object.entries(e.detail)
              .map(([k, v]) => '- ' + k + ' · ' + v)
              .join('\n') +
            '\n\n标签 ' +
            e.tags +
            '\n\n定位 `' +
            JSON.stringify(e.anchor) +
            '`',
        )
        .join('\n\n')
    )
  if (format === 'Anki TSV') {
    const escaped = (s: string) => cell(s).replace(/[\t\r\n]+/g, ' ')
    return [
      '#separator:tab',
      '#html:false',
      '#columns:Front\tBack\tSource\tLocator',
      ...rows
        .filter((e) => e.kind === 'vocabulary' || e.kind === 'grammar_entries')
        .map((e) =>
          [
            e.source,
            e.detail['中文释义'] || e.detail['自然翻译'] || e.detail['英文释义'] || e.body,
            e.book + ' · ' + e.chapter,
            JSON.stringify(e.anchor),
          ]
            .map(escaped)
            .join('\t'),
        ),
    ].join('\n')
  }
  const quote = (s: string) => '"' + cell(s).replaceAll('"', '""') + '"'
  return (
    '\ufeff' +
    [
      ['类型', '书籍', '章节', '原文', '内容', '颜色', '标签', '详情', '定位'],
      ...rows.map((e) => [
        e.kind,
        e.book,
        e.chapter,
        e.source,
        e.body,
        e.color,
        e.tags,
        JSON.stringify(e.detail),
        JSON.stringify(e.anchor),
      ]),
    ]
      .map((r) => r.map(quote).join(','))
      .join('\r\n')
  )
}
export class Transfer {
  busy = false
  constructor(
    private lib: Library,
    private base: string,
    private win: BrowserWindow,
  ) {}
  async perform(type: string, files: boolean) {
    if (this.busy) throw Error('正在执行另一个备份操作')
    this.busy = true
    try {
      if (type === '恢复') {
        const choice = await dialog.showOpenDialog(this.win, {
          properties: ['openFile'],
          filters: [{ name: 'Folio 备份', extensions: ['folio'] }],
        })
        if (choice.canceled) return '已取消恢复'
        const staged = await background<{
          gen: string
          books: number
          existing: number
          conflicts: number
        }>({ mode: 'restore', file: choice.filePaths[0], base: this.base, current: this.lib.root })
        const dest = path.join(this.base, staged.gen)
        let installed = false
        try {
          const answer = await dialog.showMessageBox(this.win, {
            type: 'warning',
            message: '使用备份替换当前书库？',
            detail:
              '备份已通过完整性检查，含 ' +
              staged.books +
              ' 本书。现有 ' +
              staged.existing +
              ' 本，内容重复 ' +
              staged.conflicts +
              ' 本。当前书库会保存在本机上一版目录。',
            buttons: ['取消', '替换并恢复'],
            defaultId: 0,
            cancelId: 0,
          })
          if (answer.response !== 1) return '已取消恢复'
          const next = connect(dest),
            temp = path.join(this.base, 'ACTIVE.' + randomUUID())
          try {
            await writeFile(temp, staged.gen, { mode: 0o600, flush: true })
            await rename(temp, path.join(this.base, 'ACTIVE'))
          } catch (e) {
            next.close()
            throw e
          }
          installed = true
          this.lib.db.close()
          this.lib.db = next
          this.lib.root = dest
          return '已恢复 ' + staged.books + ' 本书及关联记录'
        } finally {
          if (!installed) await rm(dest, { recursive: true, force: true })
        }
      }
      const ext: Record<string, string> = {
        Markdown: 'md',
        CSV: 'csv',
        JSON: 'json',
        'Anki TSV': 'tsv',
        备份: 'folio',
      }
      const choice = await dialog.showSaveDialog(this.win, {
        defaultPath: 'Folio-' + new Date().toISOString().slice(0, 10) + '.' + ext[type],
        filters: [{ name: type, extensions: [ext[type]] }],
      })
      if (choice.canceled || !choice.filePath) return '已取消导出'
      const temp = choice.filePath + '.' + randomUUID() + '.tmp'
      try {
        if (type === '备份')
          await background({ mode: 'backup', file: temp, current: this.lib.root, files })
        else await writeFile(temp, exportText(this.lib, type), { mode: 0o600, flush: true })
        await rename(temp, choice.filePath)
      } finally {
        await rm(temp, { force: true })
      }
      return type === '备份' ? '已保存备份' : '已导出 ' + type
    } finally {
      this.busy = false
    }
  }
}
