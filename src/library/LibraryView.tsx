import React, { useEffect, useRef, useState } from 'react'
import {
  LibraryBig,
  BookOpen,
  Clock3,
  CheckCheck,
  Star,
  Layers3,
  ChevronDown,
  ChevronRight,
  Folder,
  NotebookPen,
  Languages,
  Braces,
  Settings2,
  Plus,
  Search,
  LayoutGrid,
  List,
  ArrowUpRight,
  ChartNoAxesColumn,
  ArrowDownUp,
  MoreHorizontal,
  PanelLeft,
} from 'lucide-react'
import { CategoryManager, type CategoryChange } from './CategoryManager'
import type { Book, Category, Prefs } from '../model'
import { BookEditor } from './BookEditor'
import { IconButton, Modal, api, stamp } from '../ui'
const sections = [
  {
    title: '书库',
    items: [
      [LibraryBig, '全部书籍'],
      [BookOpen, '正在阅读'],
      [Clock3, '最近阅读'],
      [CheckCheck, '已读完'],
      [Star, '收藏'],
      [Layers3, '自定义书单'],
    ],
  },
  {
    title: '学习空间',
    items: [
      [Languages, '生词本'],
      [Braces, '语法句库'],
      [NotebookPen, '标记与笔记'],
      [ChartNoAxesColumn, '阅读统计'],
    ],
  },
] as const
export function LibraryView({
  books,
  categories,
  prefs,
  setPrefs,
  open,
  settings,
  refresh,
  area,
  setArea,
  children,
  notify,
}: {
  categories: Category[]
  prefs: Prefs
  setPrefs: (v: Partial<Prefs>) => void
  books: Book[]
  open: (id: string) => void
  settings: () => void
  refresh: () => void
  area: string
  setArea: (s: string) => void
  children: React.ReactNode
  notify: (s: string) => void
}) {
  const [query, setQuery] = useState(''),
    [sort, setSort] = useState('最近阅读'),
    [grid, setGrid] = useState(true),
    [edit, setEdit] = useState<Book | null>(null),
    [collection, setCollection] = useState(''),
    [tag, setTag] = useState(''),
    [nav, setNav] = useState(true)
  const live = books.filter((b) => !b.archived),
    study = sections[1].items.some((x) => x[1] === area)
  const prefix = 'category:'
  const selected = area.startsWith(prefix) ? area.slice(prefix.length) : ''
  const counts = new Map<string, number>()
  live.forEach((b) => counts.set(b.category, (counts.get(b.category) || 0) + 1))
  const [menu, setMenu] = useState<{ x: number; y: number; category?: Category } | null>(null)
  const [manage, setManage] = useState<string | null>(null),
    menuRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menu) return
    menuRef.current?.querySelector('button')?.focus({ preventScroll: true })
    const dismiss = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(null)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null)
    }
    const close = () => setMenu(null)
    window.addEventListener('pointerdown', dismiss)
    window.addEventListener('keydown', key)
    window.addEventListener('resize', close)
    window.addEventListener('wheel', close, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', dismiss)
      window.removeEventListener('keydown', key)
      window.removeEventListener('resize', close)
      window.removeEventListener('wheel', close)
    }
  }, [menu])
  function showMenu(x: number, y: number, category?: Category) {
    setMenu({ x: Math.min(x, innerWidth - 190), y: Math.min(y, innerHeight - 135), category })
  }
  function categoryChanged(change: CategoryChange) {
    if (change.action !== 'create' && selected === change.name) setArea(prefix + change.value)
    refresh()
  }
  const filtered = live
    .filter((b) => !selected || selected === b.category)
    .filter(
      (b) =>
        (
          ({
            正在阅读: b.status === '正在阅读',
            最近阅读: b.opened > 0,
            已读完: b.status === '已读完',
            收藏: !!b.favorite,
            自定义书单:
              !!b.collections.length && (!collection || b.collections.includes(collection)),
          }) as Record<string, boolean>
        )[area] ?? true,
    )
    .filter(
      (b) =>
        (b.title + ' ' + b.author + ' ' + b.tags).toLowerCase().includes(query.toLowerCase()) &&
        (!tag ||
          b.tags
            .split(/[,，]/)
            .map((t) => t.trim())
            .includes(tag)),
    )
    .sort((a, b) =>
      sort === '书名'
        ? a.title.localeCompare(b.title)
        : sort === '最近导入'
          ? b.created - a.created
          : b.opened - a.opened || b.created - a.created,
    )
  const tags = [
    ...new Set(
      live.flatMap((b) =>
        b.tags
          .split(/[,，]/)
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    ),
  ]
  return (
    <div className="library layout">
      <aside className={'navigation ' + (!nav ? 'closed' : '')}>
        <div className="brand">
          <span className="brandGlyph">
            <BookOpen size={22} />
          </span>
          <span>Folio</span>
        </div>
        <nav className="navScroll" aria-label="书库导航">
          {sections.map((s) => (
            <section className="navGroup" key={s.title}>
              <h3>{s.title}</h3>
              {s.items.map(([Icon, label]) => (
                <button
                  key={label}
                  className={area === label ? 'selected' : ''}
                  onClick={() => {
                    setArea(label)
                    setTag('')
                  }}
                >
                  <Icon size={17} />
                  <span>{label}</span>
                  {label === '全部书籍' && <small>{live.length}</small>}
                </button>
              ))}
              {s.title === '书库' && (
                <div className="categoryNav">
                  <div className="categoryActions">
                    <button
                      aria-label="书籍分类"
                      aria-expanded={prefs.categoriesExpanded}
                      aria-controls="categoryItems"
                      onClick={() => setPrefs({ categoriesExpanded: !prefs.categoriesExpanded })}
                    >
                      {prefs.categoriesExpanded ? (
                        <ChevronDown size={16} />
                      ) : (
                        <ChevronRight size={16} />
                      )}{' '}
                      书籍分类
                    </button>
                    <button
                      aria-label="分类选项"
                      aria-haspopup="menu"
                      title="分类选项"
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect()
                        showMenu(r.left, r.bottom)
                      }}
                    >
                      <MoreHorizontal size={15} />
                    </button>
                  </div>
                  {prefs.categoriesExpanded && (
                    <div id="categoryItems">
                      {categories
                        .filter((c) => !prefs.hideEmptyCategories || counts.has(c.name))
                        .map((c) => (
                          <button
                            key={c.name}
                            className={selected === c.name ? 'selected' : ''}
                            aria-current={selected === c.name ? 'page' : undefined}
                            title={c.name}
                            onContextMenu={(e) => {
                              e.preventDefault()
                              showMenu(e.clientX, e.clientY, c)
                            }}
                            onClick={() => {
                              setArea(prefix + c.name)
                              setTag('')
                            }}
                          >
                            <Folder size={15} />
                            <span>{c.name}</span>
                            <small>{counts.get(c.name) || 0}</small>
                          </button>
                        ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          ))}
        </nav>
        <button className="settingsLink" onClick={settings}>
          <Settings2 size={17} />
          设置
        </button>
      </aside>
      <main className="libraryMain">
        <header className="libTop">
          <IconButton label="切换导航栏" onClick={() => setNav(!nav)}>
            <PanelLeft />
          </IconButton>
          <span>阅读工作室</span>
          <span className="local">
            <i />
            本地书库
          </span>
        </header>
        <div className="libScroll">
          <div className="titleRow">
            <div>
              <h1>{selected || area}</h1>
              <p>
                {study
                  ? '个人学习记录'
                  : area === '全部书籍'
                    ? '收藏、整理和继续阅读你的文档'
                    : '本地书库中的阅读记录'}
              </p>
            </div>
            {!study && (
              <button className="primary" onClick={() => api.pick()}>
                <Plus size={16} />
                导入文件
              </button>
            )}
          </div>
          {study ? (
            children
          ) : (
            <>
              {!live.length && !selected && (
                <section className="sample">
                  <div className="sampleCopy">
                    <span className="sampleLabel">内置阅读样章</span>
                    <h2>Notes on the Tide</h2>
                    <p lang="en">The tide had drawn a quiet line across the sand.</p>
                    <button onClick={() => api.call('sample', null)}>
                      将样章加入书库 <ArrowUpRight size={15} />
                    </button>
                  </div>
                  <div className="sampleBook">
                    <small>FOLIO STUDIO</small>
                    <strong>
                      Notes on
                      <br />
                      the Tide
                    </strong>
                  </div>
                </section>
              )}
              <div className="filterRow">
                <label className="search">
                  <Search size={16} />
                  <input
                    placeholder="搜索书名、作者或标签"
                    aria-label="书库搜索"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <span className="spacer" />
                <ArrowDownUp size={15} />
                <select aria-label="排序" value={sort} onChange={(e) => setSort(e.target.value)}>
                  {['最近阅读', '最近导入', '书名'].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
                <IconButton label="网格视图" active={grid} onClick={() => setGrid(true)}>
                  <LayoutGrid />
                </IconButton>
                <IconButton label="列表视图" active={!grid} onClick={() => setGrid(false)}>
                  <List />
                </IconButton>
              </div>
              {area === '自定义书单' && (
                <select
                  aria-label="书单"
                  value={collection}
                  onChange={(e) => setCollection(e.target.value)}
                >
                  <option value="">全部书单</option>
                  {[...new Set(live.flatMap((b) => b.collections))].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              )}
              {!!tags.length && (
                <select
                  aria-label="按标签筛选"
                  value={tag}
                  onChange={(e) => setTag(e.target.value)}
                >
                  <option value="">全部标签</option>
                  {tags.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              )}
              <div className={'shelf ' + (!grid ? 'rows' : '')}>
                {filtered.map((b) => (
                  <article className="bookCard" key={b.id} data-book-id={b.id}>
                    <button className="bookOpen" onClick={() => open(b.id)}>
                      <div className={'bookCover color' + (b.hash.charCodeAt(0) % 4)}>
                        {b.cover ? <img src={b.cover} alt="书籍封面" /> : <span>{b.title}</span>}
                      </div>
                      <div className="bookInfo">
                        <h3>{b.title}</h3>
                        <p>{b.author || '作者未标注'}</p>
                        <small>
                          {b.format} · {Math.round(100 * b.progress)}% · {stamp(b.opened)}
                          <span className="cardMeta">
                            {[
                              b.category,
                              b.status,
                              b.favorite ? '收藏' : '',
                              ...b.collections,
                              b.tags,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </small>
                      </div>
                    </button>
                    <IconButton label={'管理 ' + b.title} onClick={() => setEdit({ ...b })}>
                      <MoreHorizontal />
                    </IconButton>
                  </article>
                ))}
              </div>
              {!filtered.length && (
                <div className="empty">
                  <LibraryBig />
                  <h3>
                    {selected && !counts.has(selected)
                      ? '这个分类还没有书籍'
                      : live.length
                        ? '没有符合条件的书籍'
                        : '书架还是空的'}
                  </h3>
                  <p>
                    {live.length
                      ? '可调整筛选条件，或在书籍管理中设置分类。'
                      : '将文档拖到窗口，或点击「导入文件」。'}
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </main>
      {menu && (
        <div
          className="categoryMenu"
          role="menu"
          aria-label="分类选项"
          ref={menuRef}
          style={{ left: menu.x, top: menu.y }}
        >
          <button
            role="menuitem"
            onClick={() => {
              setManage('')
              setMenu(null)
            }}
          >
            新建分类
          </button>
          {menu.category && !menu.category.builtIn && (
            <button
              role="menuitem"
              onClick={() => {
                setManage(menu.category!.name)
                setMenu(null)
              }}
            >
              重命名或删除分类
            </button>
          )}
          <button
            role="menuitemcheckbox"
            aria-checked={prefs.hideEmptyCategories}
            onClick={() => {
              setPrefs({ hideEmptyCategories: !prefs.hideEmptyCategories })
              setMenu(null)
            }}
          >
            隐藏空分类
          </button>
        </div>
      )}
      {manage !== null && (
        <Modal title="管理分类" close={() => setManage(null)}>
          <CategoryManager
            categories={categories}
            initial={manage}
            changed={(change) => {
              categoryChanged(change)
              setManage(null)
            }}
          />
        </Modal>
      )}
      {edit && (
        <BookEditor
          categories={categories}
          categoryChanged={categoryChanged}
          book={edit}
          books={books}
          saved={refresh}
          close={() => setEdit(null)}
          notify={notify}
        />
      )}
    </div>
  )
}
