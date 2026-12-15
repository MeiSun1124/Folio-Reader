import path from 'node:path'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { releaseZip } from '../scripts/macos-release.mjs'
if (!process.env.FOLIO_EXECUTABLE) {
  const root = await mkdtemp(path.join(tmpdir(), 'folio-release-'))
  execFileSync('/usr/bin/ditto', ['-x', '-k', releaseZip, root])
  const app = path.join(root, 'Folio.app')
  execFileSync('/usr/bin/codesign', ['--verify', '--strict', '--deep', app])
  process.env.FOLIO_EXECUTABLE = path.join(app, 'Contents/MacOS/Folio')
}
if (process.argv.includes('--web')) process.env.FOLIO_LIVE_WEB = '1'
if (process.argv.includes('--dictionary')) process.env.FOLIO_LIVE_DICTIONARY = '1'
await import('./desktop.mjs')
await import('./ux.mjs')
await import('./continuity.mjs')
await import('./language-window.mjs')
if (process.env.FOLIO_TEST_KEYCHAIN === '1') await import('./packaged-provider.mjs')
