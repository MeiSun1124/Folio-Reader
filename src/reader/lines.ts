import { textNodes } from './anchors'
export type VisualLine = {
  section: number
  start: string
  offset: number
  end: number
  parts: { block: HTMLElement; from: number; to: number }[]
  left: number
  right: number
  top: number
  bottom: number
}
export function measureLines(root: HTMLElement): VisualLine[] {
  const viewport = root.getBoundingClientRect(),
    lines: VisualLine[] = []
  for (const slot of root.querySelectorAll<HTMLElement>('[data-section][data-ready=yes]')) {
    let blocks = Array.from(slot.querySelectorAll<HTMLElement>('[data-block]'))
    if (slot.querySelector('.pdfPage'))
      blocks.sort((a, b) => Number(a.dataset.readOrder) - Number(b.dataset.readOrder))
    for (const block of blocks) {
      const br = block.getBoundingClientRect()
      if (
        br.bottom < viewport.top - viewport.height ||
        br.top > viewport.bottom + viewport.height * 1.5 ||
        br.right < viewport.left - viewport.width ||
        br.left > viewport.right + viewport.width
      )
        continue
      let base = 0
      for (const node of textNodes(block)) {
        const range = document.createRange()
        let offset = 0,
          limit = node.length
        if (node.length > 4096 && !root.classList.contains('paged')) {
          const boundary = (y: number) => {
            let a = 0,
              b = node.length
            while (a < b) {
              const m = Math.floor((a + b) / 2)
              range.setStart(node, m)
              range.setEnd(node, m + 1)
              if (range.getBoundingClientRect().bottom < y) a = m + 1
              else b = m
            }
            return a
          }
          offset = boundary(viewport.top - viewport.height)
          limit = boundary(viewport.bottom + viewport.height * 1.5)
        }
        while (offset < limit) {
          range.setStart(node, offset)
          range.setEnd(node, offset + 1)
          const first = range.getBoundingClientRect()
          if (!first.height) {
            offset++
            continue
          }
          let lo = offset + 1,
            hi = limit
          while (lo < hi) {
            const mid = Math.ceil((lo + hi) / 2)
            range.setEnd(node, mid)
            const rs = range.getClientRects()
            if (rs.length === 1) lo = mid
            else hi = mid - 1
          }
          range.setEnd(node, lo)
          const r = range.getBoundingClientRect()
          if (r.width > 0.1 && r.height > 0.1) {
            const last = lines.at(-1),
              id = block.dataset.block!,
              section = Number(slot.dataset.section)
            const center = (r.top + r.bottom) / 2,
              same =
                last &&
                last.section === section &&
                Math.abs((last.top + last.bottom) / 2 - center) <
                  Math.max(2, Math.min(r.height, last.bottom - last.top) * 0.38) &&
                r.left <= last.right + Math.max(12, r.height * 1.6) &&
                r.right >= last.left - 4
            if (same) {
              last.left = Math.min(last.left, r.left)
              last.right = Math.max(last.right, r.right)
              last.top = Math.min(last.top, r.top)
              last.bottom = Math.max(last.bottom, r.bottom)
              const part = last.parts.at(-1)!
              if (part.block === block) part.to = base + lo
              else last.parts.push({ block, from: base + offset, to: base + lo })
              if (last.start === id) last.end = base + lo
            } else
              lines.push({
                section,
                start: id,
                offset: base + offset,
                end: base + lo,
                parts: [{ block, from: base + offset, to: base + lo }],
                left: r.left,
                right: r.right,
                top: r.top,
                bottom: r.bottom,
              })
          }
          offset = lo
        }
        base += node.length
      }
    }
  }
  return lines
}
