import { ebook } from './services/ebook'
import type {} from './contracts'
window.ingest.start(async ({ bytes, format, name }) => {
  try {
    const file = new File([new Uint8Array(bytes)], name)
    if (format === 'PPTX') {
      window.ingest.finish({ paper: await (await import('./services/slides')).prepareSlides(file) })
      return
    }
    const parsed =
      format === 'PDF'
        ? await (await import('./services/pdf')).parsePdf(file, window.ingest.progress)
        : ['DOCX', 'TXT', 'Markdown'].includes(format)
          ? await (await import('./services/documents')).parseFlow(file, format)
          : await ebook(file, format, window.ingest.progress)
    window.ingest.finish({ parsed })
  } catch (e) {
    window.ingest.finish({ error: '解析失败：' + (e instanceof Error ? e.message : String(e)) })
  }
})
