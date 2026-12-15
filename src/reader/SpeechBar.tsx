import React, { useEffect, useRef, useState } from 'react'
import type { Anchor, BookDetail, Place, Prefs } from '../model'
import { api, errText } from '../ui'
import { resolveAnchor, textNodes } from './anchors'
function partialRange(r: Range, from: number, length: number) {
  const nodes =
    r.commonAncestorContainer.nodeType === 3
      ? [r.commonAncestorContainer as Text]
      : textNodes(r.commonAncestorContainer).filter((n) => r.intersectsNode(n))
  const parts = nodes.map((n) => ({
    n,
    lo: r.startContainer === n ? r.startOffset : 0,
    hi: r.endContainer === n ? r.endOffset : n.length,
  }))
  let index = 0
  const out = document.createRange()
  for (const p of parts) {
    const span = p.hi - p.lo
    if (from >= index && from < index + span) out.setStart(p.n, p.lo + from - index)
    if (from + length > index && from + length <= index + span) {
      out.setEnd(p.n, p.lo + from + length - index)
      break
    }
    index += span
  }
  return out
}
export function SpeechBar({
  detail,
  p,
  set,
  anchor,
  root,
  place,
  close,
  notify,
}: {
  detail: BookDetail
  p: Prefs
  set: (v: Partial<Prefs>) => void
  anchor: Anchor | null
  root: React.RefObject<HTMLDivElement | null>
  place: Place
  close: () => void
  notify: (s: string) => void
}) {
  const [voices, setVoices] = useState<{ name: string; lang: string }[]>([]),
    [mode, setMode] = useState('逐句'),
    [status, setStatus] = useState('就绪'),
    serial = useRef(0)
  const stop = () => {
    serial.current++
    CSS.highlights.delete('folio-speaking')
    void api.call('speechControl', '停止')
    setStatus('就绪')
  }
  const start = async (a: Anchor | null) => {
    stop()
    const seq = ++serial.current
    try {
      if (!a) {
        const sec = await api.call('section', { id: detail.book.id, index: place.section })
        const b =
          sec.blocks.find((b) => b.id === place.block) || sec.blocks.find((b) => b.text.trim())
        if (!b) return
        a = {
          hash: detail.book.hash,
          section: place.section,
          key: sec.key,
          start: b.id,
          end: b.id,
          a: 0,
          b: b.text.length,
          quote: b.text,
        }
      }
      const segments =
        mode === '逐句'
          ? Array.from(new Intl.Segmenter('en', { granularity: 'sentence' }).segment(a.quote)).map(
              (s) => ({ text: s.segment, index: s.index }),
            )
          : [{ text: a.quote, index: 0 }]
      setStatus('朗读中')
      for (const s of segments) {
        if (seq !== serial.current) break
        const r = root.current ? resolveAnchor(root.current, a, detail.book.hash) : null
        if (r)
          CSS.highlights.set(
            'folio-speaking',
            new Highlight(partialRange(r, s.index, s.text.length)),
          )
        await api.call('speak', { text: s.text.slice(0, 32000), voice: p.voice, rate: p.rate })
      }
    } catch (e) {
      notify(errText(e))
    } finally {
      if (seq === serial.current) {
        setStatus('就绪')
        CSS.highlights.delete('folio-speaking')
      }
    }
  }
  useEffect(() => {
    void api.call('voices', null).then(setVoices)
    return () => {
      serial.current++
      CSS.highlights.delete('folio-speaking')
      void api.call('speechControl', '停止')
    }
  }, [])
  useEffect(() => {
    if (anchor) void start(anchor)
  }, [anchor])
  return (
    <div className="speechBar">
      <select aria-label="朗读单位" value={mode} onChange={(e) => setMode(e.target.value)}>
        <option>逐句</option>
        <option>整段</option>
      </select>
      <select
        aria-label="系统语音"
        value={p.voice}
        onChange={(e) => set({ voice: e.target.value })}
      >
        <option value="">系统语音</option>
        {voices.map((v) => (
          <option key={v.name + v.lang} value={v.name}>
            {v.name} · {v.lang}
          </option>
        ))}
      </select>
      <label>
        语速{' '}
        <input
          aria-label="语速"
          type="range"
          min=".5"
          max="2"
          step=".1"
          value={p.rate}
          onChange={(e) => set({ rate: +e.target.value })}
        />
      </label>
      <button onClick={() => start(anchor)}>朗读</button>
      <button
        disabled={status === '就绪'}
        onClick={() => {
          const op = status === '朗读中' ? '暂停' : '继续'
          void api.call('speechControl', op)
          setStatus(op === '暂停' ? '已暂停' : '朗读中')
        }}
      >
        {status === '已暂停' ? '继续' : '暂停'}
      </button>
      <button onClick={stop}>停止</button>
      <button onClick={close}>关闭朗读</button>
    </div>
  )
}
