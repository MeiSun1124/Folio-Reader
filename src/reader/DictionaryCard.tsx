import React from 'react'
import { Volume2 } from 'lucide-react'
import type { DictionaryResult, DictionarySense, Prefs } from '../model'
import { api, errText, IconButton } from '../ui'

function Senses({ list }: { list: DictionarySense[] }) {
  const groups = new Map<string, DictionarySense[]>()
  for (const s of list) {
    const key = s.pos || '释义'
    groups.set(key, [...(groups.get(key) || []), s])
  }
  const sense = (s: DictionarySense, i: number) => (
    <li key={i}>
      <div>
        {s.grammar && <small>{s.grammar}　</small>}
        {s.gloss}
      </div>
      {s.pinyin && (
        <details>
          <summary>拼音</summary>
          {s.pinyin}
        </details>
      )}
      {s.examples?.map((e, i) => (
        <p className="dictExample" key={i}>
          {e}
        </p>
      ))}
      <small className="senseSource">{s.source.split(' · https:')[0]}</small>
    </li>
  )
  return (
    <>
      {Array.from(groups, ([pos, rows]) => (
        <section key={pos} className="senseGroup">
          <strong>{pos}</strong>
          <ol>{rows.slice(0, 3).map(sense)}</ol>
          {rows.length > 3 && (
            <details>
              <summary>其余 {rows.length - 3} 个义项</summary>
              <ol start={4}>{rows.slice(3).map(sense)}</ol>
            </details>
          )}
        </section>
      ))}
    </>
  )
}
export function DictionaryCard({
  word,
  p,
  set,
  context,
  excerpt,
  citation,
  compose,
  canCompose,
  saveNote,
  saveWord,
  notify,
}: {
  word: DictionaryResult
  p: Prefs
  set: (p: Partial<Prefs>) => void
  context: string
  excerpt: string
  citation: string
  compose: () => void
  canCompose: boolean
  saveNote: () => void
  saveWord: () => void
  notify: (s: string) => void
}) {
  return (
    <article className="dictResult" style={{ fontSize: p.dictionarySize }}>
      <header>
        <h2>{word.term}</h2>
        <IconButton
          label="播放系统读音"
          onClick={() =>
            api
              .call('speak', { text: word.term, voice: p.voice, rate: p.rate })
              .catch((e) => notify(errText(e)))
          }
        >
          <Volume2 />
        </IconButton>
        <label className="dictSize">
          字号
          <select
            aria-label="词典字号"
            value={p.dictionarySize}
            onChange={(e) => set({ dictionarySize: +e.target.value })}
          >
            {Array.from({ length: 13 }, (_, i) => (
              <option key={i}>{12 + i}</option>
            ))}
          </select>
        </label>
      </header>
      {word.phonetic && <div lang="en">{word.phonetic}</div>}
      {word.lemma.toLowerCase() !== word.term.toLowerCase() && (
        <small>匹配词条　{word.lemma}</small>
      )}
      {!!word.pos && (
        <p className="dictGrammar">
          {word.pos}
          {word.grammar ? ' · ' + word.grammar : ''}
        </p>
      )}
      <section>
        <h4>AI 语境解释</h4>
        <p className="muted">{context}</p>
        {canCompose && <button onClick={compose}>生成可编辑提问</button>}
      </section>
      {!word.found && <p role="status">{word.definition}</p>}
      {(['zh', 'en', 'und'] as const).map((lang) => {
        const list = word.senses.filter((s) => s.lang === lang)
        return list.length ? (
          <section key={lang}>
            <h4>{{ zh: '中文释义', en: '英文释义', und: '词条原文' }[lang]}</h4>
            <Senses list={list} />
          </section>
        ) : null
      })}
      {!!word.forms?.length && (
        <details>
          <summary>词形变化</summary>
          {word.forms.map((f) => (
            <p key={f}>{f}</p>
          ))}
        </details>
      )}
      {word.status && <small role="status">{word.status}</small>}
      {word.collocations && (
        <section>
          <h4>常用搭配</h4>
          <p>{word.collocations}</p>
        </section>
      )}
      {word.related.map((r, i) => (
        <details key={i}>
          <summary>{r.title}</summary>
          {r.paragraphs.map((p, j) => (
            <p key={j}>{p}</p>
          ))}
        </details>
      ))}
      {excerpt && (
        <section>
          <h4>原文及出处</h4>
          <blockquote>
            {excerpt}
            <cite>{citation}</cite>
          </blockquote>
        </section>
      )}
      <small>来源 · {word.source}</small>
      {!!word.raw.length && (
        <details>
          <summary>查看完整原始词条</summary>
          {word.raw.map((r, i) => (
            <section key={i}>
              <small>{r.source}</small>
              <pre>{r.text}</pre>
            </section>
          ))}
        </details>
      )}
      {excerpt && word.found && (
        <div className="actions">
          <button onClick={saveNote}>存为笔记</button>
          <button onClick={saveWord}>存入生词本</button>
        </div>
      )}
    </article>
  )
}
