import path from 'node:path'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, cp, writeFile, rename } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { packager } from '@electron/packager'
import { minimumMacOS, releaseDirectory, releaseZip, zipName } from './macos-release.mjs'

const require = createRequire(import.meta.url)
const pkg = require('../package.json')
const electronVersion = require('electron/package.json').version
if (existsSync(releaseDirectory))
  throw Error('A frozen candidate already exists. Build in a fresh source export.')

const parent = path.dirname(releaseDirectory)
await mkdir(parent, { recursive: true })
const pending = await mkdtemp(path.join(parent, '.candidate-'))
const input = path.join(pending, 'input')
try {
  for (const dir of ['ui', 'desktop', 'resources'])
    await cp(path.join('dist', dir), path.join(input, 'dist', dir), {
      recursive: true,
      verbatimSymlinks: true,
    })
  await writeFile(
    path.join(input, 'package.json'),
    JSON.stringify({
      name: pkg.name, productName: 'Folio', version: pkg.version,
      main: pkg.main, description: pkg.description,
    }),
  )
  const cachedRuntime = path.resolve('.work/electron')
  const hasRuntime = existsSync(path.join(cachedRuntime, 'electron-v' + electronVersion + '-darwin-' + process.arch + '.zip'))
  const [folder] = await packager({
    dir: input,
    out: pending,
    name: 'Folio',
    appBundleId: 'studio.folio.reader',
    appCategoryType: 'public.app-category.education',
    platform: 'darwin',
    arch: process.arch,
    electronVersion,
    ...(hasRuntime ? { electronZipDir: cachedRuntime } : {}),
    asar: false,
    prune: false,
    icon: path.resolve('resources/Folio.icns'),
    extendInfo: {
      NSHumanReadableCopyright: 'Folio Reading Studio',
      CFBundleDisplayName: 'Folio',
      LSMinimumSystemVersion: minimumMacOS,
    },
    extendHelperInfo: { LSMinimumSystemVersion: minimumMacOS },
  })
  await rm(input, { recursive: true })
  const app = path.join(folder, 'Folio.app')
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' })
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' })
  execFileSync('/usr/bin/ditto', [
    '-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--keepParent', app, path.join(pending, zipName),
  ])
  // The directory rename exposes only a complete candidate and preserves an existing nonempty one.
  await rename(pending, releaseDirectory)
  console.log(releaseZip)
} finally {
  await rm(pending, { recursive: true, force: true })
}
