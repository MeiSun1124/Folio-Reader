// Original text and miniature EPUB publications, generated only in the disposable test profile.
import { zipSync, strToU8 } from 'fflate'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
export async function navigationFixture(dir, variant) {
  const files = {},
    put = (name, text) => {
      files[name] = strToU8(text)
    }
  const xhtml = (body, title) =>
    '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>' +
    title +
    '</title></head><body>' +
    body +
    '</body></html>'
  const title = 'Folio navigation ' + variant,
    nav = variant !== 'spine',
    ncx = variant !== 'spine',
    v2 = variant === '2'
  put('mimetype', 'application/epub+zip')
  put(
    'META-INF/container.xml',
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="Book/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  )
  put(
    'Book/content.opf',
    '<package xmlns="http://www.idpf.org/2007/opf" version="' +
      (v2 ? '2.0' : '3.0') +
      '" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">' +
      title +
      '</dc:identifier><dc:title>' +
      title +
      '</dc:title><dc:creator>Folio Studio</dc:creator><dc:language>en</dc:language></metadata><manifest>' +
      (nav
        ? '<item id="nav" properties="nav" href="nav.xhtml" media-type="application/xhtml+xml"/>'
        : '') +
      (ncx ? '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>' : '') +
      ['title', 'walk', 'return', 'end']
        .map(
          (id) =>
            '<item id="' + id + '" href="' + id + '.xhtml" media-type="application/xhtml+xml"/>',
        )
        .join('') +
      '</manifest><spine' +
      (ncx ? ' toc="ncx"' : '') +
      '>' +
      ['title', 'walk', 'return', 'end'].map((id) => '<itemref idref="' + id + '"/>').join('') +
      '</spine><guide><reference type="cover" title="Cover" href="title.xhtml"/></guide></package>',
  )
  put(
    'Book/title.xhtml',
    xhtml('<section epub:type="titlepage"><p>The field notebook</p></section>', 'Cover'),
  )
  put(
    'Book/end.xhtml',
    xhtml(
      '<section epub:type="appendix"><h1>Notes</h1><p>Index of the field recordings.</p></section>',
      'Notes',
    ),
  )
  const long = Array.from(
    { length: 28 },
    (_, i) =>
      '<p>At post ' + (i + 1) + ' we counted the stones beneath a slowly turning wheel.</p>',
  ).join('')
  put(
    'Book/walk.xhtml',
    xhtml(
      '<h1 id="first">Field day</h1><p>Please barge into the room only in this exercise.</p><p>They say barge into twice.</p>' +
        long +
        '<p>Footnote <span id="marker">begins inside this paragraph.</span></p>' +
        long,
      'Field day',
    ),
  )
  put(
    'Book/return.xhtml',
    xhtml(
      '<h1 id="return">Field day</h1><p>The return path is a separate chapter.</p>' + long,
      'Field day',
    ),
  )
  if (nav)
    put(
      'Book/nav.xhtml',
      xhtml(
        '<nav epub:type="toc"><ol>' +
          (variant === 'invalid'
            ? '<li><a href="missing">Broken destination</a></li>'
            : '<li><a href="walk.xhtml#first">Field day</a><ol><li><a href="walk.xhtml#marker">Margin notes</a></li></ol></li><li><a href="return.xhtml#return">Field day</a></li>') +
          '</ol></nav>',
        'Navigation',
      ),
    )
  if (ncx)
    put(
      'Book/toc.ncx',
      '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint id="a"><navLabel><text>NCX chapter</text></navLabel><content src="walk.xhtml#first"/></navPoint><navPoint id="b"><navLabel><text>NCX chapter</text></navLabel><content src="return.xhtml#return"/></navPoint></navMap></ncx>',
    )
  const file = path.join(dir, title + '.epub')
  await writeFile(file, zipSync(files))
  return file
}
