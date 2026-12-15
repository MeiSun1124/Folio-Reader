import type { Prefs } from '../model'
import type { VisualLine } from './lines'

export function guideBand(root: HTMLElement, line: VisualLine, prefs: Prefs) {
  const viewport = root.getBoundingClientRect(),
    width = root.clientWidth
  if (prefs.guideWidth === 'panel') return { x: 0, w: width }
  const block = line.parts[0].block
  let left: number, right: number
  const page = block.closest('.pdfPage')
  if (page) {
    const rect = page.getBoundingClientRect()
    left = rect.left + Number(block.dataset.bandLeft ?? 0) * rect.width
    right = rect.left + Number(block.dataset.bandRight ?? 1) * rect.width
  } else {
    // CSS returns one block box per fragment in a multi-column / paged article.
    const box =
      Array.from(block.getClientRects()).find(
        (r) =>
          r.left < line.right && r.right > line.left && r.top < line.bottom && r.bottom > line.top,
      ) ?? block.getBoundingClientRect()
    left = box.left
    right = box.right
  }
  left = Math.max(0, Math.min(width, left - viewport.left))
  right = Math.max(left, Math.min(width, right - viewport.left))
  const content = right - left
  if (prefs.guideWidth === 'body') return { x: left, w: content }
  const w = Math.max(content, (width * prefs.guidePercent) / 100)
  return { x: Math.max(0, Math.min(width - w, (left + right - w) / 2)), w }
}

// When a multi-line selection crosses columns, overlapping custom bands must only shade each pixel once.
export function maskBands(rows: { x: number; w: number; y: number; h: number }[]) {
  const edges = [...new Set(rows.flatMap((r) => [r.x, r.x + r.w]))].sort((a, b) => a - b)
  return edges.slice(1).flatMap((right, i) => {
    const left = edges[i],
      covering = rows.filter((r) => r.x < right && r.x + r.w > left)
    if (!covering.length) return []
    return [
      {
        x: left,
        w: right - left,
        top: Math.min(...covering.map((r) => r.y)),
        bottom: Math.max(...covering.map((r) => r.y + r.h)),
      },
    ]
  })
}
