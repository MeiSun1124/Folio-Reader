import React, { useState } from 'react'
import type { BookDetail, SectionRole, TocNode } from '../model'
import { chooseChapter } from './progress'

export function Contents({
  detail,
  section,
  block,
  offset,
  go,
}: {
  detail: BookDetail
  section: number
  block: string
  offset: number
  go: (i: number, b?: string, n?: number) => void
}) {
  const [raw, setRaw] = useState(false)
  const nav = detail.navigation,
    fallback = detail.toc.map((s, i) => ({ title: s.title, section: i }))
  const current = chooseChapter(nav, section, block, offset)
  function tree(list: TocNode[], role?: SectionRole): React.ReactNode {
    return list.map((n, i) => {
      const children = n.children && tree(n.children, role)
      const visible = !role || (n.section !== undefined && nav?.roles[n.section] === role)
      if (!visible && !(Array.isArray(children) && children.some(Boolean))) return null
      return (
        <div className="tocBranch" key={i}>
          {visible && n.section !== undefined ? (
            <button
              className={
                'tocItem ' + ((current ? current === n : n.section === section) ? 'current' : '')
              }
              onClick={() => go(n.section!, n.block, n.offset)}
            >
              {n.title}
            </button>
          ) : (
            <span className="tocHeading">
              {n.title}
              {visible && n.section === undefined && !n.children?.length ? '（定位不可用）' : ''}
            </span>
          )}
          {children && <div className="tocChildren">{children}</div>}
        </div>
      )
    })
  }
  if (!nav)
    return (
      <>
        {detail.book.format === 'EPUB' && <small>目录索引暂不可用，以下为原书分段。</small>}
        {tree(fallback)}
      </>
    )
  const represented = new Set<number>()
  const visit = (n: TocNode) => {
    if (n.section !== undefined) represented.add(n.section)
    n.children?.forEach(visit)
  }
  nav.nodes.forEach(visit)
  function group(role: SectionRole, title: string) {
    const native = tree(nav!.nodes, role),
      extras = detail.toc.flatMap((_, i) =>
        nav!.roles[i] === role && !represented.has(i)
          ? [{ title: nav!.labels[i], section: i }]
          : [],
      )
    if (!(Array.isArray(native) && native.some(Boolean)) && !extras.length) return null
    return (
      <details className="tocGroup">
        <summary>{title}</summary>
        {native}
        {tree(extras)}
      </details>
    )
  }
  return (
    <>
      <label className="tocSwitch">
        <input type="checkbox" checked={raw} onChange={(e) => setRaw(e.target.checked)} />
        完整原始目录
      </label>
      {raw ? (
        <>
          <small>
            {nav.source === 'spine' ? '原书缺少可用目录 · 阅读顺序' : nav.source + ' · 出版物目录'}
          </small>
          {tree(nav.nodes)}
        </>
      ) : (
        <>
          {group('front', '前置内容')}
          {tree(nav.nodes, 'body')}
          {group('back', '附录与出版信息')}
          {group('other', '其他原书位置')}
          {nav.nodes.some((n) => n.section === undefined && !n.children?.length) && (
            <small>完整原始目录中保留了无法定位的条目。</small>
          )}
        </>
      )}
    </>
  )
}
