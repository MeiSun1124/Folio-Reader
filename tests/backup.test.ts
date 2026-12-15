import { verifySources } from '../desktop/files'
import { test, expect } from 'vitest'
import { mkdtemp, mkdir, writeFile, readFile, stat } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Library } from '../desktop/db'
import { stageRestore, writeBackup } from '../desktop/backup'
import type { Anchor } from '../src/model'
async function sample() {
  const base = await mkdtemp(path.join(tmpdir(), 'folio-backup-')),
    current = path.join(base, 'library'),
    lib = new Library(current),
    book = randomUUID(),
    bytes = Buffer.from('A coastal note.'),
    hash = createHash('sha256').update(bytes).digest('hex')
  await mkdir(path.join(current, 'files', book), { recursive: true })
  await writeFile(path.join(current, 'files', book, 'original.txt'), bytes)
  lib.insert(
    book,
    hash,
    'TXT',
    {
      title: 'Coast',
      author: 'Folio',
      cover: '',
      fixed: false,
      sections: [
        { key: 's', title: 'Shore', blocks: [{ id: 'b0', tag: 'p', text: 'A coastal note.' }] },
      ],
    },
    [{ role: 'original', name: 'original.txt', sha: hash }],
  )
  const a: Anchor = {
      hash,
      section: 0,
      key: 's',
      start: 'b0',
      end: 'b0',
      a: 2,
      b: 9,
      quote: 'coastal',
    },
    mark = randomUUID()
  lib.saveEntry('highlights', mark, book, a, '', '#ddb655', '', {}, null)
  lib.saveEntry('notes', randomUUID(), book, a, 'Related', '', 'test', {}, mark)
  return { base, current, lib, book, mark }
}
test('full and records-only backup retain exact source and note relations', async () => {
  const { base, current, lib, book, mark } = await sample()
  const prefs = lib.prefs()
  prefs.language = { ...prefs.language, ai: 'moonshotCN', engine: 'deepl' }
  lib.savePrefs(prefs)
  const undo = lib.db.prepare('SELECT * FROM highlight_undo ORDER BY id').all()
  expect(undo.length).toBeGreaterThan(0)
  for (const files of [true, false]) {
    const pack = path.join(base, files ? 'full.folio' : 'records.folio')
    await writeBackup(current, pack, files)
    expect((await stat(pack)).mode & 0o777).toBe(0o600)
    await expect(writeBackup(current, pack, files)).rejects.toMatchObject({ code: 'EEXIST' })
    const restored = await stageRestore(pack, base, current),
      second = new Library(path.join(base, restored.gen))
    expect(second.db.prepare('SELECT * FROM highlight_undo ORDER BY id').all()).toEqual(undo)
    expect(second.prefs().language).toEqual(prefs.language)
    expect(second.entries(book).find((e) => e.kind === 'notes')?.parent).toBe(mark)
    expect((await readFile(path.join(second.root, 'files', book, 'original.txt'))).toString()).toBe(
      'A coastal note.',
    )
    second.db.close()
  }
  lib.db.close()
})
test('modified rows or source bytes fail restore without touching the active book', async () => {
  const { base, current, lib, book } = await sample()
  for (const what of ['row', 'blob']) {
    const pack = path.join(base, what + '.folio')
    await writeBackup(current, pack, true)
    const bad = new DatabaseSync(pack)
    if (what === 'row')
      bad.prepare("UPDATE records SET body=replace(body,'Coast','Changed') WHERE tab='books'").run()
    else bad.prepare('UPDATE blobs SET data=?').run(Buffer.from('changed'))
    bad.close()
    await expect(stageRestore(pack, base, current)).rejects.toThrow()
    expect(lib.detail(book).book.title).toBe('Coast')
  }
  lib.db.close()
})

test('opening checks the managed original before trusting cached text anchors', async () => {
  const { lib, current, book } = await sample()
  try {
    await verifySources(lib, book)
    await writeFile(path.join(current, 'files', book, 'original.txt'), 'Altered sample')
    await expect(verifySources(lib, book)).rejects.toThrow('原文定位待修复')
  } finally {
    lib.db.close()
  }
})
