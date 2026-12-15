import React, { useState } from 'react'
import { readingStates, type Book, type Category } from '../model'
import { api, errText, Modal } from '../ui'
import { CategoryManager, type CategoryChange } from './CategoryManager'
import { dataImage } from '../services/content'

export function BookEditor({
  book,
  books,
  categories,
  categoryChanged,
  close,
  saved,
  notify,
}: {
  book: Book
  categories: Category[]
  categoryChanged: (change: CategoryChange) => void
  books: Book[]
  close: () => void
  saved: () => void
  notify: (s: string) => void
}) {
  const [form, set] = useState(book),
    [newList, setNewList] = useState(''),
    [error, setError] = useState(''),
    [saving, setSaving] = useState(false)
  const memberships = () => [
    ...new Set([...form.collections, ...(newList.trim() ? [newList.trim()] : [])]),
  ]
  const finish = () => {
    saved()
    close()
  }
  return (
    <Modal title="管理书籍" close={close}>
      <div className="form bookEditor">
        <div className="metadataFormat">文件格式　{book.format}</div>
        <label>
          书名
          <input
            value={form.title}
            maxLength={800}
            onChange={(e) => set({ ...form, title: e.target.value })}
          />
        </label>
        <label>
          作者
          <input
            value={form.author}
            maxLength={800}
            onChange={(e) => set({ ...form, author: e.target.value })}
          />
        </label>
        <label>
          内容分类
          <select
            value={form.category}
            onChange={(e) => set({ ...form, category: e.target.value })}
          >
            {categories.map(({ name: s }) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <details>
          <summary>自定义分类</summary>
          <CategoryManager
            categories={categories}
            changed={(change) => {
              if (change.action === 'create' || form.category === change.name)
                set({ ...form, category: change.value })
              categoryChanged(change)
            }}
          />
        </details>
        <fieldset>
          <legend>所属书单</legend>
          {[...new Set([...books.flatMap((b) => b.collections), ...form.collections])].map((n) => (
            <label className="checkRow" key={n}>
              <input
                type="checkbox"
                checked={form.collections.includes(n)}
                onChange={(e) =>
                  set({
                    ...form,
                    collections: e.target.checked
                      ? [...form.collections, n]
                      : form.collections.filter((x) => x !== n),
                  })
                }
              />
              {n}
            </label>
          ))}
          <div className="actions">
            <input
              aria-label="新书单名称"
              placeholder="新书单名称"
              value={newList}
              maxLength={800}
              onChange={(e) => setNewList(e.target.value)}
            />
            <button
              disabled={!newList.trim()}
              onClick={() => {
                set({ ...form, collections: memberships() })
                setNewList('')
              }}
            >
              加入书单
            </button>
          </div>
        </fieldset>
        <label>
          标签（逗号分隔）
          <input
            value={form.tags}
            maxLength={800}
            onChange={(e) => set({ ...form, tags: e.target.value })}
          />
        </label>
        <label>
          阅读状态
          <select
            value={form.status}
            onChange={(e) => set({ ...form, status: e.target.value as Book['status'] })}
          >
            {readingStates.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="checkRow">
          <input
            type="checkbox"
            checked={!!form.favorite}
            onChange={(e) => set({ ...form, favorite: +e.target.checked })}
          />
          加入收藏
        </label>
        <label>
          封面图片
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={async (e) => {
              const file = e.target.files?.[0]
              if (!file) return
              try {
                if (file.size > 4 * 1024 * 1024) throw Error('请选择 4 MiB 以内的封面')
                const cover = await dataImage(file)
                if (!cover) throw Error('请选择 PNG、JPEG、GIF 或 WebP 图片')
                set((f) => ({ ...f, cover }))
                setError('')
              } catch (e) {
                setError(errText(e))
              }
            }}
          />
        </label>
        {form.cover && (
          <div className="actions">
            <img className="coverPreview" src={form.cover} alt="当前封面" />
            <button onClick={() => set({ ...form, cover: '' })}>移除封面</button>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        <button
          className="primary"
          disabled={!form.title.trim() || saving}
          onClick={async () => {
            setSaving(true)
            try {
              await api.call('editBook', {
                id: form.id,
                title: form.title.trim(),
                author: form.author.trim(),
                category: form.category,
                collections: memberships(),
                status: form.status,
                tags: form.tags,
                favorite: !!form.favorite,
                ...(book.cover === form.cover ? {} : { cover: form.cover }),
              })
              finish()
            } catch (e) {
              setError(errText(e))
            } finally {
              setSaving(false)
            }
          }}
        >
          保存
        </button>
        <button
          onClick={async () => {
            if (await api.call('deleteBook', { id: book.id, keep: true })) {
              finish()
              notify('已移出书架，学习记录已保存')
            }
          }}
        >
          移出书架并保留记录
        </button>
        <button
          className="danger"
          onClick={async () => {
            if (await api.call('deleteBook', { id: book.id, keep: false })) finish()
          }}
        >
          永久删除书籍与记录
        </button>
      </div>
    </Modal>
  )
}
