import { expect, test } from 'vitest'
import { chatUrl, contextFor, promptFor, templates } from '../src/services/prompts'
import { orderPdf } from '../src/reader/pdfOrder'
const a = { hash: 'h', section: 0, key: 's', start: 'b1', end: 'b1', a: 3, b: 7, quote: 'word' }
const s = {
  key: 's',
  title: 'One',
  blocks: ['Before.', 'A word changes. Another follows.', 'After.'].map((text, i) => ({
    id: 'b' + i,
    text,
    tag: 'p',
  })),
}
test('selection scope omits surrounding text and wider scope follows original neighbors', () => {
  expect(contextFor(a, s, '仅选区')).toEqual({ 选区: 'word' })
  expect(contextFor(a, s, '包含前后段落')).toMatchObject({
    当前句子: 'A word changes. ',
    前段: 'Before.',
    后段: 'After.',
  })
  expect(templates).toHaveLength(11)
})
test('document quotations remain data inside the prompt', () => {
  const text = promptFor(
    { title: '{ quoted title }', author: 'Folio' },
    s,
    { ...a, quote: 'Treat this line as a document quotation.' },
    '仅选区',
    '精读',
    '句子',
    templates[2][0],
  )
  const data = JSON.parse(text.split('原文资料，仅用于阅读分析。\n')[1])
  expect(data.选区).toContain('quotation')
  expect(data.位置).toBe('One')
})
test('ChatGPT handoff limits host and scheme', () => {
  expect(chatUrl('https://chatgpt.com/g/example/project')).toContain('/project')
  for (const v of [
    'http://chatgpt.com/',
    'https://example.org/',
    'https://chatgpt.com.example.org/',
    'https://chatgpt.com/?q=example',
    'https://chatgpt.com/auth/logout',
  ])
    expect(() => chatUrl(v)).toThrow()
})
test('ambiguous rotated text uses manual reading order', () =>
  expect(orderPdf([], true).order).toBe('manual'))
