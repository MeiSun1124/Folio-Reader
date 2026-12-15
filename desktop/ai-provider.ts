import OpenAI from 'openai'

export type ProviderRequest = {
  model: string
  instructions: string
  input: { role: 'user' | 'assistant'; content: string }[]
}
export type ProviderEvent =
  | { type: 'text'; text: string }
  | { type: 'finish'; model: string; input: number; output: number; incomplete: boolean }
export interface AIProvider {
  readonly name: string
  test(model: string): Promise<string>
  stream(request: ProviderRequest, signal: AbortSignal): AsyncIterable<ProviderEvent>
}
export class OpenAIProvider implements AIProvider {
  readonly name = 'openai/responses'
  constructor(
    private client: OpenAI,
    private settings?: AIProfile,
  ) {}
  async test(model: string) {
    return (await this.client.models.retrieve(model)).id
  }
  async *stream(request: ProviderRequest, signal: AbortSignal): AsyncGenerator<ProviderEvent> {
    const options = {
      ...request,
      store: false as const,
      max_output_tokens: this.settings?.maxOutput || 2500,
      ...(['low', 'medium', 'high'].includes(this.settings?.thinking || '')
        ? { reasoning: { effort: this.settings!.thinking as 'low' | 'medium' | 'high' } }
        : {}),
    }
    if (this.settings?.stream === false) {
      const result = await this.client.responses.create({ ...options, stream: false }, { signal })
      if (!result.output_text) throw Error('服务未返回回答正文')
      yield { type: 'text', text: result.output_text }
      yield {
        type: 'finish',
        model: result.model,
        input: result.usage?.input_tokens || 0,
        output: result.usage?.output_tokens || 0,
        incomplete: result.status !== 'completed',
      }
      return
    }
    const stream = await this.client.responses.create({ ...options, stream: true }, { signal })
    let complete = false
    for await (const event of stream) {
      if (event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta') {
        yield { type: 'text', text: event.delta }
      } else if (event.type === 'response.completed' || event.type === 'response.incomplete') {
        complete = true
        yield {
          type: 'finish',
          model: event.response.model,
          input: event.response.usage?.input_tokens || 0,
          output: event.response.usage?.output_tokens || 0,
          incomplete: event.type === 'response.incomplete',
        }
      } else if (event.type === 'response.failed' || event.type === 'error')
        throw Error('服务端未完成请求')
    }
    if (!complete && !signal.aborted) throw Error('服务连接在回答完成前中断')
  }
}

import type { AIKind, AIProfile } from '../src/services/language'
export class ChatCompletionsProvider implements AIProvider {
  readonly name: string
  constructor(
    private client: OpenAI,
    private kind: AIKind,
    private p: AIProfile,
  ) {
    this.name = kind + '/chat'
  }
  async test(model: string) {
    const models = await this.client.models.list()
    if (model && !models.data.some((m) => m.id === model))
      throw Error('模型列表中没有此 ID，可手动填写后试用')
    return model || models.data[0]?.id || '端点已连接'
  }
  async *stream(r: ProviderRequest, signal: AbortSignal): AsyncGenerator<ProviderEvent> {
    const p = this.p
    const body: Record<string, unknown> = {
      model: r.model,
      messages: [{ role: 'system', content: r.instructions }, ...r.input],
      stream: p.stream,
    }
    if (this.kind === 'openai') {
      body.max_completion_tokens = p.maxOutput
      if (['low', 'medium', 'high'].includes(p.thinking)) body.reasoning_effort = p.thinking
      body.store = false
    } else {
      body.max_tokens = p.maxOutput
      if (
        ['ollama', 'custom'].includes(this.kind) &&
        ['low', 'medium', 'high'].includes(p.thinking)
      )
        body.reasoning_effort = p.thinking
      if (
        ['moonshotCN', 'moonshotGlobal', 'deepseek'].includes(this.kind) &&
        ['enabled', 'disabled'].includes(p.thinking)
      )
        body.thinking = { type: p.thinking }
    }
    if (p.stream && ['openai', 'deepseek', 'moonshotCN', 'moonshotGlobal'].includes(this.kind))
      body.stream_options = { include_usage: true }
    if (!p.stream) {
      const resp = await this.client.chat.completions.create(
        { ...body, stream: false } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
        { signal },
      )
      const choice = resp.choices[0]
      if (!choice?.message.content) throw Error('模型未返回回答正文')
      yield { type: 'text', text: choice.message.content }
      yield {
        type: 'finish',
        model: resp.model,
        input: resp.usage?.prompt_tokens || 0,
        output: resp.usage?.completion_tokens || 0,
        incomplete: choice.finish_reason !== 'stop',
      }
      return
    }
    const stream = await this.client.chat.completions.create(
      { ...body, stream: true } as OpenAI.Chat.ChatCompletionCreateParamsStreaming,
      { signal },
    )
    let finish = '',
      model = r.model,
      input = 0,
      output = 0,
      received = false
    for await (const chunk of stream) {
      const c = chunk.choices[0]
      if (c?.delta.content) {
        received = true
        yield { type: 'text', text: c.delta.content }
      }
      if (c?.finish_reason) finish = c.finish_reason
      model = chunk.model || model
      if (chunk.usage) {
        input = chunk.usage.prompt_tokens
        output = chunk.usage.completion_tokens
      }
    }
    if (!finish || !received) throw Error('模型连接中断或未返回正文')
    yield { type: 'finish', model, input, output, incomplete: finish !== 'stop' }
  }
}
