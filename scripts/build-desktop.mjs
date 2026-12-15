import { build } from 'esbuild'
import { cp, mkdir, rm, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
for (const dir of ['dist/desktop', 'dist/resources'])
  await rm(dir, { recursive: true, force: true })
await build({
  entryPoints: [
    'desktop/main.ts',
    'desktop/identify-worker.ts',
    'desktop/insert-worker.ts',
    'desktop/search-worker.ts',
    'desktop/transfer-worker.ts',
    'desktop/preload.ts',
    'desktop/parser-preload.ts',
  ],
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  outExtension: { '.js': '.cjs' },
  outdir: 'dist/desktop',
  external: ['electron'],
  logLevel: 'warning',
})
await mkdir('dist/resources', { recursive: true })
await cp('tests/fixtures/Tide Notes.epub', 'dist/resources/Tide Notes.epub')

for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs'])
  await cp('node_modules/pdfjs-dist/' + dir, 'dist/ui/pdf-assets/' + dir, { recursive: true })
import { execFileSync } from 'node:child_process'
execFileSync('python3', ['scripts/translation-assets.py', '--verify'], { stdio: 'inherit' })
execFileSync('python3', ['scripts/lexicon.py'], { stdio: 'inherit' })
await import('./notices.mjs')
await cp('.work/language/folio-translate', 'dist/resources/translation/folio-translate', {
  recursive: true,
  verbatimSymlinks: true,
})
const manifest = JSON.parse(await readFile('resources/translation/model.json', 'utf8'))
for (const file of manifest.files) {
  const data = await readFile(path.join('.work/language/model', file.name))
  if (data.length !== file.size || createHash('sha256').update(data).digest('hex') !== file.sha256)
    throw Error('Invalid translation model component: ' + file.name)
  const dest = path.join('dist/resources/translation/model', file.name)
  await mkdir(path.dirname(dest), { recursive: true })
  await cp(path.join('.work/language/model', file.name), dest)
}
