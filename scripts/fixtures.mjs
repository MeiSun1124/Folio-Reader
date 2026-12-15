import { zipSync, strToU8 } from 'fflate'
import { mkdir, writeFile } from 'node:fs/promises'
import { deflateSync } from 'node:zlib'
const dir = 'tests/fixtures'
await mkdir(dir, { recursive: true })
const crc = (buf) => {
  let v = 0xffffffff
  for (const b of buf) {
    v ^= b
    for (let i = 0; i < 8; i++) v = v & 1 ? 0xedb88320 ^ (v >>> 1) : v >>> 1
  }
  return (v ^ 0xffffffff) >>> 0
}
const u32 = (v) => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(v)
  return b
}
const chunk = (tag, data) => {
  const v = Buffer.concat([Buffer.from(tag), data])
  return Buffer.concat([u32(data.length), v, u32(crc(v))])
}
const w = 320,
  h = 460,
  rows = Buffer.alloc((1 + w * 3) * h)
for (let y = 0; y < h; y++)
  for (let x = 0; x < w; x++) {
    const pos = y * (1 + 3 * w) + 1 + x * 3,
      level = y / h
    const tide = y + 8 * Math.sin(x / 44 + y / 42) + 14 * Math.sin(x / 72 - y / 60)
    const wave = tide > 170 && Math.abs((tide % 16) - 8) < 1.1
    const grain = (x * 17 + y * 13 + x * y) % 9
    const rgb = wave ? [121, 162, 145] : [28 + level * 4, 64 + level * 16, 66 + level * 4]
    rgb.forEach((v, i) => (rows[pos + i] = Math.min(255, Math.round(v + grain * 0.45))))
  }
const header = Buffer.concat([u32(w), u32(h), Buffer.from([8, 2, 0, 0, 0])])
const cover = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(rows)),
  chunk('IEND', Buffer.alloc(0)),
])
await writeFile(dir + '/tides.png', cover)
const chapters = [
  [
    'At the Tide Line',
    'The tide had drawn a quiet line across the sand. Mara stopped at the old measuring post and opened her notebook. A narrow band of silver separated the water from the sky.',
    'She had come to observe the shore, but it was the sound of the water that held her attention. Each wave seemed to arrive a little later than she expected.',
    'Beyond the harbour wall, the surface of the sea was almost still. She wrote down the time and listened again.',
  ],
  [
    'The Measuring Post',
    'By noon the narrow line had vanished. The post remained, its painted numbers dark against the wood.',
    'Where the first mark had been, a small pool held the reflection of a passing cloud. Mara returned to the notebook and drew the curve from memory.',
  ],
  [
    'A Change of Weather',
    'The wind changed before the light did. Looking seaward, Mara could see the small waves turn towards the east.',
    'She closed the notebook. Tomorrow the shore would offer a different account of the same hours.',
  ],
]
const xml = (s) => strToU8(s),
  ns = 'http://www.w3.org/1999/xhtml'
const entries = {
  mimetype: [xml('application/epub+zip'), { level: 0 }],
  'META-INF/container.xml': xml(
    '<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0"><rootfiles><rootfile full-path="OEBPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  ),
  'OEBPS/cover.png': new Uint8Array(cover),
}
entries['OEBPS/book.opf'] = xml(
  '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">folio-tide-notes-v1</dc:identifier><dc:title>Notes on the Tide</dc:title><dc:creator>Folio Studio</dc:creator><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>' +
    chapters
      .map(
        (_, i) =>
          '<item id="s' + i + '" href="s' + i + '.xhtml" media-type="application/xhtml+xml"/>',
      )
      .join('') +
    '</manifest><spine>' +
    chapters.map((_, i) => '<itemref idref="s' + i + '"/>').join('') +
    '</spine></package>',
)
entries['OEBPS/nav.xhtml'] = xml(
  '<html xmlns="' +
    ns +
    '" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol>' +
    chapters.map((c, i) => '<li><a href="s' + i + '.xhtml">' + c[0] + '</a></li>').join('') +
    '</ol></nav></body></html>',
)
chapters.forEach(([title, ...paras], i) => {
  entries['OEBPS/s' + i + '.xhtml'] = xml(
    '<html xmlns="' +
      ns +
      '"><head><title>' +
      title +
      '</title></head><body><h1>' +
      title +
      '</h1>' +
      paras.map((t) => '<p>' + t + '</p>').join('') +
      '</body></html>',
  )
})
await writeFile(dir + '/Tide Notes.epub', zipSync(entries, { mtime: new Date(2020, 0, 1) }))
