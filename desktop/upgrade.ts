import { DatabaseSync } from 'node:sqlite'
import { chmodSync, renameSync, rmSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { defaultCategories, type Section } from '../src/model'
import { repairHighlights } from './highlights'

export const extraTables = [
  'categories',
  'book_collections',
  'book_status',
  'section_lengths',
  'book_navigation',
  'highlight_issues',
  'highlight_undo',
]
export function upgrade(db: DatabaseSync, root: string, backup: boolean, target = 3) {
  if (backup) {
    const next = Number(db.prepare('PRAGMA user_version').get()?.user_version) + 1
    const dest = path.join(root, 'pre-v' + next + '-' + randomUUID() + '.sqlite'),
      temp = dest + '.tmp'
    try {
      db.prepare('VACUUM INTO ?').run(temp)
      chmodSync(temp, 0o600)
      const check = new DatabaseSync(temp, { readOnly: true })
      try {
        if (
          check.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' ||
          check.prepare('PRAGMA foreign_key_check').all().length
        )
          throw Error('升级前快照校验失败')
      } finally {
        check.close()
      }
      renameSync(temp, dest)
    } finally {
      rmSync(temp, { force: true })
    }
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    if (db.prepare('PRAGMA user_version').get()?.user_version === 1) {
      db.exec(`
        CREATE TABLE categories(name TEXT PRIMARY KEY);
        CREATE TABLE book_collections(book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,name TEXT NOT NULL,PRIMARY KEY(book_id,name));
        CREATE TABLE book_status(book_id TEXT PRIMARY KEY REFERENCES books ON DELETE CASCADE,status TEXT NOT NULL CHECK(status IN ('未读','正在阅读','已读完')));
        CREATE TABLE section_lengths(book_id TEXT NOT NULL,idx INTEGER NOT NULL,units INTEGER NOT NULL,PRIMARY KEY(book_id,idx),FOREIGN KEY(book_id,idx) REFERENCES sections ON DELETE CASCADE);
        CREATE TABLE book_navigation(book_id TEXT PRIMARY KEY REFERENCES books ON DELETE CASCADE,body TEXT NOT NULL);
        CREATE TABLE highlight_issues(id TEXT PRIMARY KEY REFERENCES highlights ON DELETE CASCADE,reason TEXT NOT NULL);
        CREATE TABLE highlight_undo(id TEXT PRIMARY KEY,book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,body TEXT NOT NULL);
        INSERT INTO book_collections SELECT id,collection FROM books WHERE collection<>'';
        INSERT INTO book_status SELECT id,CASE WHEN opened>0 THEN '正在阅读' ELSE '未读' END FROM books;
        UPDATE books SET category='未分类' WHERE category='';
      `)
      for (const r of db.prepare('SELECT DISTINCT category FROM books').all())
        if (!defaultCategories.includes(String(r.category)))
          db.prepare('INSERT INTO categories VALUES(?)').run(r.category)
      const add = db.prepare('INSERT INTO section_lengths VALUES(?,?,?)')
      for (const r of db.prepare('SELECT book_id,idx,body FROM sections').iterate()) {
        const section: Section = JSON.parse(String(r.body))
        add.run(
          r.book_id,
          r.idx,
          section.blocks.reduce((sum, b) => sum + b.text.length, 0),
        )
      }
      repairHighlights(db)
      db.exec('PRAGMA user_version=2')
    }
    if (target >= 3 && db.prepare('PRAGMA user_version').get()?.user_version === 2) {
      db.exec(
        'CREATE TABLE guide_positions(book_id TEXT PRIMARY KEY REFERENCES books ON DELETE CASCADE,anchor TEXT NOT NULL,resume INTEGER NOT NULL DEFAULT 1 CHECK(resume IN (0,1)))',
      )
      const add = db.prepare('INSERT OR IGNORE INTO categories(name) VALUES(?)')
      for (const name of defaultCategories) add.run(name)
      db.exec(
        "INSERT OR IGNORE INTO categories SELECT DISTINCT category FROM books WHERE category<>''",
      )
      db.exec('PRAGMA user_version=3')
    }
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
