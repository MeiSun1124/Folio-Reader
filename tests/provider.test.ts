import { expect, test } from 'vitest'
import OpenAI from 'openai'
import { OpenAIProvider } from '../desktop/ai-provider'
async function read(events: unknown[]) {
  let body: Record<string, unknown> = {}
  const client = new OpenAI({
    apiKey: 'local-protocol-fixture',
    maxRetries: 0,
    fetch: async (_input, init) => {
      body = JSON.parse(String(init?.body))
      const strings = events.map((event) => 'data: ' + JSON.stringify(event) + '\n\n')
      return new Response(
        new ReadableStream({
          start(ctrl) {
            for (const data of strings) ctrl.enqueue(new TextEncoder().encode(data))
            ctrl.close()
          },
        }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      )
    },
  })
  const received = []
  for await (const event of new OpenAIProvider(client).stream(
    {
      model: 'test',
      instructions: 'Read the quotation.',
      input: [{ role: 'user', content: 'An original sample.' }],
    },
    new AbortController().signal,
  ))
    received.push(event)
  return { body, received }
}
test('official SDK transport decodes streamed deltas and reported usage, with server storage disabled', async () => {
  const { body, received } = await read([
    { type: 'response.output_text.delta', delta: 'One ' },
    { type: 'response.output_text.delta', delta: 'word.' },
    {
      type: 'response.completed',
      response: { model: 'snapshot', usage: { input_tokens: 9, output_tokens: 2 } },
    },
  ])
  expect(body).toMatchObject({ model: 'test', store: false, stream: true })
  expect(received).toEqual([
    { type: 'text', text: 'One ' },
    { type: 'text', text: 'word.' },
    { type: 'finish', model: 'snapshot', input: 9, output: 2, incomplete: false },
  ])
})
test('a transport closed before its completion event reports interruption', async () => {
  await expect(read([{ type: 'response.output_text.delta', delta: 'Partial' }])).rejects.toThrow(
    '中断',
  )
})
