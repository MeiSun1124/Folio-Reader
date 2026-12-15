import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { writeFile, readFile } from 'node:fs/promises'
const dir = 'tests/fixtures/'
const pdf = await PDFDocument.create()
pdf.setTitle('Coastal Observations')
pdf.setAuthor('Folio Studio')
const font = await pdf.embedFont(StandardFonts.TimesRoman)
for (let n = 0; n < 2; n++) {
  const p = pdf.addPage([460, 540])
  for (let i = 0; i < 8; i++) {
    p.drawText('Left column observation ' + (i + 1) + '.', {
      x: 26,
      y: 490 - i * 29,
      font,
      size: 12,
    })
    p.drawText('Right column evidence ' + (i + 1) + '.', {
      x: 245,
      y: 490 - i * 29,
      font,
      size: 12,
    })
  }
}
await writeFile(dir + 'Columns.pdf', await pdf.save())
const scan = await PDFDocument.create()
const p = scan.addPage([320, 460])
p.drawImage(await scan.embedPng(await readFile(dir + 'tides.png')), {
  x: 0,
  y: 0,
  width: 320,
  height: 460,
})
await writeFile(dir + 'Scan.pdf', await scan.save())
await writeFile(
  dir + 'Field.txt',
  'Morning light reached the narrow channel.\n\nThe shore was still quiet.',
)
await writeFile(
  dir + 'Field.md',
  '# Harbour Map\n\nThe **narrow** channel connects two sheltered bays.\n\n## Survey\n\nObserve the shore at low tide.',
)
await writeFile(
  dir + 'Field.fb2',
  '<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info><genre>nature</genre><author><first-name>Folio</first-name><last-name>Studio</last-name></author><book-title>Field Notes</book-title><lang>en</lang></title-info></description><body><section><title><p>Field Notes</p></title><p>A narrow channel crossed the quiet shore.</p></section></body></FictionBook>',
)
