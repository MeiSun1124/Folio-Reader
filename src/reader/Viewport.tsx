import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { BookDetail, Place, Prefs, Section } from '../model'
import { weights, textProgress, sectionOffset, sourcePlace } from './progress'
import { point, offsetIn, textNodes } from './anchors'
import { api, errText } from '../ui'
import { releasePdf } from './PdfPage'
import { adapterFor } from './adapters'
export type Target = {
  section: number
  block?: string
  offset?: number
  sourceOffset?: number
  fraction?: number
  last?: boolean
  nonce: number
  intent?: 'navigation' | 'reveal'
}
export type Navigation = {
  go: (section: number, block?: string, offset?: number, last?: boolean) => void
  snapshot: () => Place | undefined
  settled: () => boolean
  reveal: (section: number, block: string, offset: number) => void
  turn: (delta: number) => void
}
function Slot({
  id,
  index,
  title,
  show,
  cache,
  onReady,
  fixed,
  zoom,
}: {
  id: string
  index: number
  title: string
  show: boolean
  cache: Map<number, Section>
  onReady: () => void
  fixed: boolean
  zoom: number
}) {
  const ref = useRef<HTMLElement>(null),
    [near, setNear] = useState(show),
    [data, setData] = useState<Section | undefined>(cache.get(index)),
    [error, setError] = useState(''),
    height = useRef(360)
  useEffect(() => {
    if (show) {
      setNear(true)
      return
    }
    const el = ref.current!
    const io = new IntersectionObserver(
      (es) => {
        const v = es[0].isIntersecting
        if (!v && el.offsetHeight > 30) height.current = el.offsetHeight
        setNear(v)
      },
      { root: el.closest('.readingScroll'), rootMargin: '600px 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [show])
  useEffect(() => {
    if (!near && !show) return
    let alive = true
    const existing = cache.get(index)
    if (existing) setData(existing)
    else
      adapterFor({ fixed: +fixed })
        .section(id, index)
        .then((s) => {
          if (alive) {
            cache.set(index, s)
            if (cache.size > 18) cache.delete(cache.keys().next().value!)
            setData(s)
          }
        })
        .catch((e) => setError(errText(e)))
    return () => {
      alive = false
    }
  }, [id, index, near, show, cache])
  useLayoutEffect(() => {
    if (data && (show || near)) onReady()
  }, [data, show, near, onReady])
  return (
    <section
      ref={ref}
      data-section={index}
      data-key={data?.key}
      data-ready={!!data && (show || near) ? 'yes' : 'no'}
      className="docSection"
      style={data && (show || near) ? {} : { minHeight: height.current }}
    >
      {error ? (
        <p>{error}</p>
      ) : data && (show || near) ? (
        <>
          {data.warning && <p className="pdfNotice">{data.warning}</p>}
          {adapterFor({ fixed: +fixed }).render({ id, index, section: data, zoom, ready: onReady })}
        </>
      ) : (
        <div className="loadingPage">{title}</div>
      )}
    </section>
  )
}
export function Viewport({
  detail,
  prefs,
  target,
  rootRef,
  onPosition,
  onReady,
  navRef,
  onNavigate,
  onReflow,
}: {
  detail: BookDetail
  prefs: Prefs
  target: Target
  rootRef: React.RefObject<HTMLDivElement | null>
  onNavigate: (target: Target) => void
  onReflow: () => void
  onPosition: (p: Place) => void
  onReady: () => void
  navRef: React.RefObject<Navigation | null>
}) {
  const [active, setActive] = useState(target.section),
    activeRef = useRef(target.section),
    cache = useRef(new Map<number, Section>()),
    pending = useRef<Target | null>(target),
    notifyRef = useRef(onPosition),
    readyRef = useRef(onReady)
  const guideEvents = useRef({ onNavigate, onReflow })
  guideEvents.current = { onNavigate, onReflow }
  notifyRef.current = onPosition
  readyRef.current = onReady
  const paged = prefs.layout !== '滚动',
    count = detail.toc.length
  const sizes = React.useMemo(() => weights(detail), [detail])
  const lastPlace = useRef(detail.place)
  const pagedFlow = paged && !detail.book.fixed
  const spread = paged && !!detail.book.fixed && prefs.layout === '双页'
  const readPosition = useCallback(() => {
    const root = rootRef.current
    if (!root || pending.current) return
    const rr = root.getBoundingClientRect()
    const slots = Array.from(root.querySelectorAll<HTMLElement>('[data-section]'))
    const slot = paged
      ? slots[0]
      : slots.find(
          (s) => s.getBoundingClientRect().bottom > rr.top + Math.min(80, rr.height * 0.18),
        ) || slots.at(-1)
    if (!slot) return
    const idx = Number(slot.dataset.section),
      sr = slot.getBoundingClientRect()
    const block = Array.from(slot.querySelectorAll<HTMLElement>('[data-block]')).find((b) =>
      Array.from(b.getClientRects()).some(
        (r) =>
          r.bottom > rr.top + 8 &&
          r.top < rr.bottom &&
          r.right > rr.left + 10 &&
          r.left < rr.right - 10,
      ),
    )
    if (!block && slot.dataset.ready !== 'yes') return
    const fraction = pagedFlow
      ? root.scrollLeft / Math.max(1, root.scrollWidth - root.clientWidth)
      : paged
        ? root.scrollTop / Math.max(1, root.scrollHeight - root.clientHeight)
        : Math.max(0, Math.min(1, (rr.top - sr.top) / Math.max(1, sr.height)))
    let offset = 0
    if (block) {
      for (const n of textNodes(block)) {
        const range = document.createRange()
        range.selectNodeContents(n)
        const rect = Array.from(range.getClientRects()).find(
          (r) =>
            r.bottom > rr.top + 4 &&
            r.top < rr.bottom &&
            r.right > rr.left + 2 &&
            r.left < rr.right,
        )
        if (!rect) continue
        const c = document.caretRangeFromPoint(
          Math.max(rect.left, rr.left) + 1,
          Math.max(rr.top + 2, (rect.top + rect.bottom) / 2),
        )
        if (c && block.contains(c.startContainer))
          offset = offsetIn(block, c.startContainer, c.startOffset)
        break
      }
    }
    activeRef.current = idx
    setActive(idx)
    const position: Place = {
      section: idx,
      block: block?.dataset.block || '',
      offset,
      fraction,
      progress: detail.book.fixed
        ? (idx + 1) / count
        : textProgress(
            sizes,
            idx,
            block && cache.current.has(idx)
              ? sectionOffset(cache.current.get(idx)!, block.dataset.block!, offset)
              : 0,
          ),
    }
    lastPlace.current = position
    notifyRef.current(position)
    return position
  }, [paged, pagedFlow, count, rootRef, detail.book.fixed, sizes])
  const align = useCallback(() => {
    const root = rootRef.current,
      p = pending.current
    if (!root || !p) return
    const slot = root.querySelector<HTMLElement>('[data-section="' + p.section + '"]')
    if (!slot || slot.dataset.ready !== 'yes') return
    if (
      detail.book.fixed &&
      !slot.querySelector('.textLayer[data-rendered=yes],.textLayer[data-rendered=error]')
    )
      return
    if (p.sourceOffset !== undefined && cache.current.has(p.section))
      Object.assign(p, sourcePlace(cache.current.get(p.section)!, p.sourceOffset))
    const block = p.block
      ? Array.from(slot.querySelectorAll<HTMLElement>('[data-block]')).find(
          (el) => el.dataset.block === p.block,
        )
      : null
    if (block) {
      const at = point(block, p.offset || 0),
        r = document.createRange()
      if (at) {
        r.setStart(...at)
        const end = point(block, (p.offset || 0) + 1)
        if (end) r.setEnd(...end)
        else r.collapse(true)
        const br = r.getBoundingClientRect(),
          rr = root.getBoundingClientRect()
        if (paged && !detail.book.fixed)
          root.scrollLeft +=
            Math.floor((br.left - rr.left) / Math.max(1, root.clientWidth)) * root.clientWidth
        else {
          if (p.intent === 'reveal' && (br.right > rr.left + root.clientWidth || br.left < rr.left))
            root.scrollLeft += br.left - rr.left - Math.min(24, root.clientWidth / 8)
          root.scrollTop += br.top - rr.top - (p.intent === 'reveal' ? root.clientHeight * 0.3 : 12)
        }
      } else block.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
    } else if (paged && detail.book.fixed) {
      root.scrollTop =
        (p.last ? 1 : p.fraction || 0) * Math.max(0, root.scrollHeight - root.clientHeight)
      root.scrollLeft = 0
    } else if (paged)
      root.scrollLeft = p.last
        ? root.scrollWidth
        : Math.round((p.fraction || 0) * (root.scrollWidth - root.clientWidth))
    else {
      root.scrollTop +=
        slot.getBoundingClientRect().top -
        root.getBoundingClientRect().top +
        (p.last
          ? Math.max(0, slot.offsetHeight - root.clientHeight)
          : slot.offsetHeight * (p.fraction || 0))
    }
    if (p.intent === 'navigation') guideEvents.current.onNavigate(p)
    pending.current = null
    requestAnimationFrame(() => {
      readPosition()
      readyRef.current()
    })
  }, [rootRef, paged, readPosition, detail.book.fixed])
  const pageReady = useCallback(() => {
    requestAnimationFrame(() => {
      align()
      readyRef.current()
    })
  }, [align])
  const prevTarget = useRef<Target | null>(null)
  useLayoutEffect(() => {
    const sameTarget = prevTarget.current === target
    prevTarget.current = target
    const dest = sameTarget ? { ...lastPlace.current, nonce: target.nonce } : target
    if (sameTarget) guideEvents.current.onReflow()
    const intent = !sameTarget && target.nonce ? 'navigation' : undefined
    pending.current = { ...dest, intent }
    if (intent) guideEvents.current.onNavigate(pending.current)
    activeRef.current = dest.section
    setActive(dest.section)
    if (!paged) {
      const slot = rootRef.current?.querySelector<HTMLElement>(
        '[data-section="' + dest.section + '"]',
      )
      if (slot && slot.dataset.ready !== 'yes') slot.scrollIntoView({ block: 'start' })
    }
    requestAnimationFrame(align)
  }, [
    target,
    paged,
    prefs.layout,
    prefs.size,
    prefs.font,
    prefs.leading,
    prefs.width,
    prefs.margin,
    prefs.gap,
    prefs.zoom,
    align,
    rootRef,
  ])
  useEffect(() => {
    const root = rootRef.current!
    let timer = 0
    const moved = () => {
      clearTimeout(timer)
      timer = window.setTimeout(readPosition, 65)
    }
    root.addEventListener('scroll', moved, { passive: true })
    return () => {
      clearTimeout(timer)
      root.removeEventListener('scroll', moved)
    }
  }, [readPosition, rootRef])
  useLayoutEffect(() => {
    const root = rootRef.current!
    let width = root.clientWidth
    const ob = new ResizeObserver(() => {
      if (width === root.clientWidth) return
      width = root.clientWidth
      guideEvents.current.onReflow()
      if (!pending.current && lastPlace.current.block)
        pending.current = { ...lastPlace.current, nonce: 0 }
      requestAnimationFrame(align)
    })
    ob.observe(root)
    return () => ob.disconnect()
  }, [align, rootRef])
  useLayoutEffect(() => {
    function jump(
      section: number,
      block?: string,
      offset?: number,
      last?: boolean,
      reveal = false,
    ) {
      const index = Math.max(0, Math.min(count - 1, section))
      const dest: Target = {
        section: index,
        block,
        offset,
        last,
        nonce: Date.now(),
        intent: reveal ? 'reveal' : 'navigation',
      }
      pending.current = dest
      if (!reveal) guideEvents.current.onNavigate(dest)
      activeRef.current = index
      setActive(index)
      const slot = rootRef.current?.querySelector<HTMLElement>('[data-section="' + index + '"]')
      if (!paged && slot?.dataset.ready !== 'yes') slot?.scrollIntoView({ block: 'start' })
      requestAnimationFrame(align)
    }
    navRef.current = {
      go: jump,
      snapshot: readPosition,
      settled: () => !pending.current,
      reveal: (section, block, offset) => jump(section, block, offset, false, true),
      turn: (delta) => {
        const r = rootRef.current!
        if (
          pagedFlow &&
          r.scrollWidth > r.clientWidth + 4 &&
          ((delta > 0 && r.scrollLeft + r.clientWidth < r.scrollWidth - 3) ||
            (delta < 0 && r.scrollLeft > 3))
        ) {
          guideEvents.current.onNavigate({ section: activeRef.current, nonce: Date.now() })
          r.scrollBy({ left: delta * r.clientWidth, behavior: 'instant' })
          return
        }
        const direction = spread ? delta * 2 : delta
        if (delta > 0 && activeRef.current + direction >= count) return
        navRef.current?.go(activeRef.current + direction, undefined, undefined, delta < 0)
      },
    }
    return () => {
      navRef.current = null
    }
  }, [rootRef, paged, pagedFlow, spread, count, align, navRef])
  useEffect(
    () => () => {
      if (detail.book.fixed) releasePdf()
    },
    [detail.book.id],
  )
  const list = paged
    ? detail.book.fixed && prefs.layout === '双页' && active + 1 < count
      ? [active, active + 1]
      : [active]
    : detail.toc.map((_, i) => i)
  return (
    <div
      className={
        'readingScroll ' +
        (detail.book.fixed ? 'fixedDoc ' : '') +
        (paged ? 'paged ' : '') +
        (prefs.layout === '双页' ? 'spread' : '')
      }
      ref={rootRef}
      tabIndex={0}
      aria-label="正文阅读区域"
      onClick={async (e) => {
        const a = (e.target as Element).closest('a[href]')
        if (!a) return
        e.preventDefault()
        const href = a.getAttribute('href') || '',
          hash = href.indexOf('#'),
          file = hash < 0 ? href : href.slice(0, hash),
          fragment = hash < 0 ? '' : href.slice(hash + 1)
        const index = file
          ? detail.toc.findIndex((s) => s.key === file)
          : Number(a.closest<HTMLElement>('[data-section]')?.dataset.section || 0)
        if (index < 0) return
        const section =
          cache.current.get(index) || (await api.call('section', { id: detail.book.id, index }))
        const b = section.blocks.find((b) => b.originIds?.includes(fragment))
        if (!fragment || b) navRef.current?.go(index, b?.id)
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' && paged) {
          e.preventDefault()
          navRef.current?.turn(1)
        }
        if (e.key === 'ArrowLeft' && paged) {
          e.preventDefault()
          navRef.current?.turn(-1)
        }
      }}
      style={
        {
          '--read-size': prefs.size + 'px',
          '--leading': prefs.leading,
          '--para-gap': prefs.gap + 'em',
          '--read-width': prefs.width + 'px',
          '--margin': prefs.margin + 'px',
          '--font': prefs.font,
        } as React.CSSProperties
      }
    >
      {list.map((i) => (
        <Slot
          key={i}
          id={detail.book.id}
          index={i}
          title={detail.toc[i].title}
          fixed={!!detail.book.fixed}
          zoom={prefs.zoom}
          show={paged || i === active}
          cache={cache.current}
          onReady={pageReady}
        />
      ))}
    </div>
  )
}
