import { BlobReader, BlobWriter, TextWriter, ZipReader } from '@zip.js/zip.js'
import { dataImage } from './content'
function descendants(e: Document | Element | null, name: string) {
  return e ? Array.from(e.getElementsByTagNameNS('*', name)) : []
}
const first = (e: Document | Element | null, name: string) => descendants(e, name)[0] || null
const child = (e: Element | null, name: string) =>
  Array.from(e?.children || []).find((n) => n.localName === name) || null
const attr = (e: Element | null, s: string, f = 0) => Number(e?.getAttribute(s) || f)
const emu = (v: number) => v / 9525
const id = (el: Element) =>
  el.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ||
  el.getAttribute('r:id') ||
  ''
export async function prepareSlides(file: File) {
  const zip = new ZipReader(new BlobReader(file))
  try {
    const map = new Map(
      (await zip.getEntries()).filter((e) => !e.directory).map((e) => [e.filename, e]),
    )
    const xml = async (key: string) => {
      const item = map.get(key)
      if (!item) return null
      const doc = new DOMParser().parseFromString(
        await item.getData(new TextWriter()),
        'application/xml',
      )
      if (doc.querySelector('parsererror')) throw Error('幻灯片 XML 损坏')
      return doc
    }
    const rels = async (key: string) => {
      const slash = key.lastIndexOf('/'),
        dir = key.slice(0, slash + 1),
        doc = await xml(dir + '_rels/' + key.slice(slash + 1) + '.rels')
      return new Map(
        descendants(doc, 'Relationship')
          .filter((e) => e.getAttribute('TargetMode') !== 'External')
          .map((e) => {
            const t = e.getAttribute('Target') || ''
            const url = new URL(t, 'https://archive.invalid/' + key)
            return [
              e.getAttribute('Id') || '',
              url.origin === 'https://archive.invalid'
                ? decodeURIComponent(url.pathname.slice(1))
                : '',
            ]
          }),
      )
    }
    const ppt = await xml('ppt/presentation.xml'),
      size = first(ppt, 'sldSz'),
      w = emu(attr(size, 'cx')),
      h = emu(attr(size, 'cy'))
    if (w < 40 || h < 40 || w > 3456 || h > 3456) throw Error('幻灯片尺寸无效')
    const mainRels = await rels('ppt/presentation.xml'),
      slides = descendants(ppt, 'sldId')
    if (!slides.length || slides.length > 1500) throw Error('幻灯片数无效或超过限制')
    const style = document.createElement('style')
    style.textContent =
      '@page{size:' +
      w +
      'px ' +
      h +
      'px;margin:0}*{box-sizing:border-box}html,body{margin:0;padding:0}article{position:relative;overflow:hidden;break-after:page;background:white;color:#202020;font-family:Arial,"PingFang SC",sans-serif}article:last-child{break-after:auto}p{margin:0}table{border-collapse:collapse;width:100%}td{border:1px solid #999;padding:3px}'
    document.head.append(style)
    let omitted = 0
    for (const [index, node] of slides.entries()) {
      const key = mainRels.get(id(node)) || '',
        doc = await xml(key)
      if (!doc) throw Error('幻灯片缺页')
      const links = await rels(key),
        layoutKey = [...links.values()].find((s) => s.includes('slideLayouts/')),
        layout = layoutKey ? await xml(layoutKey) : null
      const article = document.createElement('article')
      article.style.width = w + 'px'
      article.style.height = h + 'px'
      document.body.append(article)
      const color = (el: Element | null) => {
        const hex = first(el, 'srgbClr')?.getAttribute('val') || ''
        return /^[\da-f]{6}$/i.test(hex) ? '#' + hex : ''
      }
      const bg = color(first(first(doc, 'bg'), 'solidFill'))
      if (bg) article.style.backgroundColor = bg
      let fallback = 18
      for (const shape of Array.from(first(doc, 'spTree')?.children || [])) {
        if (!['sp', 'pic', 'graphicFrame', 'grpSp', 'cxnSp'].includes(shape.localName)) continue
        const ph = first(shape, 'ph'),
          type = ph?.getAttribute('type'),
          idx = ph?.getAttribute('idx')
        const template =
          descendants(layout, 'sp').find((s) => {
            const p = first(s, 'ph')
            return (
              p &&
              ((idx && p.getAttribute('idx') === idx) || (!idx && type === p.getAttribute('type')))
            )
          }) || null
        const xf = first(shape, 'xfrm') || first(template, 'xfrm'),
          off = first(xf, 'off'),
          extent = first(xf, 'ext')
        const box = document.createElement('div')
        box.style.position = 'absolute'
        box.style.left = (off ? emu(attr(off, 'x')) : 28) + 'px'
        box.style.top = (off ? emu(attr(off, 'y')) : fallback) + 'px'
        box.style.width = (extent ? emu(attr(extent, 'cx')) : w - 56) + 'px'
        box.style.height = (extent ? emu(attr(extent, 'cy')) : h - fallback) + 'px'
        box.style.overflow = 'hidden'
        article.append(box)
        if (xf?.getAttribute('rot'))
          box.style.transform = 'rotate(' + attr(xf, 'rot') / 60000 + 'deg)'
        const fill = color(child(child(shape, 'spPr'), 'solidFill'))
        if (fill) box.style.backgroundColor = fill
        if (shape.localName === 'pic') {
          const embed = first(shape, 'blip')?.getAttribute('r:embed') || '',
            entry = map.get(links.get(embed) || '')
          if (entry) {
            const src = await dataImage(await entry.getData(new BlobWriter()))
            if (src) {
              const img = document.createElement('img')
              img.src = src
              img.style.cssText = 'width:100%;height:100%;object-fit:fill'
              box.append(img)
              continue
            }
          }
          omitted++
          continue
        }
        if (shape.localName === 'grpSp' || first(shape, 'chart') || first(shape, 'relIds'))
          omitted++
        const table = first(shape, 'tbl')
        if (table) {
          const t = document.createElement('table')
          for (const tr of descendants(table, 'tr')) {
            const row = t.insertRow()
            for (const cell of descendants(tr, 'tc'))
              row.insertCell().textContent = descendants(cell, 't')
                .map((e) => e.textContent)
                .join(' ')
          }
          box.append(t)
          continue
        }
        const title = type === 'title' || type === 'ctrTitle'
        box.style.fontSize = (title ? 34 : 21) + 'px'
        for (const para of descendants(shape, 'p')) {
          const p = document.createElement('p'),
            align = first(para, 'pPr')?.getAttribute('algn')
          if (align === 'ctr') p.style.textAlign = 'center'
          if (align === 'r') p.style.textAlign = 'right'
          for (const run of Array.from(para.children)) {
            if (run.localName === 'br') {
              p.append(document.createElement('br'))
              continue
            }
            const txt = first(run, 't')
            if (!txt) continue
            const span = document.createElement('span'),
              prop = first(run, 'rPr')
            span.textContent = txt.textContent
            if (prop) {
              if (prop.getAttribute('sz')) span.style.fontSize = attr(prop, 'sz') / 100 + 'pt'
              if (prop.getAttribute('b') === '1') span.style.fontWeight = 'bold'
              if (prop.getAttribute('i') === '1') span.style.fontStyle = 'italic'
              const c = color(first(prop, 'solidFill'))
              if (c) span.style.color = c
            }
            p.append(span)
          }
          box.append(p)
        }
        if (!xf) fallback += Math.max(45, box.scrollHeight)
      }
      window.ingest.progress(((index + 1) / slides.length) * 0.85)
    }
    await Promise.all(Array.from(document.images).map((img) => img.decode().catch(() => {})))
    await document.fonts.ready
    const core = await xml('docProps/core.xml')
    return {
      width: w / 96,
      height: h / 96,
      title: first(core, 'title')?.textContent || file.name.replace(/\.[^.]+$/, ''),
      author: first(core, 'creator')?.textContent || '',
      warning:
        '静态幻灯片预览。主题、动画和复杂图形可能与 PowerPoint 有差异。' +
        (omitted ? ' 有 ' + omitted + ' 个复杂对象可能显示不全。' : ''),
    }
  } finally {
    await zip.close()
  }
}
