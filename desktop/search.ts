import type { DatabaseSync } from 'node:sqlite'
import type { Section } from '../src/model'
export function searchSections(db: DatabaseSync, id: string, query: string) {
  const rows = db
    .prepare(
      'SELECT idx,body FROM sections WHERE book_id=? AND instr(lower(search_text),lower(?))>0 ORDER BY idx',
    )
    .iterate(id, query)
  const hits = []
  for (const row of rows) {
    const s: Section = JSON.parse(String(row.body))
    for (const b of s.blocks) {
      const hay = b.text.toLocaleLowerCase(),
        needle = query.toLocaleLowerCase()
      let from = 0
      while (from < hay.length) {
        const i = hay.indexOf(needle, from)
        if (i < 0) break
        hits.push({
          section: Number(row.idx),
          block: b.id,
          offset: i,
          title: s.title,
          text: b.text.slice(Math.max(0, i - 32), i + query.length + 54),
        })
        if (hits.length >= 200) return hits
        from = i + Math.max(1, needle.length)
      }
    }
  }
  return hits
}
