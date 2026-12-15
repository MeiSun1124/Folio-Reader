import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { z } from 'zod'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { connect } from './db'
import { extraTables, upgrade } from './upgrade'
import { namePattern, uuidPattern } from './files'
import { anchorSchema, guideAnchorSchema, prefSchema, navigationSchema } from '../src/contracts'
import { kinds } from '../src/model'
const oldTables = [
  'books',
  'book_files',
  'sections',
  'reading_positions',
  'reading_sessions',
  'settings',
  'dictionary_cache',
  'chat_threads',
  'chat_messages',
  'prompt_templates',
  'tags',
  'api_usage',
  ...kinds,
]
const v2Tables = [...oldTables, ...extraTables.filter((t) => t !== 'highlight_undo')]
export const tables = [...v2Tables, 'highlight_undo', 'guide_positions']
const backupTables = (version: number) =>
  version === 1 ? oldTables : version === 2 ? v2Tables : tables
const schema = [
  'CREATE TABLE manifest(format INTEGER, files INTEGER, digest TEXT, created INTEGER)',
  'CREATE TABLE records(seq INTEGER PRIMARY KEY, tab TEXT NOT NULL, body TEXT NOT NULL)',
  'CREATE TABLE blobs(book TEXT NOT NULL, name TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY(book,name))',
]
const sha = (b: Buffer | Uint8Array | string) => createHash('sha256').update(b).digest('hex')
const hashRecord = (h: ReturnType<typeof createHash>, table: string, text: string) =>
  h.update(JSON.stringify([table, text]) + '\n')
function safeFile(book: string, name: string) {
  if (!uuidPattern.test(book) || !namePattern.test(name)) throw Error('备份包含无效文件引用')
  return path.join('files', book, name)
}
export async function writeBackup(source: string, output: string, files: boolean) {
  const file = await open(output, 'wx', 0o600)
  let complete = false
  try {
    await file.close()
    const db = new DatabaseSync(path.join(source, 'folio.sqlite'), { readOnly: true })
    try {
      const save = new DatabaseSync(output)
      try {
        await writeRecords(db, save, source, files)
      } finally {
        save.close()
      }
    } finally {
      db.close()
    }
    complete = true
  } finally {
    if (!complete) await rm(output, { force: true })
  }
}
async function writeRecords(db: DatabaseSync, save: DatabaseSync, source: string, files: boolean) {
  const digest = createHash('sha256')
  db.exec('BEGIN')
  save.exec(schema.join(';') + '; BEGIN')
  const record = save.prepare('INSERT INTO records(tab,body) VALUES(?,?)')
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version)
  if (![1, 2, 3].includes(version)) throw Error('书库版本不受支持')
  for (const t of backupTables(version)) {
    for (const row of db.prepare('SELECT * FROM ' + t + ' ORDER BY rowid').iterate()) {
      const text = JSON.stringify(row)
      record.run(t, text)
      hashRecord(digest, t, text)
    }
  }
  if (files)
    for (const f of db.prepare('SELECT book_id,name,sha FROM book_files').iterate()) {
      const book = String(f.book_id),
        name = String(f.name)
      const buf = await readFile(path.join(source, safeFile(book, name)))
      if (sha(buf) !== f.sha) throw Error('书库文件校验失败：' + name)
      save.prepare('INSERT INTO blobs VALUES(?,?,?)').run(book, name, buf)
    }
  save
    .prepare('INSERT INTO manifest VALUES(?,?,?,?)')
    .run(version, +files, digest.digest('hex'), Date.now())
  save.exec('COMMIT')
  db.exec('COMMIT')
}
function openBackup(file: string) {
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: false })
  try {
    db.exec('PRAGMA trusted_schema=OFF;PRAGMA query_only=ON')
    const defs = db
      .prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((r) => r.sql)
    if (defs.length !== schema.length || !schema.every((s) => defs.includes(s)))
      throw Error('不是受支持的 Folio 备份')
    if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw Error('备份容器损坏')
    const rows = db.prepare('SELECT * FROM manifest').all()
    if (
      rows.length !== 1 ||
      ![1, 2, 3].includes(Number(rows[0].format)) ||
      ![0, 1].includes(Number(rows[0].files))
    )
      throw Error('备份版本或清单无效')
    return { db, manifest: rows[0] }
  } catch (e) {
    db.close()
    throw e
  }
}
const undoMark = z.object({
  id: z.uuid(),
  book_id: z.uuid(),
  anchor: z.string(),
  body: z.string(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  tags: z.string(),
  detail: z.string(),
  created: z.int(),
  updated: z.int(),
  parent: z.uuid().nullable(),
  issue: z.string(),
})
const undoEdge = z.object({
  kind: z.enum(['bookmarks', 'notes', 'vocabulary', 'grammar_entries', 'media_links']),
  id: z.uuid(),
  parent: z.uuid().nullable(),
})
function sameId({
  before,
  after,
}: {
  before: { id: string } | null
  after: { id: string } | null
}) {
  return !!(before || after) && (!before || !after || before.id === after.id)
}
const journal = z.object({
  marks: z.array(
    z.object({ before: undoMark.nullable(), after: undoMark.nullable() }).refine(sameId),
  ),
  edges: z.array(
    z.object({ before: undoEdge.nullable(), after: undoEdge.nullable() }).refine(sameId),
  ),
})
function checkRow(table: string, r: Record<string, unknown>) {
  if (table === 'highlight_undo') {
    if (!uuidPattern.test(String(r.id)) || !uuidPattern.test(String(r.book_id)))
      throw Error('撤销记录标识无效')
    const data = journal.parse(JSON.parse(String(r.body)))
    for (const { before, after } of data.marks)
      for (const mark of [before, after]) {
        if (!mark) continue
        if (mark.book_id !== r.book_id) throw Error('撤销记录指向其他书籍')
        anchorSchema.parse(JSON.parse(mark.anchor))
        z.record(z.string(), z.string()).parse(JSON.parse(mark.detail))
      }
    for (const { before, after } of data.edges)
      if (before && after && before.kind !== after.kind) throw Error('撤销记录类型不匹配')
  }
  if (table === 'guide_positions') guideAnchorSchema.parse(JSON.parse(String(r.anchor)))
  if (table === 'books') {
    if (
      !uuidPattern.test(String(r.id)) ||
      !/^[a-f0-9]{64}$/.test(String(r.hash)) ||
      typeof r.title !== 'string'
    )
      throw Error('书籍标识无效')
    if (
      r.cover &&
      !/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(String(r.cover))
    )
      throw Error('备份封面无效')
  }
  if (table === 'book_files') {
    safeFile(String(r.book_id), String(r.name))
    if (!/^[a-f0-9]{64}$/.test(String(r.sha)) || !['original', 'derived'].includes(String(r.role)))
      throw Error('文件清单无效')
  }
  if (table === 'settings') {
    if (r.id !== 'preferences') throw Error('未知备份设置')
    prefSchema.parse(JSON.parse(String(r.body)))
  }
  if (kinds.includes(table as (typeof kinds)[number]))
    anchorSchema.parse(JSON.parse(String(r.anchor)))
  if (table === 'book_navigation') navigationSchema.parse(JSON.parse(String(r.body)))
  if (table === 'sections') {
    const s = JSON.parse(String(r.body))
    if (
      !Array.isArray(s.blocks) ||
      s.key !== r.key ||
      s.blocks.some(
        (b: any) =>
          typeof b.text !== 'string' ||
          typeof b.id !== 'string' ||
          (b.html !== undefined && typeof b.html !== 'string'),
      )
    )
      throw Error('章节内容无效')
  }
}
export async function stageRestore(file: string, base: string, current: string) {
  if ((await stat(file)).size > 16 * 1024 ** 3) throw Error('备份超过 16 GiB 限制')
  const { db, manifest } = openBackup(file),
    gen = 'gen-' + randomUUID(),
    target = path.join(base, gen),
    fresh = connect(target, Number(manifest.format)),
    existing = new DatabaseSync(path.join(current, 'folio.sqlite'), { readOnly: true })
  let ok = false
  try {
    const digest = createHash('sha256'),
      inserts = new Map<string, ReturnType<DatabaseSync['prepare']>>(),
      keys = new Map<string, string[]>()
    for (const t of backupTables(Number(manifest.format))) {
      const cols = fresh
        .prepare('PRAGMA table_info(' + t + ')')
        .all()
        .map((r) => String(r.name))
      keys.set(t, cols)
      inserts.set(
        t,
        fresh.prepare(
          'INSERT INTO ' +
            t +
            ' (' +
            cols.join(',') +
            ') VALUES(' +
            cols.map(() => '?').join(',') +
            ')',
        ),
      )
    }
    fresh.exec('BEGIN;PRAGMA defer_foreign_keys=ON')
    // The new empty v3 database already contains the seeded built-in categories.
    if (manifest.format === 3) fresh.exec('DELETE FROM categories')
    for (const line of db.prepare('SELECT tab,body FROM records ORDER BY seq').iterate()) {
      const t = String(line.tab),
        text = String(line.body),
        cols = keys.get(t)
      if (!cols || text.length > 90 * 1024 ** 2) throw Error('备份记录无效')
      hashRecord(digest, t, text)
      const row = JSON.parse(text)
      if (
        !row ||
        Object.keys(row).length !== cols.length ||
        cols.some((k) => !Object.hasOwn(row, k))
      )
        throw Error('记录字段与版本不一致')
      checkRow(t, row)
      inserts.get(t)!.run(...cols.map((k) => row[k] as SQLInputValue))
    }
    if (digest.digest('hex') !== manifest.digest) throw Error('记录校验和不一致')
    if (fresh.prepare('PRAGMA foreign_key_check').all().length) throw Error('备份关联不完整')
    if (
      fresh
        .prepare(
          "SELECT 1 FROM books b WHERE NOT EXISTS (SELECT 1 FROM book_files f WHERE f.book_id=b.id AND f.role='original' AND f.sha=b.hash) OR NOT EXISTS (SELECT 1 FROM sections s WHERE s.book_id=b.id) LIMIT 1",
        )
        .get()
    )
      throw Error('备份缺少原件映射或章节')
    const files = fresh.prepare('SELECT * FROM book_files').all()
    if (
      manifest.files &&
      Number(db.prepare('SELECT count(*) n FROM blobs').get()?.n) !== files.length
    )
      throw Error('备份文件数量不符')
    for (const f of files) {
      const id = String(f.book_id),
        name = String(f.name),
        dest = path.join(target, safeFile(id, name))
      let bytes: Uint8Array
      if (manifest.files) {
        const row = db
          .prepare('SELECT data FROM blobs WHERE book=? AND name=? AND length(data)<=268435456')
          .get(id, name)
        if (!(row?.data instanceof Uint8Array)) throw Error('备份文件缺失或过大')
        bytes = row.data
      } else {
        const match = existing.prepare('SELECT book_id,name FROM book_files WHERE sha=?').get(f.sha)
        if (!match)
          throw Error('这份备份未打包原件。本地书库缺少匹配文件，请先导入相同原件或使用全量备份。')
        bytes = await readFile(
          path.join(current, safeFile(String(match.book_id), String(match.name))),
        )
      }
      if (sha(bytes) !== f.sha) throw Error('书籍文件与清单哈希不符')
      await mkdir(path.dirname(dest), { recursive: true })
      await writeFile(dest, bytes, { flag: 'wx', mode: 0o600 })
    }
    fresh.exec('COMMIT; PRAGMA wal_checkpoint(TRUNCATE)')
    if (Number(manifest.format) < 3) upgrade(fresh, target, false)
    const books = fresh.prepare('SELECT hash FROM books').all(),
      currentHashes = new Set(
        existing
          .prepare('SELECT hash FROM books')
          .all()
          .map((r) => r.hash),
      )
    ok = true
    return {
      gen,
      books: books.length,
      existing: currentHashes.size,
      conflicts: books.filter((b) => currentHashes.has(b.hash)).length,
    }
  } finally {
    db.close()
    fresh.close()
    existing.close()
    if (!ok) await rm(target, { recursive: true, force: true })
  }
}
