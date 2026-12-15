import { TranslationPane } from './TranslationPane'
import { isLexical, profileFor, selectionKind, type DictionaryMode } from '../services/language'
import React, { useEffect, useRef, useState } from 'react'
import type { BookDetail, Chat, Lookup, Prefs, Section } from '../model'
import type { Question } from './StudyTools'
import { api, errText } from '../ui'
import { templates, promptFor, guard } from '../services/prompts'
import { DictionaryCard } from './DictionaryCard'
import { contextFor } from '../services/prompts'
import { Markdown } from '../study/Markdown'
export function AssistantPanel({
  detail,
  q,
  p,
  set,
  saveNote,
  saveWord,
  notify,
}: {
  detail: BookDetail
  q: Question | null
  p: Prefs
  set: (v: Partial<Prefs>) => void
  saveNote: (text: string) => void
  saveWord: (v: Lookup) => void
  notify: (s: string) => void
}) {
  const [tab, setTab] = useState('AI'),
    [excerpt, setExcerpt] = useState(''),
    [term, setTerm] = useState(''),
    [word, setWord] = useState<Lookup | null>(null),
    [draft, setDraft] = useState(''),
    [template, setTemplate] = useState<string>(templates[0][0]),
    [method, setMethod] = useState('网页'),
    [messages, setMessages] = useState<Chat[]>([]),
    [partial, setPartial] = useState(''),
    [busy, setBusy] = useState(false),
    [has, setHas] = useState(false),
    [finding, setFinding] = useState(false),
    [error, setError] = useState('')
  const dictionaryRequest = useRef(''),
    panel = useRef<HTMLElement>(null)
  const lookupID = useRef(0),
    req = useRef(0),
    draftRef = useRef(''),
    previous = useRef<string | null>(null)
  const load = () => api.call('messages', detail.book.id).then(setMessages)
  useEffect(() => {
    void load()
    void api.call('keyStatus', null).then(setHas)
    const off = api.onChat((v) => {
      if (v.book !== detail.book.id) return
      if (v.done) {
        setPartial('')
        setBusy(false)
        void load()
      } else {
        setBusy(true)
        setPartial((s) => s + v.delta)
      }
    })
    return off
  }, [detail.book.id])
  function cancelLookup() {
    ++lookupID.current
    if (dictionaryRequest.current) {
      void api.call('cancelLanguage', dictionaryRequest.current)
      dictionaryRequest.current = ''
    }
    setFinding(false)
  }
  const find = async (t: string, mode: DictionaryMode, manual = false) => {
    cancelLookup()
    if (!isLexical(selectionKind(t)) && !manual) {
      setError('请在词典中输入单词或短语，或切换到翻译。')
      return
    }
    const request = crypto.randomUUID()
    dictionaryRequest.current = request
    const n = ++lookupID.current
    setFinding(true)
    setError('')
    setWord(null)
    try {
      const result = await api.call('lookup', {
        term: t,
        mode,
        request,
        manual,
        book: detail.book.id,
      })
      if (n === lookupID.current) setWord(result)
    } catch (e) {
      if (n === lookupID.current) setError(errText(e))
    } finally {
      if (n === lookupID.current) {
        setFinding(false)
        dictionaryRequest.current = ''
      }
    }
  }
  const compose = async (question: Question | null, t: string, scope: string) => {
    const n = ++req.current
    if (!question) {
      setDraft(t === templates.at(-1)![0] ? '' : templates.find((x) => x[0] === t)?.[1] || '')
      return
    }
    const a = question.anchor,
      s = await api.call('section', { id: detail.book.id, index: a.section })
    if (req.current === n) setExcerpt(contextFor(a, s, '当前句子').当前句子 || a.quote)
    let before: Section | undefined, after: Section | undefined
    if (scope === '包含前后段落') {
      if (a.section > 0)
        before = await api.call('section', { id: detail.book.id, index: a.section - 1 })
      if (a.section + 1 < detail.toc.length)
        after = await api.call('section', { id: detail.book.id, index: a.section + 1 })
    }
    const body =
      p.system +
      '\n' +
      guard +
      '\n\n' +
      promptFor(detail.book, s, a, scope, p.mode, question.type, t, {
        before: before?.blocks.at(-1)?.text,
        after: after?.blocks[0]?.text,
      })
    if (req.current === n) {
      draftRef.current = body
      setDraft(body)
    }
  }
  useEffect(() => {
    if (!q) return
    cancelLookup()
    setError('')
    setWord(null)
    setExcerpt(q.anchor.quote)
    setTab(q.action === 'ChatGPT' ? 'AI' : q.action)
    if (q.action === 'ChatGPT') setMethod('网页')
    if (q.action === 'AI') setMethod('API')
    setTerm(isLexical(q.type) ? q.anchor.quote : '')
    const t =
      q.type === '句子'
        ? templates[2][0]
        : ['段落', '多句'].includes(q.type)
          ? templates[4][0]
          : p.mode === '学术'
            ? templates[9][0]
            : templates[0][0]
    setTemplate(t)
    let current = true
    void compose(q, t, p.scope).then(async () => {
      if (
        current &&
        q.action === '词典' &&
        isLexical(q.type) &&
        p.language.autoContext &&
        !busy &&
        draftRef.current &&
        (await api.call('keyStatus', null)) &&
        current
      )
        void send(draftRef.current, true)
    })
    if (q.action === '词典' && isLexical(q.type))
      void find(q.anchor.quote, p.language.online ? p.language.dictionary : 'local', true)
    return () => {
      current = false
      ++req.current
      cancelLookup()
    }
  }, [q?.at])
  const send = async (text: string, automatic = false) => {
    if (!text.trim() || busy) return
    setError('')
    const generation = req.current
    previous.current = text
    setBusy(true)
    setPartial('')
    try {
      await api.call('send', {
        id: detail.book.id,
        prompt: text,
        ...(automatic || (q?.action === '词典' && text === draftRef.current)
          ? { contextKey: 'dictionary' }
          : {}),
      })
      if (generation === req.current) setDraft((current) => (current === text ? '' : current))
    } catch (e) {
      if (generation === req.current) setError(errText(e))
    } finally {
      setBusy(false)
      void load()
    }
  }
  const matchesQuote =
    !!q && word?.term.trim().toLowerCase() === q.anchor.quote.trim().toLowerCase()
  const answer = messages.findLastIndex((m) => m.role === 'user' && m.body === draftRef.current)
  const contextAnswer =
    matchesQuote &&
    answer >= 0 &&
    messages[answer + 1]?.role === 'assistant' &&
    ['完成', '语境缓存'].includes(messages[answer + 1].status)
      ? messages[answer + 1].body
      : ''
  useEffect(() => {
    panel.current?.closest('.readerSide.right')?.scrollTo({ top: 0 })
  }, [tab, q?.at, word])
  return (
    <section className="assistantPanel" ref={panel}>
      <h3>阅读助教</h3>
      <div className="tabs">
        {['词典', '翻译', 'AI', '笔记', '语法'].map((t) => (
          <button
            key={t}
            className={t === tab ? 'sel' : ''}
            onClick={() => {
              cancelLookup()
              setTab(t)
              if (t === '语法') {
                setTemplate(templates[2][0])
                void compose(q, templates[2][0], p.scope)
              }
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === '翻译' ? (
        <TranslationPane
          key={(q?.at || 0) + '-' + detail.book.id}
          q={q}
          p={p}
          saveNote={saveNote}
          notify={notify}
          explain={(web) => {
            setTab(web ? 'AI' : '语法')
            setMethod(web ? '网页' : 'API')
            setTemplate(templates[2][0])
            void compose(q, templates[2][0], p.scope)
          }}
        />
      ) : tab === '词典' ? (
        <>
          <label className="form">
            查询文本
            <input
              aria-label="查询文本"
              value={term}
              onChange={(e) => {
                cancelLookup()
                setWord(null)
                setTerm(e.target.value)
              }}
            />
          </label>
          <div className="actions">
            <button disabled={!term.trim() || finding} onClick={() => find(term, 'local')}>
              本地查询
            </button>
            <button
              disabled={!p.language.online || !term.trim() || finding}
              onClick={() => find(term, 'online')}
            >
              在线词典
            </button>
            <button
              disabled={!p.language.online || !term.trim() || finding}
              onClick={() => find(term, 'both')}
            >
              联合查询
            </button>
          </div>
          {finding && <p>正在查词…</p>}
          {word && (
            <DictionaryCard
              word={word}
              p={p}
              set={set}
              notify={notify}
              context={
                contextAnswer || (has ? '尚未生成当前选区的解释。' : '未配置 AI 上下文解释服务。')
              }
              excerpt={matchesQuote ? excerpt : ''}
              citation={q ? detail.book.title + ' · ' + detail.toc[q.anchor.section].title : ''}
              canCompose={matchesQuote}
              compose={() => {
                setTab('AI')
                void compose(q, template, p.scope)
              }}
              saveNote={() =>
                saveNote(
                  [word.term, word.source, word.chinese, word.english].filter(Boolean).join('\n\n'),
                )
              }
              saveWord={() => saveWord(word)}
            />
          )}
        </>
      ) : tab === '笔记' ? (
        <>
          <p className="muted">{q ? '为当前选区记录阅读想法。' : '选中文字后可添加关联笔记。'}</p>
          <button disabled={!q} onClick={() => saveNote('')}>
            写笔记
          </button>
        </>
      ) : (
        <>
          <label>
            提问模板
            <select
              aria-label="提问模板"
              value={template}
              onChange={(e) => {
                setTemplate(e.target.value)
                void compose(q, e.target.value, p.scope)
              }}
            >
              {templates.map(([name]) => (
                <option key={name}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            上下文范围
            <select
              aria-label="上下文范围"
              value={p.scope}
              onChange={(e) => {
                set({ scope: e.target.value })
                void compose(q, template, e.target.value)
              }}
            >
              {['仅选区', '当前句子', '当前段落', '包含前后段落'].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          <div className="tabs methods">
            {['网页', 'API'].map((t) => (
              <button
                key={t}
                className={t === method ? 'sel' : ''}
                onClick={() => {
                  setMethod(t)
                  setError('')
                }}
              >
                {t === '网页' ? 'ChatGPT 网页' : profileFor(p).name + ' API'}
              </button>
            ))}
          </div>
          {method === 'API' && (
            <>
              <small>{has ? profileFor(p).model : '未配置 API Key · 可在书库设置中添加'}</small>
              <div className="chatLog">
                {messages.map((m) => (
                  <article key={m.id}>
                    <small>
                      {m.role === 'user' ? '你' : 'AI 生成'} · {m.status}
                    </small>
                    <Markdown text={m.body} />
                    {m.role === 'assistant' && !!m.body && q && (
                      <button onClick={() => saveNote(m.body)}>存为关联笔记</button>
                    )}
                  </article>
                ))}
                {busy && (
                  <article>
                    <small>AI 正在生成</small>
                    <Markdown text={partial} />
                  </article>
                )}
              </div>
            </>
          )}
          <label>
            提问预览
            <textarea
              aria-label="提问预览"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="选择原文生成提问，或直接输入问题。"
              rows={9}
            />
          </label>
          {method === '网页' ? (
            <>
              <div className="actions">
                <button
                  disabled={!draft.trim()}
                  onClick={() => api.call('copy', draft).then(() => notify('提问已复制'))}
                >
                  只复制
                </button>
                <button
                  className="primary"
                  disabled={!draft.trim()}
                  onClick={async () => {
                    await api.call('web', { prompt: draft })
                    notify('已复制，请在浏览器中选择对话并发送')
                  }}
                >
                  复制并打开 ChatGPT
                </button>
              </div>
              <small>网页由系统浏览器打开，你可以自行选择项目或对话。</small>
            </>
          ) : (
            <div className="actions">
              <button
                className="primary"
                disabled={!has || !draft.trim() || busy}
                onClick={() => send(draft)}
              >
                发送
              </button>
              <button disabled={!busy} onClick={() => api.call('stop', detail.book.id)}>
                停止
              </button>
              <button
                disabled={
                  busy || !has || !(previous.current || messages.some((m) => m.role === 'user'))
                }
                onClick={() => {
                  const last =
                    previous.current || messages.filter((m) => m.role === 'user').at(-1)?.body || ''
                  setDraft(last)
                  void send(last)
                }}
              >
                重试
              </button>
            </div>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="errorText">
          {error}
        </p>
      )}
    </section>
  )
}
