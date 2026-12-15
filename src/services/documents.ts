import type { Parsed, Section } from '../model'
import { blocksFrom } from './content'
export async function parseFlow(file: File, format: string): Promise<Parsed> {
  let html = '',
    title = file.name.replace(/\.[^.]+$/, ''),
    author = ''
  if (format === 'DOCX') {
    const mammoth = await import('mammoth/mammoth.browser.js')
    const arr = await file.arrayBuffer()
    html = (await mammoth.convertToHtml({ arrayBuffer: arr }, { externalFileAccess: false } as any))
      .value
    const { ZipReader, BlobReader, TextWriter } = await import('@zip.js/zip.js')
    const zip = new ZipReader(new BlobReader(file))
    try {
      const core = (await zip.getEntries()).find((e) => e.filename === 'docProps/core.xml')
      if (core && !core.directory) {
        const doc = new DOMParser().parseFromString(
          await core.getData(new TextWriter()),
          'application/xml',
        )
        title = doc.getElementsByTagNameNS('*', 'title')[0]?.textContent || title
        author = doc.getElementsByTagNameNS('*', 'creator')[0]?.textContent || ''
      }
    } finally {
      await zip.close()
    }
  } else {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const dec =
      bytes[0] === 0xff && bytes[1] === 0xfe
        ? 'utf-16le'
        : bytes[0] === 0xfe && bytes[1] === 0xff
          ? 'utf-16be'
          : 'utf-8'
    let txt: string
    try {
      txt = new TextDecoder(dec, { fatal: true }).decode(bytes)
    } catch {
      throw Error('无法识别文本编码，请转换为 UTF-8 或带 BOM 的 UTF-16')
    }
    if (format === 'Markdown') {
      const { marked } = await import('marked')
      html = await marked.parse(txt)
    } else {
      const d = document.implementation.createHTMLDocument()
      for (const part of txt
        .replaceAll('\r\n', '\n')
        .split(/\n\s*\n|\n/)
        .filter((s) => s.trim())) {
        const p = d.createElement('p')
        p.textContent = part
        d.body.append(p)
      }
      html = d.body.innerHTML
    }
  }
  const doc = new DOMParser().parseFromString(html, 'text/html'),
    blocks = blocksFrom(doc),
    sections: Section[] = []
  for (const b of blocks) {
    let s = sections.at(-1)
    if (!s || (/^h[12]$/.test(b.tag) && s.blocks.length) || s.blocks.length >= 150) {
      s = {
        key: 'part-' + sections.length,
        title: /^h[1-6]$/.test(b.tag) ? b.text : '第 ' + (sections.length + 1) + ' 节',
        blocks: [],
      }
      sections.push(s)
    }
    s.blocks.push({ ...b, id: 'b' + s.blocks.length })
  }
  return { title, author, cover: '', sections, fixed: false }
}
