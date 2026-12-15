import { languageDefaults, type LanguagePrefs } from './services/language'
export type Format =
  | 'EPUB'
  | 'MOBI'
  | 'AZW3'
  | 'FB2'
  | 'TXT'
  | 'Markdown'
  | 'PDF'
  | 'DOCX'
  | 'DOC'
  | 'PPTX'
export type Block = {
  id: string
  tag: string
  text: string
  originIds?: string[]
  html?: string
  cfi?: string
  cfiRuns?: [number, number, string][]
  box?: number[]
}
export type Section = {
  key: string
  title: string
  blocks: Block[]
  warning?: string
  width?: number
  height?: number
  order?: 'columns' | 'manual' | 'normal'
}
export type TocNode = {
  title: string
  section?: number
  block?: string
  offset?: number
  children?: TocNode[]
}
export type SectionRole = 'front' | 'body' | 'back' | 'other'
export type BookNavigation = {
  source: 'nav' | 'NCX' | 'spine'
  nodes: TocNode[]
  roles: SectionRole[]
  labels: string[]
}
export const defaultCategories = [
  '未分类',
  '文学小说',
  '侦探悬疑',
  '奇幻魔法',
  '科普与自然',
  '哲学与心理',
  '艺术与摄影',
  '历史与文化',
  '学术文献',
  '英语学习',
]
export const readingStates = ['未读', '正在阅读', '已读完'] as const
export type ReadingState = (typeof readingStates)[number]
export type Parsed = {
  title: string
  author: string
  cover: string
  sections: Section[]
  fixed: boolean
  navigation?: BookNavigation
}
export type Book = {
  id: string
  title: string
  author: string
  format: Format
  hash: string
  cover: string
  created: number
  opened: number
  favorite: number
  category: string
  collections: string[]
  status: ReadingState
  collection: string
  tags: string
  archived: number
  fixed: number
  progress: number
}
export type Place = {
  section: number
  block: string
  offset: number
  fraction: number
  progress: number
}
export type Anchor = {
  hash: string
  section: number
  key: string
  start: string
  end: string
  a: number
  b: number
  quote: string
  endSection?: number
  endKey?: string
  cfi?: string
  endCfi?: string
  rects?: number[][]
  segments?: Pick<Anchor, 'section' | 'key' | 'start' | 'end' | 'a' | 'b' | 'quote'>[]
  pageRects?: { section: number; rects: number[][] }[]
}
export type GuideAnchor = Anchor & { before: string; after: string }
export type Category = { name: string; builtIn: boolean }
export type Entry = {
  id: string
  book_id: string
  kind: Kind
  anchor: Anchor
  body: string
  color: string
  tags: string
  detail: Record<string, string>
  created: number
  updated: number
  issue?: string
  parent: string | null
}
export type Kind =
  | 'bookmarks'
  | 'highlights'
  | 'notes'
  | 'vocabulary'
  | 'grammar_entries'
  | 'media_links'
export type BookDetail = {
  book: Book
  toc: { key: string; title: string; length: number }[]
  navigation?: BookNavigation
  place: Place
  guideAnchor?: GuideAnchor
  entries: Entry[]
}
export type Job = {
  id: string
  name: string
  stage: string
  percent: number
  done?: boolean
  error?: string
  book?: string
}
export type ReadingMode = '泛读' | '精读' | '学术'
export type Prefs = {
  language: LanguagePrefs
  theme: string
  font: string
  size: number
  leading: number
  gap: number
  width: number
  margin: number
  zoom: number
  layout: string
  mode: ReadingMode
  guide: boolean
  guideLines: number
  guideWidth: 'panel' | 'body' | 'custom'
  guidePercent: number
  categoriesExpanded: boolean
  hideEmptyCategories: boolean
  guideColor: string
  guideOpacity: number
  mask: number
  leftWidth: number
  dictionarySize: number
  rightWidth: number
  colors: string[]
  meanings: string[]
  shortcuts: Record<string, string>
  system: string
  model: string
  limit: number
  webUrl: string
  scope: string
  voice: string
  rate: number
  reviewOnExit: boolean
  wordGoal: number
  sentenceGoal: number
}
export const role =
  '你是一位严谨、自然、善于解释英语语法和地道表达的阅读助教。用户目前约有6000词的词汇量，正在备考托福。用中文解释问题，保留英文原句、重点表达和专业术语。关注词性、可数性、及物性、介词搭配、时态、非谓语、从句、句间逻辑及指代关系。优先解释为什么，而不是只给出翻译。不要编造原文信息、词典来源或教材内容。'
export const defaults: Prefs = {
  language: languageDefaults,
  theme: '纸张',
  font: 'Georgia',
  size: 21,
  leading: 1.8,
  gap: 0.85,
  width: 760,
  margin: 42,
  zoom: 1,
  layout: '滚动',
  mode: '精读',
  guide: false,
  guideLines: 1,
  guideWidth: 'body',
  guidePercent: 80,
  categoriesExpanded: true,
  hideEmptyCategories: false,
  guideColor: '#d8ac45',
  guideOpacity: 0.24,
  mask: 0,
  leftWidth: 208,
  rightWidth: 320,
  dictionarySize: 15,
  colors: ['#e7bf57', '#78a9d0', '#80ae89', '#d396aa'],
  meanings: ['生词与慢词', '易误解的搭配', '句法与结构', '值得仿写'],
  shortcuts: {
    import: 'Meta+o',
    search: 'Meta+f',
    left: 'Meta+b',
    right: 'Meta+Shift+a',
    guide: 'Meta+Shift+l',
    larger: 'Meta+=',
    smaller: 'Meta+-',
    previous: 'ArrowUp',
    next: 'ArrowDown',
    yellow: '1',
    blue: '2',
    green: '3',
    pink: '4',
    dismiss: 'Escape',
  },
  system: role,
  model: 'gpt-4.1-mini',
  limit: 30,
  webUrl: 'https://chatgpt.com/',
  scope: '当前段落',
  voice: '',
  rate: 1,
  reviewOnExit: true,
  wordGoal: 5,
  sentenceGoal: 2,
}
export const initialPlace: Place = { section: 0, block: '', offset: 0, fraction: 0, progress: 0 }
export const kinds: Kind[] = [
  'bookmarks',
  'highlights',
  'notes',
  'vocabulary',
  'grammar_entries',
  'media_links',
]
export type DictionarySense = {
  lang: 'zh' | 'en' | 'und'
  pos: string
  gloss: string
  source: string
  examples?: string[]
  pinyin?: string
  grammar?: string
}
export type DictionaryResult = {
  senses: DictionarySense[]
  raw: { source: string; text: string }[]
  related: { title: string; paragraphs: string[] }[]
  found: boolean
  term: string
  lemma: string
  source: string
  definition: string
  forms?: string[]
  status?: string
  queries?: number
  phonetic?: string
  pos?: string
  english?: string
  chinese?: string
  collocations?: string
  example?: string
  grammar?: string
}
export type Lookup = DictionaryResult
export type Chat = {
  id: string
  role: 'user' | 'assistant'
  body: string
  created: number
  status: string
}
export type Metrics = {
  day: string
  seconds: number
  words: number
  vocab: number
  grammar: number
}
