// Exercise the same macOS launch service Finder uses, with a private copy and profile.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { releaseZip } from '../scripts/macos-release.mjs'
const run = promisify(execFile)
const scratch = await realpath(await mkdtemp(path.join(os.tmpdir(), 'folio-launchservices-')))
const bundle = path.join(scratch, 'Folio.app')
const executable = path.join(bundle, 'Contents/MacOS/Folio')
const profile = path.join(scratch, 'profile')
await run('/usr/bin/ditto', ['-x', '-k', releaseZip, scratch])
await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle])
async function ownProcess() {
  const { stdout } = await run('/bin/ps', ['-axo', 'pid=,command='], {
    maxBuffer: 16 * 1024 * 1024,
  })
  for (const row of stdout.split('\n')) {
    const m = row.match(/^\s*(\d+)\s+(.*)$/)
    if (!m) continue
    const candidate = m[2].replace(/ -psn_\S+$/, '')
    if (candidate === executable || candidate.replace(/^\/var\//, '/private/var/') === executable)
      return Number(m[1])
  }
}
async function stop() {
  const pid = await ownProcess()
  if (!pid) return
  process.kill(pid, 'SIGTERM')
  for (let n = 0; n < 50; n++) {
    if (!(await ownProcess())) return
    await delay(120)
  }
  throw Error('Isolated test application did not exit')
}
try {
  for (let pass = 0; pass < 2; pass++) {
    await run('/usr/bin/open', ['-n', '-g', '--env', 'FOLIO_DATA_DIR=' + profile, bundle])
    let ok = false
    for (let n = 0; n < 70; n++) {
      if (await ownProcess()) {
        let db
        try {
          db = new DatabaseSync(path.join(profile, 'library', 'folio.sqlite'), { readOnly: true })
          ok = db.prepare('PRAGMA user_version').get().user_version === 3
        } catch {
        } finally {
          db?.close()
        }
        if (ok) break
      }
      await delay(150)
    }
    assert.ok(ok, 'LaunchServices started this private copy and initialized its library')
    await stop()
  }
  console.log(
    'PASS macOS LaunchServices opened the extracted application twice with the same isolated SQLite library.',
  )
} finally {
  await stop()
  await rm(scratch, { recursive: true, force: true })
}
