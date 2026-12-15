import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { orderPdf } from '../reader/pdfOrder'
import type { Block, Parsed, Section } from '../model'
GlobalWorkerOptions.workerSrc = new URL(worker, location.href).href
export function loadPdf(bytes: Uint8Array) {
  return getDocument({
    data: new Uint8Array(bytes),
    cMapUrl: 'folio://studio/pdf-assets/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: 'folio://studio/pdf-assets/standard_fonts/',
    wasmUrl: 'folio://studio/pdf-assets/wasm/',
    iccUrl: 'folio://studio/pdf-assets/iccs/',
    useSystemFonts: true,
    stopAtErrors: true,
    enableXfa: false,
  })
}
export async function parsePdf(file: File, progress: (n: number) => void): Promise<Parsed> {
  const task = loadPdf(new Uint8Array(await file.arrayBuffer()))
  const locked = new Promise<never>((_resolve, reject) => {
    task.onPassword = () => {
      reject(Error('password'))
      void task.destroy()
    }
  })
  const doc = await Promise.race([task.promise, locked]).catch((e) => {
    throw Error(
      /password|destroy|abort/i.test(String(e))
        ? 'PDF 已加密，请提供可合法阅读的未加密文件'
        : 'PDF 损坏或不受支持：' + String(e),
    )
  })
  try {
    if (doc.numPages > 4500) throw Error('PDF 页数超过解析限制')
    const metadata = await doc.getMetadata().catch(() => null),
      info = metadata?.info as { Title?: string; Author?: string } | undefined
    const sections: Section[] = [],
      labels = await doc.getPageLabels().catch(() => null),
      outline = await doc.getOutline().catch(() => null),
      titles = new Map<number, string>()
    async function toc(nodes: NonNullable<typeof outline>) {
      for (const n of nodes) {
        try {
          const dest = typeof n.dest === 'string' ? await doc.getDestination(n.dest) : n.dest
          if (dest) {
            const idx = typeof dest[0] === 'number' ? dest[0] : await doc.getPageIndex(dest[0])
            if (!titles.has(idx)) titles.set(idx, n.title)
          }
        } catch {
          /* stale outline */
        }
        if (n.items?.length) await toc(n.items)
      }
    }
    if (outline) await toc(outline)
    let cover = ''
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i),
        view = page.getViewport({ scale: 1 }),
        text = await page.getTextContent(),
        blocks: Block[] = []
      let rotated = !!view.rotation
      for (const item of text.items) {
        if (!('str' in item)) continue
        const tr = item.transform,
          [x, y] = view.convertToViewportPoint(tr[4], tr[5])
        if (Math.abs(tr[1]) > Math.abs(tr[0]) * 0.25) rotated = true
        blocks.push({
          id: 't' + blocks.length,
          tag: 'span',
          text: item.str,
          box: [
            x / view.width,
            (y - item.height) / view.height,
            item.width / view.width,
            item.height / view.height,
          ],
        })
      }
      const order = orderPdf(blocks, rotated)
      sections.push({
        key: 'page-' + i,
        title:
          (titles.get(i - 1) ? titles.get(i - 1) + ' · ' : '') +
          '第 ' +
          (labels?.[i - 1] || i) +
          ' 页',
        width: view.width,
        height: view.height,
        ...order,
      })
      if (i === 1) {
        try {
          const thumb = page.getViewport({ scale: 150 / view.width }),
            canvas = document.createElement('canvas')
          canvas.width = Math.ceil(thumb.width)
          canvas.height = Math.ceil(thumb.height)
          await page.render({ canvas, viewport: thumb }).promise
          cover = canvas.toDataURL('image/jpeg', 0.75)
        } catch {
          /* keep page readable even without a thumbnail */
        }
      }
      page.cleanup()
      progress(i / doc.numPages)
    }
    return {
      title: info?.Title || file.name.replace(/\.[^.]+$/, ''),
      author: info?.Author || '',
      cover,
      fixed: true,
      sections,
    }
  } finally {
    await task.destroy()
  }
}
