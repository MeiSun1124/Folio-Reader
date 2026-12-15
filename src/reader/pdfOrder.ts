import type { Block, Section } from '../model'
export function orderPdf(
  blocks: Block[],
  rotated = false,
): { blocks: Block[]; order: Section['order'] } {
  const text = blocks.filter((b) => b.text.trim() && b.box)
  const byRow = (a: Block, b: Block) =>
    Math.abs(a.box![1] - b.box![1]) < 0.005 ? a.box![0] - b.box![0] : a.box![1] - b.box![1]
  const full = [...text].sort(byRow)
  if (rotated || text.length === 0) return { blocks: full, order: rotated ? 'manual' : 'normal' }
  const candidate = columnGroups(full)
  if (!candidate) return { blocks: full, order: 'normal' }
  const { left, right, cross } = candidate
  if (cross.length > Math.max(4, text.length * 0.14)) return { blocks: full, order: 'manual' }
  const bands: Block[] = []
  let li = 0,
    ri = 0
  for (const separator of cross) {
    const y = separator.box![1]
    while (left[li] && left[li].box![1] < y) bands.push(left[li++])
    while (right[ri] && right[ri].box![1] < y) bands.push(right[ri++])
    bands.push(separator)
  }
  return { blocks: [...bands, ...left.slice(li), ...right.slice(ri)], order: 'columns' }
}

function columnGroups(full: Block[]) {
  let candidate: { left: Block[]; right: Block[]; cross: Block[]; score: number } | undefined
  for (let i = 34; i <= 66; i += 2) {
    const split = i / 100,
      left: Block[] = [],
      right: Block[] = [],
      cross: Block[] = []
    for (const b of full) {
      const [x, , w] = b.box!
      if (x + w < split - 0.006) left.push(b)
      else if (x > split + 0.006) right.push(b)
      else cross.push(b)
    }
    if (left.length < 3 || right.length < 3) continue
    const overlap =
      Math.min(left.at(-1)!.box![1], right.at(-1)!.box![1]) -
      Math.max(left[0].box![1], right[0].box![1])
    if (overlap < 0.035) continue
    const score = Math.min(left.length, right.length) - cross.length * 2 - Math.abs(0.5 - split)
    if (!candidate || score > candidate.score) candidate = { left, right, cross, score }
  }
  return candidate
}

type Band = [number, number]
export function pdfGuideBands(section: Section) {
  const ranges = new Map<string, Band>()
  const blocks = section.blocks.filter((b) => b.box && b.text.trim())
  // Sparse and ambiguous pages have no defensible text-column width.
  if (
    section.order === 'manual' ||
    new Set(blocks.map((b) => Math.round(b.box![1] * 200))).size < 3
  )
    return ranges
  const assign = (items: Block[]) => {
    if (!items.length) return
    const band: Band = [1, 0]
    for (const { box } of items) {
      band[0] = Math.min(band[0], box![0])
      band[1] = Math.max(band[1], box![0] + box![2])
    }
    if (band[1] <= band[0]) return
    items.forEach((b) => ranges.set(b.id, band))
  }
  assign(blocks)
  if (section.order === 'columns') {
    const groups = columnGroups([...blocks].sort((a, b) => a.box![1] - b.box![1]))
    if (!groups || groups.cross.length > Math.max(4, blocks.length * 0.14))
      return new Map<string, Band>()
    assign(groups.left)
    assign(groups.right)
  }
  return ranges
}
