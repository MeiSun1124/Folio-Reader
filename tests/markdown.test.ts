import { expect, test } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from '../src/study/Markdown'
test('reader notes and assistant responses render formatting and math locally', () => {
  const html = renderToStaticMarkup(
    createElement(Markdown, { text: '**Slope** is $x^2$. <i>raw fixture</i>' }),
  )
  expect(html).toContain('<strong>Slope</strong>')
  expect(html).toContain('class="katex"')
  expect(html).not.toContain('<i>raw fixture</i>')
})
