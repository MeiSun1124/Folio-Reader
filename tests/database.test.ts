import { afterEach, expect, test } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Library } from '../desktop/db'
const libs: Library[] = []
afterEach(() => {
  for (const l of libs.splice(0)) l.db.close()
})
test('duplicate content rolls back the complete second import', () => {
  const l = new Library(mkdtempSync(path.join(tmpdir(), 'folio-db-')))
  libs.push(l)
  const p = {
    title: 'Test',
    author: 'Writer',
    fixed: false,
    cover: '',
    sections: [
      { key: 'p', title: 'Start', blocks: [{ id: 'b0', tag: 'p', text: 'First chapter.' }] },
    ],
  }
  l.insert('original', 'hash', 'EPUB', p, [])
  expect(() => l.insert('copy', 'hash', 'EPUB', p, [])).toThrow()
  expect(l.list()).toHaveLength(1)
  expect(l.search('original', 'chapter')[0].block).toBe('b0')
})
