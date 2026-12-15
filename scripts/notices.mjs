import { readFile, readdir, mkdir, mkdtemp, rename, rm, writeFile, cp } from 'node:fs/promises'
import path from 'node:path'

const root = 'dist/resources'
await mkdir(root, { recursive: true })
const stage = await mkdtemp(path.join(root, '.notices-'))
const dir = path.join(stage, 'new'),
  old = path.join(stage, 'old')
await mkdir(dir)
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'))
const lines = ['# Folio · 第三方许可', '']
const fallbacks = {
  'remark-math': 'resources/licenses/remark-math-MIT.txt',
  'rehype-katex': 'resources/licenses/rehype-katex-MIT.txt',
  '@napi-rs/canvas-darwin-arm64': 'node_modules/@napi-rs/canvas/LICENSE',
  isarray: 'node_modules/isarray/README.md',
}
try {
  for (const [relative, p] of Object.entries(lock.packages)) {
    if (!relative || p.dev) continue
    let files
    try {
      files = await readdir(relative)
    } catch (err) {
      if (p.optional && err.code === 'ENOENT') continue
      throw err
    }
    const name = relative.split('node_modules/').at(-1)
    const dest = path.join(dir, relative.replaceAll('/', '_'))
    const licenses = files.filter((f) => /^(licen[sc]e|notice|copying|copyright)([._-]|$)/i.test(f))
    await mkdir(dest)
    if (licenses.length) {
      for (const f of licenses)
        await cp(path.join(relative, f), path.join(dest, f), { recursive: true })
    } else if (fallbacks[name]) {
      await cp(fallbacks[name], path.join(dest, 'LICENSE.txt'))
    } else {
      throw Error('Missing redistribution notice for ' + name + ' ' + p.version)
    }
    lines.push(name + ' ' + p.version + ' · ' + p.license + ' · ' + path.basename(dest))
  }
  for (const f of [
    'LICENSE-FreeDict.txt',
    'LICENSE-WordNet.md',
    'WNDB_License.txt',
    'ATTRIBUTION.md',
  ])
    await cp('resources/lexicon/' + f, path.join(dir, f))
  for (const f of ['KaTeX-fonts.txt', 'OFL-1.1.txt', 'liberation-fonts-1.07.4.tar.gz'])
    await cp('resources/licenses/' + f, path.join(dir, f))
  await cp('resources/licenses/inference', path.join(dir, 'inference'), { recursive: true })
  await cp('THIRD_PARTY_NOTICES.md', path.join(dir, 'THIRD_PARTY_NOTICES.md'))
  await cp('vendor/word-extractor/LICENSE', path.join(dir, 'word-extractor-MIT.txt'))
  await cp('node_modules/electron/dist/LICENSE', path.join(dir, 'Electron-MIT.txt'))
  await cp(
    'node_modules/electron/dist/LICENSES.chromium.html',
    path.join(dir, 'Chromium-LICENSES.html'),
  )
  await cp('.work/language/licenses', path.join(dir, 'translation-runtime'), { recursive: true })
  for (const f of ['LICENSE-CTranslate2.txt', 'LICENSE-SentencePiece.txt', 'README.md'])
    await cp('resources/translation/' + f, path.join(dir, 'translation-runtime', f))
  await cp('resources/translation/OPUS-NOTICE.txt', path.join(dir, 'OPUS-NOTICE.txt'))
  await writeFile(path.join(dir, 'INDEX.md'), lines.join('\n') + '\n')
  const target = path.join(root, 'licenses')
  let previous = false
  try {
    await rename(target, old)
    previous = true
  } catch (err) {
    if (err.code !== 'ENOENT') throw err
  }
  try {
    await rename(dir, target)
  } catch (err) {
    if (previous) await rename(old, target)
    throw err
  }
} finally {
  await rm(stage, { recursive: true, force: true })
}
