import { test, expect } from 'vitest'
import { zipSync, strToU8 } from 'fflate'
import { mkdtemp, writeFile } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { inspectZip, identify } from '../desktop/archive'
import { calls } from '../src/contracts'
test('archive path and unsupported structure are rejected on real bytes', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'folio-archive-')),
    f = path.join(dir, 'test.zip'),
    sig = new AbortController().signal
  await writeFile(f, zipSync({ '../outside.txt': strToU8('fixture') }))
  await expect(inspectZip(f, sig)).rejects.toThrow()
  const data = zipSync({ 'inside.txt': strToU8('fixture') })
  await writeFile(f, data)
  await expect(identify(f, Buffer.from(data), '.docx', sig)).rejects.toThrow()
})
test('IPC parameters are limited to supported ids, colors and operations', () => {
  expect(calls.file.safeParse('../file').success).toBe(false)
  expect(
    calls.metadata.safeParse({ id: crypto.randomUUID(), field: 'hash', value: 'replacement' })
      .success,
  ).toBe(false)
})

test('parser accepts only its own main frame and result shape for the chosen format', async () => {
  const { parserSender, parseResult } = await import('../desktop/parser-messages')
  const url = 'folio://studio/parser.html',
    mainFrame = { url },
    sender = { mainFrame }
  const event = { sender, senderFrame: mainFrame }
  expect(parserSender(event as any, sender as any, url)).toBe(true)
  expect(parserSender({ ...event, senderFrame: { url } } as any, sender as any, url)).toBe(false)
  expect(parserSender(event as any, { mainFrame } as any, url)).toBe(false)
  expect(parserSender(event as any, sender as any, url + '?other')).toBe(false)
  const parsed = {
    title: 'Test',
    author: '',
    cover: '',
    fixed: false,
    sections: [{ key: 'p', title: 'Page', blocks: [{ id: 'b', tag: 'p', text: 'A note.' }] }],
  }
  expect(parseResult({ parsed }, 'EPUB')).toEqual({ parsed })
  expect(() => parseResult({ parsed: { ...parsed, sections: [{}] } }, 'EPUB')).toThrow()
  expect(() => parseResult({ parsed }, 'PPTX')).toThrow()
  expect(() => parseResult({ parsed, error: 'ambiguous' }, 'TXT')).toThrow()
})
