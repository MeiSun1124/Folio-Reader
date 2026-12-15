// Exercise the installed main process through the reader IPC. Remote URLs are handled in memory.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright'
import { aiPresets } from '../src/services/language.ts'

const profile = await mkdtemp(path.join(tmpdir(), 'folio-provider-zip-'))
const toRequests = [], fromRequests = []
const target = createServer((req, res) => {
  toRequests.push(req.url)
  res.end('{}')
})
const initial = createServer((req, res) => {
  fromRequests.push({ path: req.url, headers: req.headers })
  res.writeHead(307, { Location: 'http://127.0.0.1:' + target.address().port + '/models' })
  res.end()
})
const listen = (server) => new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
let app
try {
  assert.ok(process.env.FOLIO_EXECUTABLE)
  await listen(target)
  await listen(initial)
  const local = 'http://127.0.0.1:' + initial.address().port + '/v1'
  app = await electron.launch({
    executablePath: process.env.FOLIO_EXECUTABLE, args: [],
    env: {
      ...process.env, FOLIO_DATA_DIR: profile, OPENAI_ORG_ID: 'fixture-org', OPENAI_PROJECT_ID: 'fixture-project',
      OPENAI_API_KEY: 'fixture-environment-key', OPENAI_ADMIN_KEY: 'fixture-admin', OPENAI_WEBHOOK_SECRET: 'fixture-webhook',
      OPENAI_BASE_URL: 'https://unused.invalid', OPENAI_LOG: 'debug',
      OPENAI_CUSTOM_HEADERS: 'X-Account: fixture-extra\nAuthorization: Bearer fixture-override',
    },
  })
  const page = await app.firstWindow()
  const call = (op, value = null) => page.evaluate(([name, arg]) => window.folio.call(name, arg), [op, value])
  await page.getByText('Folio', { exact: true }).first().waitFor()
  assert.equal(await realpath(await app.evaluate(({ app }) => app.getPath('userData'))), await realpath(profile))
  await app.evaluate(async ({ dialog, session }, local) => {
    await session.defaultSession.enableNetworkEmulation({ offline: true })
    dialog.showMessageBox = async () => ({ response: 1 })
    const original = globalThis.fetch
    globalThis.observedProviderRequests = []
    globalThis.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      globalThis.observedProviderRequests.push({
        url: url.href, headers: Object.fromEntries(new Headers(init.headers)),
        redirect: init.redirect, credentials: init.credentials,
      })
      if (url.href === local + '/models') return original(url, init)
      if (url.pathname.endsWith('/models')) return Response.json({ data: [{ id: 'fixture' }] })
      if (url.pathname.endsWith('/responses'))
        return Response.json({
          object: 'response', status: 'completed', model: 'fixture',
          output: [{ type: 'message', content: [{ type: 'output_text', text: '测试', annotations: [] }] }],
        })
      if (url.pathname.endsWith('/chat/completions'))
        return Response.json({ model: 'fixture', choices: [{ message: { content: '测试' }, finish_reason: 'stop' }] })
      throw Error('Unrecognized synthetic request')
    }
  }, local)
  await page.getByRole('button', { name: /将样章加入书库/ }).click()
  await page.getByRole('button', { name: /Notes on the Tide.*Folio Studio EPUB/ }).waitFor()
  const [{ id }] = await call('list')
  const prefs = await call('prefs')
  async function select(kind, base, key) {
    prefs.language.ai = kind
    prefs.language.profiles[kind] = {
      name: aiPresets[kind].name, base, model: 'fixture', timeout: 10, stream: false,
      maxOutput: 256, thinking: 'default',
    }
    await call('savePrefs', prefs)
    if (key) await call('serviceKey', { service: kind, base, key })
  }
  for (const [kind, preset] of Object.entries(aiPresets)) {
    const base = kind === 'custom' ? aiPresets.openai.base : preset.base
    const key = kind === 'ollama' ? '' : 'fixture-' + kind
    await select(kind, base, key)
    assert.deepEqual(await call('models'), ['fixture'])
    await call('send', { id, prompt: 'Synthetic question.' })
    assert.equal((await call('messages', id)).at(-1).body, '测试')
    const result = await call('translate', { id: crypto.randomUUID(), text: 'A fixture.', engine: 'ai', force: true })
    assert.equal(result.text, '测试')
    const requests = await app.evaluate(() => globalThis.observedProviderRequests.splice(0))
    const inference = kind === 'openai' ? '/responses' : '/chat/completions'
    assert.deepEqual(requests.map((r) => r.url), ['/models', inference, inference].map((suffix) => base + suffix))
    for (const [index, request] of requests.entries()) {
      const expected = { accept: 'application/json' }
      if (index) expected['content-type'] = 'application/json'
      if (key) expected.authorization = 'Bearer ' + key
      if (kind === 'openai') {
        expected['openai-organization'] = 'fixture-org'
        expected['openai-project'] = 'fixture-project'
      }
      assert.deepEqual(request.headers, expected)
      assert.equal(request.redirect, 'error')
      assert.equal(request.credentials, 'omit')
    }
  }
  await select('custom', local, 'fixture-loopback')
  await assert.rejects(call('models'))
  assert.equal(fromRequests.length, 1)
  assert.equal(fromRequests[0].path, '/v1/models')
  assert.equal(fromRequests[0].headers.authorization, 'Bearer fixture-loopback')
  assert.equal(fromRequests[0].headers['openai-organization'], undefined)
  assert.equal(fromRequests[0].headers['openai-project'], undefined)
  assert.equal(toRequests.length, 0)
  console.log('PASS packaged provider isolation: 6 providers, 18 in-memory requests, loopback redirect 1/0, zero paid calls.')
} finally {
  if (app) await app.close()
  for (const server of [initial, target]) if (server.listening) await new Promise((resolve) => server.close(resolve))
  await rm(profile, { recursive: true, force: true })
}
