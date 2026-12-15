import React, { useEffect, useRef, useState } from 'react'
import type { Anchor, BookDetail, Entry, Kind, Place, Prefs } from '../model'
import { api, Modal } from '../ui'
import { floatingPoint, resolveAnchor, selectionType, quotedText } from './anchors'
import { adapterFor } from './adapters'
import { matchesKey, isInput } from './shortcuts'
export type Question = {
  anchor: Anchor
  text?: string
  type: string
  action: '词典' | '翻译' | 'AI' | 'ChatGPT' | '语法'
  at: number
}
export type StudyControl = {
  bookmark: () => void
  undo: () => void
  jump: (e: Entry) => void
  edit: (e: Entry) => void
  remove: (e: Entry) => void
  note: (a: Anchor, body: string, parent?: string) => void
}
export const kindLabel: Record<Kind, string> = {
  bookmarks: '书签',
  highlights: '高亮',
  notes: '笔记',
  vocabulary: '生词',
  grammar_entries: '语法',
  media_links: '影视',
}
export const entryPayload = (e: Entry) => ({
  id: e.id,
  book: e.book_id,
  kind: e.kind,
  anchor: e.anchor,
  body: e.body,
  color: e.color,
  tags: e.tags,
  detail: e.detail,
  parent: e.parent,
})
function highlightRanges(root: HTMLElement, anchor: Anchor, hash: string) {
  if (anchor.hash !== hash) return []
  return (anchor.segments || [anchor]).flatMap((part) => {
    const range = resolveAnchor(root, { hash, ...part }, hash)
    return range ? [range] : []
  })
}
export function StudyTools({
  root,
  detail,
  p,
  revision,
  entries,
  setEntries,
  go,
  place,
  control,
  ask,
  exam,
  notify,
  onSpeak,
}: {
  root: React.RefObject<HTMLDivElement | null>
  detail: BookDetail
  p: Prefs
  revision: number
  entries: Entry[]
  setEntries: (e: Entry[]) => void
  go: (i: number, b?: string, n?: number) => void
  place: Place
  control: React.RefObject<StudyControl | null>
  ask: (s: Question) => void
  exam: boolean
  notify: (s: string) => void
  onSpeak?: (a: Anchor) => void
}) {
  const [selection, setSelection] = useState<Anchor | null>(null),
    [clicked, setClicked] = useState<Entry | null>(null),
    [type, setType] = useState('单词'),
    [menu, setMenu] = useState<{ left: number; top: number; docked?: boolean } | null>(null),
    [draft, setDraft] = useState<Entry | null>(null)
  const undo = useRef<(() => Promise<void>)[]>([]),
    ref = useRef(entries),
    pendingJump = useRef<Entry | null>(null),
    [tick, setTick] = useState(0)
  ref.current = entries
  const newEntry = (
    kind: Kind,
    a: Anchor,
    body = '',
    color = '',
    parent: string | null = null,
  ): Entry => ({
    id: crypto.randomUUID(),
    book_id: detail.book.id,
    kind,
    anchor: a,
    body,
    color,
    tags: '',
    detail: {},
    parent,
    created: Date.now(),
    updated: Date.now(),
  })
  const apply = (changed: Entry) => {
    ref.current = [changed, ...ref.current.filter((x) => x.id !== changed.id)]
    setEntries(ref.current)
  }
  const forget = (id: string) => {
    ref.current = ref.current.filter((x) => x.id !== id)
    setEntries(ref.current)
  }
  const persist = async (e: Entry) => {
    await api.call('saveEntry', entryPayload(e))
    apply(e)
  }
  const refresh = async () => {
    ref.current = (await api.call('entries', null)).filter((e) => e.book_id === detail.book.id)
    setEntries(ref.current)
  }
  const finishHighlight = async (token: string | null | void) => {
    if (token)
      undo.current.push(async () => {
        await api.call('undoHighlight', { book: detail.book.id, token })
        await refresh()
      })
    window.getSelection()?.removeAllRanges()
    setSelection(null)
    setMenu(null)
    setClicked(null)
    await refresh()
  }
  async function save(e: Entry) {
    if (exam) return
    if (e.kind === 'highlights') {
      await finishHighlight(await api.call('saveEntry', entryPayload(e)))
      notify('已保存高亮')
      return
    }
    const prev = ref.current.find((v) => v.id === e.id)
    await persist(e)
    undo.current.push(async () => {
      if (prev) await persist(prev)
      else {
        await api.call('removeEntry', { kind: e.kind, id: e.id })
        forget(e.id)
      }
    })
    setMenu(null)
    notify('已保存' + kindLabel[e.kind])
  }
  async function remove(e: Entry) {
    if (exam) return
    if (e.kind === 'highlights') {
      await finishHighlight(await api.call('removeEntry', { kind: e.kind, id: e.id }))
      notify('已取消高亮，可撤销')
      return
    }
    const linked = ref.current.filter((v) => v.parent === e.id)
    await api.call('removeEntry', { kind: e.kind, id: e.id })
    forget(e.id)
    for (const n of linked) apply({ ...n, parent: null })
    undo.current.push(async () => {
      await persist(e)
      for (const n of linked) await persist(n)
    })
    notify('已删除，可撤销')
  }
  const mark = (i: number) => {
    if (selection && !exam) void save(newEntry('highlights', selection, '', p.colors[i]))
  }
  const readingText = useRef('')
  const lexical = type === '短语' || type === '单词'
  const choose = (action: Question['action']) => {
    if (!selection || exam) return
    setMenu(null)
    ask({
      anchor: selection,
      text: readingText.current || selection.quote,
      type,
      action,
      at: performance.now(),
    })
  }
  function showSelection(display = true) {
    const sel = window.getSelection(),
      r = root.current
    if (exam || !r || !sel?.rangeCount) return
    const range = sel.getRangeAt(0),
      a = adapterFor(detail.book).capture(range, r, detail.book)
    if (!a) return
    setClicked(null)
    setSelection(a)
    readingText.current = quotedText(range, r, detail.book.fixed ? ' ' : '\n\n')
    setType(selectionType(readingText.current))
    if (display) setMenu(floatingPoint(range.getBoundingClientRect(), 332, 84))
  }
  useEffect(() => {
    const r = root.current
    if (!r) return
    const picked = (event: PointerEvent) =>
      requestAnimationFrame(() => {
        if (!window.getSelection()?.isCollapsed) showSelection(p.mode !== '泛读')
        else {
          const x = event.clientX,
            y = event.clientY,
            at = document.caretRangeFromPoint(x, y)
          for (const entry of exam ? [] : ref.current) {
            if (entry.kind !== 'highlights' || entry.issue || !at) continue
            const hit = highlightRanges(r, entry.anchor, detail.book.hash).find(
              (range) =>
                range.isPointInRange(at.startContainer, at.startOffset) &&
                Array.from(range.getClientRects()).some(
                  (b) => x >= b.left && x < b.right && y >= b.top && y < b.bottom,
                ),
            )
            if (!hit) continue
            setClicked(entry)
            setSelection(entry.anchor)
            setMenu(floatingPoint(new DOMRect(x, y, 1, 1), 332, 84))
            return
          }
          setMenu(null)
          setClicked(null)
          setSelection(null)
        }
      })
    const keys = (e: KeyboardEvent) => {
      if (e.shiftKey) showSelection(p.mode !== '泛读')
    }
    const context = (e: MouseEvent) => {
      if (window.getSelection()?.toString()) {
        e.preventDefault()
        showSelection()
      }
    }
    const hide = () => setMenu(null)
    r.addEventListener('pointerup', picked)
    r.addEventListener('keyup', keys)
    r.addEventListener('contextmenu', context)
    r.addEventListener('scroll', hide)
    return () => {
      r.removeEventListener('pointerup', picked)
      r.removeEventListener('keyup', keys)
      r.removeEventListener('contextmenu', context)
      r.removeEventListener('scroll', hide)
    }
  }, [root, p.mode, exam, detail.book.id])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (isInput(e.target)) return
      if (matchesKey(e, p.shortcuts.dismiss)) {
        setMenu(null)
        setDraft(null)
        setSelection(null)
        window.getSelection()?.removeAllRanges()
        return
      }
      if (draft || exam) return
      const i = ['yellow', 'blue', 'green', 'pink'].findIndex((k) => matchesKey(e, p.shortcuts[k]))
      if (
        i >= 0 &&
        selection &&
        root.current &&
        resolveAnchor(root.current, selection, detail.book.hash) &&
        !window.getSelection()?.isCollapsed &&
        root.current.contains(window.getSelection()?.anchorNode || null)
      ) {
        e.preventDefault()
        mark(i)
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [selection, p, draft, exam])
  useEffect(() => {
    if (!root.current) return
    const groups = new Map<string, Range[]>(),
      r = root.current
    if (!exam) {
      for (const e of entries.filter((x) => x.kind === 'highlights' && !x.issue)) {
        for (const range of highlightRanges(r, e.anchor, detail.book.hash)) {
          const color = /^#[a-f0-9]{6}$/i.test(e.color) ? e.color : p.colors[0]
          groups.set(color, [...(groups.get(color) || []), range])
        }
      }
      if (selection && !clicked && !menu) {
        const range = resolveAnchor(r, selection, detail.book.hash)
        if (range) groups.set('selection', [range])
      }
    }
    const style = document.createElement('style')
    for (const [color, ranges] of groups) {
      const id = color === 'selection' ? 'folio-focus' : 'folio-' + color.slice(1)
      CSS.highlights.set(id, new Highlight(...ranges))
      style.textContent +=
        '::highlight(' +
        id +
        '){' +
        (color === 'selection'
          ? 'text-decoration:underline solid var(--accent)'
          : 'background-color:' + color + '95') +
        '}'
    }
    document.head.append(style)
    return () => {
      style.remove()
      for (const c of groups.keys())
        CSS.highlights.delete(c === 'selection' ? 'folio-focus' : 'folio-' + c.slice(1))
    }
  }, [root, entries, selection, detail.book.hash, p.colors, revision, exam, clicked, menu])
  useEffect(() => {
    const e = pendingJump.current,
      r = root.current
    if (!e || !r) return
    const slot = r.querySelector('[data-section="' + e.anchor.section + '"][data-ready=yes]')
    if (!slot) return
    if (detail.book.fixed && !slot.querySelector('.textLayer [data-block]') && e.anchor.quote)
      return
    const range = highlightRanges(r, e.anchor, detail.book.hash)[0]
    pendingJump.current = null
    if (range) {
      const rect = range.getBoundingClientRect(),
        rr = r.getBoundingClientRect()
      if (rect.top < rr.top || rect.bottom > rr.bottom)
        r.scrollBy({ top: rect.top - rr.top - 40, behavior: 'instant' })
      setClicked(null)
      setSelection(e.anchor)
      setMenu(null)
    } else if (e.anchor.quote) notify('此记录的原文定位待修复')
  }, [revision, tick])
  control.current = {
    bookmark: () => {
      if (exam || !root.current) return
      const fallback: Anchor = {
        hash: detail.book.hash,
        section: place.section,
        key: detail.toc[place.section].key,
        start: place.block,
        end: place.block,
        a: place.offset,
        b: place.offset,
        quote: '',
      }
      const a = selection || fallback
      void save(newEntry('bookmarks', a, detail.toc[a.section].title))
    },
    undo: () => {
      if (exam) return
      const last = undo.current.pop()
      if (last)
        void last()
          .then(() => notify('已撤销'))
          .catch((e) => {
            undo.current.push(last)
            notify(String(e.message))
          })
      else notify('没有可撤销的修改')
    },
    jump: (e) => {
      pendingJump.current = e
      go(e.anchor.section, e.anchor.start, e.anchor.a)
      setTick((n) => n + 1)
    },
    edit: (e) => {
      if (!exam) setDraft({ ...e, detail: { ...e.detail } })
    },
    remove: (e) => {
      void remove(e)
    },
    note: (a, body, parent) => {
      if (!exam) setDraft(newEntry('notes', a, body, '', parent))
    },
  }
  if (exam) return null
  return (
    <>
      {menu && selection && (
        <div
          className={'selectionMenu ' + (menu.docked ? 'docked' : '')}
          role="toolbar"
          aria-label="选区操作"
          style={{ left: menu.left, top: menu.top }}
          onMouseDown={(e) => {
            if (!(e.target instanceof HTMLSelectElement)) e.preventDefault()
          }}
        >
          {clicked ? (
            <strong>修改高亮颜色</strong>
          ) : (
            <>
              {' '}
              <select aria-label="选区类型" value={type} onChange={(e) => setType(e.target.value)}>
                {['单词', '短语', '句子', '多句', '段落'].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
              {(lexical ? (['词典', '翻译'] as const) : (['翻译', '词典'] as const)).map(
                (action, i) => (
                  <button
                    key={action}
                    className={i === 0 ? 'sel' : ''}
                    onClick={() => choose(action)}
                  >
                    {action === '词典' ? '查词' : '翻译'}
                  </button>
                ),
              )}
              <button onClick={() => choose('AI')}>AI 解析</button>
              <button onClick={() => choose('ChatGPT')}>询问 ChatGPT</button>
              <button
                onClick={() => {
                  void api.call('copy', selection.quote)
                  setMenu(null)
                }}
              >
                复制
              </button>
            </>
          )}
          <div className="swatches">
            {p.colors.map((c, i) => (
              <button
                aria-label={p.meanings[i]}
                key={i}
                style={{ background: c }}
                onClick={() => mark(i)}
              />
            ))}
          </div>
          <button
            onClick={() => {
              setMenu(null)
              setDraft(newEntry('notes', selection, '', '', clicked?.id || null))
            }}
          >
            {clicked ? '添加笔记' : '笔记'}
          </button>
          {clicked ? (
            <button onClick={() => remove(clicked)}>取消高亮</button>
          ) : (
            <>
              <button onClick={() => save(newEntry('vocabulary', selection, selection.quote))}>
                生词本
              </button>
              <button
                onClick={() => {
                  setMenu(null)
                  setDraft(newEntry('grammar_entries', selection, selection.quote))
                }}
              >
                句库
              </button>
              {onSpeak && (
                <button
                  onClick={() => {
                    setMenu(null)
                    onSpeak(selection)
                  }}
                >
                  朗读
                </button>
              )}
            </>
          )}
        </div>
      )}
      {draft && (
        <Modal title={'编辑' + kindLabel[draft.kind]} close={() => setDraft(null)}>
          <div className="form">
            <blockquote>{draft.anchor.quote || draft.body}</blockquote>
            <label>
              {draft.kind === 'notes' ? 'Markdown 笔记' : '内容'}
              <textarea
                aria-label="记录内容"
                autoFocus
                value={draft.body}
                onChange={(e) => setDraft({ ...draft, body: e.target.value })}
              />
            </label>
            {draft.kind === 'highlights' && (
              <label>
                颜色{' '}
                <input
                  type="color"
                  value={draft.color}
                  onChange={(e) => setDraft({ ...draft, color: e.target.value })}
                />
              </label>
            )}
            <label>
              标签
              <input
                value={draft.tags}
                onChange={(e) => setDraft({ ...draft, tags: e.target.value })}
              />
            </label>
            {draft.kind === 'notes' && (
              <label>
                关联高亮
                <select
                  value={draft.parent || ''}
                  onChange={(e) => setDraft({ ...draft, parent: e.target.value || null })}
                >
                  <option value="">独立笔记</option>
                  {entries
                    .filter((e) => e.kind === 'highlights')
                    .map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.anchor.quote.slice(0, 42)}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {(draft.kind === 'grammar_entries'
              ? [
                  '自然翻译',
                  '语法结构',
                  '主干与修饰',
                  '语法知识',
                  '可替换句型',
                  '改写示例',
                  '我的仿写',
                  '教材与章节',
                ]
              : draft.kind === 'vocabulary'
                ? [
                    '原形',
                    '音标',
                    '词性',
                    '可数性或及物性',
                    '中文释义',
                    '英文释义',
                    '语境义',
                    '搭配',
                    '例句',
                  ]
                : []
            ).map((k) => (
              <label key={k}>
                {k}
                <input
                  value={draft.detail[k] || ''}
                  onChange={(e) =>
                    setDraft({ ...draft, detail: { ...draft.detail, [k]: e.target.value } })
                  }
                />
              </label>
            ))}
            <button
              className="primary"
              onClick={async () => {
                await save(draft)
                setDraft(null)
              }}
            >
              保存记录
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
