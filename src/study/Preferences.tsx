import React, { useEffect, useState } from 'react'
import type { Prefs } from '../model'
import { api, errText } from '../ui'
import { LanguageSettings } from './LanguageSettings'
import { Appearance } from '../reader/Appearance'
import { chatUrl } from '../services/prompts'
export function Preferences({
  p,
  set,
  notify,
  restored,
}: {
  p: Prefs
  set: (v: Partial<Prefs>) => void
  notify: (s: string) => void
  restored: () => void
}) {
  const [tab, setTab] = useState('阅读'),
    [web, setWeb] = useState(p.webUrl),
    [include, setInclude] = useState(true),
    [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      notify(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="tabs">
        {['阅读', '语言服务', 'AI 与隐私', '标记与快捷键', '导出与备份'].map((t) => (
          <button className={t === tab ? 'sel' : ''} key={t} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      {tab === '阅读' ? (
        <Appearance p={p} set={set} />
      ) : tab === '语言服务' ? (
        <LanguageSettings p={p} set={set} notify={notify} />
      ) : tab === 'AI 与隐私' ? (
        <div className="form">
          <button onClick={() => setTab('语言服务')}>配置 AI 与翻译服务</button>
          <label>
            阅读助教系统指令
            <textarea rows={5} value={p.system} onChange={(e) => set({ system: e.target.value })} />
          </label>
          <label>
            ChatGPT 项目或对话链接
            <input value={web} onChange={(e) => setWeb(e.target.value)} />
          </label>
          <button
            onClick={() => {
              try {
                set({ webUrl: chatUrl(web) })
                notify('网页地址已保存')
              } catch (e) {
                notify(errText(e))
              }
            }}
          >
            保存网页地址
          </button>
        </div>
      ) : tab === '标记与快捷键' ? (
        <div className="form">
          {p.colors.map((c, i) => (
            <label key={i}>
              <input
                type="color"
                value={c}
                onChange={(e) =>
                  set({ colors: p.colors.map((v, j) => (i === j ? e.target.value : v)) })
                }
              />{' '}
              标记 {i + 1}
              <input
                value={p.meanings[i]}
                onChange={(e) =>
                  set({ meanings: p.meanings.map((v, j) => (i === j ? e.target.value : v)) })
                }
              />
            </label>
          ))}
          {Object.entries(p.shortcuts).map(([action, binding]) => (
            <label key={action}>
              {
                (
                  {
                    import: '导入',
                    search: '搜索',
                    left: '左侧栏',
                    right: 'AI 栏',
                    guide: '辅助线',
                    larger: '放大',
                    smaller: '缩小',
                    previous: '上一行',
                    next: '下一行',
                    yellow: '标记 1',
                    blue: '标记 2',
                    green: '标记 3',
                    pink: '标记 4',
                    dismiss: '关闭浮窗',
                  } as Record<string, string>
                )[action]
              }
              <input
                aria-label={'快捷键 ' + action}
                value={binding}
                onChange={(e) => set({ shortcuts: { ...p.shortcuts, [action]: e.target.value } })}
              />
            </label>
          ))}
        </div>
      ) : (
        <div className="form">
          <p>导出学习记录会附带书名、章节和原文定位。</p>
          {(['Markdown', 'CSV', 'JSON', 'Anki TSV'] as const).map((t) => (
            <button
              key={t}
              disabled={busy}
              onClick={() =>
                run(async () => notify(await api.call('transfer', { type: t, files: false })))
              }
            >
              导出 {t}
            </button>
          ))}
          <hr />
          <label>
            <input
              type="checkbox"
              checked={include}
              onChange={(e) => setInclude(e.target.checked)}
            />{' '}
            备份包含原书及转换文件
          </label>
          {(['备份', '恢复'] as const).map((t) => (
            <button
              className="primary"
              key={t}
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const result = await api.call('transfer', { type: t, files: include })
                  notify(result)
                  if (result.startsWith('已恢复')) restored()
                })
              }
            >
              {t === '备份' ? '创建本地备份' : '从备份恢复'}
            </button>
          ))}
        </div>
      )}
    </>
  )
}
