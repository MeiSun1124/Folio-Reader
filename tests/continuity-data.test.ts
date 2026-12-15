import { test, expect } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { connect, Library } from '../desktop/db'
import { stageRestore, writeBackup } from '../desktop/backup'
import {
  defaults,
  defaultCategories,
  initialPlace,
  type GuideAnchor,
  type Section,
} from '../src/model'
import { resolveGuideSource } from '../src/reader/guideSource'
import { pdfGuideBands } from '../src/reader/pdfOrder'

const txt = 'We heard the barge into port.'
const hash = createHash('sha256').update(txt).digest('hex')
const anchor: GuideAnchor = {
  hash,
  section: 0,
  key: 'shore',
  start: 'b1',
  end: 'b1',
  a: 13,
  b: 18,
  quote: 'barge',
  before: 'heard the ',
  after: ' into port.',
}
const section: Section = {
  key: 'shore',
  title: 'Shore',
  blocks: [{ id: 'b1', tag: 'p', text: txt }],
}

test('guide quotes resolve within one identified section and ambiguous matches remain unresolved', () => {
  expect(resolveGuideSource(section, 2, anchor)).toMatchObject({ section: 2, start: 'b1', a: 13 })
  const moved = { ...section, blocks: [{ ...section.blocks[0], id: 'b9', text: 'Later. ' + txt }] }
  expect(resolveGuideSource(moved, 0, anchor)).toMatchObject({ start: 'b9', a: 20 })
  expect(resolveGuideSource({ ...moved, key: 'another' }, 1, anchor)).toBeUndefined()
  expect(
    resolveGuideSource({ ...moved, blocks: [...moved.blocks, ...moved.blocks] }, 0, anchor),
  ).toBeUndefined()
  expect(resolveGuideSource(section, 0, { ...anchor, before: 'another phrase' })).toBeUndefined()
})

test('v2 library, v2 backup and v3 round-trip retain ordinary progress, guides, preferences and real categories', async () => {
  const base = mkdtempSync(path.join(tmpdir(), 'folio-012-data-')),
    root = path.join(base, 'library')
  const old = connect(root, 2),
    book = randomUUID(),
    fileId = randomUUID()
  mkdirSync(path.join(root, 'files', book), { recursive: true })
  writeFileSync(path.join(root, 'files', book, 'original.txt'), txt)
  old
    .prepare(
      'INSERT INTO books(id,hash,title,author,format,cover,created,fixed,category) VALUES(?,?,?,?,?,?,?,?,?)',
    )
    .run(book, hash, 'Boat', '', 'TXT', '', 1, 0, '旧书架')
  old.prepare('INSERT INTO categories VALUES(?)').run('旧书架')
  old
    .prepare('INSERT INTO book_files VALUES(?,?,?,?,?,?)')
    .run(fileId, book, 'original', 'original.txt', hash, 1)
  old
    .prepare('INSERT INTO sections VALUES(?,?,?,?,?,?)')
    .run(book, 0, section.key, section.title, JSON.stringify(section), txt)
  old.prepare('INSERT INTO section_lengths VALUES(?,?,?)').run(book, 0, txt.length)
  old
    .prepare('INSERT INTO reading_positions VALUES(?,?,?,?)')
    .run(book, JSON.stringify(initialPlace), 0, 9)
  const { guideWidth, guidePercent, categoriesExpanded, hideEmptyCategories, ...oldPrefs } =
    defaults
  old.prepare('INSERT INTO settings VALUES(?,?,?)').run('preferences', JSON.stringify(oldPrefs), 7)
  old.close()
  const oldPack = path.join(base, 'v2.folio')
  await writeBackup(root, oldPack, true)
  const lib = new Library(root)
  try {
    expect(readdirSync(root).filter((f) => f.startsWith('pre-v3-'))).toHaveLength(1)
    expect(lib.prefs()).toEqual(defaults)
    expect(lib.categoryCatalog().map((c) => c.name)).toEqual([...defaultCategories, '旧书架'])
    expect(lib.detail(book).guideAnchor).toBeUndefined()
    lib.saveGuide(book, anchor)
    expect(() => lib.saveGuide(book, { ...anchor, hash: 'f'.repeat(64) })).toThrow()
    expect(lib.db.prepare('SELECT updated FROM reading_positions').get()?.updated).toBe(9)
    const place = { ...initialPlace, block: 'b1', offset: 2, progress: 0.2 }
    lib.position(book, place)
    const prefs = {
      ...defaults,
      guideWidth: 'custom' as const,
      guidePercent: 73,
      categoriesExpanded: false,
      hideEmptyCategories: true,
    }
    lib.savePrefs(prefs)
    const newPack = path.join(base, 'v3.folio')
    await writeBackup(root, newPack, true)
    for (const pack of [oldPack, newPack]) {
      const restored = await stageRestore(pack, base, root)
      const copy = new Library(path.join(base, restored.gen))
      try {
        expect(copy.detail(book)).toMatchObject({
          book: { id: book, category: '旧书架' },
          place: pack === oldPack ? initialPlace : place,
        })
        expect(copy.detail(book).guideAnchor).toEqual(pack === oldPack ? undefined : anchor)
        expect(copy.prefs()).toEqual(pack === oldPack ? defaults : prefs)
        expect(copy.categoryCatalog()).toEqual(lib.categoryCatalog())
        expect(copy.db.prepare('PRAGMA foreign_key_check').all()).toHaveLength(0)
      } finally {
        copy.db.close()
      }
    }
  } finally {
    lib.db.close()
  }
})

test('both PDF columns keep stable extents across short lines and sparse or ambiguous pages use page bounds', () => {
  const blocks = [0.1, 0.6].flatMap((x) =>
    [0, 1, 2, 3].map((i) => ({
      id: x + '-' + i,
      tag: 'span',
      text: 'sample',
      box: [x, 0.1 + i * 0.08, i === 3 ? 0.06 : 0.25, 0.025],
    })),
  )
  const s: Section = { ...section, order: 'columns', blocks }
  const bands = pdfGuideBands(s)
  expect(bands.get('0.1-3')).toEqual([0.1, 0.35])
  expect(bands.get('0.6-0')).toEqual([0.6, 0.85])
  expect(pdfGuideBands({ ...s, order: 'manual' }).size).toBe(0)
  expect(pdfGuideBands({ ...s, blocks: blocks.slice(0, 2) }).size).toBe(0)
})
