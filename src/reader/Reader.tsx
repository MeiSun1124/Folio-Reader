import React, { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  PanelLeft,
  PanelRight,
  Search,
  ScanLine,
  Maximize,
  ChevronLeft,
  ChevronRight,
  Bookmark,
  SlidersHorizontal,
  BookOpen,
  Volume2,
  Film,
} from 'lucide-react'
import type { BookDetail, Place, Prefs, Entry, Anchor, GuideAnchor } from '../model'
import { api, errText, IconButton, Modal } from '../ui'
import { Viewport, type Navigation, type Target } from './Viewport'
import { SpeechBar } from './SpeechBar'
import { Media } from './Media'
import { useReadingTime } from './analytics'
import { AssistantPanel } from './AssistantPanel'
import { LineGuide, type GuideState } from './LineGuide'
import { matchesKey, isInput } from './shortcuts'
import { StudyTools, entryPayload, kindLabel, type StudyControl, type Question } from './StudyTools'
import { adapterFor } from './adapters'
import { Contents } from './Contents'
import { progressTarget, weights, chooseChapter } from './progress'
import { Appearance } from './Appearance'
export function Reader({
  detail,
  prefs,
  setPrefs,
  back,
  notify,
  requested,
}: {
  detail: BookDetail
  requested: Entry | null
  prefs: Prefs
  setPrefs: (v: Partial<Prefs>) => void
  back: () => void
  notify: (s: string) => void
}) {
  const [left, setLeft] = useState(prefs.mode !== '泛读'),
    [right, setRight] = useState(false),
    [settings, setSettings] = useState(false),
    [tab, setTab] = useState('目录'),
    [q, setQ] = useState(''),
    [hits, setHits] = useState<
      { section: number; block: string; offset: number; title: string; text: string }[]
    >([])
  const [place, setPlace] = useState(detail.place),
    [target, setTarget] = useState<Target>({ ...detail.place, nonce: 0 }),
    root = useRef<HTMLDivElement>(null),
    nav = useRef<Navigation | null>(null),
    placeRef = useRef<Place>(detail.place),
    timer = useRef(0)
  const [revision, setRevision] = useState(0),
    [entries, setEntries] = useState(detail.entries),
    [question, setQuestion] = useState<Question | null>(null),
    [exam, setExam] = useState(false)
  const began = useRef(Date.now()),
    [recap, setRecap] = useState(false),
    [chosen, setChosen] = useState<string[]>([])
  const candidates = entries.filter(
    (e) => e.created >= began.current && ['vocabulary', 'grammar_entries'].includes(e.kind),
  )
  const guide = useRef<GuideState>({ anchor: detail.guideAnchor, reveal: true })
  const pendingGuide = useRef<GuideAnchor | null | undefined>(undefined)
  function saveGuide(anchor: GuideAnchor | null) {
    flushed.current = false
    pendingGuide.current = anchor
    void api
      .call('saveGuide', { id: detail.book.id, anchor })
      .then(() => {
        if (pendingGuide.current === anchor) pendingGuide.current = undefined
      })
      .catch((e) => notify(errText(e)))
  }
  function flushGuide() {
    const anchor = pendingGuide.current
    if (anchor === undefined) return true
    const error = api.flushGuide({ id: detail.book.id, anchor })
    if (error) {
      notify(error)
      return false
    }
    pendingGuide.current = undefined
    return true
  }
  const flushed = useRef(false)
  function flushReader() {
    if (flushed.current) return true
    if (!flushGuide()) return false
    // A scroll event may still be waiting for the viewport's measurement debounce.
    const last = nav.current?.snapshot() || placeRef.current
    clearTimeout(timer.current)
    const error = api.flushPosition({ id: detail.book.id, place: last })
    if (error) {
      notify(error)
      return false
    }
    flushed.current = true
    return true
  }
  function returnToLibrary() {
    if (flushReader()) back()
  }
  const leave = () => {
    if (prefs.mode === '泛读' && prefs.reviewOnExit && candidates.length && !exam) {
      setChosen(
        [
          ...candidates.filter((e) => e.kind === 'vocabulary').slice(0, prefs.wordGoal),
          ...candidates.filter((e) => e.kind === 'grammar_entries').slice(0, prefs.sentenceGoal),
        ].map((e) => e.id),
      )
      setRecap(true)
    } else returnToLibrary()
  }
  const [speechOpen, setSpeechOpen] = useState(false),
    [speechAnchor, setSpeechAnchor] = useState<Anchor | null>(null),
    [media, setMedia] = useState(false)
  useReadingTime(detail.book.id, root)
  const study = useRef<StudyControl | null>(null)
  useEffect(() => {
    if (requested) study.current?.jump(requested)
  }, [requested])
  const ask = (s: Question) => {
    setQuestion(s)
    setRight(true)
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const hit = (k: string) => matchesKey(e, prefs.shortcuts[k])
      if (hit('search')) {
        e.preventDefault()
        setLeft(true)
        setTab('搜索')
        return
      }
      if (hit('left')) {
        e.preventDefault()
        setLeft((v) => !v)
        return
      }
      if (isInput(e.target) || document.querySelector('[role=dialog]')) return
      if (hit('right') && !exam) {
        e.preventDefault()
        setRight((v) => !v)
      }
      if (hit('guide') && !exam) {
        e.preventDefault()
        setPrefs({ guide: !prefs.guide })
      }
      if (hit('larger') || hit('smaller')) {
        e.preventDefault()
        const d = hit('larger') ? 1 : -1
        setPrefs(
          detail.book.fixed
            ? { zoom: Math.min(3, Math.max(0.4, prefs.zoom + 0.1 * d)) }
            : { size: Math.min(48, Math.max(12, prefs.size + d)) },
        )
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [prefs, exam])
  const go = (section: number, block?: string, offset?: number) =>
    setTarget({ section, block, offset, nonce: Date.now() })
  const position = (p: Place) => {
    flushed.current = false
    placeRef.current = p
    setPlace(p)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(
      () => void api.call('position', { id: detail.book.id, place: p }),
      120,
    )
  }
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!flushReader()) event.preventDefault()
    }
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('pagehide', flushReader)
    return () => {
      flushReader()
      window.removeEventListener('beforeunload', beforeUnload)
      window.removeEventListener('pagehide', flushReader)
    }
  }, [detail.book.id])
  useEffect(() => {
    let current = true
    const timer = window.setTimeout(() => {
      if (q.trim())
        adapterFor(detail.book)
          .search(detail.book.id, q.trim())
          .then((v) => {
            if (current) setHits(v)
          })
      else setHits([])
    }, 120)
    return () => {
      clearTimeout(timer)
      current = false
    }
  }, [q, detail.book.id])
  const resize = (e: React.PointerEvent, side: 'left' | 'right') => {
    const start = e.clientX,
      w = side === 'left' ? prefs.leftWidth : prefs.rightWidth
    const move = (m: PointerEvent) => {
      const n = w + (m.clientX - start) * (side === 'left' ? 1 : -1)
      setPrefs(
        side === 'left'
          ? { leftWidth: Math.max(150, Math.min(440, n)) }
          : { rightWidth: Math.max(240, Math.min(600, n)) },
      )
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  return (
    <div className="reader">
      <header className="readerTop">
        <IconButton label="返回书库" onClick={leave}>
          <ArrowLeft />
        </IconButton>
        <IconButton label="目录" active={left} onClick={() => setLeft(!left)}>
          <PanelLeft />
        </IconButton>
        <IconButton
          label="书内搜索"
          onClick={() => {
            setTab('搜索')
            setLeft(true)
          }}
        >
          <Search />
        </IconButton>
        <strong>{detail.book.title}</strong>
        <IconButton
          label="Line Guide"
          disabled={exam}
          active={prefs.guide}
          onClick={() => setPrefs({ guide: !prefs.guide })}
        >
          <ScanLine />
        </IconButton>
        <IconButton label="阅读设置" onClick={() => setSettings(true)}>
          <SlidersHorizontal />
        </IconButton>
        <select
          aria-label="阅读模式"
          value={prefs.mode}
          onChange={(e) => {
            const mode = e.target.value as Prefs['mode']
            setPrefs({ mode })
            setLeft(mode !== '泛读')
            setRight(mode === '精读')
          }}
        >
          {['泛读', '精读', '学术'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <IconButton label="AI 侧栏" disabled={exam} active={right} onClick={() => setRight(!right)}>
          <PanelRight />
        </IconButton>
        <IconButton
          label="朗读设置"
          disabled={exam}
          onClick={() => {
            setSpeechAnchor(null)
            setSpeechOpen(!speechOpen)
          }}
        >
          <Volume2 />
        </IconButton>
        <IconButton label="影视配对" onClick={() => setMedia(true)}>
          <Film />
        </IconButton>
        <IconButton label="添加书签" disabled={exam} onClick={() => study.current?.bookmark()}>
          <Bookmark />
        </IconButton>
        <IconButton label="全屏" onClick={() => api.call('fullscreen', null)}>
          <Maximize />
        </IconButton>
      </header>
      {speechOpen && !exam && (
        <SpeechBar
          detail={detail}
          p={prefs}
          set={setPrefs}
          root={root}
          place={place}
          anchor={speechAnchor}
          close={() => setSpeechOpen(false)}
          notify={notify}
        />
      )}
      {recap && (
        <Modal title="本次泛读精选" close={() => setRecap(false)}>
          <div className="form">
            <p>已暂存 {candidates.length} 条。勾选的词句会加上「泛读精选」标签。</p>
            {candidates.map((e) => (
              <label key={e.id}>
                <input
                  type="checkbox"
                  checked={chosen.includes(e.id)}
                  onChange={(ev) =>
                    setChosen(
                      ev.target.checked ? [...chosen, e.id] : chosen.filter((x) => x !== e.id),
                    )
                  }
                />
                {e.anchor.quote}
              </label>
            ))}
            <button
              className="primary"
              onClick={async () => {
                for (const e of candidates.filter((x) => chosen.includes(x.id)))
                  await api.call(
                    'saveEntry',
                    entryPayload({ ...e, tags: [e.tags, '泛读精选'].filter(Boolean).join(',') }),
                  )
                returnToLibrary()
              }}
            >
              保存并返回书库
            </button>
            <button onClick={returnToLibrary}>跳过精选</button>
          </div>
        </Modal>
      )}
      {media && (
        <Media
          detail={detail}
          entries={entries}
          change={setEntries}
          close={() => setMedia(false)}
        />
      )}
      <div className="readerBody">
        {left && (
          <>
            <aside className="readerSide" style={{ width: prefs.leftWidth }}>
              <div className="sideTitle">
                <BookOpen size={17} />
                <b>书内导航</b>
              </div>
              <div className="tabs">
                {(exam ? ['目录', '搜索'] : ['目录', '搜索', '书签', '笔记']).map((t) => (
                  <button className={t === tab ? 'sel' : ''} key={t} onClick={() => setTab(t)}>
                    {t}
                  </button>
                ))}
              </div>
              {tab === '目录' ? (
                <Contents
                  detail={detail}
                  section={place.section}
                  block={place.block}
                  offset={place.offset}
                  go={go}
                />
              ) : tab === '搜索' ? (
                <>
                  <input
                    autoFocus
                    placeholder="在本书中搜索"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                  />
                  {hits.map((h, i) => (
                    <button
                      key={i}
                      className="tocItem"
                      onClick={() => go(h.section, h.block, h.offset)}
                    >
                      <small>{h.title}</small>
                      {h.text}
                    </button>
                  ))}
                </>
              ) : (
                <>
                  <div className="miniActions">
                    <button onClick={() => study.current?.undo()}>撤销上次修改</button>
                  </div>
                  {entries
                    .filter((e) =>
                      tab === '书签' ? e.kind === 'bookmarks' : e.kind !== 'bookmarks',
                    )
                    .map((e) => (
                      <div className="entryItem" key={e.id}>
                        <button className="tocItem" onClick={() => study.current?.jump(e)}>
                          <small>
                            {kindLabel[e.kind]}
                            {e.issue && ' · ' + e.issue} · {detail.toc[e.anchor.section]?.title}
                          </small>
                          {e.body || e.anchor.quote}
                        </button>
                        <div className="miniActions">
                          <button onClick={() => study.current?.edit(e)}>编辑</button>
                          {e.kind === 'highlights' && (
                            <button onClick={() => study.current?.note(e.anchor, '', e.id)}>
                              关联笔记
                            </button>
                          )}
                          <button onClick={() => study.current?.remove(e)}>删除</button>
                        </div>
                      </div>
                    ))}
                </>
              )}
            </aside>
            <div className="resizeHandle" onPointerDown={(e) => resize(e, 'left')} />
          </>
        )}
        <main className="readingCenter">
          <Viewport
            detail={detail}
            prefs={prefs}
            target={target}
            rootRef={root}
            onPosition={position}
            onReady={() => setRevision((n) => n + 1)}
            navRef={nav}
            onNavigate={(dest) => {
              if (prefs.guide || guide.current.anchor) guide.current.destination = dest
              guide.current.reveal = false
            }}
            onReflow={() => {
              guide.current.reveal = true
            }}
          />
          <LineGuide
            root={root}
            p={prefs}
            nav={nav}
            revision={revision}
            book={detail.book}
            state={guide}
            place={placeRef}
            save={saveGuide}
            enabled={prefs.guide && !exam}
            count={detail.toc.length}
            notify={notify}
          />
          <StudyTools
            root={root}
            detail={detail}
            p={prefs}
            revision={revision}
            entries={entries}
            setEntries={setEntries}
            go={go}
            place={place}
            control={study}
            onSpeak={(a) => {
              setSpeechAnchor({ ...a })
              setSpeechOpen(true)
            }}
            ask={ask}
            exam={exam}
            notify={notify}
          />
        </main>
        {right && !exam && (
          <>
            <div className="resizeHandle" onPointerDown={(e) => resize(e, 'right')} />
            <aside className="readerSide right" style={{ width: prefs.rightWidth }}>
              <AssistantPanel
                detail={detail}
                q={question}
                p={prefs}
                set={setPrefs}
                notify={notify}
                saveNote={(text) => {
                  if (question) study.current?.note(question.anchor, text)
                }}
                saveWord={async (word) => {
                  if (!question) return
                  const a = question.anchor,
                    id = crypto.randomUUID(),
                    values = {
                      原形: word.lemma,
                      音标: word.phonetic || '',
                      词性: word.pos || '',
                      可数性或及物性: word.grammar || '',
                      中文释义: word.chinese || '',
                      英文释义: word.english || '',
                      搭配: word.collocations || '',
                      例句: word.example || '',
                      来源: word.source,
                      查询次数: String(word.queries || 1),
                    }
                  await api.call('saveEntry', {
                    id,
                    book: detail.book.id,
                    kind: 'vocabulary',
                    anchor: a,
                    body: word.term,
                    color: '',
                    tags: '',
                    detail: values,
                    parent: null,
                  })
                  setEntries(
                    (await api.call('entries', null)).filter((e) => e.book_id === detail.book.id),
                  )
                  notify('已保存词条和语境')
                }}
              />
            </aside>
          </>
        )}
      </div>
      <footer className="readerFoot">
        <span>
          {chooseChapter(detail.navigation, place.section, place.block, place.offset)?.title ||
            detail.navigation?.labels[place.section] ||
            detail.toc[place.section]?.title}
          {detail.book.author && <small className="readerAuthor"> · {detail.book.author}</small>}
        </span>
        <IconButton label="上一页" onClick={() => nav.current?.turn(-1)}>
          <ChevronLeft />
        </IconButton>
        <input
          aria-label="阅读进度"
          type="range"
          min={0}
          max={1000}
          value={Math.round(place.progress * 1000)}
          onChange={(e) => {
            if (!detail.book.fixed) {
              setTarget({
                ...progressTarget(weights(detail), Number(e.target.value) / 1000),
                nonce: Date.now(),
              })
              return
            }
            const n = (Number(e.target.value) / 1000) * detail.toc.length
            setTarget({
              section: Math.max(0, Math.min(detail.toc.length - 1, Math.ceil(n) - 1)),
              nonce: Date.now(),
            })
          }}
        />
        <IconButton label="下一页" onClick={() => nav.current?.turn(1)}>
          <ChevronRight />
        </IconButton>
        <small>{detail.book.fixed ? '页码' : '原书分段'}</small>
        <input
          className="jumpNumber"
          aria-label="跳至章节或页码"
          type="number"
          min={1}
          max={detail.toc.length}
          key={place.section}
          defaultValue={place.section + 1}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const n = Math.trunc(Number(e.currentTarget.value))
              if (n >= 1 && n <= detail.toc.length) go(n - 1)
            }
          }}
        />
        <small>
          / {detail.toc.length} · {detail.book.fixed ? '页码位置' : '正文进度'}{' '}
          {Math.round(place.progress * 100)}%
        </small>
      </footer>
      {settings && (
        <Modal title="阅读设置" close={() => setSettings(false)}>
          <Appearance p={prefs} set={setPrefs} />
          <div className="form guidePreferences">
            <h3>Line Guide</h3>
            <label>
              辅助区域宽度
              <select
                value={prefs.guideWidth}
                onChange={(e) => setPrefs({ guideWidth: e.target.value as Prefs['guideWidth'] })}
              >
                <option value="panel">阅读面板宽度</option>
                <option value="body">正文宽度</option>
                <option value="custom">自定义宽度</option>
              </select>
            </label>
            {prefs.guideWidth === 'custom' && (
              <label>
                阅读面板宽度的 {prefs.guidePercent}%（至少覆盖当前正文栏）
                <input
                  aria-label="自定义宽度百分比"
                  type="range"
                  min={60}
                  max={100}
                  step={1}
                  value={prefs.guidePercent}
                  onChange={(e) => setPrefs({ guidePercent: +e.target.value })}
                />
              </label>
            )}
            <label>
              辅助线颜色{' '}
              <input
                type="color"
                value={prefs.guideColor}
                onChange={(e) => setPrefs({ guideColor: e.target.value })}
              />
            </label>
            {(
              [
                ['guideLines', '行数', 1, 6, 1],
                ['guideOpacity', '辅助线透明度', 0, 1, 0.05],
                ['mask', '上下文遮罩强度', 0, 0.9, 0.05],
              ] as const
            ).map(([k, l, min, max, step]) => (
              <label key={k}>
                {l} <output aria-hidden="true">{prefs[k]}</output>
                <input
                  type="range"
                  aria-label={l}
                  min={min}
                  max={max}
                  step={step}
                  value={prefs[k]}
                  onChange={(e) => setPrefs({ [k]: +e.target.value })}
                />
              </label>
            ))}
            <label>
              <input
                type="checkbox"
                checked={exam}
                onChange={(e) => {
                  setExam(e.target.checked)
                  setTab('目录')
                  setRight(false)
                  setSpeechOpen(false)
                }}
              />{' '}
              考试模拟
            </label>
          </div>
        </Modal>
      )}
    </div>
  )
}
