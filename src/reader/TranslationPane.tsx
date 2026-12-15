import React, { useState, useEffect, useRef } from 'react'
import type { Prefs } from '../model'
import { engines, type Engine, type InstallState, type Translation } from '../services/language'
import { api, errText } from '../ui'
import type { Question } from './StudyTools'

export function TranslationPane({
  q,
  p,
  saveNote,
  explain,
  notify,
}: {
  q: Question | null
  p: Prefs
  saveNote: (s: string) => void
  explain: (web: boolean) => void
  notify: (s: string) => void
}) {
  const selected = q?.text || q?.anchor.quote || ''
  const [source, setSource] = useState(selected),
    [engine, setEngine] = useState<Engine>(p.language.engine)
  const [result, setResult] = useState<Translation | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const [model, setModel] = useState<InstallState | null>(null),
    [installing, setInstalling] = useState(false)
  const mounted = useRef(true),
    active = useRef(''),
    view = useRef<HTMLDivElement>(null)
  function cancel() {
    if (active.current) {
      void api.call('cancelLanguage', active.current)
      active.current = ''
    }
    setBusy(false)
  }
  async function run(text = source, e = engine, force = false) {
    if (!mounted.current) return
    cancel()
    setResult(null)
    setError('')
    if (!text.trim()) return
    const id = crypto.randomUUID()
    active.current = id
    setBusy(true)
    try {
      if (e === 'local') {
        const state = await api.call('modelStatus', null)
        if (active.current !== id) return
        setModel(state)
        if (!state.installed) return
      }
      const r = await api.call('translate', { id, text, engine: e, force })
      if (active.current === id) setResult(r)
    } catch (err) {
      if (active.current === id) setError(errText(err))
    } finally {
      if (active.current === id) {
        active.current = ''
        setBusy(false)
      }
    }
  }
  useEffect(() => {
    mounted.current = true
    if (engine === 'local')
      void api
        .call('modelStatus', null)
        .then(setModel)
        .catch((e) => setError(errText(e)))
    if (q?.action === '翻译') void run()
    return () => {
      mounted.current = false
      if (active.current) {
        void api.call('cancelLanguage', active.current)
        active.current = ''
      }
    }
  }, [])
  useEffect(() => {
    view.current?.closest('.readerSide.right')?.scrollTo({ top: 0 })
  }, [result])
  const showSource = (
    <p className="translationText" lang="en">
      {source}
    </p>
  )
  return (
    <div className="translationPane" ref={view}>
      <label>
        翻译引擎
        <select
          aria-label="翻译引擎"
          value={engine}
          onChange={(e) => {
            cancel()
            setEngine(e.target.value as Engine)
            setResult(null)
            setError('')
          }}
        >
          {Object.entries(engines).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </label>
      {engine === 'local' && model && !model.installed && (
        <div>
          <p>英译简中模型随安装包提供，占用 {(model.size / 1024 ** 2).toFixed(1)} MiB。</p>
          <button
            disabled={installing}
            onClick={async () => {
              setInstalling(true)
              setError('')
              try {
                await api.call('modelInstall', null)
                setModel(await api.call('modelStatus', null))
                await run()
              } catch (e) {
                setError(errText(e))
              } finally {
                setInstalling(false)
              }
            }}
          >
            {installing ? '正在安装并校验…' : '安装本地模型并翻译'}
          </button>
        </div>
      )}
      {result && (
        <section aria-label="译文">
          <h4>译文</h4>
          <p className="translationText" lang="zh-Hans">
            {result.text}
          </p>
          <small>
            {result.source} ·{' '}
            {result.cached ? '来自缓存' : (result.elapsed / 1000).toFixed(2) + ' 秒'}
          </small>
          <div className="actions">
            <button onClick={() => api.call('copy', result.text).then(() => notify('译文已复制'))}>
              复制译文
            </button>
            <button
              onClick={async () => {
                try {
                  const voice = (await api.call('voices', null)).find((v) =>
                    /^zh[-_](CN|Hans)/i.test(v.lang),
                  )
                  await api.call('speak', {
                    text: result.text,
                    voice: voice?.name || '',
                    rate: p.rate,
                  })
                } catch (e) {
                  notify(errText(e))
                }
              }}
            >
              朗读译文
            </button>
            {q && source === selected && (
              <>
                <button onClick={() => saveNote(result.text + '\n\n翻译来源 · ' + result.source)}>
                  存为关联笔记
                </button>
                <button onClick={() => explain(false)}>AI 语法解析</button>
                <button onClick={() => explain(true)}>询问 ChatGPT</button>
              </>
            )}
          </div>
        </section>
      )}
      {selected ? (
        source.length > 220 || source.includes('\n') ? (
          <details>
            <summary>原文（{source.length} 字符）</summary>
            {showSource}
          </details>
        ) : (
          <section>
            <h4>原文</h4>
            {showSource}
          </section>
        )
      ) : (
        <label>
          待翻译原文
          <textarea
            aria-label="待翻译原文"
            maxLength={32000}
            value={source}
            onChange={(e) => {
              cancel()
              setResult(null)
              setSource(e.target.value)
            }}
          />
        </label>
      )}
      <div className="actions">
        <button
          className="primary"
          disabled={busy || !source.trim() || (engine === 'local' && model?.installed === false)}
          onClick={() => run(source, engine, !!result)}
        >
          {busy ? '正在翻译…' : result ? '重新翻译' : '翻译原文'}
        </button>
        {busy && (
          <button
            onClick={() => {
              cancel()
              setError('翻译已取消')
            }}
          >
            取消翻译
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="errorText">
          {error}
        </p>
      )}
    </div>
  )
}
