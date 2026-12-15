import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { kinds, type Anchor, type Block, type Entry, type Kind, type Section } from '../src/model'

type Mark = Omit<Entry, 'anchor' | 'kind' | 'detail'> & {
  anchor: string
  detail: string
  issue: string
}
type Edge = { kind: Exclude<Kind, 'highlights'>; id: string; parent: string | null }
type Point = { section: number; block: number; offset: number }
type Interval = { from: Point; to: Point }
const compare = (a: Point, b: Point) =>
  a.section - b.section || a.block - b.block || a.offset - b.offset
const overlaps = (a: Interval, b: Interval) =>
  compare(a.from, b.to) < 0 && compare(b.from, a.to) < 0
const contains = (a: Interval, b: Interval) =>
  compare(a.from, b.from) <= 0 && compare(a.to, b.to) >= 0
const same = (a: Interval, b: Interval) => !compare(a.from, b.from) && !compare(a.to, b.to)
const linkedKinds = kinds.filter((k) => k !== 'highlights')
function cfiAt(b: Block, at: number) {
  const run = b.cfiRuns?.find(([start, length]) => at >= start && at <= start + length)
  return run?.[2].replace(/:(\d+)\)$/, (_, offset) => ':' + (Number(offset) + at - run[0]) + ')')
}

// Block order is the persisted reader order, including reordered PDF text items.
class Source {
  private cache = new Map<number, Section>()
  constructor(
    private db: DatabaseSync,
    private book: string,
    private hash: string,
  ) {}
  section(i: number) {
    if (!this.cache.has(i)) {
      const row = this.db
        .prepare('SELECT body FROM sections WHERE book_id=? AND idx=?')
        .get(this.book, i)
      if (!row) throw Error('缺少原文章节')
      this.cache.set(i, JSON.parse(String(row.body)))
    }
    return this.cache.get(i)!
  }
  locate(anchor: Anchor): Interval {
    const point = (section: number, key: string, id: string, offset: number) => {
      const s = this.section(section),
        block = s.blocks.findIndex((b) => b.id === id)
      if (
        s.key !== key ||
        block < 0 ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > s.blocks[block].text.length
      )
        throw Error('原文定位待核对')
      return { section, block, offset }
    }
    const from = point(anchor.section, anchor.key, anchor.start, anchor.a)
    const to = point(
      anchor.endSection ?? anchor.section,
      anchor.endKey ?? anchor.key,
      anchor.end,
      anchor.b,
    )
    if (
      anchor.hash !== this.hash ||
      compare(from, to) >= 0 ||
      !anchor.quote ||
      this.anchor(from, to).quote !== anchor.quote
    )
      throw Error('高亮与原文不匹配')
    return { from, to }
  }
  anchor(from: Point, to: Point): Anchor {
    const slices: NonNullable<Anchor['segments']> = []
    for (let i = from.section; i <= to.section; i++) {
      const section = this.section(i),
        blocks = section.blocks
      if (!blocks.length) continue
      const first = i === from.section ? from.block : 0,
        last = i === to.section ? to.block : blocks.length - 1
      const a = i === from.section ? from.offset : 0,
        b = i === to.section ? to.offset : blocks[last].text.length
      const quote = blocks
        .slice(first, last + 1)
        .map((block, j) => block.text.slice(j === 0 ? a : 0, first + j === last ? b : undefined))
        .join('')
      slices.push({
        section: i,
        key: section.key,
        start: blocks[first].id,
        end: blocks[last].id,
        a,
        b,
        quote,
      })
    }
    const first = slices[0],
      last = slices.at(-1)!
    return {
      ...first,
      hash: this.hash,
      end: last.end,
      b: last.b,
      quote: slices.map((s) => s.quote).join(''),
      cfi: cfiAt(this.section(from.section).blocks[from.block], from.offset),
      endCfi: cfiAt(this.section(to.section).blocks[to.block], to.offset),
      ...(from.section !== to.section
        ? { endSection: last.section, endKey: last.key, segments: slices }
        : {}),
    }
  }
}

const marks = (db: DatabaseSync, book: string) =>
  db
    .prepare(
      "SELECT h.*,coalesce(i.reason,'') issue FROM highlights h LEFT JOIN highlight_issues i ON i.id=h.id WHERE h.book_id=? ORDER BY h.created,h.rowid",
    )
    .all(book) as unknown as Mark[]
function put(db: DatabaseSync, m: Mark) {
  db.prepare(
    `INSERT INTO highlights(id,book_id,anchor,body,color,tags,detail,created,updated,parent)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET anchor=excluded.anchor,body=excluded.body,
    color=excluded.color,tags=excluded.tags,detail=excluded.detail,created=excluded.created,updated=excluded.updated,parent=excluded.parent
    WHERE highlights.book_id=excluded.book_id`,
  ).run(
    m.id,
    m.book_id,
    m.anchor,
    m.body,
    m.color,
    m.tags,
    m.detail,
    m.created,
    m.updated,
    m.parent,
  )
  if (m.issue) db.prepare('INSERT OR REPLACE INTO highlight_issues VALUES(?,?)').run(m.id, m.issue)
  else db.prepare('DELETE FROM highlight_issues WHERE id=?').run(m.id)
}
function sourceFor(db: DatabaseSync, book: string) {
  const b = db.prepare('SELECT hash FROM books WHERE id=?').get(book)
  if (!b) throw Error('书籍不存在')
  return new Source(db, book, String(b.hash))
}
function clipped(
  source: Source,
  left: Point,
  right: Point,
  row: Mark,
  id: string,
): Mark | undefined {
  if (compare(left, right) >= 0) return
  const a = source.anchor(left, right)
  if (!a.quote.length) return
  return { ...row, anchor: JSON.stringify(a), id }
}
function repoint(
  db: DatabaseSync,
  source: Source,
  old: Mark,
  replacements: Mark[],
  fallback: string | null,
) {
  for (const kind of linkedKinds) {
    for (const e of db
      .prepare('SELECT id,anchor FROM ' + kind + ' WHERE book_id=? AND parent=?')
      .all(old.book_id, old.id)) {
      let target = fallback
      try {
        const at = source.locate(JSON.parse(String(e.anchor)))
        target =
          replacements.find((r) => contains(source.locate(JSON.parse(r.anchor)), at))?.id ??
          fallback
      } catch {
        /* Keep ambiguous relations with the surviving original annotation. */
      }
      if (target !== old.id)
        db.prepare('UPDATE ' + kind + ' SET parent=? WHERE id=?').run(target, e.id)
    }
  }
}
// Desktop drag selection may absorb an adjacent word separator. Compare the source
// endpoints after excluding only the leading/trailing whitespace of those same blocks.
function textBounds(range: Interval, quote: string): Interval {
  const from = {
    ...range.from,
    offset: range.from.offset + (quote.length - quote.trimStart().length),
  }
  const to = { ...range.to, offset: range.to.offset - (quote.length - quote.trimEnd().length) }
  return { from, to }
}
function paint(
  db: DatabaseSync,
  source: Source,
  incoming: Mark,
  candidates: Mark[],
  editing: boolean,
) {
  const anchor: Anchor = JSON.parse(incoming.anchor),
    range = source.locate(anchor)
  const hits = candidates
    .filter((m) => !m.issue)
    .flatMap((row) => {
      const area = source.locate(JSON.parse(row.anchor))
      return overlaps(area, range) ? [{ row, area }] : []
    })
  const bounds = textBounds(range, anchor.quote)
  const exact = hits.find(
    (h) => same(h.area, range) || same(textBounds(h.area, JSON.parse(h.row.anchor).quote), bounds),
  )
  if (
    !editing &&
    hits.length === 1 &&
    hits[0].row.color === incoming.color &&
    (exact || contains(hits[0].area, range))
  )
    return hits[0].row.id
  const survivor = exact || hits.find((h) => contains(range, h.area))
  const kept = survivor?.row
  const projected =
    range.from.section !== range.to.section
      ? source.anchor(range.from, range.to).segments
      : undefined
  const replacement: Mark = {
    ...(kept || incoming),
    color: incoming.color,
    updated: incoming.updated,
    anchor: exact
      ? exact.row.anchor
      : JSON.stringify({ ...anchor, ...(projected ? { segments: projected } : {}) }),
    ...(editing ? { body: incoming.body, tags: incoming.tags, detail: incoming.detail } : {}),
  }
  put(db, replacement)
  for (const { row, area } of hits) {
    if (row.id === replacement.id) continue
    const left = clipped(source, area.from, range.from, row, row.id)
    const right = clipped(source, range.to, area.to, row, left ? randomUUID() : row.id)
    const pieces = [left, right].filter((r): r is Mark => !!r)
    for (const p of pieces) put(db, p)
    repoint(db, source, row, [...pieces, replacement], pieces[0]?.id || replacement.id)
    if (pieces.length) continue
    if (row.body || row.tags || Object.keys(JSON.parse(row.detail)).some((k) => k !== '章节')) {
      put(db, { ...row, issue: '原高亮已被覆盖，保留原批注供核对' })
    } else db.prepare('DELETE FROM highlights WHERE id=?').run(row.id)
  }
  return replacement.id
}
function snapshot(db: DatabaseSync, book: string) {
  const edges: Edge[] = []
  for (const kind of linkedKinds)
    for (const r of db
      .prepare('SELECT id,parent FROM ' + kind + ' WHERE book_id=? AND parent IS NOT NULL')
      .all(book))
      edges.push({ kind, id: String(r.id), parent: String(r.parent) })
  return { marks: marks(db, book), edges }
}
type Change<T> = { before: T | null; after: T | null }
function changes<T extends { id: string }>(
  a: T[],
  b: T[],
  key: (v: T) => string = (v) => v.id,
): Change<T>[] {
  const left = new Map(a.map((v) => [key(v), v])),
    right = new Map(b.map((v) => [key(v), v]))
  return [...new Set([...left.keys(), ...right.keys()])].flatMap((k) => {
    const before = left.get(k) ?? null,
      after = right.get(k) ?? null
    return JSON.stringify(before) === JSON.stringify(after) ? [] : [{ before, after }]
  })
}
// All callers hold BEGIN IMMEDIATE for the mutation, journal and note edges together.
export function mutateHighlights(db: DatabaseSync, book: string, edit: () => void) {
  const before = snapshot(db, book)
  edit()
  const after = snapshot(db, book)
  const m = changes(before.marks, after.marks),
    e = changes(before.edges, after.edges, (v) => v.kind + v.id)
  if (!m.length && !e.length) return null
  const id = randomUUID()
  db.prepare('INSERT INTO highlight_undo VALUES(?,?,?)').run(
    id,
    book,
    JSON.stringify({ marks: m, edges: e }),
  )
  db.prepare(
    'DELETE FROM highlight_undo WHERE book_id=? AND rowid NOT IN (SELECT rowid FROM highlight_undo WHERE book_id=? ORDER BY rowid DESC LIMIT 80)',
  ).run(book, book)
  return id
}
export function saveHighlight(db: DatabaseSync, e: Entry) {
  const book = e.book_id,
    all = marks(db, book),
    existing = all.find((m) => m.id === e.id)
  const owner = db.prepare('SELECT book_id FROM highlights WHERE id=?').get(e.id)
  if (owner && owner.book_id !== book) throw Error('标记不属于本书')
  if (existing?.issue) throw Error('原记录待核对，请重新选择原文')
  const incoming: Mark = {
    ...e,
    anchor: JSON.stringify(e.anchor),
    detail: JSON.stringify(e.detail),
    issue: '',
  }
  if (existing) {
    const source = sourceFor(db, book)
    if (!same(source.locate(JSON.parse(existing.anchor)), source.locate(e.anchor)))
      throw Error('已有高亮的原文位置已变化')
  }
  if (
    existing &&
    existing.body === e.body &&
    existing.color === e.color &&
    existing.tags === e.tags &&
    existing.detail === incoming.detail
  )
    return null
  return mutateHighlights(db, book, () => paint(db, sourceFor(db, book), incoming, all, !!existing))
}
export function removeHighlight(db: DatabaseSync, id: string) {
  const m = db.prepare('SELECT book_id FROM highlights WHERE id=?').get(id)
  if (!m) return null
  return mutateHighlights(db, String(m.book_id), () => {
    for (const kind of linkedKinds)
      db.prepare('UPDATE ' + kind + ' SET parent=NULL WHERE parent=? AND book_id=?').run(
        id,
        m.book_id,
      )
    db.prepare('DELETE FROM highlights WHERE id=?').run(id)
  })
}
export function undoHighlight(db: DatabaseSync, book: string, token: string) {
  const journal = db
    .prepare('SELECT body FROM highlight_undo WHERE id=? AND book_id=?')
    .get(token, book)
  if (!journal) throw Error('此修改已撤销或已过期')
  const delta = JSON.parse(String(journal.body)) as { marks: Change<Mark>[]; edges: Change<Edge>[] }
  const current = snapshot(db, book)
  for (const { before, after } of delta.marks) {
    const row = current.marks.find((r) => r.id === (after || before)!.id) ?? null
    if (JSON.stringify(row) !== JSON.stringify(after))
      throw Error('标记已发生其他修改，请先撤销后续修改')
  }
  for (const { before, after } of delta.edges) {
    const edge = (after || before)!
    if (
      !linkedKinds.includes(edge.kind) ||
      !db
        .prepare('SELECT 1 FROM ' + edge.kind + ' WHERE id=? AND book_id=? AND parent IS ?')
        .get(edge.id, book, after?.parent ?? null)
    )
      throw Error('关联记录已变化')
  }
  for (const { before } of delta.marks) if (before) put(db, before)
  for (const { before, after } of delta.edges) {
    const e = (before || after)!
    db.prepare('UPDATE ' + e.kind + ' SET parent=? WHERE id=? AND book_id=?').run(
      before?.parent ?? null,
      e.id,
      book,
    )
  }
  for (const { before, after } of delta.marks)
    if (!before && after) {
      if (
        linkedKinds.some((k) =>
          db.prepare('SELECT 1 FROM ' + k + ' WHERE book_id=? AND parent=?').get(book, after.id),
        )
      )
        throw Error('此标记已有关联记录，请先撤销后续修改')
      db.prepare('DELETE FROM highlights WHERE id=?').run(after.id)
    }
  db.prepare('DELETE FROM highlight_undo WHERE id=?').run(token)
}
export function repairHighlights(db: DatabaseSync) {
  for (const b of db.prepare('SELECT DISTINCT book_id FROM highlights').all()) {
    const book = String(b.book_id),
      source = sourceFor(db, book)
    const ordered = marks(db, book)
      .filter((m) => !m.issue)
      .sort((a, b) => a.updated - b.updated)
    const valid: { row: Mark; area: Interval }[] = []
    for (const row of ordered) {
      try {
        valid.push({ row, area: source.locate(JSON.parse(row.anchor)) })
      } catch {
        put(db, { ...row, issue: '定位或引用与原文不符，保留待核对' })
      }
    }
    const pending = new Set(valid.map((v) => v.row.id))
    for (const { row, area } of valid) {
      if (
        valid.some(
          (other) =>
            other.row.id !== row.id &&
            Math.max(other.row.created, row.created) <= Math.min(other.row.updated, row.updated) &&
            overlaps(other.area, area) &&
            other.row.color !== row.color,
        )
      ) {
        put(db, { ...row, issue: '旧记录无法确定最后一次改色，保留待核对' })
        pending.delete(row.id)
        continue
      }
      const previous = marks(db, book).filter((m) => !pending.has(m.id) && !m.issue)
      const targetId = paint(db, source, row, previous, false)
      pending.delete(row.id)
      if (targetId === row.id) continue
      const target = marks(db, book).find((m) => m.id === targetId)!
      repoint(db, source, row, [target], targetId)
      if (row.body || row.tags || Object.keys(JSON.parse(row.detail)).some((k) => k !== '章节'))
        put(db, { ...row, issue: '已保留合并前的批注' })
      else db.prepare('DELETE FROM highlights WHERE id=?').run(row.id)
    }
  }
}
