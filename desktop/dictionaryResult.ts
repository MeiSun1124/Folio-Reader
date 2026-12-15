import type { DictionaryResult, DictionarySense } from '../src/model'
export const systemSource = 'macOS 已启用的系统词典'
const distinct = (values: (string | undefined)[]) => [
  ...new Set(values.filter((v): v is string => !!v)),
]
export function makeResult(
  term: string,
  lemma: string,
  senses: DictionarySense[],
  raw: DictionaryResult['raw'],
  extra: Partial<DictionaryResult> = {},
): DictionaryResult {
  senses = senses.filter(
    (s) =>
      typeof s.gloss === 'string' &&
      /[\p{L}\p{N}]/u.test(s.gloss.trim()) &&
      !/^\s*(?:\d+[.)、]?|[①-⑳])\s*$/.test(s.gloss),
  )
  const meanings = (lang: string) =>
    distinct(senses.filter((s) => s.lang === lang).map((s) => s.gloss)).join('\n')
  const chinese = meanings('zh'),
    english = meanings('en')
  return {
    term,
    lemma,
    senses,
    raw,
    related: [],
    found: !!senses.length,
    chinese,
    english,
    definition: chinese || english || senses[0]?.gloss || '未找到匹配的词条。',
    pos: distinct(senses.map((s) => s.pos)).join(' / '),
    example: distinct(senses.flatMap((s) => s.examples || [])).join('\n'),
    source: distinct([...senses.map((s) => s.source), ...raw.map((r) => r.source)]).join(' · '),
    ...extra,
  }
}
const posPattern =
  '(?:transitive verb|intransitive verb|phrasal verb|modal verb|auxiliary verb|noun|verb|adjective|adverb|pronoun|preposition|conjunction|determiner|exclamation|phrase|idiom)'
const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const numbered = /[①-⑳]|(?:^|\s)\d{1,2}[.)]\s+/g
export function paragraphs(raw: string) {
  return raw
    .replace(/\s+(?=[A-Z]\.\s|PHRASAL VERBS\b|IDIOMS\b|[①-⑳])/g, '\n')
    .replace(/▸/g, '\n▸')
    .split(/\n+/)
    .flatMap((p) =>
      p.length > 460
        ? Array.from(new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(p), (s) =>
            s.segment.trim(),
          )
        : [p.trim()],
    )
    .filter(Boolean)
}
function splitPinyin(text: string) {
  const match = text.match(/(?<=\p{Script=Han})\s+([a-züāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜńňǹḿ’' -]+)$/iu)
  return match && /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜńňǹḿ]/iu.test(match[1])
    ? { gloss: text.slice(0, match.index).trim(), pinyin: match[1].trim() }
    : { gloss: text.trim() }
}
export function parseSystem(term: string, lemma: string, raw: string): DictionaryResult {
  const text = raw.trim(),
    source = systemSource,
    original = [{ source, text: raw }]
  const header = text.match(/^([^|\n]{1,100}?)\s*\|([^|]+)\|/),
    head = header?.[1].trim()
  const phrase = lemma.includes(' ')
  const pattern = new RegExp(
    '(?:^|\\s)(' + escaped(lemma) + ')\\s*(?::\\s*|(?=' + posPattern + '\\b))',
    'ig',
  )
  const match = [...text.matchAll(pattern)].at(-1)
  let body = header ? text.slice(header[0].length).trim() : text
  const related: DictionaryResult['related'] = []
  if (phrase && match && match.index !== undefined) {
    const before = text.slice(0, match.index).trim()
    if (before)
      related.push({
        title: (head || lemma.split(' ')[0]) + ' · 基础词及其他义项',
        paragraphs: paragraphs(before),
      })
    body = text.slice(match.index + match[0].length).trim()
    // A subsequent explicit subentry starts a different phrase.
    const next = body.search(
      new RegExp('\\s' + escaped(lemma.split(' ')[0]) + '(?: [a-z-]+){1,4}:\\s*' + posPattern, 'i'),
    )
    if (next >= 0) {
      related.push({ title: '其他短语', paragraphs: paragraphs(body.slice(next)) })
      body = body.slice(0, next)
    }
  } else if (
    phrase &&
    !(head?.toLowerCase() === lemma || text.toLowerCase().startsWith(lemma + ' '))
  ) {
    return makeResult(term, lemma, [], original, {
      related: [{ title: (head || '系统词条') + ' · 相关词条', paragraphs: paragraphs(text) }],
    })
  }
  const divider = body.search(/\b(?:PHRASAL VERBS|IDIOMS|DERIVATIVES)\b/)
  if (divider >= 0) {
    related.push({ title: '其他短语与派生词', paragraphs: paragraphs(body.slice(divider)) })
    body = body.slice(0, divider)
  }
  const groups = body.split(/(?:^|\s)[A-Z]\.\s+(?=[A-Za-z])/).filter(Boolean)
  const senses: DictionarySense[] = []
  for (const group of groups) {
    const pos = group.trim().match(new RegExp('^(' + posPattern + ')\\b\\s*', 'i'))
    const definition = group.trim().slice(pos?.[0].length || 0)
    for (const item of definition.split(numbered).filter((s) => s.trim())) {
      const [meaning, ...examples] = item.split('▸')
      const parts = meaning
        .split(/[;；]\s*(?=\()/u)
        .map((v) => v.trim())
        .filter(Boolean)
      // Unrecognized records retain punctuation, paragraphs and a verbatim source view.
      const glosses = pos ? parts : paragraphs(meaning)
      for (const [i, gloss] of glosses.entries()) {
        const grammar = gloss.match(/^\[([^\]]+)\]\s*/)
        senses.push({
          lang: /\p{Script=Han}/u.test(gloss) ? 'zh' : /[a-zA-Z]/.test(gloss) ? 'en' : 'und',
          pos: pos?.[1] || '',
          source,
          ...splitPinyin(gloss.slice(grammar?.[0].length || 0)),
          grammar: grammar?.[1],
          examples: i === glosses.length - 1 ? examples.map((s) => s.trim()).filter(Boolean) : [],
        })
      }
    }
  }
  return makeResult(term, lemma, senses, original, {
    related,
    phonetic: head?.toLowerCase() === lemma ? header?.[2].trim() : undefined,
    grammar: distinct(senses.map((s) => s.grammar)).join(' · '),
  })
}
