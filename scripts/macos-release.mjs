import path from 'node:path'
import { createRequire } from 'node:module'

const { version } = createRequire(import.meta.url)('../package.json')
export const minimumMacOS = '14.0'
export const releaseDirectory = path.resolve('release', version, 'final')
export const zipName = 'Folio-' + version + '-macOS-' + process.arch + '.zip'
export const releaseZip = path.join(releaseDirectory, zipName)
