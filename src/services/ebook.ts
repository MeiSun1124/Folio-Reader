import { ZipReader, BlobReader, BlobWriter, TextWriter, configure } from '@zip.js/zip.js'
import { EPUB } from 'foliate-js/epub.js'
import { bookNavigation, sectionSemantics, type FragmentMap } from './epubNavigation'
import { blocksFrom, dataImage } from './content'
import type { Parsed, Section } from '../model'
configure({ useWebWorkers: false })
function nameOf(value: any): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(nameOf).filter(Boolean).join('、')
  if (value && typeof value === 'object')
    return nameOf(value.name || value['und'] || Object.values(value)[0])
  return ''
}
export async function ebook(
  file: File,
  format: string,
  progress: (n: number) => void,
): Promise<Parsed> {
  let book: any,
    loadImage: ((name: string) => Promise<Blob | null>) | undefined,
    zip: ZipReader<Blob> | undefined
  let epubText: ((n: string) => Promise<string | null>) | undefined,
    epubVersion = ''
  const infos: { section: Section; fragments: FragmentMap; semantic: string[] }[] = []
  try {
    if (format === 'EPUB') {
      zip = new ZipReader(new BlobReader(file))
      const entries = await zip.getEntries(),
        map = new Map(entries.filter((e) => !e.directory).map((e) => [e.filename, e]))
      const loadText = async (n: string) => {
        const item = map.get(n)
        return item ? item.getData!(new TextWriter()) : null
      }
      loadImage = async (n: string) => {
        const item = map.get(n)
        return item ? item.getData!(new BlobWriter()) : null
      }
      epubText = loadText
      const container = new DOMParser().parseFromString(
        (await loadText('META-INF/container.xml')) || '',
        'application/xml',
      )
      const opf = container.getElementsByTagNameNS('*', 'rootfile')[0]?.getAttribute('full-path')
      if (opf)
        epubVersion =
          new DOMParser()
            .parseFromString((await loadText(opf)) || '', 'application/xml')
            .documentElement.getAttribute('version') || ''
      const enc = await loadText('META-INF/encryption.xml')
      if (enc) {
        const xml = new DOMParser().parseFromString(enc, 'application/xml')
        if (
          xml.querySelector('parsererror') ||
          Array.from(xml.getElementsByTagNameNS('*', 'EncryptionMethod')).some(
            (e) =>
              !['http://www.idpf.org/2008/embedding', 'http://ns.adobe.com/pdf/enc#RC'].includes(
                e.getAttribute('Algorithm') || '',
              ),
          )
        )
          throw Error('EPUB 受 DRM 保护')
      }
      book = await new EPUB({
        loadText,
        loadBlob: loadImage,
        getSize: (n: string) => map.get(n)?.uncompressedSize || 0,
      }).init()
    } else if (format === 'FB2') {
      const { makeFB2 } = await import('foliate-js/fb2.js')
      book = await makeFB2(file)
    } else {
      const { MOBI } = await import('foliate-js/mobi.js')
      const { unzlibSync } = await import('fflate')
      book = await new MOBI({ unzlib: unzlibSync }).open(file)
    }
    const flatten = (nodes: any[]): any[] => nodes.flatMap((n) => [n, ...flatten(n.subitems || [])])
    const toc = flatten(book.toc || []),
      sections: Section[] = []
    const titles = new Map<number, string>()
    for (const t of toc) {
      try {
        const p = await book.resolveHref(t.href)
        if (p && !titles.has(p.index)) titles.set(p.index, nameOf(t.label))
      } catch {
        /* optional TOC entry */
      }
    }
    for (const [index, s] of book.sections.entries()) {
      let doc: Document = await s.createDocument()
      if (format === 'EPUB') {
        for (const a of doc.querySelectorAll('a[href]')) {
          const href = a.getAttribute('href') || ''
          if (!/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href))
            a.setAttribute('href', s.resolveHref(href))
        }
      } else if (doc.querySelector('img,image') && s.load) {
        try {
          const uri = await s.load()
          if (typeof uri === 'string' && uri.startsWith('blob:')) {
            const source = await (await fetch(uri)).text()
            const normalized = new DOMParser().parseFromString(source, 'text/html')
            for (const img of normalized.querySelectorAll('img[src]')) {
              const ref = img.getAttribute('src') || ''
              if (ref.startsWith('blob:'))
                img.setAttribute('src', await dataImage(await (await fetch(ref)).blob()))
            }
            doc = normalized
          }
        } catch {
          /* keep fallback text */
        }
      }

      if (!doc?.documentElement || doc.querySelector('parsererror')) throw Error('电子书章节损坏')
      if (loadImage) {
        for (const img of doc.querySelectorAll('img,image')) {
          const relative =
            img.getAttribute('src') ||
            img.getAttribute('href') ||
            img.getAttributeNS('http://www.w3.org/1999/xlink', 'href') ||
            ''
          if (!relative || /^(?:[a-z]+:|\/\/)/i.test(relative)) continue
          const image = await dataImage(await loadImage(s.resolveHref(relative)))
          if (image) {
            if (img.localName === 'img') img.setAttribute('src', image)
            else {
              const replacement = doc.createElement('img')
              replacement.setAttribute('src', image)
              img.parentElement?.replaceWith(replacement)
            }
          }
        }
      }
      const title =
        titles.get(index) ||
        doc.querySelector('h1,h2,h3,title')?.textContent?.trim() ||
        '第 ' + (index + 1) + ' 节'
      const fragments: FragmentMap = new Map(),
        blocks = blocksFrom(doc, s.cfi, epubText ? fragments : undefined)
      if (blocks.length) {
        const section = { key: String(s.id ?? index), title, blocks }
        sections.push(section)
        if (epubText) infos.push({ section, fragments, semantic: sectionSemantics(doc) })
      }
      progress((index + 1) / book.sections.length)
    }
    let cover = ''
    try {
      cover = await dataImage(await book.getCover?.())
    } catch {
      /* no usable cover */
    }
    return {
      title: nameOf(book.metadata?.title) || file.name.replace(/\.[^.]+$/, ''),
      author: nameOf(book.metadata?.author || book.metadata?.creator),
      cover,
      sections,
      fixed: false,
      ...(epubText
        ? {
            navigation: await bookNavigation(
              infos,
              book.resources,
              epubVersion,
              book.landmarks || [],
              epubText,
            ),
          }
        : {}),
    }
  } finally {
    book?.destroy?.()
    await zip?.close()
  }
}
