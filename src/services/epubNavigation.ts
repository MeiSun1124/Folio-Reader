import type { BookNavigation, Section, SectionRole, TocNode } from '../model'
type Landing = { block: string; offset: number }
export type FragmentMap = Map<string, Landing>
type Item = { label: string; href?: string; children?: Item[] }
type SpineInfo = { section: Section; fragments: FragmentMap; semantic: string[] }
const children = (el: Element | undefined, tag: string) =>
  Array.from(el?.children || []).filter((c) => c.localName === tag)
const types = (el: Element) =>
  [el.getAttributeNS('http://www.idpf.org/2007/ops', 'type'), el.getAttribute('role')]
    .join(' ')
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/^doc-/, ''))
function localHref(href: string | null, file: string) {
  if (!href || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) return
  try {
    const url = new URL(href, new URL(file, 'https://epub.invalid/'))
    return decodeURI(url.pathname.slice(1)) + url.hash
  } catch {
    return
  }
}
async function nativeList(
  file: string,
  kind: 'nav' | 'NCX',
  load: (name: string) => Promise<string | null>,
) {
  const xml = await load(file)
  if (!xml) return []
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.querySelector('parsererror')) return []
  if (kind === 'NCX') {
    const walk = (el: Element): Item => ({
      label: children(children(el, 'navLabel')[0], 'text')[0]?.textContent?.trim() || '',
      href: localHref(children(el, 'content')[0]?.getAttribute('src') || null, file),
      children: children(el, 'navPoint').map(walk),
    })
    return children(doc.getElementsByTagNameNS('*', 'navMap')[0], 'navPoint').map(walk)
  }
  const nav = Array.from(doc.getElementsByTagNameNS('*', 'nav')).find((e) =>
    types(e).includes('toc'),
  )
  function walk(el: Element): Item {
    const link = Array.from(el.children).find((n) => n.localName === 'a' || n.localName === 'span')
    return {
      label: link?.textContent?.trim() || link?.getAttribute('title') || '',
      href: localHref(link?.getAttribute('href') || null, file),
      children: children(children(el, 'ol')[0], 'li').map(walk),
    }
  }
  return children(children(nav, 'ol')[0], 'li').map(walk)
}
export function sectionSemantics(doc: Document) {
  const root = doc.body || doc.documentElement
  const top = Array.from(root.children).filter((el) => !['script', 'style'].includes(el.localName))
  return [...types(root), ...(top.length === 1 ? types(top[0]) : [])]
}
const frontTypes =
  /^(cover|titlepage|halftitlepage|copyright-page|dedication|frontmatter|foreword|preface|acknowledgments|acknowledgements|epigraph|toc|praise)$/
const backTypes =
  /^(backmatter|appendix|colophon|bibliography|index|afterword|endnotes|about-the-author|loi|lot)$/
const names: Record<string, string> = {
  cover: '封面',
  titlepage: '扉页',
  'copyright-page': '版权页',
  dedication: '献词',
  toc: '书内目录',
  preface: '前言',
  foreword: '序言',
  appendix: '附录',
  colophon: '出版信息',
}
export async function bookNavigation(
  infos: SpineInfo[],
  resources: { navPath?: string; ncxPath?: string },
  version: string,
  landmarks: { href?: string; type?: string[] }[],
  load: (name: string) => Promise<string | null>,
): Promise<BookNavigation> {
  const index = new Map(infos.map((s, i) => [s.section.key, i]))
  const target = (href?: string) => {
    if (!href) return
    const [file, fragment] = href.split('#'),
      section = index.get(file)
    if (section === undefined) return
    if (!fragment) return { section }
    let id: string
    try {
      id = decodeURIComponent(fragment)
    } catch {
      return
    }
    const at = infos[section].fragments.get(id)
    if (at) return { section, ...at }
  }
  const linked = new Set<number>()
  const convert = (x: Item): TocNode => {
    const dest = target(x.href)
    if (dest) linked.add(dest.section)
    return {
      title: (x.label || '无标题').slice(0, 800),
      ...dest,
      ...(x.children?.length ? { children: x.children.map(convert) } : {}),
    }
  }
  let source: BookNavigation['source'] = 'spine',
    nodes: TocNode[] = []
  const order: ('nav' | 'NCX')[] = version.startsWith('2') ? ['NCX', 'nav'] : ['nav', 'NCX']
  for (const kind of order) {
    const file = kind === 'nav' ? resources.navPath : resources.ncxPath
    if (!file) continue
    const tree = await nativeList(file, kind, load)
    nodes = tree.map(convert)
    if (linked.size) {
      source = kind
      break
    }
  }
  const first = Math.min(...linked),
    last = Math.max(...linked)
  const roles: SectionRole[] = [],
    labels: string[] = []
  for (const [i, { section, semantic }] of infos.entries()) {
    const marker = landmarks
      .filter((l) => l.href?.split('#')[0] === section.key)
      .flatMap((l) => l.type || [])
    const hints = [...semantic, ...marker]
    const heading = section.blocks.find((b) => /^h[1-6]$/.test(b.tag))?.text.trim()
    const leading = (heading || section.blocks.find((b) => b.text.trim())?.text || '').trim()
    const front = hints.find((t) => frontTypes.test(t)),
      back = hints.find((t) => backTypes.test(t))
    let role: SectionRole =
      source === 'spine' || linked.has(i) || hints.includes('bodymatter') ? 'body' : 'other'
    let label = section.title
    if (front && !back && !hints.includes('bodymatter')) {
      role = front === 'copyright-page' && i > last ? 'back' : 'front'
      label = names[front] || label
    } else if (back && !front) {
      role = 'back'
      label = names[back] || label
    } else if (
      !linked.has(i) &&
      i < first &&
      /^(?:more praise for|praise for|dedicated (?:to|with)|special thanks to)\b/i.test(leading)
    ) {
      role = 'front'
      label = /praise/i.test(leading) ? '推荐语' : /^dedicated/i.test(leading) ? '献词' : '致谢'
    } else if (
      i < first &&
      !linked.has(i) &&
      section.blocks.every((b) => !b.text.trim()) &&
      section.blocks.some((b) => b.html?.includes('<img'))
    ) {
      role = 'front'
      label = '卷首插页'
    } else if (i > last && /^(?:don[’']t miss|also by the author)\b/i.test(leading)) {
      role = 'back'
      label = '出版附页'
    } else if (!hints.includes('bodymatter')) {
      const title = (heading || section.title).trim()
      if (
        /^(?:cover|title page|dedication|praise|preface|foreword|封面|扉页|献词|推荐语|序言|前言)$/i.test(
          title,
        )
      )
        role = 'front'
      else if (
        /^(?:appendix(?:\s+[a-z0-9]+)?|bibliography|colophon|附录(?:[一二三四五六七八九十A-Z0-9])?|出版附记)$/i.test(
          title,
        )
      )
        role = 'back'
      else if (/^(?:copyright(?: page)?|版权页|出版信息)$/i.test(title))
        role = i < infos.length / 2 ? 'front' : 'back'
      if (heading && source === 'spine') label = heading
    }
    roles.push(role)
    labels.push(label.slice(0, 800))
  }
  if (source === 'spine') {
    nodes = infos.flatMap<TocNode>(({ section }, i) => {
      const headings = section.blocks.filter((b) => /^h[1-6]$/.test(b.tag) && b.text.trim())
      if (headings.length && roles[i] === 'body')
        return headings.map((b) => ({
          section: i,
          block: b.id,
          title: b.text.trim().slice(0, 800),
        }))
      if (
        !headings.length &&
        roles[i] === 'body' &&
        !section.blocks.some((b) => b.text.trim() === section.title) &&
        (section.title === infos[0]?.section.title || /^第 \d+ 节$/.test(section.title))
      ) {
        roles[i] = 'other'
        labels[i] = '原书分段 ' + (i + 1)
      }
      return [{ section: i, title: labels[i] || section.title }]
    })
    if (!roles.includes('body') && roles.includes('other')) {
      for (let i = 0; i < roles.length; i++) if (roles[i] === 'other') roles[i] = 'body'
    }
  }
  return { source, nodes, roles, labels }
}
