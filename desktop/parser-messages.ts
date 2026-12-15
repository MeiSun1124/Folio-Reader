import { z } from 'zod'
import { integer, navigationSchema } from '../src/contracts'
import type { Format } from '../src/model'
import type { IpcMainEvent, WebContents } from 'electron'

export function parserSender(e: IpcMainEvent, contents: WebContents, page: string) {
  const frame = e.senderFrame
  return e.sender === contents && !!frame && frame === contents.mainFrame && frame.url === page
}

const label = z.string().max(32000)
const block = z.object({
  id: label.min(1),
  tag: z.string().min(1).max(80),
  text: z.string(),
  html: z.string().optional(),
  originIds: z.array(label).max(100000).optional(),
  cfi: label.optional(),
  cfiRuns: z
    .array(z.tuple([integer, integer, label]))
    .max(100000)
    .optional(),
  box: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
})
const section = z.object({
  key: label,
  title: label,
  blocks: z.array(block).max(500000),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  order: z.enum(['columns', 'manual', 'normal']).optional(),
  warning: label.optional(),
})
const parsed = z.strictObject({
  parsed: z.object({
    title: label,
    author: label,
    cover: z.string().max(16 * 1024 ** 2 + 128),
    fixed: z.boolean(),
    sections: z.array(section).min(1).max(100000),
    navigation: navigationSchema.optional(),
  }),
})
const paper = z.strictObject({
  paper: z.object({
    width: z.number().min(0.4).max(36),
    height: z.number().min(0.4).max(36),
    title: label,
    author: label,
    warning: label,
  }),
})
const error = z.strictObject({ error: z.string().min(1).max(32000) })

// Bound aggregate work and recursive navigation before the schema decoder walks the message.
function withinBudget(value: unknown) {
  let nodes = 0,
    chars = 0
  function visit(v: unknown, depth: number): boolean {
    if (++nodes > 4_000_000 || depth > 64) return false
    if (typeof v === 'string') return (chars += v.length) <= 320 * 1024 ** 2
    if (!v || typeof v !== 'object') return true
    if (Array.isArray(v)) return v.length <= 500000 && v.every((item) => visit(item, depth + 1))
    if (Object.getPrototypeOf(v) !== Object.prototype && Object.getPrototypeOf(v) !== null)
      return false
    for (const key in v) if (!visit(Reflect.get(v, key), depth + 1)) return false
    return true
  }
  return visit(value, 0)
}
export function parseResult(value: unknown, format: Format) {
  if (!withinBudget(value)) throw Error('文档解析结果超过限制')
  const failure = error.safeParse(value)
  if (failure.success) throw Error(failure.data.error)
  const result = (format === 'PPTX' ? paper : parsed).safeParse(value)
  if (!result.success) throw Error('文档解析结果无效或没有可读内容')
  return result.data
}
