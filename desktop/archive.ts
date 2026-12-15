import { Worker } from 'node:worker_threads'
import path from 'node:path'
import { open } from 'node:fs/promises'
import yauzl from 'yauzl'
import type { Format } from '../src/model'
export async function inspectZip(file: string, signal: AbortSignal): Promise<Set<string>> {
  return new Promise((resolve, reject) =>
    yauzl.open(
      file,
      { lazyEntries: true, validateEntrySizes: true, strictFileNames: true },
      (err, zip) => {
        if (err || !zip) {
          reject(Error('压缩文档损坏'))
          return
        }
        const names = new Set<string>()
        let expanded = 0,
          finished = false
        const fail = (e: Error) => {
          if (finished) return
          finished = true
          zip.close()
          reject(e)
        }
        const cancel = () => fail(Error('已取消'))
        signal.addEventListener('abort', cancel, { once: true })
        zip.on('error', fail)
        zip.on('close', () => signal.removeEventListener('abort', cancel))
        zip.on('end', () => {
          if (!finished) {
            finished = true
            resolve(names)
          }
        })
        zip.on('entry', (entry: yauzl.Entry) => {
          const n = entry.fileName
          expanded += entry.uncompressedSize
          if (
            names.has(n) ||
            n.includes('\\') ||
            n.startsWith('/') ||
            n.split('/').includes('..') ||
            n.includes('\0')
          )
            return fail(Error('压缩包内的路径无效'))
          if (entry.isEncrypted()) return fail(Error('文件已加密或受 DRM 保护'))
          if (
            names.size >= 12000 ||
            expanded > 320 * 1024 ** 2 ||
            entry.uncompressedSize > 80 * 1024 ** 2 ||
            ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000
          )
            return fail(Error('压缩包超过安全限制或包含符号链接'))
          names.add(n)
          if (n.endsWith('/')) {
            zip.readEntry()
            return
          }
          zip.openReadStream(entry, (e, s) => {
            if (e || !s) return fail(Error('无法验证压缩内容'))
            let actual = 0
            s.on('error', fail)
            s.on('data', (b) => {
              actual += b.length
              if (actual > entry.uncompressedSize || signal.aborted) {
                s.destroy()
                fail(Error('解压大小不符或已取消'))
              }
            })
            s.on('end', () => {
              if (!finished) zip.readEntry()
            })
          })
        })
        if (signal.aborted) cancel()
        else zip.readEntry()
      },
    ),
  )
}
export async function identify(
  file: string,
  head: Buffer,
  ext: string,
  signal: AbortSignal,
): Promise<Format> {
  if (head.subarray(0, 4).equals(Buffer.from([80, 75, 3, 4]))) {
    const names = await inspectZip(file, signal)
    if ([...names].some((n) => /(?:^|\/)(?:vbaProject\.bin|activeX|embeddings)(?:$|\/)/i.test(n)))
      throw Error('文档包含宏或嵌入对象，请使用静态副本')
    if (names.has('META-INF/container.xml')) return 'EPUB'
    if (names.has('[Content_Types].xml') && names.has('word/document.xml')) return 'DOCX'
    if (names.has('[Content_Types].xml') && names.has('ppt/presentation.xml')) return 'PPTX'
    throw Error('无法识别此压缩文档')
  }
  if (head.subarray(0, 5).toString() === '%PDF-') return 'PDF'
  if (head.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1')
    return new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, 'identify-worker.cjs'), {
        workerData: file,
        resourceLimits: { maxOldGenerationSizeMb: 320 },
      })
      const done = (err?: Error) => {
        clearTimeout(t)
        signal.removeEventListener('abort', abort)
        void worker.terminate()
        if (err) reject(err)
        else resolve('DOC')
      }
      const abort = () => done(Error('已取消')),
        t = setTimeout(() => done(Error('DOC 结构检查超时')), 15000)
      signal.addEventListener('abort', abort, { once: true })
      worker.once('message', (v) => done(v.error ? Error(v.error) : undefined))
      worker.once('error', done)
    })
  if (head.subarray(60, 68).toString() === 'BOOKMOBI' && head.length >= 82) {
    const pos = head.readUInt32BE(78),
      fd = await open(file)
    const header = Buffer.alloc(40)
    try {
      const read = await fd.read(header, 0, 40, pos)
      if (read.bytesRead !== 40 || header.subarray(16, 20).toString() !== 'MOBI')
        throw Error('MOBI 记录头损坏')
    } finally {
      await fd.close()
    }
    if (header.readUInt16BE(12)) throw Error('电子书受 DRM 保护或已加密')
    return header.readUInt32BE(36) >= 8 ? 'AZW3' : 'MOBI'
  }
  const utf16 = (head[0] === 255 && head[1] === 254) || (head[0] === 254 && head[1] === 255)
  const preview = new TextDecoder(
    utf16 ? (head[0] === 255 ? 'utf-16le' : 'utf-16be') : 'utf-8',
  ).decode(head)
  if (
    /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<(?:[\w.-]+:)?FictionBook[\s>]/i.test(preview)
  )
    return 'FB2'
  if (['.txt', '.md', '.markdown'].includes(ext) && !/[\u0000-\u0008\u000e-\u001f]/.test(preview))
    return ext === '.txt' ? 'TXT' : 'Markdown'
  throw Error('文件损坏或格式不受支持')
}
