import type { Anchor, Book } from '../model'
export const textNodes = (el: Node) => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT),
    nodes: Text[] = []
  let n
  while ((n = walker.nextNode())) if (n.textContent?.length) nodes.push(n as Text)
  return nodes
}
const element = (n: Node) => (n.nodeType === 1 ? (n as Element) : n.parentElement)
export const findBlock = (n: Node) => element(n)?.closest<HTMLElement>('[data-block]')
export function point(el: Element, offset: number): [Node, number] | null {
  let left = offset
  for (const n of textNodes(el)) {
    if (left <= n.length) return [n, left]
    left -= n.length
  }
  return null
}
export function offsetIn(el: Element, node: Node, offset: number) {
  const r = document.createRange()
  r.selectNodeContents(el)
  r.setEnd(node, offset)
  return r.toString().length
}
// PDF notices and virtualization placeholders are outside the document text layer.
export function quotedText(range: Range, root: HTMLElement, separator = '') {
  const first = findBlock(range.startContainer),
    last = findBlock(range.endContainer)
  if (!first || !last) return ''
  if (first === last) return range.toString()
  const sections = Array.from(root.querySelectorAll<HTMLElement>('[data-section]')).filter((s) =>
    range.intersectsNode(s),
  )
  if (sections.some((s) => s.dataset.ready !== 'yes')) return ''
  return sections
    .flatMap((s) =>
      Array.from(s.querySelectorAll<HTMLElement>('[data-block]'))
        .filter((el) => range.intersectsNode(el))
        .map((el) =>
          (el.textContent || '').slice(
            el === first ? offsetIn(el, range.startContainer, range.startOffset) : 0,
            el === last ? offsetIn(el, range.endContainer, range.endOffset) : undefined,
          ),
        ),
    )
    .join(separator)
}
export function capture(range: Range, root: HTMLElement, book: Book): Anchor | null {
  if (range.collapsed || !root.contains(range.commonAncestorContainer)) return null
  const first = findBlock(range.startContainer),
    last = findBlock(range.endContainer),
    s = first?.closest<HTMLElement>('[data-section]'),
    end = last?.closest<HTMLElement>('[data-section]')
  const quote = quotedText(range, root)
  if (!first || !last || !s || !end || !quote.trim() || quote.length > 32000) return null
  const anchor: Anchor = {
    hash: book.hash,
    section: Number(s.dataset.section),
    key: s.dataset.key || '',
    start: first.dataset.block!,
    end: last.dataset.block!,
    a: offsetIn(first, range.startContainer, range.startOffset),
    b: offsetIn(last, range.endContainer, range.endOffset),
    quote,
    cfi: first.dataset.cfi,
  }
  const cfiAt = (el: HTMLElement, index: number) => {
    const runs: [number, number, string][] = JSON.parse(el.dataset.cfiRuns || '[]'),
      run = runs.find(([start, len]) => index >= start && index <= start + len)
    if (!run) return
    return run[2].replace(/:(\d+)\)$/, (_s, n) => ':' + (Number(n) + index - run[0]) + ')')
  }
  anchor.cfi = cfiAt(first, anchor.a) || anchor.cfi
  anchor.endCfi = cfiAt(last, anchor.b)
  if (s !== end) {
    anchor.endSection = Number(end.dataset.section)
    anchor.endKey = end.dataset.key
  }
  const page = first.closest<HTMLElement>('.pdfPage')
  if (page) {
    const clip = (n: number) => Math.min(1, Math.max(0, n))
    const fragments = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0)
    const boxes = Array.from(root.querySelectorAll<HTMLElement>('.pdfPage')).filter((p) =>
      range.intersectsNode(p),
    )
    const pages = boxes.slice(0, 128).map((p) => {
      const frame = p.getBoundingClientRect()
      const rects = fragments
        .filter(
          (r) =>
            r.top >= frame.top - 1 &&
            r.bottom <= frame.bottom + 1 &&
            r.left >= frame.left - 1 &&
            r.right <= frame.right + 1,
        )
        .slice(0, 2000)
        .map((r) => [
          clip((r.left - frame.left) / frame.width),
          clip((r.top - frame.top) / frame.height),
          clip(r.width / frame.width),
          clip(r.height / frame.height),
        ])
      return { section: Number(p.closest<HTMLElement>('[data-section]')!.dataset.section), rects }
    })
    anchor.rects = pages[0]?.rects
    if (pages.length > 1) anchor.pageRects = pages
  }
  return anchor
}
export function resolveAnchor(root: HTMLElement, a: Anchor, hash: string): Range | null {
  if (a.hash !== hash) return null
  const section = root.querySelector<HTMLElement>('[data-section="' + a.section + '"]'),
    endSection =
      a.endSection === undefined
        ? section
        : root.querySelector<HTMLElement>('[data-section="' + a.endSection + '"]')
  if (
    section?.dataset.key !== a.key ||
    !endSection ||
    (a.endKey && endSection.dataset.key !== a.endKey)
  )
    return null
  const find = (s: HTMLElement, id: string) =>
    s.querySelector('[data-block="' + CSS.escape(id) + '"]')
  const start = find(section, a.start),
    end = find(endSection, a.end)
  if (!start || !end) return null
  const from = point(start, a.a),
    to = point(end, a.b)
  if (!from || !to) return null
  const r = document.createRange()
  r.setStart(...from)
  r.setEnd(...to)
  return quotedText(r, root) === a.quote ? r : null
}
export { selectionKind as selectionType } from '../services/language'
export function floatingPoint(rect: DOMRect, width = 312, height = 83) {
  const x = Math.max(8, Math.min(innerWidth - width - 8, rect.left + rect.width / 2 - width / 2))
  const above = rect.top - height - 8,
    below = rect.bottom + 8
  if (above < 8 && below + height > innerHeight - 8) return { left: 82, top: 6, docked: true }
  return { left: x, top: above >= 8 ? above : below, docked: false }
}
