import React, { useEffect, useRef, useState } from 'react'
import type { Book, GuideAnchor, Place, Prefs } from '../model'
import { capture, findBlock, offsetIn, point } from './anchors'
import { guideBand, maskBands } from './guideGeometry'
import { measureLines, type VisualLine } from './lines'
import type { Navigation, Target } from './Viewport'
import { matchesKey, isInput } from './shortcuts'

export type GuideState = {
  anchor?: GuideAnchor
  destination?: Target
  reveal: boolean
}
type Row = {
  section: number
  block: string
  offset: number
  x: number
  w: number
  y: number
  h: number
}
function contains(line: VisualLine, block: string, at: number) {
  return line.parts.some((p) => p.block.dataset.block === block && p.from <= at && at < p.to)
}
function anchorAt(line: VisualLine, root: HTMLElement, book: Book, caret?: Range | null) {
  const clicked = caret && findBlock(caret.startContainer)
  const part =
    line.parts.find((p) => p.block === clicked) ??
    line.parts.find((p) => p.block.textContent?.slice(p.from, p.to).trim())
  if (!part) return
  const text = part.block.textContent || ''
  let at =
    clicked === part.block && caret
      ? offsetIn(part.block, caret.startContainer, caret.startOffset)
      : part.from
  at = Math.max(part.from, Math.min(part.to - 1, at))
  const nonspace = text.slice(at, part.to).search(/\S/u)
  if (nonspace >= 0) at += nonspace
  else at = part.from + Math.max(0, text.slice(part.from, at + 1).trimEnd().length - 1)
  // Keep the referenced character inside its visual line on subsequent reflow.
  if (at > 0 && /[\uDC00-\uDFFF]/.test(text[at])) at--
  const end = Math.min(text.length, at + 24),
    from = point(part.block, at),
    to = point(part.block, end)
  if (!from || !to) return
  const range = document.createRange()
  range.setStart(...from)
  range.setEnd(...to)
  const anchor = capture(range, root, book)
  if (anchor)
    return {
      ...anchor,
      before: text.slice(Math.max(0, at - 32), at),
      after: text.slice(end, end + 32),
    }
}
export function LineGuide({
  root,
  p,
  nav,
  revision,
  count,
  notify,
  book,
  state,
  place,
  save,
  enabled,
}: {
  root: React.RefObject<HTMLDivElement | null>
  p: Prefs
  nav: React.RefObject<Navigation | null>
  revision: number
  count: number
  notify: (s: string) => void
  book: Book
  state: React.RefObject<GuideState>
  place: React.RefObject<Place>
  save: (a: GuideAnchor | null) => void
  enabled: boolean
}) {
  const [rows, setRows] = useState<Row[]>([]),
    scheduleRef = useRef<() => void>(() => {})
  const callbacks = useRef({ notify, save })
  callbacks.current = { notify, save }
  useEffect(() => {
    if (enabled) state.current.reveal = true
  }, [enabled, state])
  useEffect(() => {
    const el = root.current
    if (!el) return
    const current = state.current
    let lines: VisualLine[] = [],
      idx = -1,
      raf = 0,
      disposed = false
    let down: { x: number; y: number } | undefined
    const choose = (i: number, caret?: Range | null) => {
      if (i < 0) return
      const anchor = anchorAt(lines[i], el, book, caret)
      if (!anchor) return
      idx = i
      current.anchor = anchor
      current.reveal = false
      current.destination = undefined
      callbacks.current.save(anchor)
    }
    function paint() {
      if (!el || !enabled || idx < 0) {
        setRows([])
        return
      }
      const r = el.getBoundingClientRect()
      setRows(
        lines
          .slice(idx, idx + p.guideLines)
          .filter(
            (l) =>
              l.right > r.left &&
              l.left < r.left + el.clientWidth &&
              l.bottom > r.top &&
              l.top < r.bottom,
          )
          .map((l) => ({
            section: l.section,
            block: l.start,
            offset: l.offset,
            ...guideBand(el, l, p),
            y: l.top - r.top - 1,
            h: l.bottom - l.top + 2,
          })),
      )
    }
    function measure() {
      if (
        !el ||
        disposed ||
        !nav.current?.settled() ||
        (!enabled && !(current.destination && current.anchor))
      )
        return
      lines = measureLines(el)
      const r = el.getBoundingClientRect()
      const visible = (l: VisualLine) =>
        l.bottom > r.top + 2 &&
        l.top < r.top + el.clientHeight &&
        l.right > r.left &&
        l.left < r.left + el.clientWidth
      const sourceLine = (section: number, block?: string, at = 0) =>
        block ? lines.findIndex((l) => l.section === section && contains(l, block, at)) : -1
      const dest = current.destination
      if (dest) {
        idx = sourceLine(dest.section, dest.block, dest.offset)
        const candidates = lines
          .map((l, i) => ({ l, i }))
          .filter(({ l }) => l.section === dest.section && visible(l))
        if (idx < 0) idx = (dest.last ? candidates.at(-1) : candidates[0])?.i ?? -1
        if (idx >= 0) {
          const part = lines[idx].parts.find((part) => part.block.dataset.block === dest.block)
          const at = part && point(part.block, dest.offset || 0)
          const caret = document.createRange()
          if (at) caret.setStart(...at)
          choose(idx, at ? caret : null)
        } else if (
          el.querySelector('[data-section="' + dest.section + '"] .textLayer[data-rendered=yes]') &&
          !el.querySelector('[data-section="' + dest.section + '"] [data-block]')
        ) {
          // A deliberate jump to a scanned page supersedes resuming the old text page.
          if (current.anchor) callbacks.current.save(null)
          current.anchor = undefined
          current.destination = undefined
          current.reveal = false
        }
        paint()
        return
      }
      if (!enabled) return
      const a = current.anchor
      idx = a ? sourceLine(a.section, a.start, a.a) : -1
      if (a && current.reveal) {
        const line = lines[idx]
        current.reveal = false
        const part = line?.parts.find((p) => p.block.dataset.block === a.start)
        const start = part && point(part.block, a.a),
          end = part && point(part.block, a.a + 1)
        const character = document.createRange()
        if (start && end) {
          character.setStart(...start)
          character.setEnd(...end)
        }
        const box = character.getBoundingClientRect()
        if (
          !line ||
          !visible(line) ||
          line.top < r.top ||
          line.bottom > r.top + el.clientHeight ||
          (box.width > 0 && (box.right <= r.left || box.left >= r.left + el.clientWidth))
        ) {
          setRows([])
          nav.current.reveal(a.section, a.start, a.a)
          return
        }
      }
      if (idx < 0 || !visible(lines[idx])) {
        const pos = place.current
        idx = sourceLine(pos.section, pos.block, pos.offset)
        if (idx < 0 || !visible(lines[idx]))
          idx = lines.findIndex((l) => l.section === pos.section && visible(l))
        if (idx < 0) idx = lines.findIndex(visible)
      }
      if (!a && idx >= 0 && lines[idx].section === place.current.section) choose(idx)
      paint()
    }
    const schedule = () => {
      if (disposed) return
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(measure)
    }
    scheduleRef.current = schedule
    const move = (event: KeyboardEvent) => {
      if (!enabled || isInput(event.target) || document.querySelector('[role=dialog]')) return
      const d = matchesKey(event, p.shortcuts.next)
        ? 1
        : matchesKey(event, p.shortcuts.previous)
          ? -1
          : 0
      if (!d || !nav.current?.settled()) return
      measure()
      if (idx < 0 || current.destination) return
      event.preventDefault()
      if (lines[idx].parts[0].block.closest('[data-order=manual]')) {
        callbacks.current.notify('此页阅读顺序不明确，请点击目标文字行定位')
        return
      }
      const next = idx + d
      if (!lines[next]) {
        const section = lines[idx].section + d
        if (section >= 0 && section < count) nav.current?.go(section, undefined, undefined, d < 0)
        return
      }
      const l = lines[next],
        r = el.getBoundingClientRect()
      choose(next)
      if (l.left >= r.left + el.clientWidth || l.right <= r.left)
        el.scrollBy({ left: (l.left < r.left ? -1 : 1) * el.clientWidth, behavior: 'instant' })
      if (l.top < r.top || l.bottom > r.bottom)
        el.scrollBy({
          top: l.top < r.top ? l.top - r.top - 20 : l.bottom - r.bottom + 24,
          behavior: 'instant',
        })
      schedule()
      paint()
    }
    const start = (e: PointerEvent) => {
      down = e.button === 0 ? { x: e.clientX, y: e.clientY } : undefined
    }
    const click = (e: PointerEvent) => {
      if (
        !enabled ||
        !down ||
        Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4 ||
        !window.getSelection()?.isCollapsed ||
        !nav.current?.settled()
      )
        return
      measure()
      const i = lines.findIndex(
        (l) =>
          e.clientY >= l.top - 2 &&
          e.clientY <= l.bottom + 2 &&
          e.clientX >= l.left - 4 &&
          e.clientX <= l.right + 4,
      )
      if (i >= 0) {
        choose(i, document.caretRangeFromPoint(e.clientX, e.clientY))
        paint()
      }
    }
    const fontReady = () => {
      current.reveal = true
      schedule()
    }
    const ro = new ResizeObserver(schedule)
    ro.observe(el)
    const mo = new MutationObserver(schedule)
    mo.observe(el, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-ready', 'data-rendered', 'style'],
    })
    document.fonts.addEventListener('loadingdone', fontReady)
    el.addEventListener('pointerdown', start)
    el.addEventListener('pointerup', click)
    el.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('keydown', move)
    void document.fonts.ready.then(schedule)
    schedule()
    return () => {
      disposed = true
      cancelAnimationFrame(raf)
      ro.disconnect()
      mo.disconnect()
      document.fonts.removeEventListener('loadingdone', fontReady)
      el.removeEventListener('pointerdown', start)
      el.removeEventListener('pointerup', click)
      el.removeEventListener('scroll', schedule)
      window.removeEventListener('keydown', move)
    }
  }, [root, p, nav, count, book, state, place, enabled])
  useEffect(() => {
    scheduleRef.current()
  }, [revision])
  if (!enabled || !rows.length) return null
  return (
    <div className="guideLayer" aria-hidden="true">
      {p.mask > 0 &&
        maskBands(rows).map((b, i) => (
          <React.Fragment key={i}>
            <i
              className="mask"
              style={{ left: b.x, width: b.w, top: 0, height: Math.max(0, b.top), opacity: p.mask }}
            />
            <i
              className="mask"
              style={{
                left: b.x,
                width: b.w,
                top: Math.max(0, b.bottom),
                bottom: 0,
                opacity: p.mask,
              }}
            />
          </React.Fragment>
        ))}
      {rows.map((r, i) => (
        <i
          className="guideLine"
          data-section-index={r.section}
          data-source-block={r.block}
          data-source-offset={r.offset}
          key={i}
          style={{
            left: r.x,
            top: r.y,
            width: r.w,
            height: r.h,
            borderBottom: '2px solid ' + p.guideColor,
            opacity: p.guideOpacity,
          }}
        />
      ))}
    </div>
  )
}
