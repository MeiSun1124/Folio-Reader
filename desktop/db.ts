import { saveHighlight, removeHighlight, undoHighlight } from './highlights'
import { resolveGuideSource } from '../src/reader/guideSource'
import { guideAnchorSchema } from '../src/contracts'
import { upgrade } from './upgrade'
import { weights, textProgress, sectionOffset } from '../src/reader/progress'
import {
  defaultCategories,
  type GuideAnchor,
  type BookNavigation,
  type BookDetail,
  type ReadingState,
} from '../src/model'
import { searchSections } from './search'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { contextFor, templates } from '../src/services/prompts'
import {
  defaults,
  initialPlace,
  kinds,
  type Anchor,
  type Book,
  type Entry,
  type Format,
  type Kind,
  type Parsed,
  type Place,
  type Prefs,
  type Section,
} from '../src/model'

export function connect(root: string, target = 3) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(path.join(root, 'folio.sqlite'))
  db.exec(
    'PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000',
  )
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version)
  if (version > 3) throw Error('此书库版本较新，请升级 Folio。')
  if (!version) {
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(`
    CREATE TABLE books(id TEXT PRIMARY KEY,hash TEXT NOT NULL UNIQUE,title TEXT NOT NULL,author TEXT NOT NULL,format TEXT NOT NULL,cover TEXT NOT NULL,created INTEGER NOT NULL,opened INTEGER NOT NULL DEFAULT 0,favorite INTEGER NOT NULL DEFAULT 0,category TEXT NOT NULL DEFAULT '',collection TEXT NOT NULL DEFAULT '',tags TEXT NOT NULL DEFAULT '',archived INTEGER NOT NULL DEFAULT 0,fixed INTEGER NOT NULL);
    CREATE TABLE book_files(id TEXT PRIMARY KEY,book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,role TEXT NOT NULL,name TEXT NOT NULL,sha TEXT NOT NULL,created INTEGER NOT NULL,UNIQUE(book_id,role));
    CREATE TABLE sections(book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,idx INTEGER NOT NULL,key TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,search_text TEXT NOT NULL,PRIMARY KEY(book_id,idx));
    CREATE TABLE reading_positions(book_id TEXT PRIMARY KEY REFERENCES books ON DELETE CASCADE,body TEXT NOT NULL,progress REAL NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE reading_sessions(id TEXT PRIMARY KEY,book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,created INTEGER NOT NULL,seconds REAL NOT NULL,words INTEGER NOT NULL);
    CREATE INDEX sessions_date ON reading_sessions(created);
    CREATE TABLE settings(id TEXT PRIMARY KEY,body TEXT NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE dictionary_cache(id TEXT PRIMARY KEY,body TEXT NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE chat_threads(id TEXT PRIMARY KEY,book_id TEXT NOT NULL UNIQUE REFERENCES books ON DELETE CASCADE,created INTEGER NOT NULL);
    CREATE TABLE chat_messages(id TEXT PRIMARY KEY,thread_id TEXT NOT NULL REFERENCES chat_threads ON DELETE CASCADE,role TEXT NOT NULL,body TEXT NOT NULL,status TEXT NOT NULL,created INTEGER NOT NULL);
    CREATE INDEX messages_thread ON chat_messages(thread_id,created);
    CREATE TABLE prompt_templates(id TEXT PRIMARY KEY,body TEXT NOT NULL,updated INTEGER NOT NULL);
    CREATE TABLE tags(id TEXT PRIMARY KEY,created INTEGER NOT NULL);
    CREATE TABLE api_usage(id TEXT PRIMARY KEY,created INTEGER NOT NULL,model TEXT NOT NULL,input INTEGER NOT NULL DEFAULT 0,output INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL);
   `)
      for (const table of kinds) {
        db.exec(
          `CREATE TABLE ${table}(id TEXT PRIMARY KEY,book_id TEXT NOT NULL REFERENCES books ON DELETE CASCADE,anchor TEXT NOT NULL,body TEXT NOT NULL,color TEXT NOT NULL,tags TEXT NOT NULL,detail TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL,parent TEXT ${table === 'notes' ? 'REFERENCES highlights(id) ON DELETE SET NULL' : ''}); CREATE INDEX ${table}_book ON ${table}(book_id,created);`,
        )
      }
      db.exec('PRAGMA user_version=1; COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  if (version < target && target > 1) {
    try {
      upgrade(db, root, version > 0, target)
    } catch (e) {
      db.close()
      throw e
    }
  }
  return db
}
export class Library {
  db: DatabaseSync
  constructor(public root: string) {
    this.db = connect(root)
    const add = this.db.prepare('INSERT OR IGNORE INTO prompt_templates VALUES(?,?,?)')
    for (const [name, text] of templates) add.run(name, text, Date.now())
  }
  tx<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }
  list() {
    const memberships = new Map<string, string[]>()
    for (const row of this.db
      .prepare('SELECT book_id,name FROM book_collections ORDER BY rowid')
      .all()) {
      const id = String(row.book_id),
        names = memberships.get(id) || []
      names.push(String(row.name))
      memberships.set(id, names)
    }
    return this.db
      .prepare(
        `SELECT b.*,coalesce(s.status,'未读') status,coalesce(p.progress,0) progress
      FROM books b LEFT JOIN reading_positions p ON p.book_id=b.id LEFT JOIN book_status s ON s.book_id=b.id
      ORDER BY b.opened DESC,b.created DESC`,
      )
      .all()
      .map((b) => ({ ...b, collections: memberships.get(String(b.id)) || [] })) as unknown as Book[]
  }
  categories() {
    return this.categoryCatalog()
      .filter((c) => !c.builtIn)
      .map((c) => c.name)
  }
  categoryCatalog() {
    return this.db
      .prepare('SELECT name FROM categories ORDER BY rowid')
      .all()
      .map((r) => ({ name: String(r.name), builtIn: defaultCategories.includes(String(r.name)) }))
      .sort(
        (a, b) =>
          Number(b.builtIn) - Number(a.builtIn) ||
          (a.builtIn
            ? defaultCategories.indexOf(a.name) - defaultCategories.indexOf(b.name)
            : a.name.localeCompare(b.name, 'zh-CN')),
      )
  }
  category(action: 'create' | 'rename' | 'delete', name: string, value: string) {
    this.tx(() => {
      if (defaultCategories.includes(name)) throw Error('内置分类不可修改')
      if (action === 'create') {
        this.db.prepare('INSERT INTO categories VALUES(?)').run(name)
        return
      }
      if (!this.categories().includes(name)) throw Error('分类已变化，请重新打开')
      if (action === 'rename') {
        if (defaultCategories.includes(value)) throw Error('这个分类名称已存在')
        this.db.prepare('UPDATE categories SET name=? WHERE name=?').run(value, name)
      } else {
        if (name === value || ![...defaultCategories, ...this.categories()].includes(value))
          throw Error('目标分类无效')
        this.db.prepare('DELETE FROM categories WHERE name=?').run(name)
      }
      this.db.prepare('UPDATE books SET category=? WHERE category=?').run(value, name)
    })
  }
  metadata(v: {
    id: string
    title: string
    author: string
    category: string
    collections: string[]
    status: ReadingState
    tags: string
    favorite: boolean
    cover?: string
  }) {
    this.tx(() => {
      if (![...defaultCategories, ...this.categories()].includes(v.category))
        throw Error('分类已变化，请重新选择')
      const names = [...new Set(v.collections.map((n) => n.trim()).filter(Boolean))]
      const updated = this.db
        .prepare(
          'UPDATE books SET title=?,author=?,category=?,collection=?,tags=?,favorite=?,cover=coalesce(?,cover) WHERE id=?',
        )
        .run(
          v.title,
          v.author,
          v.category,
          names[0] || '',
          v.tags,
          +v.favorite,
          v.cover ?? null,
          v.id,
        )
      if (!updated.changes) throw Error('找不到书籍')
      this.db.prepare('DELETE FROM book_collections WHERE book_id=?').run(v.id)
      for (const name of names)
        this.db.prepare('INSERT INTO book_collections VALUES(?,?)').run(v.id, name)
      this.db.prepare('INSERT OR REPLACE INTO book_status VALUES(?,?)').run(v.id, v.status)
    })
  }
  contents(id: string) {
    return this.db
      .prepare(
        `SELECT s.key,s.title,l.units length FROM sections s JOIN section_lengths l
      ON s.book_id=l.book_id AND s.idx=l.idx WHERE s.book_id=? ORDER BY s.idx`,
      )
      .all(id) as unknown as BookDetail['toc']
  }
  navigation(id: string): BookNavigation | undefined {
    const row = this.db.prepare('SELECT body FROM book_navigation WHERE book_id=?').get(id)
    return row && JSON.parse(String(row.body))
  }
  installNavigation(id: string, navigation: BookNavigation) {
    this.db
      .prepare('INSERT OR REPLACE INTO book_navigation VALUES(?,?)')
      .run(id, JSON.stringify(navigation))
    const row = this.db
      .prepare('SELECT body,updated FROM reading_positions WHERE book_id=?')
      .get(id)
    if (row) {
      const p: Place = JSON.parse(String(row.body)),
        s = this.section(id, p.section)
      p.progress = textProgress(
        weights({ toc: this.contents(id), navigation }),
        p.section,
        sectionOffset(s, p.block, p.offset),
      )
      this.db
        .prepare('UPDATE reading_positions SET body=?,progress=? WHERE book_id=?')
        .run(JSON.stringify(p), p.progress, id)
    }
  }
  insert(
    id: string,
    hash: string,
    format: Format,
    parsed: Parsed,
    files: { role: string; name: string; sha: string }[],
  ) {
    this.tx(() => {
      this.db
        .prepare(
          'INSERT INTO books(id,hash,title,author,format,cover,created,fixed,category) VALUES(?,?,?,?,?,?,?,?,?)',
        )
        .run(
          id,
          hash,
          parsed.title,
          parsed.author,
          format,
          parsed.cover,
          Date.now(),
          +parsed.fixed,
          '未分类',
        )
      for (const f of files)
        this.db
          .prepare('INSERT INTO book_files VALUES(?,?,?,?,?,?)')
          .run(randomUUID(), id, f.role, f.name, f.sha, Date.now())
      const stmt = this.db.prepare('INSERT INTO sections VALUES(?,?,?,?,?,?)')
      parsed.sections.forEach((s, i) => {
        stmt.run(id, i, s.key, s.title, JSON.stringify(s), s.blocks.map((b) => b.text).join('\n'))
        this.db.prepare('INSERT INTO section_lengths VALUES(?,?,?)').run(
          id,
          i,
          s.blocks.reduce((n, b) => n + b.text.length, 0),
        )
      })
      this.db.prepare('INSERT INTO book_status VALUES(?,?)').run(id, '未读')
      if (parsed.navigation) this.installNavigation(id, parsed.navigation)
    })
  }
  detail(id: string) {
    const book = this.list().find((b) => b.id === id && !b.archived)
    if (!book) throw Error('书籍不存在或已归档')
    this.db.prepare('UPDATE books SET opened=? WHERE id=?').run(Date.now(), id)
    this.db
      .prepare("UPDATE book_status SET status='正在阅读' WHERE book_id=? AND status='未读'")
      .run(id)
    const p = this.db.prepare('SELECT body FROM reading_positions WHERE book_id=?').get(id)
    const toc = this.contents(id)
    const raw = this.db
      .prepare(
        'SELECT anchor FROM guide_positions WHERE book_id=? AND resume=1 AND json_valid(anchor)',
      )
      .get(id)
    let guideAnchor: GuideAnchor | undefined
    if (raw) {
      const data = guideAnchorSchema.safeParse(JSON.parse(String(raw.anchor)))
      if (data.success && data.data.hash === book.hash) {
        const a = data.data
        const sameKey = toc.flatMap((s, i) => (s.key === a.key ? [i] : []))
        const index =
          toc[a.section]?.key === a.key ? a.section : sameKey.length === 1 ? sameKey[0] : -1
        if (index >= 0) guideAnchor = resolveGuideSource(this.section(id, index), index, data.data)
      }
    }
    return {
      book,
      guideAnchor,
      toc,
      navigation: this.navigation(id),
      place: p ? JSON.parse(String(p.body)) : initialPlace,
      entries: this.entries(id),
    }
  }
  section(id: string, idx: number): Section {
    const row = this.db.prepare('SELECT body FROM sections WHERE book_id=? AND idx=?').get(id, idx)
    if (!row) throw Error('找不到章节')
    return JSON.parse(String(row.body))
  }
  saveGuide(id: string, anchor: GuideAnchor | null) {
    if (!anchor) {
      this.db.prepare('UPDATE guide_positions SET resume=0 WHERE book_id=?').run(id)
      return
    }
    const result = this.db
      .prepare(
        `
      INSERT INTO guide_positions(book_id,anchor)
      SELECT b.id,? FROM books b JOIN sections s ON s.book_id=b.id
      WHERE b.id=? AND b.hash=? AND s.idx=? AND s.key=? AND b.archived=0
      ON CONFLICT(book_id) DO UPDATE SET anchor=excluded.anchor,resume=1
    `,
      )
      .run(JSON.stringify(anchor), id, anchor.hash, anchor.section, anchor.key)
    if (!result.changes) throw Error('辅助线位置与此书原文不匹配')
  }
  position(id: string, p: Place) {
    this.db
      .prepare(
        'INSERT INTO reading_positions VALUES(?,?,?,?) ON CONFLICT(book_id) DO UPDATE SET body=excluded.body, progress=excluded.progress,updated=excluded.updated',
      )
      .run(id, JSON.stringify(p), p.progress, Date.now())
  }
  prefs(): Prefs {
    const raw = this.db.prepare("SELECT body FROM settings WHERE id='preferences'").get()
    const data = raw ? JSON.parse(String(raw.body)) : {}
    return {
      ...defaults,
      ...data,
      language: { ...defaults.language, ...data.language },
      shortcuts: { ...defaults.shortcuts, ...data.shortcuts },
    }
  }
  savePrefs(p: Prefs) {
    this.db
      .prepare("INSERT OR REPLACE INTO settings VALUES('preferences',?,?)")
      .run(JSON.stringify(p), Date.now())
  }
  entries(book?: string): Entry[] {
    return kinds
      .flatMap((kind) =>
        this.db
          .prepare(
            (kind === 'highlights'
              ? 'SELECT h.*,i.reason issue FROM highlights h LEFT JOIN highlight_issues i ON i.id=h.id'
              : 'SELECT * FROM ' + kind) + (book ? ' WHERE book_id=?' : ''),
          )
          .all(...(book ? [book] : []))
          .map(
            (row) =>
              ({
                ...row,
                kind,
                anchor: JSON.parse(String(row.anchor)),
                detail: JSON.parse(String(row.detail)),
              }) as Entry,
          ),
      )
      .sort((a, b) => b.created - a.created)
  }
  saveEntry(
    kind: Kind,
    id: string,
    book: string,
    anchor: Anchor,
    body: string,
    color: string,
    tags: string,
    detail: Record<string, string>,
    parent: string | null,
  ) {
    if (!kinds.includes(kind)) throw Error('未知记录类型')
    if (this.db.prepare('SELECT hash FROM books WHERE id=?').get(book)?.hash !== anchor.hash)
      throw Error('此定位与托管原件不匹配')
    if (
      parent &&
      !this.db.prepare('SELECT 1 FROM highlights WHERE id=? AND book_id=?').get(parent, book)
    )
      throw Error('关联标记不属于本书')
    const now = Date.now()
    if (!detail['章节']) {
      const section = this.section(book, anchor.section)
      detail = { ...detail, 章节: section.title }
      if (kind === 'vocabulary' || kind === 'grammar_entries') {
        const ctx = contextFor(anchor, section, '当前段落')
        detail['原句'] = ctx.当前句子
        detail['原段'] = ctx.当前段落
      }
    }
    if (kind === 'highlights')
      return this.tx(() =>
        saveHighlight(this.db, {
          kind,
          id,
          book_id: book,
          anchor,
          body,
          color,
          tags,
          detail,
          parent,
          created: now,
          updated: now,
        }),
      )
    this.db
      .prepare(
        `INSERT INTO ${kind} VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body,color=excluded.color,tags=excluded.tags,detail=excluded.detail,updated=excluded.updated,parent=excluded.parent WHERE book_id=excluded.book_id`,
      )
      .run(
        id,
        book,
        JSON.stringify(anchor),
        body,
        color,
        tags,
        JSON.stringify(detail),
        now,
        now,
        parent,
      )
    for (const t of tags
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean))
      this.db.prepare('INSERT OR IGNORE INTO tags VALUES(?,?)').run(t, now)
  }
  removeHighlight(id: string) {
    return this.tx(() => removeHighlight(this.db, id))
  }
  undoHighlight(book: string, token: string) {
    this.tx(() => undoHighlight(this.db, book, token))
  }
  search(id: string, query: string) {
    return searchSections(this.db, id, query)
  }
}
