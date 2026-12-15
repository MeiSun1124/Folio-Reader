import { expect, test } from 'vitest'
import { mkdtempSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { connect, Library } from '../desktop/db'
import { repairHighlights } from '../desktop/highlights'
import { stageRestore, writeBackup } from '../desktop/backup'
import { type Anchor } from '../src/model'
import { parseSystem } from '../desktop/dictionaryResult'
import { forms } from '../desktop/dictionary'
const temp = () => mkdtempSync(path.join(tmpdir(), 'folio-ux-data-'))
const text = 'one two one then.',
  hash = createHash('sha256').update(text).digest('hex'),
  book = randomUUID()
const blocks = [
  { id: 't7', tag: 'span', text },
  { id: 't2', tag: 'span', text: 'Next page line.' },
]
const section = { key: 'page-1', title: 'Start', blocks }
const parsed = { title: 'Study', cover: '', author: 'Author', fixed: true, sections: [section] }
const anchor = (a: number, b: number): Anchor => ({
  section: 0,
  key: section.key,
  hash,
  start: 't7',
  end: 't7',
  a,
  b,
  quote: text.slice(a, b),
})
function sample() {
  const lib = new Library(temp())
  lib.insert(book, hash, 'PDF', parsed, [])
  return lib
}
const save = (l: Library, a: Anchor, color: string, id: string = randomUUID()) =>
  l.saveEntry('highlights', id, book, a, '', color, '', {}, null)
const paint = (l: Library) =>
  l
    .entries(book)
    .filter((e) => e.kind === 'highlights' && !e.issue)
    .sort((a, b) => a.anchor.a - b.anchor.a)
test('exact repaint, same-color no-op, same text elsewhere, split, linked notes and atomic undo', () => {
  const lib = sample(),
    id = randomUUID(),
    note = randomUUID(),
    a = anchor(0, 7)
  try {
    save(lib, a, '#ffdd11', id)
    lib.saveEntry('notes', note, book, anchor(4, 7), 'Related', '', '', {}, id)
    const blue = save(lib, a, '#1122bb')!
    expect(paint(lib).map((e) => [e.id, e.color])).toEqual([[id, '#1122bb']])
    expect(save(lib, a, '#1122bb')).toBeNull()
    expect(save(lib, anchor(0, 8), '#1122bb')).toBeNull()
    lib.undoHighlight(book, blue)
    const old = lib.entries(book)
    const change = save(lib, anchor(2, 4), '#1122bb')!
    const parts = paint(lib)
    expect(parts.map((e) => [e.anchor.a, e.anchor.b, e.color])).toEqual([
      [0, 2, '#ffdd11'],
      [2, 4, '#1122bb'],
      [4, 7, '#ffdd11'],
    ])
    expect(lib.entries(book).find((e) => e.id === note)?.parent).toBe(parts[2].id)
    lib.undoHighlight(book, change)
    expect(lib.entries(book)).toEqual(old)
    save(lib, anchor(8, 11), '#1122bb')
    expect(paint(lib)).toHaveLength(2)
    const before = lib.entries(book)
    expect(() => save(lib, { ...a, quote: 'corrupt' }, '#888888')).toThrow()
    expect(lib.entries(book)).toEqual(before)
  } finally {
    lib.db.close()
  }
})
test('PDF range arithmetic follows actual stored block order across items and pages', () => {
  const l = new Library(temp()),
    id = randomUUID()
  l.insert(book, hash, 'PDF', { ...parsed, sections: [section, { ...section, key: 'page-2' }] }, [])
  try {
    const both = {
      ...anchor(4, 3),
      endSection: 1,
      endKey: 'page-2',
      start: 't7',
      end: 't7',
      quote: text.slice(4) + blocks[1].text + text.slice(0, 3),
    }
    save(l, both, '#e7bf57', id)
    const a = { ...anchor(0, 3), start: 't2', end: 't2', quote: 'Nex' }
    const token = save(l, a, '#78a9d0')!
    const active = paint(l)
    expect(active).toHaveLength(3)
    expect(active.map((e) => e.anchor.quote)).toEqual(
      expect.arrayContaining([text.slice(4), 'Nex', 't page line.one']),
    )
    expect(active.find((e) => e.anchor.segments)?.anchor.segments).toHaveLength(2)
    l.undoHighlight(book, token)
    expect(paint(l)[0].anchor.quote).toBe(both.quote)
  } finally {
    l.db.close()
  }
})
test('v1 snapshot, forward migration, legacy full backup, ambiguous conflicts and repeatable repair', async () => {
  const root = temp(),
    db = connect(root, 1),
    oldest = randomUUID(),
    later = randomUUID(),
    note1 = randomUUID(),
    note2 = randomUUID()
  db.prepare(
    'INSERT INTO books(id,hash,title,author,format,cover,created,fixed,collection,category) VALUES(?,?,?,?,?,?,?,?,?,?)',
  ).run(book, hash, 'Study', 'Author', 'TXT', '', 1, 0, 'One, unbroken', '旧分类')
  db.prepare('INSERT INTO sections VALUES(?,?,?,?,?,?)').run(
    book,
    0,
    section.key,
    section.title,
    JSON.stringify(section),
    text,
  )
  mkdirSync(path.join(root, 'files', book), { recursive: true })
  writeFileSync(path.join(root, 'files', book, 'original.txt'), text)
  db.prepare('INSERT INTO book_files VALUES(?,?,?,?,?,?)').run(
    randomUUID(),
    book,
    'original',
    'original.txt',
    hash,
    1,
  )
  function add(
    table: string,
    id: string,
    a: Anchor,
    color: string,
    when: number,
    parent: string | null = null,
  ) {
    db.prepare('INSERT INTO ' + table + ' VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      id,
      book,
      JSON.stringify(a),
      table === 'notes' ? 'note' : '',
      color,
      '',
      '{}',
      when,
      when,
      parent,
    )
  }
  add('highlights', oldest, anchor(0, 3), '#e7bf57', 1)
  add('highlights', later, anchor(0, 3), '#78a9d0', 2)
  add('notes', note1, anchor(0, 3), '', 3, oldest)
  add('notes', note2, anchor(0, 3), '', 4, later)
  add('highlights', randomUUID(), anchor(8, 11), '#e7bf57', 5)
  add('highlights', randomUUID(), anchor(8, 11), '#78a9d0', 5)
  const edited = randomUUID()
  add('highlights', edited, anchor(12, 16), '#e7bf57', 1)
  db.prepare('UPDATE highlights SET updated=7 WHERE id=?').run(edited)
  add('highlights', randomUUID(), anchor(12, 16), '#78a9d0', 4)
  add('highlights', randomUUID(), { ...anchor(0, 3), quote: 'wrong' }, '#e7bf57', 6)
  db.close()
  const base = temp(),
    file = path.join(base, 'v1.folio')
  await writeBackup(root, file, true)
  const l = new Library(root)
  try {
    const snapshots = readdirSync(root).filter((p) => p.startsWith('pre-v2-'))
    expect(snapshots).toHaveLength(1)
    const snapshot = new DatabaseSync(path.join(root, snapshots[0]), { readOnly: true })
    expect(snapshot.prepare('SELECT count(*) n FROM highlights').get()?.n).toBe(7)
    snapshot.close()
    expect(l.list()[0].collections).toEqual(['One, unbroken'])
    expect(l.categories()).toEqual(['旧分类'])
    const entries = l.entries(book)
    expect(paint(l).map((e) => [e.id, e.color])).toEqual([[oldest, '#78a9d0']])
    expect(entries.filter((e) => e.kind === 'notes').map((e) => e.parent)).toEqual([oldest, oldest])
    expect(entries.filter((e) => !!e.issue)).toHaveLength(5)
    l.tx(() => repairHighlights(l.db))
    expect(l.entries(book)).toEqual(entries)
    const restored = await stageRestore(file, base, root),
      other = new Library(path.join(base, restored.gen))
    expect(other.entries(book)).toEqual(entries)
    expect(other.db.prepare('PRAGMA foreign_key_check').all()).toHaveLength(0)
    other.db.close()
    l.metadata({
      id: book,
      title: 'New',
      author: 'Another',
      collections: ['One, unbroken', 'Two'],
      category: '旧分类',
      favorite: true,
      status: '已读完',
      tags: 'tag',
    })
    l.category('rename', '旧分类', '课程')
    l.category('delete', '课程', '哲学与心理')
    const full = path.join(base, 'v2.folio')
    await writeBackup(root, full, true)
    const second = await stageRestore(full, base, root),
      again = new Library(path.join(base, second.gen))
    expect(again.list()[0]).toMatchObject({
      id: book,
      author: 'Another',
      collections: ['One, unbroken', 'Two'],
      category: '哲学与心理',
      status: '已读完',
    })
    expect(again.entries(book)).toEqual(entries)
    again.db.close()
  } finally {
    l.db.close()
  }
})
test('plain text provider preserves real structural markers, subentry scope, pronunciation and fallback', () => {
  const raw =
    'turn | tɜːn | A. noun ① 转动 zhuǎndòng PHRASAL VERBS turn in: transitive verb [turn in sth] (submit) 提交 tíjiāo▸ turn in a report 提交报告 turn out: verb 出现'
  const word = parseSystem('turn in', 'turn in', raw)
  expect(word.senses).toHaveLength(1)
  expect(word.senses[0]).toMatchObject({
    pos: 'transitive verb',
    gloss: '(submit) 提交',
    pinyin: 'tíjiāo',
    examples: ['turn in a report 提交报告'],
  })
  expect(word.raw[0].text).toBe(raw)
  expect(word.related).toHaveLength(2)
  const unparsed = parseSystem('tide', 'tide', 'First explanation.\nSecond explanation.')
  expect(unparsed.senses.map((s) => s.gloss)).toEqual(['First explanation.', 'Second explanation.'])
  expect(forms('taking over')).toContain('take over')
  expect(forms('was about to')).toContain('be about to')
})
