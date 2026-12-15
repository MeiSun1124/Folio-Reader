import React from 'react'
import type { Prefs } from '../model'
export function Appearance({ p, set }: { p: Prefs; set: (v: Partial<Prefs>) => void }) {
  return (
    <div className="form">
      <label>
        主题
        <select aria-label="主题" value={p.theme} onChange={(e) => set({ theme: e.target.value })}>
          {['纸张', '日间', '夜间', '跟随系统'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      <label>
        字体
        <input list="fonts" value={p.font} onChange={(e) => set({ font: e.target.value })} />
      </label>
      <datalist id="fonts">
        {[
          'Georgia',
          'Baskerville',
          'Palatino',
          'Times New Roman',
          'PingFang SC',
          'Songti SC',
          'system-ui',
        ].map((s) => (
          <option key={s}>{s}</option>
        ))}
      </datalist>
      {(
        [
          ['size', '字号', 12, 48, 1],
          ['leading', '行距', 1, 3, 0.1],
          ['gap', '段间距', 0, 3, 0.05],
          ['width', '正文宽度', 320, 1500, 10],
          ['margin', '页边距', 8, 120, 2],
          ['zoom', '固定版式缩放', 0.4, 3, 0.05],
        ] as const
      ).map(([k, l, min, max, step]) => (
        <label key={k}>
          {l} <output>{p[k]}</output>
          <input
            aria-label={l}
            type="range"
            min={min}
            max={max}
            step={step}
            value={p[k]}
            onChange={(e) => set({ [k]: Number(e.target.value) })}
          />
        </label>
      ))}
      <label>
        页面布局
        <select
          aria-label="页面布局"
          value={p.layout}
          onChange={(e) => set({ layout: e.target.value })}
        >
          {['滚动', '分页', '双页'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </label>
      <label>
        <input
          type="checkbox"
          checked={p.reviewOnExit}
          onChange={(e) => set({ reviewOnExit: e.target.checked })}
        />{' '}
        泛读结束时精选词句
      </label>
      {p.reviewOnExit && (
        <div className="actions">
          <label>
            词汇数
            <input
              aria-label="精选词汇数"
              type="number"
              min="0"
              max="50"
              value={p.wordGoal}
              onChange={(e) =>
                set({ wordGoal: Math.max(0, Math.min(50, Math.floor(+e.target.value))) })
              }
            />
          </label>
          <label>
            句子数
            <input
              aria-label="精选句子数"
              type="number"
              min="0"
              max="30"
              value={p.sentenceGoal}
              onChange={(e) =>
                set({ sentenceGoal: Math.max(0, Math.min(30, Math.floor(+e.target.value))) })
              }
            />
          </label>
        </div>
      )}
    </div>
  )
}
