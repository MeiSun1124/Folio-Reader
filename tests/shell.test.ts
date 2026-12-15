import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
test('renderer has a local module entry point', () => {
  expect(readFileSync('index.html', 'utf8')).toContain('/src/main.tsx')
})
