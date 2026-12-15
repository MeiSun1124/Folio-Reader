import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
const dir = await mkdtemp(path.join(tmpdir(), 'folio-redirect-'))
// Bundle the exact main-process client, substituting only the consent dialog of this test.
await build({
  stdin: {
    contents:
      "export { Assistant } from './desktop/ai'; export { Library } from './desktop/db'; export { profileFor } from './src/services/language'",
    resolveDir: process.cwd(),
  },
  outfile: path.join(dir, 'check.cjs'),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  plugins: [
    {
      name: 'mock-ui',
      setup(b) {
        b.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'mock' }))
        b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
          contents:
            'export const dialog={showMessageBox:async()=>({response:1})};export const app={},safeStorage={},shell={},clipboard={};',
        }))
      },
    },
  ],
})
const { Assistant, Library, profileFor } = createRequire(import.meta.url)(
  path.join(dir, 'check.cjs'),
)
const lib = new Library(path.join(dir, 'library')),
  ai = new Assistant(lib, {})
let first = 0,
  second = 0
const to = createServer((_, res) => {
  second++
  res.end('{}')
})
const from = createServer((req, res) => {
  first++
  assert.equal(req.headers.authorization, 'Bearer local-fixture')
  assert.equal(req.headers['openai-organization'], undefined)
  res.writeHead(307, { Location: 'http://127.0.0.1:' + to.address().port + '/models' })
  res.end()
})
const listen = (s) => new Promise((ok, fail) => s.once('error', fail).listen(0, '127.0.0.1', ok))
try {
  await listen(to)
  await listen(from)
  const p = lib.prefs()
  p.language.ai = 'custom'
  p.language.profiles.custom = {
    ...profileFor(p),
    base: 'http://127.0.0.1:' + from.address().port + '/v1',
    model: 'fixture',
  }
  lib.savePrefs(p)
  ai.access.key = async () => 'local-fixture'
  await assert.rejects(ai.models())
  assert.equal(first, 1)
  assert.equal(second, 0)
  console.log(
    'PASS HTTP 307: 1 authorized loopback request, 0 requests to redirect target, 0 external calls',
  )
} finally {
  from.close()
  to.close()
  lib.db.close()
}
