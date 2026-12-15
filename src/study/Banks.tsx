import React, { useEffect, useState } from 'react'
import type { Book, Entry, Metrics } from '../model'
import { api, Modal, stamp } from '../ui'
import { entryPayload, kindLabel } from '../reader/StudyTools'
import { Markdown } from './Markdown'
const mastery = ['陌生', '似曾相识', '认识', '熟练掌握', '可以主动使用']
const fields = {
  vocabulary: [
    '原形',
    '音标',
    '词性',
    '可数性或及物性',
    '中文释义',
    '英文释义',
    '语境义',
    '搭配',
    '例句',
  ],
  grammar_entries: [
    '自然翻译',
    '语法结构',
    '主干与修饰',
    '语法知识',
    '可替换句型',
    '改写示例',
    '我的仿写',
    '教材与章节',
  ],
}
export function Banks({
  area,
  books,
  open,
}: {
  area: string
  books: Book[]
  open: (id: string, entry: Entry) => void
}) {
  const [entries, setEntries] = useState<Entry[]>([]),
    [query, setQuery] = useState(''),
    [book, setBook] = useState(''),
    [chapter, setChapter] = useState(''),
    [color, setColor] = useState(''),
    [tag, setTag] = useState(''),
    [draft, setDraft] = useState<Entry | null>(null),
    [days, setDays] = useState<Metrics[]>([]),
    [sort, setSort] = useState('A–Z')
  const refresh = () => api.call('entries', null).then(setEntries)
  useEffect(() => {
    void refresh()
    void api.call('metrics', null).then(setDays)
    setQuery('')
    setChapter('')
    setBook('')
    setColor('')
    setTag('')
  }, [area])
  if (area === '阅读统计') {
    const week = days.slice(-7),
      sum = (rows: Metrics[], k: keyof Omit<Metrics, 'day'>) => rows.reduce((a, b) => a + b[k], 0),
      today = days.at(-1),
      minutes = (s: number) => Math.round(s / 60)
    return (
      <div className="statistics">
        <div className="metricRow">
          {[
            ['今日有效阅读', minutes(today?.seconds || 0) + ' 分钟'],
            ['近七日有效阅读', minutes(sum(week, 'seconds')) + ' 分钟'],
            ['近七日估算词数', sum(week, 'words')],
            ['近七日新增词 / 句', sum(week, 'vocab') + ' / ' + sum(week, 'grammar')],
          ].map(([l, v]) => (
            <div key={l}>
              <small>{l}</small>
              <strong>{v}</strong>
            </div>
          ))}
        </div>
        <h3>近七日阅读速度</h3>
        <div className="trend">
          {week.map((d) => {
            const wpm = d.seconds >= 10 ? Math.round(d.words / (d.seconds / 60)) : 0
            return (
              <div key={d.day}>
                <small>{wpm || '—'}</small>
                <i style={{ height: Math.min(100, wpm / 3) + 2 }} />
                <small>{d.day.slice(5)}</small>
              </div>
            )
          })}
        </div>
        <p className="muted">
          WPM 为估算值。只计入前台活跃时间，45
          秒无操作后暂停。词数依据连续两次采样都可见的英文词，同一阅读会话内去重。
        </p>
        <h3>完成度</h3>
        {books
          .filter((b) => !b.archived && b.opened)
          .map((b) => (
            <p key={b.id}>
              {b.title} · {Math.round(b.progress * 100)}%
            </p>
          ))}
      </div>
    )
  }
  const kind = area === '生词本' ? 'vocabulary' : area === '语法句库' ? 'grammar_entries' : 'notes',
    scope = entries.filter((e) =>
      kind === 'notes' ? ['notes', 'highlights', 'bookmarks'].includes(e.kind) : e.kind === kind,
    )
  const tags = [
      ...new Set(
        scope.flatMap((e) =>
          e.tags
            .split(/[,，]/)
            .map((t) => t.trim())
            .filter(Boolean),
        ),
      ),
    ],
    sources = new Map(books.map((b) => [b.id, b]))
  const groups = new Map<string, Entry[]>()
  for (const e of scope.filter(
    (e) =>
      (!book || e.book_id === book) &&
      (!chapter || e.anchor.key === chapter) &&
      (!tag ||
        e.tags
          .split(/[,，]/)
          .map((t) => t.trim())
          .includes(tag)) &&
      (!color || e.color === color) &&
      [e.anchor.quote, e.body, e.tags, ...Object.values(e.detail)]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )) {
    const key = kind === 'vocabulary' ? (e.detail['原形'] || e.anchor.quote).toLowerCase() : e.id
    groups.set(key, [...(groups.get(key) || []), e])
  }
  const items = [...groups]
  if (kind === 'vocabulary' && sort === 'A–Z') items.sort(([a], [b]) => a.localeCompare(b, 'en'))
  return (
    <>
      <div className="bankFilters">
        <input
          aria-label="搜索学习记录"
          placeholder="搜索原词、原句或笔记"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          aria-label="筛选书籍"
          value={book}
          onChange={(e) => {
            setBook(e.target.value)
            setChapter('')
          }}
        >
          <option value="">全部书籍</option>
          {books.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
            </option>
          ))}
        </select>
        <select aria-label="筛选章节" value={chapter} onChange={(e) => setChapter(e.target.value)}>
          <option value="">全部章节</option>
          {[
            ...new Map(
              scope.filter((e) => !book || e.book_id === book).map((e) => [e.anchor.key, e]),
            ).values(),
          ].map((e) => (
            <option value={e.anchor.key} key={e.anchor.key}>
              {e.detail['章节'] || '第 ' + (e.anchor.section + 1) + ' 节'}
            </option>
          ))}
        </select>
        <select aria-label="筛选标签" value={tag} onChange={(e) => setTag(e.target.value)}>
          <option value="">全部标签</option>
          {tags.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        {kind === 'notes' && (
          <select aria-label="筛选颜色" value={color} onChange={(e) => setColor(e.target.value)}>
            <option value="">全部颜色</option>
            {[...new Set(scope.map((e) => e.color).filter(Boolean))].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        )}
        {kind === 'vocabulary' && (
          <select aria-label="词条排序" value={sort} onChange={(e) => setSort(e.target.value)}>
            <option>A–Z</option>
            <option>最近添加</option>
          </select>
        )}
      </div>
      {!items.length && <div className="empty">暂无匹配记录</div>}
      {items.map(([key, group]) => (
        <section className="bankGroup" key={key}>
          {kind === 'vocabulary' && <h3>{key}</h3>}
          {group.map((e) => (
            <article key={e.id}>
              <small>
                {sources.get(e.book_id)?.title} · 第 {e.anchor.section + 1} 节 ·{' '}
                {e.detail['章节'] || stamp(e.created)} · {kindLabel[e.kind]}
              </small>
              <blockquote>{e.detail['原句'] || e.anchor.quote}</blockquote>
              {e.body !== e.anchor.quote && <Markdown text={e.body} />}
              <p>{e.detail['中文释义'] || e.detail['自然翻译'] || ''}</p>
              <div className="actions">
                <button onClick={() => open(e.book_id, e)}>返回原文</button>
                <button onClick={() => setDraft({ ...e, detail: { ...e.detail } })}>
                  编辑记录
                </button>
                {kind === 'vocabulary' && (
                  <>
                    <select
                      aria-label="熟悉程度"
                      value={e.detail['熟悉程度'] || '陌生'}
                      onChange={async (ev) => {
                        await api.call(
                          'saveEntry',
                          entryPayload({
                            ...e,
                            detail: {
                              ...e.detail,
                              熟悉程度: ev.target.value,
                              最近复习: new Date().toISOString(),
                            },
                          }),
                        )
                        await refresh()
                      }}
                    >
                      {mastery.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                    <small>
                      查询 {e.detail['查询次数'] || 0} 次 ·{' '}
                      {e.detail['最近复习']
                        ? '复习于 ' + e.detail['最近复习'].slice(0, 10)
                        : '尚未复习'}
                    </small>
                  </>
                )}
              </div>
            </article>
          ))}
        </section>
      ))}
      {draft && (
        <Modal title="编辑学习记录" close={() => setDraft(null)}>
          <div className="form">
            <blockquote>{draft.anchor.quote}</blockquote>
            <label>
              内容
              <textarea
                value={draft.body}
                onChange={(e) => setDraft({ ...draft, body: e.target.value })}
              />
            </label>
            {(draft.kind === 'vocabulary' || draft.kind === 'grammar_entries'
              ? fields[draft.kind]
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
            <label>
              标签
              <input
                value={draft.tags}
                onChange={(e) => setDraft({ ...draft, tags: e.target.value })}
              />
            </label>
            <button
              className="primary"
              onClick={async () => {
                await api.call('saveEntry', entryPayload(draft))
                setDraft(null)
                refresh()
              }}
            >
              保存
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}
