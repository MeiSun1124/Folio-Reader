import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, readdir, rm, mkdir, lstat } from 'node:fs/promises'
import path from 'node:path'
import type { Library } from './db'
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const namePattern =
  /^(?:original\.(?:epub|mobi|azw3|fb2|txt|md|pdf|docx|doc|pptx)|layout\.pdf|content\.txt)$/
export async function recoverImports(lib: Library) {
  const root = path.join(lib.root, 'files')
  await mkdir(root, { recursive: true })
  const books = new Set(
    lib.db
      .prepare('SELECT id FROM books')
      .all()
      .map((b) => b.id),
  )
  for (const f of await readdir(root, { withFileTypes: true })) {
    if (
      f.isDirectory() &&
      (f.name.startsWith('.import-') || (uuidPattern.test(f.name) && !books.has(f.name)))
    )
      await rm(path.join(root, f.name), { recursive: true, force: true })
  }
}
export async function verifySources(lib: Library, id: string) {
  const files = lib.db.prepare('SELECT name,sha FROM book_files WHERE book_id=?').all(id)
  if (!files.length) throw Error('此书缺少托管原件，请从完整备份恢复。')
  for (const entry of files) {
    const name = String(entry.name)
    if (!namePattern.test(name)) throw Error('书库文件名无效')
    const file = path.join(lib.root, 'files', id, name)
    try {
      const info = await lstat(file)
      if (!info.isFile() || info.size > 256 * 1024 ** 2) throw Error('invalid file')
      const hash = createHash('sha256')
      for await (const chunk of createReadStream(file)) hash.update(chunk)
      if (hash.digest('hex') !== entry.sha) throw Error('hash mismatch')
    } catch {
      throw Error('托管文件缺失或已变化，原文定位待修复。请从完整备份恢复。')
    }
  }
}
export async function readDocument(lib: Library, id: string) {
  const row = lib.db
    .prepare(
      "SELECT f.name,f.sha FROM book_files f JOIN books b ON b.id=f.book_id WHERE b.archived=0 AND f.book_id=? ORDER BY f.role='derived' DESC LIMIT 1",
    )
    .get(id)
  if (!row || !namePattern.test(String(row.name))) throw Error('原件不可用')
  const bytes = await readFile(path.join(lib.root, 'files', id, String(row.name)))
  if (createHash('sha256').update(bytes).digest('hex') !== row.sha)
    throw Error('托管文件已变化，原文定位待修复。请从完整备份恢复。')
  return bytes
}
