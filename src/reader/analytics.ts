import { useEffect } from 'react'
import { api } from '../ui'
import { textNodes } from './anchors'
function visibleWords(root: HTMLElement) {
  const viewport = root.getBoundingClientRect(),
    words = new Set<string>()
  for (const block of root.querySelectorAll<HTMLElement>('[data-block]')) {
    const rect = block.getBoundingClientRect()
    if (
      rect.bottom <= viewport.top ||
      rect.top >= viewport.bottom ||
      rect.right <= viewport.left ||
      rect.left >= viewport.right
    )
      continue
    const prefix =
      (block.closest<HTMLElement>('[data-section]')?.dataset.section || '') +
      '/' +
      block.dataset.block +
      '/'
    let base = 0
    for (const node of textNodes(block)) {
      const range = document.createRange()
      range.selectNodeContents(node)
      const all = Array.from(range.getClientRects()).filter(
        (r) =>
          r.bottom > viewport.top &&
          r.top < viewport.bottom &&
          r.right > viewport.left &&
          r.left < viewport.right,
      )
      if (!all.length) {
        base += node.length
        continue
      }
      const a = all[0],
        z = all.at(-1)!,
        start = document.caretRangeFromPoint(
          Math.max(viewport.left + 1, a.left + 1),
          Math.max(viewport.top + 1, a.top + a.height / 2),
        ),
        end = document.caretRangeFromPoint(
          Math.min(viewport.right - 1, z.right - 1),
          Math.min(viewport.bottom - 1, z.top + z.height / 2),
        )
      const lo = start?.startContainer === node ? start.startOffset : 0,
        hi = end?.startContainer === node ? end.startOffset : node.length
      for (const m of node.data
        .slice(Math.max(0, lo - 1), hi + 1)
        .matchAll(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g)) {
        words.add(prefix + (base + Math.max(0, lo - 1) + m.index))
        if (words.size >= 1600) return words
      }
      base += node.length
    }
  }
  return words
}
export function useReadingTime(book: string, root: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    let last = performance.now(),
      activity = last,
      seconds = 0,
      words = 0,
      previous = new Set<string>()
    const seen = new Set<string>()
    const touch = () => {
        activity = performance.now()
      },
      flush = () => {
        if (seconds > 0 || words > 0) {
          void api.call('pulse', { id: book, seconds: Math.min(seconds, 60), words })
          seconds = 0
          words = 0
        }
      }
    const tick = () => {
      const now = performance.now(),
        elapsed = (now - last) / 1000
      last = now
      if (
        !root.current ||
        document.hidden ||
        !document.hasFocus() ||
        now - activity > 45000 ||
        elapsed > 5
      ) {
        previous.clear()
        flush()
        return
      }
      seconds += elapsed
      const next = visibleWords(root.current)
      for (const k of next)
        if (previous.has(k) && !seen.has(k)) {
          seen.add(k)
          words++
        }
      previous = next
      if (seconds >= 12) flush()
    }
    const events = ['pointerdown', 'wheel', 'keydown', 'touchstart', 'focus'] as const
    for (const name of events) window.addEventListener(name, touch, { passive: true })
    window.addEventListener('pagehide', flush)
    window.addEventListener('blur', flush)
    const timer = window.setInterval(tick, 2000)
    return () => {
      clearInterval(timer)
      flush()
      for (const e of events) window.removeEventListener(e, touch)
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('blur', flush)
    }
  }, [book, root])
}
