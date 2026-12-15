import { parseFragment, type DefaultTreeAdapterTypes as Tree } from 'parse5'
import { makeResult } from './dictionaryResult'
import type { DictionarySense, Lookup } from '../src/model'

type Node = Tree.Node
const tag = (n: Node) => ('tagName' in n ? n.tagName : '')
const attr = (n: Node, key: string) =>
  'attrs' in n ? n.attrs.find((a) => a.name === key)?.value || '' : ''
const children = (n: Node): Node[] => ('childNodes' in n ? n.childNodes : [])
const has = (n: Node, cls: string) => attr(n, 'class').split(/\s+/).includes(cls)
function content(n: Node, skip: string[] = []): string {
  if (['script', 'style', ...skip].includes(tag(n))) return ''
  return 'value' in n
    ? n.value
    : children(n)
        .map((c) => content(c, skip))
        .join('')
}
function walk(n: Node, fn: (n: Node) => void) {
  fn(n)
  for (const child of children(n)) walk(child, fn)
}
const plain = (html: unknown) =>
  typeof html === 'string' ? content(parseFragment(html)).replace(/\s+/g, ' ').trim() : ''
const labels: Record<string, string> = {
  noun: '名词',
  n: '名词',
  verb: '动词',
  v: '动词',
  adjective: '形容词',
  adj: '形容词',
  a: '形容词',
  s: '形容词',
  adverb: '副词',
  adv: '副词',
  r: '副词',
  phrase: '短语',
  phraseologicalunit: '固定搭配',
  prep: '介词',
  preposition: '介词',
  name: '专名',
  'proper noun': '专名',
  pron: '代词',
  pronoun: '代词',
  conj: '连词',
  intj: '感叹词',
  num: '数词',
  det: '限定词',
}
export const posName = (s: string) => labels[s.toLowerCase()] || s
const unique = (s: string[]) => [...new Set(s.filter(Boolean))]
export function wiktionary(
  term: string,
  data: any,
  page?: { text: string; revid?: number },
): Lookup {
  const link =
    'https://en.wiktionary.org/' +
    (page?.revid ? 'w/index.php?oldid=' + page.revid : 'wiki/' + encodeURIComponent(term))
  const source = 'English Wiktionary · CC BY-SA 4.0 · ' + link
  const senses: DictionarySense[] = [],
    forms: string[] = [],
    ipa: string[] = [],
    phrases: string[] = []
  const rest = Array.isArray(data?.en) ? data.en : []
  for (const group of rest)
    for (const d of group.definitions || []) {
      const gloss = plain(d.definition)
      if (gloss)
        senses.push({
          lang: 'en',
          pos: posName(group.partOfSpeech),
          gloss,
          source,
          examples: unique([
            ...(d.examples || []).map(plain),
            ...(d.parsedExamples || []).map((e: any) => plain(e.example)),
          ]),
        })
    }
  if (page?.text) {
    let english = false,
      pos = '',
      section = ''
    walk(parseFragment(page.text), (n) => {
      const t = tag(n)
      if (/^h[2-6]$/.test(t)) {
        section = content(n).trim()
        if (t === 'h2') {
          english = section === 'English'
          pos = ''
        }
        if (english && labels[section.toLowerCase()]) pos = posName(section)
      }
      if (!english) return
      if (has(n, 'IPA')) ipa.push(content(n))
      if (has(n, 'headword-line') && pos) forms.push(pos + ' · ' + content(n).trim())
      if (
        ['Derived terms', 'Collocations', 'Idioms', 'Related terms'].includes(section) &&
        t === 'a' &&
        attr(n, 'href').startsWith('/wiki/') &&
        /\s/.test(content(n).trim())
      )
        phrases.push(content(n).trim())
      if (t === 'table' && has(n, 'translations') && pos) {
        const words: string[] = []
        walk(n, (el) => {
          if (
            ['zh', 'cmn'].includes(attr(el, 'lang')) &&
            !has(el, 'Hant') &&
            /\p{Script=Han}/u.test(content(el))
          )
            words.push(content(el).trim())
        })
        if (words.length)
          senses.push({
            lang: 'zh',
            pos,
            source,
            gloss: unique(words).join('；'),
            grammar: attr(n, 'data-gloss'),
          })
      }
      if (
        t === 'li' &&
        'parentNode' in n &&
        n.parentNode &&
        tag(n.parentNode) === 'ol' &&
        pos &&
        posName(section) === pos
      ) {
        const gloss = content(n, ['dl', 'ul', 'ol', 'sup', 'table']).replace(/\s+/g, ' ').trim()
        if (!gloss || !/[\p{L}\p{N}]/u.test(gloss) || /^\([^)]*\)$/.test(gloss)) return
        const bare = gloss.replace(/^\([^)]*\)\s*/, '')
        const existing = senses.find(
          (s) => s.pos === pos && s.lang === 'en' && (s.gloss === gloss || s.gloss === bare),
        )
        if (existing) {
          if (bare !== gloss) {
            existing.gloss = bare
            existing.grammar = gloss.slice(1, gloss.indexOf(')'))
          }
        } else senses.push({ lang: 'en', pos, source, gloss })
      }
    })
  }
  return makeResult(
    term,
    term,
    senses,
    [
      {
        source,
        text: JSON.stringify({ en: rest, revision: page?.revid, forms, ipa, phrases }, null, 2),
      },
    ],
    {
      phonetic: unique(ipa).join(' · '),
      forms: unique(forms),
      collocations: unique(phrases).join(' · '),
    },
  )
}
async function json(url: string, signal?: AbortSignal) {
  const response = await fetch(url, {
    redirect: 'error',
    headers: { 'User-Agent': 'FolioReadingStudio/0.2.1 (English reading dictionary)' },
    signal: signal
      ? AbortSignal.any([signal, AbortSignal.timeout(15000)])
      : AbortSignal.timeout(15000),
  })
  if (response.status === 404) return null
  if (!response.ok) throw Error('在线词典请求失败（HTTP ' + response.status + '）')
  const body = response.body
  if (!body) throw Error('词典返回空响应')
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of body as any) {
    size += chunk.length
    if (size > 8 * 1024 * 1024) throw Error('在线词条超出大小限制')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}
export async function fetchWiktionary(term: string, signal?: AbortSignal) {
  const word = encodeURIComponent(term)
  const [rest, full] = await Promise.allSettled([
    json('https://en.wiktionary.org/api/rest_v1/page/definition/' + word, signal),
    json(
      'https://en.wiktionary.org/w/api.php?action=parse&prop=text%7Crevid&format=json&formatversion=2&page=' +
        word,
      signal,
    ),
  ])
  signal?.throwIfAborted()
  if (rest.status === 'rejected' && (full.status === 'rejected' || !full.value?.parse))
    throw Error('无法连接 English Wiktionary，请检查网络后重试。')
  const page = full.status === 'fulfilled' ? full.value?.parse : undefined
  const result = wiktionary(term, rest.status === 'fulfilled' ? rest.value : null, page)
  if (rest.status === 'rejected' || full.status === 'rejected') result.status = '在线数据仅部分可用'
  return result
}
