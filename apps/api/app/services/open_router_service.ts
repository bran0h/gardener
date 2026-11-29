import env from '#start/env'

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions'
const DEFAULT_MODEL = 'openrouter/auto'

type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }

export type ChatMessage =
  { role: 'system' | 'assistant'; content: string } | { role: 'user'; content: string | Part[] }

export class OpenRouterError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message)
  }
}

/** Streams a chat completion from OpenRouter, yielding the text as it arrives. */
export class OpenRouterService {
  static get enabled() {
    return !!env.get('OPENROUTER_API_KEY')?.release()
  }

  /**
   * Resolves once OpenRouter has accepted the request (so errors can still be
   * answered with a status), then hands back the stream of text pieces.
   */
  async stream(messages: ChatMessage[], signal: AbortSignal): Promise<AsyncGenerator<string>> {
    const key = env.get('OPENROUTER_API_KEY')?.release()
    if (!key) throw new OpenRouterError('OPENROUTER_API_KEY is not set')

    const res = await fetch(ENDPOINT, {
      method: 'POST',
      signal,
      headers: { 'authorization': `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: env.get('OPENROUTER_MODEL') || DEFAULT_MODEL,
        messages,
        stream: true,
        max_tokens: 1500,
      }),
    })
    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => '')
      throw new OpenRouterError(`OpenRouter ${res.status}: ${detail.slice(0, 500)}`, res.status)
    }
    return pieces(res.body)
  }
}

/** Server-sent events → content deltas. Comment lines (": OPENROUTER PROCESSING") are skipped. */
async function* pieces(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder()
  let buffer = ''
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true })
    let nl: number
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim()
      buffer = buffer.slice(nl + 1)
      if (!line.startsWith('data:')) continue
      const data = line.slice(5).trim()
      if (data === '[DONE]') return
      let event: {
        error?: { message?: string }
        choices?: { delta?: { content?: string | null } }[]
      }
      try {
        event = JSON.parse(data)
      } catch {
        continue
      }
      if (event.error) throw new OpenRouterError(event.error.message ?? 'OpenRouter stream error')
      const text = event.choices?.[0]?.delta?.content
      if (text) yield text
    }
  }
}
