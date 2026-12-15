import type { BookDetail, Place, Section } from '../model'

// Locations use UTF-16 source offsets, the same units as DOM Range and stored annotations.
export function weights(detail: Pick<BookDetail, 'toc' | 'navigation'>) {
  const all = detail.toc.map((s, i) => {
    const role = detail.navigation?.roles[i]
    return role === 'front' || role === 'back' ? 0 : s.length
  })
  return all.some(Boolean) ? all : detail.toc.map((s) => s.length)
}
export function sectionOffset(s: Section, block: string, offset: number) {
  let start = 0
  for (const b of s.blocks) {
    if (b.id === block) return start + Math.max(0, Math.min(b.text.length, offset))
    start += b.text.length
  }
  return 0
}
export function textProgress(sizes: number[], index: number, offset: number) {
  const total = sizes.reduce((a, b) => a + b, 0)
  return total
    ? (sizes.slice(0, index).reduce((a, b) => a + b, 0) + Math.min(offset, sizes[index] || 0)) /
        total
    : 0
}
export function progressTarget(sizes: number[], ratio: number) {
  let left = ratio * sizes.reduce((a, b) => a + b, 0),
    last = 0
  for (const [i, n] of sizes.entries()) {
    if (!n) continue
    last = i
    if (left < n) return { section: i, sourceOffset: Math.floor(left) }
    left -= n
  }
  return { section: last, sourceOffset: sizes[last] || 0 }
}
export function sourcePlace(s: Section, units: number): Pick<Place, 'block' | 'offset'> {
  for (const b of s.blocks) {
    if (units <= b.text.length) return { block: b.id, offset: units }
    units -= b.text.length
  }
  const last = s.blocks.at(-1)
  return { block: last?.id || '', offset: last?.text.length || 0 }
}

export function chooseChapter(
  nav: BookDetail['navigation'],
  section: number,
  block: string,
  offset: number,
) {
  let found: import('../model').TocNode | undefined
  // EPUB flow IDs are the stable b0, b1 … assigned in document order.
  const index = (id?: string) => (id ? Number(id.slice(1)) : -1)
  function visit(n: import('../model').TocNode) {
    if (
      n.section === section &&
      (index(n.block) < index(block) ||
        (index(n.block) === index(block) && (n.offset || 0) <= offset))
    )
      found = n
    n.children?.forEach(visit)
  }
  nav?.nodes.forEach(visit)
  return found
}
