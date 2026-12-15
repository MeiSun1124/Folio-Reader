import { readFile, writeFile, mkdir, access } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { version } = require('electron/package.json')
const file = 'electron-v' + version + '-darwin-' + process.arch + '.zip'
const zip = path.resolve('.work/electron', file)
await mkdir(path.dirname(zip), { recursive: true })
try {
  await access(zip)
} catch {
  execFileSync(
    '/usr/bin/curl',
    [
      '-fLsS',
      '--retry',
      '2',
      '-o',
      zip,
      'https://github.com/electron/electron/releases/download/v' + version + '/' + file,
    ],
    { stdio: 'inherit' },
  )
}
const sum = createHash('sha256')
  .update(await readFile(zip))
  .digest('hex')
if (sum !== require('electron/checksums.json')[file]) throw Error('Electron SHA-256 校验失败')
const dest = path.resolve('node_modules/electron/dist')
await mkdir(dest, { recursive: true })
execFileSync('/usr/bin/ditto', ['-x', '-k', zip, dest])
await writeFile('node_modules/electron/path.txt', 'Electron.app/Contents/MacOS/Electron')
console.log('Verified Electron', version, sum)
