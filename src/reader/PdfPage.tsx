import React, { useEffect, useRef, useState } from 'react'
import { TextLayer } from 'pdfjs-dist'
import { pdfGuideBands } from './pdfOrder'
import { loadPdf } from '../services/pdf'
import type { Section } from '../model'
import { api, errText } from '../ui'
let cached: { id: string; promise: Promise<ReturnType<typeof loadPdf>> } | null = null
function documentFor(id: string) {
  if (cached?.id !== id) {
    releasePdf()
    cached = { id, promise: api.call('file', id).then((b) => loadPdf(b)) }
  }
  return cached.promise.then((task) => task.promise)
}
export function releasePdf() {
  if (cached) {
    void cached.promise.then((d) => d.destroy()).catch(() => {})
    cached = null
  }
}
export function PdfPage({
  id,
  index,
  section,
  zoom,
  ready,
}: {
  id: string
  index: number
  section: Section
  zoom: number
  ready: () => void
}) {
  const outer = useRef<HTMLDivElement>(null),
    layer = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    [width, setWidth] = useState(0),
    [error, setError] = useState('')
  useEffect(() => {
    const el = outer.current!
    const ob = new ResizeObserver(() => setWidth(el.clientWidth))
    ob.observe(el)
    return () => ob.disconnect()
  }, [])
  const scale = width ? Math.max(0.2, Math.min(2, width / (section.width || 600))) * zoom : 1
  useEffect(() => {
    if (!width) return
    let dead = false,
      render: { cancel: () => void } | undefined,
      textLayer: TextLayer | undefined
    const host = layer.current!,
      surface = canvas.current!
    host.dataset.rendered = 'pending'
    host.replaceChildren()
    ;(async () => {
      const doc = await documentFor(id)
      if (dead) return
      const page = await doc.getPage(index + 1)
      if (dead) return
      const viewport = page.getViewport({ scale }),
        hi = Math.min(2, devicePixelRatio, Math.sqrt(12000000 / (viewport.width * viewport.height)))
      surface.width = Math.max(1, Math.floor(viewport.width * hi))
      surface.height = Math.max(1, Math.floor(viewport.height * hi))
      const job = page.render({ canvas: surface, viewport, transform: [hi, 0, 0, hi, 0, 0] })
      render = job
      const text = await page.getTextContent()
      if (dead) return
      textLayer = new TextLayer({ textContentSource: text, container: host, viewport })
      await Promise.all([textLayer.render(), job.promise])
      if (dead) return
      const fragment = document.createDocumentFragment()
      const bands = pdfGuideBands(section)
      for (const [order, b] of section.blocks.entries()) {
        const el = textLayer.textDivs[Number(b.id.slice(1))]
        if (el && el.textContent === b.text) {
          el.dataset.block = b.id
          el.dataset.readOrder = String(order)
          const band = bands.get(b.id)
          if (band) {
            el.dataset.bandLeft = String(band[0])
            el.dataset.bandRight = String(band[1])
          }
          fragment.append(el)
        }
      }
      host.replaceChildren(fragment)
      host.dataset.rendered = 'yes'
      ready()
    })().catch((e) => {
      if (!dead) {
        host.dataset.rendered = 'error'
        setError(errText(e))
        ready()
      }
    })
    return () => {
      dead = true
      render?.cancel()
      textLayer?.cancel()
    }
  }, [id, index, section, scale, width, ready])
  return (
    <div ref={outer} className="pdfOuter">
      {!section.blocks.length && (
        <p className="pdfNotice">此页没有可提取的文字。扫描页可查看原图，OCR 尚未支持。</p>
      )}
      {section.order === 'manual' && (
        <p className="pdfNotice">版面顺序不明确，可点击文字行手动定位。</p>
      )}
      {error && <p className="pdfNotice">{error}</p>}
      <div
        className="pdfPage"
        data-order={section.order}
        style={
          {
            width: (section.width || 600) * scale,
            height: (section.height || 800) * scale,
            '--total-scale-factor': scale,
            '--scale-round-x': '1px',
            '--scale-round-y': '1px',
          } as React.CSSProperties
        }
      >
        <canvas ref={canvas} />
        <div ref={layer} className="textLayer" />
      </div>
    </div>
  )
}
