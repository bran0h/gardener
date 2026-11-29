import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { Readable } from 'node:stream'
import { PlantContextService } from '#services/plant_context_service'
import { OpenRouterService, type ChatMessage } from '#services/open_router_service'
import { MAX_CHAT_IMAGES, plantChatValidator } from '#validators/chat'

const LANGUAGES = { en: 'English', sk: 'Slovak' } as const

function systemPrompt(name: string, facts: string, language: string, hasPhoto: boolean) {
  return [
    `You are a friendly, practical houseplant expert inside Gardener, an app that keeps a care diary for each plant.`,
    `The person is asking about one of their plants, "${name}". Everything the app knows about it is below.`,
    hasPhoto ? `The plant's cover photo from the app is attached to the first message.` : '',
    'The person may attach their own photos to a message (often taken just now). Look at them closely: leaves, soil, stems, pests, pot.',
    '',
    'Guidelines:',
    "- Ground your answers in this plant's data (schedule, diary, spot, light, notes). Point out patterns you notice, e.g. watering much more or less often than the schedule.",
    '- If the species is missing or unclear, say what you would assume, or ask.',
    '- Be concise: a few short paragraphs or a short "-" list. No headings or tables.',
    '- If something sounds serious (pests spreading, rot), say so plainly and give concrete next steps.',
    '- You cannot change anything in the app; suggest what they could log or adjust themselves.',
    `- Answer in ${language}, unless they write in another language.`,
    '',
    '--- Plant data ---',
    facts,
  ]
    .filter((l) => l !== '')
    .join('\n')
}

export default class ChatsController {
  /** Streams an answer (plain text) about one plant, with its data as context. */
  @inject()
  async plant(
    { request, response, params, caller, logger }: HttpContext,
    plants: PlantContextService,
    openRouter: OpenRouterService
  ) {
    if (!OpenRouterService.enabled) {
      return response.serviceUnavailable({ error: 'errors.chatOff' })
    }
    const { messages, locale, today } = await request.validateUsing(plantChatValidator)
    const last = messages.at(-1)!
    if (last.role !== 'user' || (!last.content && !last.image)) {
      return response.unprocessableEntity({ error: 'errors.invalid' })
    }
    if (messages.filter((m) => m.image).length > MAX_CHAT_IMAGES) {
      return response.unprocessableEntity({ error: 'errors.invalid' })
    }

    const day = today ?? new Date().toISOString().slice(0, 10)
    const ctx = await plants.load(caller, String(params.id), day)
    if (!ctx) return response.notFound({ error: 'errors.notFound' })

    const thread: ChatMessage[] = [
      {
        role: 'system',
        content: systemPrompt(ctx.name, ctx.facts, LANGUAGES[locale ?? 'en'], !!ctx.photo),
      },
      ...messages.map((m, i): ChatMessage => {
        const text = m.content ?? ''
        if (m.role === 'assistant') return { role: 'assistant', content: text }
        const images = [i === 0 ? ctx.photo : null, m.image].filter((u): u is string => !!u)
        if (!images.length) return { role: 'user', content: text }
        return {
          role: 'user',
          content: [
            ...images.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
            { type: 'text' as const, text: text || '(photo)' },
          ],
        }
      }),
    ]

    // Stop paying for tokens nobody reads when the person closes the chat.
    const abort = new AbortController()
    response.response.on('close', () => abort.abort())

    let text: AsyncGenerator<string>
    try {
      text = await openRouter.stream(thread, abort.signal)
    } catch (error) {
      logger.error({ err: error }, 'plant chat: OpenRouter refused')
      return response.badGateway({ error: 'errors.chatFailed' })
    }

    response.header('content-type', 'text/plain; charset=utf-8')
    response.header('cache-control', 'no-cache, no-transform')
    response.header('x-accel-buffering', 'no')
    response.stream(
      Readable.from(
        (async function* () {
          try {
            yield* text
          } catch (error) {
            if (abort.signal.aborted) return
            logger.error({ err: error }, 'plant chat: stream broke')
            // Headers are gone already; the app shows this marker as an error.
            yield '\n\u0000errors.chatFailed'
          }
        })()
      )
    )
  }
}
