import { randomUUID } from 'node:crypto'
import type { Library } from './db'
import type { Metrics } from '../src/model'
export function pulse(lib: Library, id: string, seconds: number, words: number) {
  lib.db
    .prepare('INSERT INTO reading_sessions VALUES(?,?,?,?,?)')
    .run(randomUUID(), id, Date.now(), seconds, words)
}
export function metrics(lib: Library): Metrics[] {
  const days = new Map<string, Metrics>()
  const key = (d: Date) =>
    [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-')
  for (let i = 27; i >= 0; i--) {
    const d = new Date()
    d.setDate(d.getDate() - i)
    const day = key(d)
    days.set(day, { day, seconds: 0, words: 0, vocab: 0, grammar: 0 })
  }
  for (const t of ['reading_sessions', 'vocabulary', 'grammar_entries']) {
    const cols = t === 'reading_sessions' ? 'sum(seconds) seconds,sum(words) words' : 'count(*) n'
    for (const r of lib.db
      .prepare(
        "SELECT strftime('%Y-%m-%d',created/1000,'unixepoch','localtime') day," +
          cols +
          ' FROM ' +
          t +
          ' WHERE created>=? GROUP BY day',
      )
      .all(Date.now() - 29 * 86400000)) {
      const d = days.get(String(r.day))
      if (!d) continue
      if (t === 'reading_sessions') {
        d.seconds = Number(r.seconds)
        d.words = Number(r.words)
      } else if (t === 'vocabulary') d.vocab = Number(r.n)
      else d.grammar = Number(r.n)
    }
  }
  return [...days.values()]
}
