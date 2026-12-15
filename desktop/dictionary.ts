import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { fetchWiktionary, posName } from './wiktionary'
import { selectionKind, isLexical, type DictionaryMode } from '../src/services/language'
import type { Library } from './db'
import { makeResult } from './dictionaryResult'
import type { Lookup, DictionarySense } from '../src/model'

export interface DictionaryProvider {
  source: string
  lookup(term: string): Promise<Lookup | null>
}
type Lexeme = [string, string, string, string, string, string, string]
const original: Record<string, Lexeme> = {
  quiet: [
    '/ˈkwaɪət/',
    '形容词',
    '安静的；平静的',
    'making little noise, or showing little activity',
    '修饰名词或用作表语',
    'a quiet moment; keep quiet',
    'The harbour was quiet before sunrise.',
  ],
  narrow: [
    '/ˈnæroʊ/',
    '形容词，也可作动词',
    '狭窄的；缩小范围',
    'having little width; to make a range smaller',
    '动词可及物或不及物',
    'a narrow channel; narrow the gap',
    'The channel narrows near the bridge.',
  ],
  tide: [
    '/taɪd/',
    '名词',
    '潮汐；潮流',
    'the regular rise and fall of the sea',
    '表示一次涨落时可数',
    'high tide; at low tide',
    'At low tide the rocks appeared.',
  ],
  shore: [
    '/ʃɔːr/',
    '名词',
    '岸；滨',
    'land along the edge of a sea or lake',
    '可数或用作集合意义',
    'on the shore; reach the shore',
    'The boat drifted towards the shore.',
  ],
  evidence: [
    '/ˈevɪdəns/',
    '名词',
    '证据；依据',
    'information supporting a conclusion',
    '通常不可数',
    'provide evidence; evidence for',
    'The survey provides evidence of change.',
  ],
  observe: [
    '/əbˈzɜːrv/',
    '动词',
    '观察；注意到；遵守',
    'to watch carefully or notice something',
    '通常及物',
    'observe a change; observe closely',
    'We observed a change in the current.',
  ],
  channel: [
    '/ˈtʃænəl/',
    '名词；动词',
    '水道；渠道；引导',
    'a passage for water or information',
    '名词可数；动词及物',
    'a narrow channel; channel energy into',
    'The river cut a channel through the sand.',
  ],
  account: [
    '/əˈkaʊnt/',
    '名词；动词',
    '叙述；账户；解释',
    'a description or record of something',
    '名词可数',
    'an account of; account for',
    'Her account of the crossing was vivid.',
  ],
  'account for': [
    '',
    '短语动词',
    '解释；占……的比例',
    'to explain something or make up a proportion',
    '后接名词或动名词',
    'account for a difference',
    'The tide accounts for the difference.',
  ],
  surface: [
    '/ˈsɜːrfɪs/',
    '名词；动词',
    '表面；浮现',
    'the outside or upper layer of something',
    '名词可数；动词常不及物',
    'the surface of; rise to the surface',
    'The surface reflected the morning sky.',
  ],
  reflection: [
    '/rɪˈflekʃən/',
    '名词',
    '倒影；反思',
    'an image reflected by a surface, or careful thought',
    '倒影义可数；思考义可不可数',
    'a reflection of; on reflection',
    'A reflection of the cloud filled the pool.',
  ],
  harbour: [
    '/ˈhɑːbə/',
    '名词；动词',
    '港湾；怀有',
    'a sheltered place for boats; to hold a feeling',
    '名词可数；动词及物',
    'harbour wall; harbour doubts',
    'A small vessel entered the harbour.',
  ],
}
const supplements: Record<string, Lexeme> = {
  showcase: [
    '',
    '动词',
    '展示；展现（价值、才华或作品）',
    'to present something so that its qualities can be seen',
    '及物动词',
    'showcase the work of an artist',
    'The small gallery showcases local ceramics.',
  ],
  'hold with': [
    '',
    '短语动词',
    '同意；赞成（常用于否定句）',
    'to approve of an idea or practice',
    '常与否定词连用',
    'not hold with something',
    'Our tutor does not hold with guessing the answer.',
  ],
  'barge into': [
    '',
    '短语动词',
    '闯入；闯进；冒失地撞上',
    'to enter suddenly and intrusively, or collide with someone',
    '后接地点、人或事物',
    'barge into a room',
    'Two muddy dogs barged into the kitchen.',
  ],
  'be involved in': [
    '',
    '常见句型',
    '参与；卷入；与……有关',
    'to take part in or be connected with something',
    'be + involved + in + 名词或动名词',
    'be involved in planning',
    'Three volunteers were involved in planning the trip.',
  ],
  'be proud to': [
    '',
    '常见句型',
    '为做某事而自豪；很荣幸做某事',
    'to feel pride or honour in doing something',
    'be proud + to 不定式',
    'be proud to represent',
    'We are proud to share their work.',
  ],
}
const irregular: Record<string, string> = {
  written: 'write',
  drawn: 'draw',
  ran: 'run',
  been: 'be',
  is: 'be',
  are: 'be',
  am: 'be',
  took: 'take',
  taken: 'take',
  shown: 'show',
  drew: 'draw',
  was: 'be',
  were: 'be',
  held: 'hold',
  came: 'come',
  went: 'go',
  had: 'have',
  seen: 'see',
  hung: 'hang',
  children: 'child',
  feet: 'foot',
  better: 'good',
  observed: 'observe',
}
export function forms(word: string): string[] {
  const w = word.trim().toLowerCase(),
    out = [w]
  const space = w.indexOf(' ')
  if (space > 0) return forms(w.slice(0, space)).map((head) => head + w.slice(space))
  if (Object.hasOwn(irregular, w)) out.push(irregular[w])
  if (w.endsWith('ies')) out.push(w.slice(0, -3) + 'y')
  if (w.endsWith('s')) out.push(w.slice(0, -1))
  if (w.endsWith('es')) out.push(w.slice(0, -2))
  for (const suffix of ['ed', 'ing'])
    if (w.endsWith(suffix)) {
      const base = w.slice(0, -suffix.length)
      out.push(base, base + 'e')
      if (base.at(-1) === base.at(-2)) out.push(base.slice(0, -1))
    }
  return [...new Set(out.filter(Boolean))]
}
const resource = path.join(__dirname, '../resources/lexicon.sqlite')
let lexicon: DatabaseSync | undefined
let verified: Promise<{ version: string; size: number; sha256: string }> | undefined
export function dictionaryInfo() {
  verified ??= (async () => {
    const meta = JSON.parse(await readFile(resource.replace(/\.sqlite$/, '.json'), 'utf8'))
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(resource)) hash.update(chunk)
    if (hash.digest('hex') !== meta.sha256) throw Error('离线词库完整性校验失败，请重新解压发行包')
    lexicon = new DatabaseSync(resource, { readOnly: true })
    return { version: String(meta.version), size: Number(meta.size), sha256: String(meta.sha256) }
  })().catch((e) => {
    verified = undefined
    throw e
  })
  return verified
}
function bundled(term: string, lemma: string): Lookup | null {
  if (!lexicon) throw Error('离线词库尚未校验')
  const en = lexicon
    .prepare(
      'SELECT pos,ipa,definition,example FROM senses JOIN definitions ON sense=id WHERE word=? ORDER BY senses.rowid',
    )
    .all(lemma)
  const zh = lexicon.prepare('SELECT * FROM bilingual WHERE word=? ORDER BY rowid').all(lemma)
  const wiki = lexicon.prepare('SELECT body FROM wiki WHERE word=?').all(lemma)
  if (!en.length && !zh.length && !wiki.length) return null
  const senses: DictionarySense[] = [],
    raw: Lookup['raw'] = []
  const pos = (v: unknown) => posName(String(v))
  const wn = 'Open English WordNet 2025',
    fd = 'FreeDict + WikDict 2025.11.23'
  const seen = new Set<string>()
  function add(s: DictionarySense) {
    const key = JSON.stringify(s)
    if (!seen.has(key)) {
      senses.push(s)
      seen.add(key)
    }
  }
  const expanded: string[] = [],
    phrases: string[] = [],
    ipa: string[] = []
  for (const row of wiki) {
    const entry = JSON.parse(String(row.body)),
      source =
        'English Wiktionary · Kaikki · CC BY-SA 4.0 · https://en.wiktionary.org/wiki/' +
        encodeURIComponent(lemma)
    for (const sense of entry.senses || [])
      add({
        lang: 'en',
        pos: pos(entry.pos),
        gloss: sense.gloss,
        source,
        grammar: (sense.tags || []).join(' · '),
        examples: sense.examples,
      })
    for (const t of entry.translations || [])
      add({ lang: 'zh', pos: pos(entry.pos), gloss: t.word, grammar: t.sense, source })
    for (const f of entry.forms || [])
      expanded.push(pos(entry.pos) + ' · ' + f.form + ' (' + f.tags.join(', ') + ')')
    phrases.push(...(entry.phrases || []))
    ipa.push(...(entry.ipa || []))
    raw.push({ source, text: String(row.body) })
  }
  for (const r of zh) {
    if (r.chinese) add({ lang: 'zh', pos: pos(r.pos), gloss: String(r.chinese), source: fd })
    if (r.english) add({ lang: 'en', pos: pos(r.pos), gloss: String(r.english), source: fd })
  }
  for (const r of en)
    add({
      lang: 'en',
      pos: pos(r.pos),
      gloss: String(r.definition),
      examples: JSON.parse(String(r.example)),
      source: wn,
    })
  if (zh.length)
    raw.push({
      source: fd,
      text: zh
        .map((r) => [r.pos, r.ipa, r.chinese, r.english].filter(Boolean).join(' · '))
        .join('\n'),
    })
  if (en.length)
    raw.push({
      source: wn,
      text: en
        .map((r) =>
          [r.pos, r.ipa, r.definition, ...JSON.parse(String(r.example))]
            .filter(Boolean)
            .join(' · '),
        )
        .join('\n'),
    })
  return makeResult(term, lemma, senses, raw, {
    forms: [...new Set(expanded)],
    collocations: [...new Set(phrases)].join(' · '),
    phonetic:
      [...new Set(ipa)].join(' · ') ||
      String(zh.find((r) => r.ipa)?.ipa || en.find((r) => r.ipa)?.ipa || ''),
  })
}
function authored(term: string, lemma: string, d: Lexeme) {
  const source = 'Folio 原创双语词条'
  return makeResult(
    term,
    lemma,
    [
      { lang: 'zh', pos: d[1], gloss: d[2], grammar: d[4], source },
      { lang: 'en', pos: d[1], gloss: d[3], grammar: d[4], source, examples: [d[6]] },
    ],
    [{ source, text: [lemma, ...d].filter(Boolean).join('\n') }],
    { grammar: d[4], phonetic: d[0], collocations: d[5] },
  )
}
function combine(term: string, lemma: string, entries: Lookup[]) {
  const seen = new Set<string>()
  const senses = entries
    .flatMap((r) => r.senses)
    .filter((s) => {
      const key = JSON.stringify([s.lang, s.pos, s.gloss, s.grammar, s.source, s.examples])
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  return makeResult(
    term,
    lemma,
    senses,
    entries.flatMap((r) => r.raw),
    {
      phonetic: entries.find((r) => r.phonetic)?.phonetic,
      grammar:
        new Set(senses.map((s) => s.pos)).size === 1
          ? [...new Set(entries.map((r) => r.grammar).filter(Boolean))].join(' · ')
          : '',
      forms: [...new Set(entries.flatMap((r) => r.forms || []))],
      collocations: [...new Set(entries.map((r) => r.collocations).filter(Boolean))].join(' · '),
      status: entries
        .map((r) => r.status)
        .filter(Boolean)
        .join(' · '),
    },
  )
}
function entriesFor(term: string, lemma: string) {
  const entries: Lookup[] = []
  for (const source of [supplements, original]) {
    const d = Object.hasOwn(source, lemma) && source[lemma]
    if (d && !/；|也可/.test(d[1])) entries.push(authored(term, lemma, d))
  }
  const local = bundled(term, lemma)
  if (local) entries.push(local)
  return entries
}
export const localProvider: DictionaryProvider = {
  source: 'Folio 离线词典',
  async lookup(term) {
    await dictionaryInfo()
    const word = term.toLowerCase(),
      exact = entriesFor(term, word)
    const candidates = new Map<string, Set<string>>()
    for (const r of lexicon!
      .prepare('SELECT DISTINCT lemma,pos FROM forms WHERE form=?')
      .all(word)) {
      const lemma = String(r.lemma)
      if (lemma === word) continue
      const parts = candidates.get(lemma) || new Set<string>()
      parts.add(posName(String(r.pos)))
      candidates.set(lemma, parts)
    }
    if (Object.hasOwn(irregular, word) && !candidates.has(irregular[word])) {
      const pos = ['children', 'feet'].includes(word)
        ? '名词'
        : word === 'better'
          ? '形容词'
          : '动词'
      candidates.set(irregular[word], new Set([pos]))
    }
    if (word === 'be about to') candidates.set('about to', new Set())
    let primary = word
    for (const [lemma, parts] of candidates) {
      const found = entriesFor(term, lemma)
        .map((entry) => {
          if (!parts.size) return entry
          const senses = entry.senses.filter(
            (s) => parts.has(s.pos) || (s.pos === '短语动词' && parts.has('动词')),
          )
          return makeResult(term, lemma, senses, entry.raw, {
            phonetic: entry.phonetic,
            forms: entry.forms?.filter((f) => parts.has(f.split(' · ')[0])),
            collocations: entry.collocations,
          })
        })
        .filter((r) => r.found)
      if (found.length && ((!exact.length && primary === word) || irregular[word] === lemma))
        primary = lemma
      exact.push(...found)
    }
    if (exact.length) return combine(term, primary, exact)
    for (const lemma of forms(word).slice(1)) {
      const found = entriesFor(term, lemma)
      if (found.length) return combine(term, lemma, found)
    }
    return null
  },
}
export async function lookup(
  lib: Library,
  term: string,
  mode: DictionaryMode,
  manual = false,
  signal?: AbortSignal,
): Promise<Lookup> {
  const word = term.trim().replace(/\s+/g, ' ')
  if (
    !word ||
    word.length > 180 ||
    /\n/.test(term) ||
    (!manual && !isLexical(selectionKind(term))) ||
    ['段落', '多句'].includes(selectionKind(term))
  )
    throw Error('请选择单词或短语查词；句段请使用翻译。')
  const edition = mode === 'online' ? '' : (await dictionaryInfo()).sha256
  const key = JSON.stringify(['dictionary-v3.2', mode, word.toLowerCase(), edition])
  const hit = lib.db.prepare('SELECT body,updated FROM dictionary_cache WHERE id=?').get(key)
  if (hit && (mode === 'local' || Date.now() - Number(hit.updated) < 7 * 86400000))
    return { ...JSON.parse(String(hit.body)), term: word, status: '来自词典缓存' }
  const entries: Lookup[] = []
  if (mode !== 'online') {
    const entry = await localProvider.lookup(word)
    if (entry) entries.push(entry)
  }
  let partial = false
  if (mode !== 'local') {
    try {
      const online = await fetchWiktionary(word.toLowerCase(), signal)
      entries.push(online)
      partial = !!online.status
    } catch (e) {
      if (!entries.length || signal?.aborted) throw e
      partial = true
    }
  }
  signal?.throwIfAborted()
  const result = combine(word, entries[0]?.lemma || word, entries)
  if (partial) result.status = '在线来源未完整返回，可重试'
  if (result.found && !partial)
    lib.db
      .prepare('INSERT OR REPLACE INTO dictionary_cache VALUES(?,?,?)')
      .run(key, JSON.stringify(result), Date.now())
  if (!result.source)
    result.source = mode === 'online' ? 'English Wiktionary' : localProvider.source
  return result
}
