import { languageDefaults, type InstallState, type Translation } from './services/language'
import { z } from 'zod'
import { readingStates, type TocNode } from './model'
import type {
  Category,
  Book,
  BookDetail,
  Chat,
  Entry,
  Job,
  Lookup,
  Metrics,
  Prefs,
  Section,
} from './model'
export const id = z.uuid(),
  short = z.string().max(800),
  body = z.string().max(32000),
  integer = z.int().nonnegative(),
  unit = z.number().min(0).max(1)
export const anchorSchema = z.object({
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  section: integer,
  key: short,
  start: short,
  end: short,
  a: integer,
  b: integer,
  quote: z.string().max(32000),
  endSection: integer.optional(),
  endKey: short.optional(),
  cfi: z.string().max(4096).optional(),
  endCfi: z.string().max(4096).optional(),
  rects: z.array(z.array(unit).length(4)).max(2000).optional(),
  pageRects: z
    .array(z.object({ section: integer, rects: z.array(z.array(unit).length(4)).max(2000) }))
    .max(128)
    .optional(),
})
export const guideAnchorSchema = anchorSchema
  .pick({
    hash: true,
    section: true,
    key: true,
    start: true,
    end: true,
    a: true,
    b: true,
    cfi: true,
    endCfi: true,
  })
  .extend({
    quote: z.string().min(1).max(80),
    before: z.string().max(48),
    after: z.string().max(48),
    rects: z.array(z.array(unit).length(4)).max(8).optional(),
  })
  .refine((v) => v.start === v.end && v.b - v.a === v.quote.length)
const place = z.object({
  section: integer,
  block: short,
  offset: integer,
  fraction: unit,
  progress: unit,
})
const kind = z.enum([
  'bookmarks',
  'highlights',
  'notes',
  'vocabulary',
  'grammar_entries',
  'media_links',
])
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/),
  pairs = z.record(short, z.string().max(16000))
const aiKind = z.enum(['openai', 'moonshotCN', 'moonshotGlobal', 'deepseek', 'ollama', 'custom'])
const service = z.enum([
  'openai',
  'moonshotCN',
  'moonshotGlobal',
  'deepseek',
  'ollama',
  'custom',
  'google',
  'deepl',
  'libre',
])
const engine = z.enum(['local', 'google', 'deepl', 'libre', 'ai'])
const dictionaryMode = z.enum(['local', 'online', 'both'])
const rate = z.number().min(0).max(100000)
const languageSchema = z.object({
  profiles: z.partialRecord(
    aiKind,
    z.object({
      name: short,
      base: z.string().max(2000),
      model: short,
      timeout: z.int().min(5).max(600),
      maxOutput: z.int().min(1).max(131072),
      stream: z.boolean(),
      thinking: z.enum(['default', 'enabled', 'disabled', 'low', 'medium', 'high']),
    }),
  ),
  ai: aiKind,
  engine,
  dictionary: dictionaryMode,
  online: z.boolean(),
  autoContext: z.boolean(),
  deeplTier: z.enum(['free', 'pro']),
  deeplModel: z.enum([
    'default',
    'latency_optimized',
    'quality_optimized',
    'prefer_quality_optimized',
  ]),
  googleModel: z.enum(['nmt', 'base']),
  libreUrl: z.string().max(2000),
  inputRate: rate,
  outputRate: rate,
  charRate: rate,
})
export const prefSchema = z.object({
  language: languageSchema.default(languageDefaults),
  theme: z.enum(['纸张', '日间', '夜间', '跟随系统']),
  font: short,
  size: z.number().min(12).max(48),
  leading: z.number().min(1).max(3),
  gap: z.number().min(0).max(3),
  width: z.number().min(320).max(1500),
  margin: z.number().min(8).max(120),
  zoom: z.number().min(0.4).max(3),
  layout: z.enum(['滚动', '分页', '双页']),
  mode: z.enum(['泛读', '精读', '学术']),
  guide: z.boolean(),
  guideLines: z.int().min(1).max(6),
  guideWidth: z.enum(['panel', 'body', 'custom']).default('body'),
  guidePercent: z.int().min(60).max(100).default(80),
  categoriesExpanded: z.boolean().default(true),
  hideEmptyCategories: z.boolean().default(false),
  guideColor: hex,
  guideOpacity: unit,
  mask: unit,
  leftWidth: z.number().min(150).max(440),
  dictionarySize: z.int().min(12).max(24).default(15),
  rightWidth: z.number().min(240).max(600),
  colors: z.array(hex).length(4),
  meanings: z.array(short).length(4),
  shortcuts: z.record(short, short),
  system: body,
  model: short,
  limit: z.int().min(0).max(10000),
  webUrl: z.string().max(2000),
  scope: z.enum(['仅选区', '当前句子', '当前段落', '包含前后段落']),
  voice: short,
  rate: z.number().min(0.5).max(2),
  reviewOnExit: z.boolean().default(true),
  wordGoal: z.int().min(0).max(50).default(5),
  sentenceGoal: z.int().min(0).max(30).default(2),
})
const name = z.string().trim().min(1).max(800)
const cover = z.union([
  z.literal(''),
  z
    .string()
    .max(8 * 1024 * 1024)
    .regex(/^data:image\/(?:png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i),
])
const tocNode: z.ZodType<TocNode> = z.lazy(() =>
  z.object({
    title: short,
    section: integer.optional(),
    block: short.optional(),
    offset: integer.optional(),
    children: z.array(tocNode).max(20000).optional(),
  }),
)
export const navigationSchema = z.object({
  source: z.enum(['nav', 'NCX', 'spine']),
  nodes: z.array(tocNode).max(20000),
  roles: z.array(z.enum(['front', 'body', 'back', 'other'])),
  labels: z.array(short),
})
export const calls = {
  openMedia: id,
  voices: z.null(),
  speak: z.object({ text: body.min(1), voice: short, rate: z.number().min(0.5).max(2) }),
  speechControl: z.enum(['暂停', '继续', '停止']),
  sample: z.null(),
  list: z.null(),
  detail: id,
  section: z.object({ id, index: integer }),
  file: id,
  saveGuide: z.object({ id, anchor: guideAnchorSchema.nullable() }),
  categoryCatalog: z.null(),
  position: z.object({ id, place }),
  prefs: z.null(),
  savePrefs: prefSchema,
  categories: z.null(),
  category: z.discriminatedUnion('action', [
    z.object({ action: z.literal('create'), name }),
    z.object({ action: z.literal('rename'), name, value: name }),
    z.object({ action: z.literal('delete'), name, value: name }),
  ]),
  editBook: z.object({
    id,
    title: name,
    author: short,
    category: name,
    collections: z.array(name).max(100),
    tags: short,
    status: z.enum(readingStates),
    favorite: z.boolean(),
    cover: cover.optional(),
  }),
  undoHighlight: z.object({ book: id, token: id }),
  metadata: z.object({
    id,
    field: z.enum(['favorite', 'category', 'collection', 'tags', 'title']),
    value: short,
  }),
  search: z.object({ id, query: short.min(1) }),
  entries: z.null(),
  saveEntry: z.object({
    id,
    book: id,
    kind,
    anchor: anchorSchema,
    body,
    color: z.union([hex, z.literal('')]),
    tags: short,
    detail: pairs,
    parent: id.nullable(),
  }),
  removeEntry: z.object({ id, kind }),
  deleteBook: z.object({ id, keep: z.boolean() }),
  fullscreen: z.null(),
  cancel: id,
  lookup: z.object({
    term: short.min(1),
    online: z.boolean().optional(),
    mode: dictionaryMode.optional(),
    manual: z.boolean().optional(),
    book: id.optional(),
    request: id.optional(),
  }),
  translate: z.object({ id, text: body.min(1), engine, force: z.boolean().default(false) }),
  cancelLanguage: id,
  dictionaryInfo: z.null(),
  modelStatus: z.null(),
  modelInstall: z.null(),
  modelRemove: z.null(),
  serviceKey: z.object({
    service,
    base: z.string().min(1).max(2000),
    key: z.string().trim().max(1024),
  }),
  serviceStatus: service,
  models: z.null(),
  clearLanguageCache: z.null(),
  cacheCount: z.null(),
  translationTest: z.enum(['google', 'deepl', 'libre']),
  keyStatus: z.null(),
  setKey: z.string().trim().max(512),
  testKey: z.null(),
  messages: id,
  send: z.object({ id, prompt: body.min(1), contextKey: short.optional() }),
  stop: id,
  web: z.object({ prompt: body.min(1) }),
  copy: body,
  metrics: z.null(),
  pulse: z.object({ id, seconds: z.number().min(0).max(60), words: z.int().min(0).max(15000) }),
  transfer: z.object({
    type: z.enum(['Markdown', 'CSV', 'JSON', 'Anki TSV', '备份', '恢复']),
    files: z.boolean(),
  }),
  usage: z.null(),
}
type Returns = {
  openMedia: void
  voices: { name: string; lang: string }[]
  speak: void
  speechControl: void
  sample: void
  list: Book[]
  detail: BookDetail
  section: Section
  file: Uint8Array
  saveGuide: void
  categoryCatalog: Category[]
  position: void
  prefs: Prefs
  savePrefs: void
  categories: string[]
  category: void
  editBook: void
  undoHighlight: void
  metadata: void
  search: { section: number; block: string; offset: number; title: string; text: string }[]
  entries: Entry[]
  saveEntry: string | null | void
  removeEntry: string | null | void
  deleteBook: boolean
  fullscreen: void
  cancel: void
  translate: Translation
  cancelLanguage: void
  dictionaryInfo: { version: string; size: number }
  modelStatus: InstallState
  modelInstall: void
  modelRemove: void
  serviceKey: void
  serviceStatus: boolean
  models: string[]
  clearLanguageCache: void
  cacheCount: number
  translationTest: string
  lookup: Lookup
  keyStatus: boolean
  setKey: void
  testKey: string
  messages: Chat[]
  send: void
  stop: void
  web: void
  copy: void
  metrics: Metrics[]
  pulse: void
  transfer: string
  usage: { count: number; input: number; output: number; characters: number }
}
export type Operation = keyof typeof calls
export type Api = {
  call: <K extends Operation>(
    op: K,
    input: K extends 'savePrefs' ? Prefs : z.input<(typeof calls)[K]>,
  ) => Promise<Returns[K]>
  flushPosition: (input: z.input<typeof calls.position>) => string | null
  flushGuide: (input: z.input<typeof calls.saveGuide>) => string | null
  pick: () => Promise<void>
  onJob: (cb: (v: Job) => void) => () => void
  onChat: (cb: (v: { book: string; delta: string; done: boolean }) => void) => () => void
  onCommand: (cb: (cmd: string) => void) => () => void
}
declare global {
  interface Window {
    folio: Api
    ingest: {
      start: (fn: (arg: { bytes: Uint8Array; format: string; name: string }) => void) => void
      finish: (result: unknown) => void
      progress: (n: number) => void
    }
  }
}
