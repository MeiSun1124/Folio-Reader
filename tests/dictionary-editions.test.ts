import { test, expect } from 'vitest'
import { build } from 'esbuild'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { Library } from '../desktop/db'

test('upgrading the bundled lexicon refreshes a cached local definition in the same library', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'folio-editions-'))
  const lib = new Library(path.join(root, 'library'))
  const require = createRequire(import.meta.url)
  try {
    for (const gloss of ['Old dial.', 'Revised dial.']) {
      const edition = path.join(root, gloss),
        resources = path.join(edition, 'resources')
      await mkdir(resources, { recursive: true })
      const file = path.join(resources, 'lexicon.sqlite'),
        db = new DatabaseSync(file)
      db.exec(`CREATE TABLE senses(word,pos,ipa,sense); CREATE TABLE definitions(id,definition,example);
        CREATE TABLE wiki(word,body); CREATE TABLE forms(form,lemma,label,pos);
        CREATE TABLE bilingual(word,pos,ipa,chinese,english);
        INSERT INTO senses VALUES('testdial','n','','one');`)
      db.prepare("INSERT INTO definitions VALUES('one',?,'[]')").run(gloss)
      db.close()
      const bytes = await readFile(file)
      await writeFile(
        path.join(resources, 'lexicon.json'),
        JSON.stringify({
          version: 'same-label',
          size: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
        }),
      )
      const outfile = path.join(edition, 'desktop/dictionary.cjs')
      await build({
        entryPoints: ['desktop/dictionary.ts'],
        outfile,
        platform: 'node',
        format: 'cjs',
        bundle: true,
      })
      const { lookup } = require(outfile)
      expect((await lookup(lib, 'testdial', 'local')).english).toContain(gloss)
      expect((await lookup(lib, 'testdial', 'local')).status).toBe('来自词典缓存')
    }
    expect(lib.db.prepare('SELECT count(*) n FROM dictionary_cache').get()?.n).toBe(2)
  } finally {
    lib.db.close()
  }
})
