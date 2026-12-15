import { parentPort, workerData } from 'node:worker_threads'
import { readFile } from 'node:fs/promises'
import * as cfb from 'cfb'
async function run() {
  const bin = await readFile(workerData.file || workerData)
  const doc = cfb.read(bin, { type: 'buffer' })
  if (cfb.find(doc, 'EncryptedPackage') || cfb.find(doc, 'EncryptionInfo'))
    throw Error('Office 文档已加密')
  const word = cfb.find(doc, 'WordDocument')
  if (!word) throw Error('此 OLE 文件不是 Word DOC')
  const data = Buffer.from(word.content as Uint8Array)
  if (data.length < 32 || data.readUInt16LE(0) !== 0xa5ec) throw Error('Word DOC 文档头无效')
  if (data.readUInt16LE(10) & 0x8100) throw Error('Word DOC 已加密')
  if (workerData.extract) {
    const Extractor = require('../vendor/word-extractor/word-ole-extractor.js')
    const Reader = require('../vendor/word-extractor/buffer-reader.js')
    const reader = new Reader(bin)
    await reader.open()
    const document = await new Extractor().extract(reader).finally(() => reader.close())
    const text = document.getBody()
    if (!text.trim()) throw Error('DOC 没有可提取的正文')
    return { text }
  }
  return { format: 'DOC' }
}
run()
  .then((result) => parentPort?.postMessage(result))
  .catch((e) => parentPort?.postMessage({ error: e.message }))
