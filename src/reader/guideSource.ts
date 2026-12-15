import type { GuideAnchor, Section } from '../model'

// A quote may move to another block, but only inside the same identified source section.
export function resolveGuideSource(
  section: Section,
  index: number,
  anchor: GuideAnchor,
): GuideAnchor | undefined {
  if (section.key !== anchor.key || !anchor.quote.trim()) return
  const matches = (text: string, at: number) =>
    text.slice(at, at + anchor.quote.length) === anchor.quote &&
    text.slice(0, at).endsWith(anchor.before) &&
    text.slice(at + anchor.quote.length).startsWith(anchor.after)
  const original = section.blocks.find((b) => b.id === anchor.start)
  if (original && matches(original.text, anchor.a)) return { ...anchor, section: index }
  let match: GuideAnchor | undefined
  for (const block of section.blocks) {
    let from = 0
    while (from < block.text.length) {
      const at = block.text.indexOf(anchor.quote, from)
      if (at < 0) break
      if (matches(block.text, at)) {
        if (match) return
        match = {
          hash: anchor.hash,
          key: section.key,
          section: index,
          start: block.id,
          end: block.id,
          a: at,
          b: at + anchor.quote.length,
          quote: anchor.quote,
          before: anchor.before,
          after: anchor.after,
        }
      }
      from = at + 1
    }
  }
  return match
}
