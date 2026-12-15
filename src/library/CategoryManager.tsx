import React, { useState } from 'react'
import type { Category } from '../model'
import { api, errText } from '../ui'

export type CategoryChange = { action: 'create' | 'rename' | 'delete'; name: string; value: string }
export function CategoryManager({
  categories,
  initial = '',
  changed,
}: {
  categories: Category[]
  initial?: string
  changed: (change: CategoryChange) => void
}) {
  const [selected, select] = useState(initial),
    [name, setName] = useState(initial),
    [target, setTarget] = useState('未分类'),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  async function manage(action: CategoryChange['action']) {
    const value = action === 'delete' ? target : name.trim()
    setBusy(true)
    setError('')
    try {
      if (action === 'create') await api.call('category', { action, name: value })
      else await api.call('category', { action, name: selected, value })
      changed({ action, name: selected, value })
      select('')
      setName('')
      setTarget('未分类')
    } catch (e) {
      setError(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="form">
      <label>
        管理分类
        <select
          value={selected}
          onChange={(e) => {
            select(e.target.value)
            setName(e.target.value)
            setTarget('未分类')
            setError('')
          }}
        >
          <option value="">新建分类</option>
          {categories
            .filter((c) => !c.builtIn)
            .map(({ name }) => (
              <option key={name}>{name}</option>
            ))}
        </select>
      </label>
      <label>
        分类名称
        <input maxLength={800} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <button
        disabled={busy || !name.trim() || name.trim() === selected}
        onClick={() => manage(selected ? 'rename' : 'create')}
      >
        {selected ? '重命名分类' : '创建分类'}
      </button>
      {selected && (
        <>
          <label>
            删除后书籍转入
            <select value={target} onChange={(e) => setTarget(e.target.value)}>
              {categories
                .filter((c) => c.name !== selected)
                .map(({ name }) => (
                  <option key={name}>{name}</option>
                ))}
            </select>
          </label>
          <button disabled={busy} onClick={() => manage('delete')}>
            删除分类并转移书籍
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
