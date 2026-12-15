import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { X } from 'lucide-react'
import {
  defaults,
  type Category,
  type Book,
  type BookDetail,
  type Entry,
  type Job,
  type Prefs,
} from './model'
import { LibraryView } from './library/LibraryView'
import { Reader } from './reader/Reader'
import { Banks } from './study/Banks'
import { Preferences } from './study/Preferences'
import { matchesKey } from './reader/shortcuts'
import { api, errText, Modal } from './ui'
import './style.css'
function App() {
  const [books, setBooks] = useState<Book[]>([]),
    [categories, setCategories] = useState<Category[]>([]),
    [detail, setDetail] = useState<BookDetail | null>(null),
    [area, setArea] = useState('全部书籍'),
    [prefs, setPrefs] = useState(defaults),
    [settings, setSettings] = useState(false),
    [jobs, setJobs] = useState<Job[]>([]),
    [message, setMessage] = useState('')
  const [requested, setRequested] = useState<Entry | null>(null)
  const livePrefs = useRef(prefs),
    msgTimer = useRef(0)
  const notify = (s: string) => {
    clearTimeout(msgTimer.current)
    setMessage(s)
    msgTimer.current = window.setTimeout(() => setMessage(''), 5500)
  }
  const refreshId = useRef(0)
  const refresh = async () => {
    const id = ++refreshId.current
    const [shelf, catalog] = await Promise.all([
      api.call('list', null),
      api.call('categoryCatalog', null),
    ])
    if (id === refreshId.current) {
      setBooks(shelf)
      setCategories(catalog)
    }
  }
  const open = async (id: string, e?: Entry) => {
    try {
      setRequested(e || null)
      setDetail(await api.call('detail', id))
    } catch (e) {
      notify(errText(e))
    }
  }
  function update(v: Partial<Prefs>) {
    const changed = { ...livePrefs.current, ...v }
    livePrefs.current = changed
    setPrefs(changed)
    void api.call('savePrefs', changed).catch((e) => notify(errText(e)))
  }
  useEffect(() => {
    void refresh()
    void api.call('prefs', null).then((p) => {
      livePrefs.current = p
      setPrefs(p)
    })
    const off = api.onJob((j) => {
      setJobs((all) => [...all.filter((x) => x.id !== j.id), j].slice(-20))
      if (j.done && !j.error) void refresh()
    })
    const error = (e: PromiseRejectionEvent) => {
      notify(errText(e.reason))
      e.preventDefault()
    }
    window.addEventListener('unhandledrejection', error)
    return () => {
      off()
      window.removeEventListener('unhandledrejection', error)
    }
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme
  }, [prefs.theme])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (matchesKey(e, livePrefs.current.shortcuts.import)) {
        e.preventDefault()
        void api.pick()
      }
      if (e.key === 'Escape') setSettings(false)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])
  return (
    <div
      className="application"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
      }}
    >
      {detail ? (
        <Reader
          key={detail.book.id}
          detail={detail}
          requested={requested}
          prefs={prefs}
          setPrefs={update}
          back={() => {
            setDetail(null)
            void refresh()
          }}
          notify={notify}
        />
      ) : (
        <LibraryView
          categories={categories}
          prefs={prefs}
          setPrefs={update}
          books={books}
          open={open}
          settings={() => setSettings(true)}
          refresh={refresh}
          area={area}
          setArea={setArea}
          notify={notify}
        >
          <Banks area={area} books={books} open={open} />
        </LibraryView>
      )}
      {settings && (
        <Modal title="设置" close={() => setSettings(false)}>
          <Preferences
            p={prefs}
            set={update}
            notify={notify}
            restored={() => {
              void refresh()
              void api.call('prefs', null).then((p) => {
                livePrefs.current = p
                setPrefs(p)
              })
              setSettings(false)
            }}
          />
        </Modal>
      )}
      {!detail && !!jobs.length && (
        <aside className="jobs" aria-label="导入任务">
          <button
            className="jobsClear"
            onClick={() => setJobs((list) => list.filter((j) => !j.done))}
          >
            清除完成提示
          </button>
          {jobs.map((j) => (
            <div key={j.id}>
              <div>
                <b>{j.name}</b>
                {j.done ? (
                  <button
                    aria-label="关闭导入提示"
                    onClick={() => setJobs((all) => all.filter((x) => x.id !== j.id))}
                  >
                    <X size={13} />
                  </button>
                ) : (
                  <button onClick={() => api.call('cancel', j.id)}>取消</button>
                )}
              </div>
              <small>{j.error || j.stage}</small>
              {!j.done && <progress value={j.percent} max={100} />}
            </div>
          ))}
        </aside>
      )}
      {message && (
        <div role="status" className="toast" onClick={() => setMessage('')}>
          {message}
        </div>
      )}
    </div>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
