import React, { useState } from 'react'
import type { BookDetail, Entry } from '../model'
import { api, Modal } from '../ui'
import { entryPayload } from './StudyTools'
export function Media({
  detail,
  entries,
  change,
  close,
}: {
  detail: BookDetail
  entries: Entry[]
  change: (v: Entry[]) => void
  close: () => void
}) {
  const blank = (): Entry => ({
    id: crypto.randomUUID(),
    book_id: detail.book.id,
    kind: 'media_links',
    anchor: {
      hash: detail.book.hash,
      section: 0,
      key: detail.toc[0].key,
      start: '',
      end: '',
      a: 0,
      b: 0,
      quote: '',
    },
    body: '',
    color: '',
    tags: '',
    detail: {},
    parent: null,
    created: Date.now(),
    updated: Date.now(),
  })
  const [draft, setDraft] = useState<Entry>(blank)
  return (
    <Modal title="影视作品配对" close={close}>
      <div className="form">
        {entries
          .filter((e) => e.kind === 'media_links')
          .map((e) => (
            <button key={e.id} onClick={() => setDraft({ ...e })}>
              {e.body} · {e.detail['观看状态'] || '未观看'}
            </button>
          ))}
        <label>
          作品名
          <input
            value={draft.body}
            onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          />
        </label>
        {['观看链接', '观看状态', '当前集数或时间', '对应章节', '改编差异笔记'].map((k) => (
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
        <div className="actions">
          <button
            className="primary"
            disabled={!draft.body.trim()}
            onClick={async () => {
              await api.call('saveEntry', entryPayload(draft))
              change([draft, ...entries.filter((e) => e.id !== draft.id)])
              setDraft(blank())
            }}
          >
            保存配对
          </button>
          <button onClick={() => setDraft(blank())}>新增</button>
          {entries.some((e) => e.id === draft.id) && draft.detail['观看链接'] && (
            <button onClick={() => api.call('openMedia', draft.id)}>打开观看链接</button>
          )}
          {entries.some((e) => e.id === draft.id) && (
            <button
              onClick={async () => {
                await api.call('removeEntry', { id: draft.id, kind: 'media_links' })
                change(entries.filter((e) => e.id !== draft.id))
                setDraft(blank())
              }}
            >
              删除配对
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}
