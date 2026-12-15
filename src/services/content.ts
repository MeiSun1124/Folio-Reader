import DOMPurify from 'dompurify'
import type { FragmentMap } from './epubNavigation'
import type { Block } from '../model'
import { fromRange, joinIndir } from 'foliate-js/epubcfi.js'
const tags = [
  'a',
  'b',
  'i',
  'em',
  'strong',
  'sub',
  'sup',
  'br',
  'ruby',
  'rt',
  'code',
  'u',
  's',
  'small',
  'span',
  'img',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'caption',
  'math',
  'mrow',
  'mi',
  'mo',
  'mn',
  'msub',
  'msup',
  'mfrac',
  'msqrt',
  'mtext',
]
export function safeMarkup(html: string) {
  const frag = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: tags,
    ALLOWED_ATTR: ['href', 'src', 'alt', 'colspan', 'rowspan'],
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  })
  for (const link of frag.querySelectorAll('a')) {
    const href = link.getAttribute('href') || ''
    if (!href || /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(href)) link.removeAttribute('href')
  }
  for (const img of frag.querySelectorAll('img'))
    if (
      !/^data:image\/(png|jpeg|gif|webp);base64,[a-z\d+/=]+$/i.test(img.getAttribute('src') || '')
    )
      img.remove()
  const div = document.createElement('div')
  div.append(frag)
  return div.innerHTML
}
export function blocksFrom(doc: Document, cfi?: string, fragments?: FragmentMap): Block[] {
  const root = doc.body || doc.documentElement,
    blocks: Block[] = []
  const add = (el: Element, tag: string) => {
    const html = safeMarkup(
      el.localName === 'table' || el.localName === 'img' ? el.outerHTML : el.innerHTML,
    )
    const wrapper = document.createElement('div')
    wrapper.innerHTML = html
    const text = wrapper.textContent || ''
    if (!text.trim() && !wrapper.querySelector('img,math')) return
    const originIds = [el.id, ...Array.from(el.querySelectorAll('[id]'), (n) => n.id)].filter(
      Boolean,
    )
    const item: Block = {
      id: 'b' + blocks.length,
      tag,
      text,
      html,
      ...(originIds.length ? { originIds } : {}),
    }
    if (fragments) {
      for (const marker of [el, ...el.querySelectorAll('[id],[name]')]) {
        let offset = 0
        if (marker !== el) {
          const before = doc.createRange()
          before.selectNodeContents(el)
          before.setEndBefore(marker)
          offset = before.toString().length
        }
        for (const id of [marker.id, marker.getAttribute('name')])
          if (id && offset <= text.length && !fragments.has(id))
            fragments.set(id, { block: item.id, offset })
      }
    }
    if (cfi && doc.documentElement.contains(el)) {
      try {
        const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT),
          runs: [number, number, string][] = [],
          raw: string[] = []
        let pos = 0,
          n
        while ((n = walker.nextNode())) {
          if (!n.textContent || n.parentElement?.closest('script,style,iframe,object,noscript'))
            continue
          const range = doc.createRange()
          range.setStart(n, 0)
          range.collapse(true)
          const path = joinIndir(cfi, fromRange(range))
          raw.push(n.textContent)
          runs.push([pos, n.textContent.length, path])
          pos += n.textContent.length
        }
        if (raw.join('') === text && runs.length) item.cfiRuns = runs
        const r = doc.createRange()
        r.selectNodeContents(el)
        r.collapse(true)
        item.cfi = joinIndir(cfi, fromRange(r))
      } catch {
        /* Text offsets remain available. */
      }
    }
    blocks.push(item)
  }
  const walk = (el: Element) => {
    if (fragments)
      for (const id of [el.id, el.getAttribute('name')])
        if (id && !fragments.has(id)) fragments.set(id, { block: 'b' + blocks.length, offset: 0 })
    const tag = el.localName.toLowerCase()
    if (
      /^(p|h[1-6]|pre|table|figcaption|img)$/.test(tag) ||
      !el.querySelector(
        'div,p,section,h1,h2,h3,h4,h5,h6,blockquote,ul,ol,li,table,pre,figure,article',
      )
    ) {
      add(el, tag)
      return
    }
    let group: Node[] = []
    const flush = () => {
      if (group.length) {
        const span = doc.createElement('span')
        group.forEach((n) => span.appendChild(n.cloneNode(true)))
        add(span, 'p')
        group = []
      }
    }
    for (const n of el.childNodes) {
      if (
        n.nodeType === 1 &&
        /^(div|p|section|h[1-6]|blockquote|ul|ol|li|table|pre|figure|article|img|figcaption|main|body)$/i.test(
          (n as Element).localName,
        )
      ) {
        flush()
        walk(n as Element)
      } else group.push(n)
    }
    flush()
  }
  walk(root)
  if (fragments && blocks.length) {
    const last = blocks.at(-1)!
    for (const [id, at] of fragments)
      if (at.block === 'b' + blocks.length)
        fragments.set(id, { block: last.id, offset: last.text.length })
  }
  return blocks
}
export async function dataImage(blob: Blob | null): Promise<string> {
  if (!blob || blob.size > 12 * 1024 ** 2) return ''
  const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer())
  const type =
    bytes[0] === 137 && bytes[1] === 80
      ? 'png'
      : bytes[0] === 255 && bytes[1] === 216
        ? 'jpeg'
        : String.fromCharCode(...bytes.slice(0, 3)) === 'GIF'
          ? 'gif'
          : String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP'
            ? 'webp'
            : ''
  if (!type) return ''
  return new Promise((resolve) => {
    const fr = new FileReader()
    fr.onload = () => resolve(String(fr.result))
    fr.onerror = () => resolve('')
    fr.readAsDataURL(new Blob([blob], { type: 'image/' + type }))
  })
}
