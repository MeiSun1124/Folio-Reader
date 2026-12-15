export const aiPresets = {
  openai: { name: 'OpenAI', base: 'https://api.openai.com/v1' },
  moonshotCN: { name: 'Kimi 中国大陆', base: 'https://api.moonshot.cn/v1' },
  moonshotGlobal: { name: 'Kimi 国际', base: 'https://api.moonshot.ai/v1' },
  deepseek: { name: 'DeepSeek', base: 'https://api.deepseek.com/v1' },
  ollama: { name: 'Ollama', base: 'http://localhost:11434/v1' },
  custom: { name: '自定义兼容服务', base: '' },
} as const
export type AIKind = keyof typeof aiPresets
export type AIProfile = {
  name: string
  base: string
  model: string
  timeout: number
  maxOutput: number
  stream: boolean
  thinking: 'default' | 'enabled' | 'disabled' | 'low' | 'medium' | 'high'
}
export const engines = {
  local: '本地 · OPUS-MT',
  google: 'Google Cloud Translation',
  deepl: 'DeepL',
  libre: 'LibreTranslate',
  ai: 'AI 模型翻译',
} as const
export type Engine = keyof typeof engines
export type DictionaryMode = 'local' | 'online' | 'both'
export type LanguagePrefs = {
  ai: AIKind
  profiles: Partial<Record<AIKind, AIProfile>>
  engine: Engine
  online: boolean
  dictionary: DictionaryMode
  autoContext: boolean
  deeplTier: 'free' | 'pro'
  deeplModel: 'default' | 'latency_optimized' | 'prefer_quality_optimized' | 'quality_optimized'
  googleModel: 'nmt' | 'base'
  libreUrl: string
  inputRate: number
  outputRate: number
  charRate: number
}
export const languageDefaults: LanguagePrefs = {
  ai: 'openai',
  profiles: {},
  engine: 'local',
  online: true,
  dictionary: 'local',
  autoContext: false,
  deeplTier: 'free',
  deeplModel: 'default',
  googleModel: 'nmt',
  libreUrl: 'http://localhost:5000',
  inputRate: 0,
  outputRate: 0,
  charRate: 0,
}
export function profileFor(
  p: { language: LanguagePrefs; model: string },
  k = p.language.ai,
): AIProfile {
  return (
    p.language.profiles[k] || {
      ...aiPresets[k],
      model: k === 'openai' ? p.model : '',
      timeout: 90,
      maxOutput: 2500,
      stream: true,
      thinking: 'default',
    }
  )
}
export function endpoint(raw: string) {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    throw Error('请填写有效的服务地址')
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !(u.protocol === 'https:' || (local && u.protocol === 'http:'))
  )
    throw Error('请使用 HTTPS 服务地址。本机服务也支持 HTTP。')
  return u.href.replace(/\/+$/, '')
}
export function aiEndpoint(kind: AIKind, profile: AIProfile) {
  const base = endpoint(profile.base)
  if (kind !== 'custom' && kind !== 'ollama' && base !== aiPresets[kind].base)
    throw Error('此服务商使用官方端点。其他地址请使用自定义兼容服务。')
  return base
}
export function selectionKind(text: string) {
  const s = text.trim()
  if (/\n\s*\n/u.test(s)) return '段落'
  if (Array.from(new Intl.Segmenter('en', { granularity: 'sentence' }).segment(s)).length > 1)
    return '多句'
  if (/[.!?。！？][”’"')\]]*$/u.test(s)) return '句子'
  if (/^[\p{L}\p{M}’'-]+$/u.test(s)) return '单词'
  const clause =
    /^(?:I|you|he|she|we|they|it|there)\s+(?!(?:to|of)\b)\S|\b(?:am|is|are|was|were|did|does|has|had|will|would|should|could|can't|cannot|didn't)\s+\S/i
  return clause.test(s) ? '句子' : '短语'
}
export const isLexical = (kind: string) => kind === '单词' || kind === '短语'
export type Translation = { text: string; source: string; cached: boolean; elapsed: number }
export type InstallState = {
  installed: boolean
  size: number
  progress: number
  installing: boolean
  version: string
}
