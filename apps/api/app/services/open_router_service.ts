import env from '#start/env'

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions'
const DEFAULT_MODEL = 'openrouter/auto'

type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }

export type ToolCall = { id: string; name: string; arguments: string }

export type ChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | Part[] }
  | {
      role: 'assistant'
      content: string
      tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
    }
  | { role: 'tool'; tool_call_id: string; content: string }

export type Tool = {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

/** What a completion streams: text as it arrives, then any tool calls once complete. */
export type StreamEvent = { type: 'text'; text: string } | { type: 'tools'; calls: ToolCall[] }

export class OpenRouterError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message)
  }
}

export class OpenRouterService {
  static get enabled() {
    return !!env.get('OPENROUTER_API_KEY')?.release()
  }

  /**
   * Resolves once OpenRouter has accepted the request (so errors can still be
   * answered with a status), then hands back the stream of events.
   */
  async stream(
    messages: ChatMessage[],
    tools: Tool[],
    signal: AbortSignal
  ): Promise<AsyncGenerator<StreamEvent>> {
    const key = env.get('OPENROUTER_API_KEY')?.release()
    if (!key) throw new OpenRouterError('OPENROUTER_API_KEY is not set')

    const res = await fetch(ENDPOINT, {
      method: 'POST',
      signal,
      headers: { 'authorization': `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: env.get('OPENROUTER_MODEL') || DEFAULT_MODEL,
        messages,
        ...(tools.length ? { tools } : {}),
        stream: true,
        max_tokens: 1500,
      }),
    })
    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => '')
      throw new OpenRouterError(`OpenRouter ${res.status}: ${detail.slice(0, 500)}`, res.status)
    }
    return events(res.body)
  }
}

type Delta = {
  content?: string | null
  tool_calls?: {
    index?: number
    id?: string
    function?: { name?: string; arguments?: string }
  }[]
}

/**
 * Server-sent events → text pieces and, at the end, the assembled tool calls
 * (their arguments arrive in fragments). Comment lines are skipped.
 */
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<StreamEvent> {
  const decoder = new TextDecoder()
  const calls = new Map<number, ToolCall>()
  let buffer = ''

  const finish = function* (): Generator<StreamEvent> {
    const list = [...calls.values()].filter((c) => c.name)
    if (list.length) yield { type: 'tools', calls: list }
  }

  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true })
    let nl: number
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') {
        yield* finish()
        return
      }
      let event: { error?: { message?: string }; choices?: { delta?: Delta }[] }
      try {
        event = JSON.parse(data)
      } catch {
        continue
      }
      if (event.error) throw new OpenRouterError(event.error.message ?? 'OpenRouter stream error')
      const delta = event.choices?.[0]?.delta
      if (delta?.content) yield { type: 'text', text: delta.content }
      for (const t of delta?.tool_calls ?? []) {
        const i = t.index ?? 0
        const call = calls.get(i) ?? { id: '', name: '', arguments: '' }
        if (t.id) call.id = t.id
        if (t.function?.name) call.name += t.function.name
        if (t.function?.arguments) call.arguments += t.function.arguments
        calls.set(i, call)
      }
    }
  }
  yield* finish()
}
