import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { Readable } from 'node:stream'
import { PlantContextService, type ChatContext } from '#services/plant_context_service'
import {
  OpenRouterService,
  type ChatMessage,
  type StreamEvent,
  type ToolCall,
} from '#services/open_router_service'
import { CHAT_TOOLS, describeActions, toActions, type ChatAction } from '#services/chat_actions'
import { SupabaseAs, eq } from '#services/supabase_as'
import { chatMessageValidator } from '#validators/chat'
import { AiUsageService, addUsage, noUsage } from '#services/ai_usage_service'

const LANGUAGES = { en: 'English', sk: 'Slovak' } as const

/** Messages of the chat sent along with each question. */
const HISTORY = 30
/** Photos among them that go along again (the rest become a placeholder). */
const PHOTOS = 3

type ChatRow = { id: string; home_id: string; plant_id: string | null; title: string | null }
type MessageRow = {
  id: string
  chat_id: string
  user_id: string | null
  role: 'user' | 'assistant'
  content: string
  image_path: string | null
  actions: ChatAction[]
  saved_to_diary_at: string | null
  created_at: string
}

function systemPrompt(ctx: ChatContext, language: string) {
  const about =
    ctx.scope === 'plant'
      ? `The person is asking about one of their plants, "${ctx.subject}". Everything the app knows about it is below.`
      : `The person is asking about their whole home, "${ctx.subject}": all its plants are below, with schedules and recent diary entries.`
  return [
    'You are a friendly, practical houseplant expert inside Gardener, an app that keeps a care diary for each plant. Several people may share a home and this chat.',
    about,
    ctx.photo ? "The plant's cover photo from the app is attached to the first message." : '',
    'The person may attach their own photos (often taken just now). Look at them closely: leaves, soil, stems, pests, pot.',
    '',
    'Guidelines:',
    '- Ground your answers in the data (schedules, diary, spots, light, notes). Point out patterns, e.g. watering much more or less often than the schedule.',
    '- Plants can have a separate winter interval (November–February), when most rest and need water less often. If a plant would clearly benefit from one and has none, you may propose water_every_days_winter.',
    '- If a species is missing or unclear, say what you would assume, or ask.',
    '- Be concise: a few short paragraphs or a short "-" list. No headings or tables.',
    '- If something sounds serious (pests spreading, rot), say so plainly and give concrete next steps.',
    '- When a concrete change in the app would help (a different watering interval, a better spot or light, the right species, a note worth keeping), or the person says they did some care, propose it with the tools. The person sees a button and decides. Always also explain it in your text. Do not propose what is already set.',
    `- Answer in ${language}, unless they write in another language.`,
    '',
    '--- Data ---',
    ctx.facts,
  ]
    .filter((l) => l !== '')
    .join('\n')
}

const line = (event: Record<string, unknown>) => `${JSON.stringify(event)}\n`

export default class ChatsController {
  /**
   * Adds a question to a chat and streams the answer as NDJSON lines:
   * {type:"user", message} first, then {type:"text", text} pieces,
   * {type:"actions", actions} for proposals, and {type:"done", message}
   * (or {type:"error", error}) at the end. Both messages are saved, as the caller.
   */
  @inject()
  async message(
    { request, response, params, caller, logger }: HttpContext,
    contexts: PlantContextService,
    openRouter: OpenRouterService,
    usage: AiUsageService
  ) {
    if (!OpenRouterService.enabled) {
      return response.serviceUnavailable({ error: 'errors.chatOff' })
    }
    const input = await request.validateUsing(chatMessageValidator)
    const content = input.content ?? ''
    if (!content && !input.image_path) {
      return response.unprocessableEntity({ error: 'errors.invalid' })
    }
    if (input.image_path && !input.image_path.startsWith(`${caller.id}/`)) {
      return response.forbidden({ error: 'errors.forbidden' })
    }

    const sb = new SupabaseAs(caller)
    const chatId = String(params.id)
    const [chat] = await sb.select<ChatRow>(
      `gardener_chats?id=${eq(chatId)}&select=id,home_id,plant_id,title`
    )
    if (!chat) return response.notFound({ error: 'errors.notFound' })

    const today = input.today ?? new Date().toISOString().slice(0, 10)
    const [ctx, earlier] = await Promise.all([
      chat.plant_id
        ? contexts.plant(sb, chat.plant_id, today)
        : contexts.home(sb, chat.home_id, today),
      sb.select<MessageRow>(
        `gardener_chat_messages?chat_id=${eq(chatId)}&select=*&order=created_at.desc&limit=${HISTORY - 1}`
      ),
    ])
    if (!ctx) return response.notFound({ error: 'errors.notFound' })

    const allowance = await usage.allowance(caller.id)
    if (allowance.spent >= allowance.limit) {
      return response.tooManyRequests({ error: 'errors.aiLimit', allowance })
    }

    const asked = await sb.insert<MessageRow>('gardener_chat_messages', {
      chat_id: chatId,
      role: 'user',
      content,
      image_path: input.image_path ?? null,
    })
    if (!chat.title) {
      const title = content.replace(/\s+/g, ' ').slice(0, 80) || '📷'
      await sb.update('gardener_chats', `id=${eq(chatId)}`, { title }).catch(() => {})
    }

    const history = [...earlier.reverse(), asked]
    const thread = await this.#thread(sb, ctx, history, LANGUAGES[input.locale ?? 'en'])

    // Stop paying for tokens nobody reads when the person closes the chat.
    const abort = new AbortController()
    response.response.on('close', () => abort.abort())

    let first: AsyncGenerator<StreamEvent>
    try {
      first = await openRouter.stream(thread, CHAT_TOOLS, abort.signal)
    } catch (error) {
      logger.error({ err: error }, 'chat: OpenRouter refused')
      return response.badGateway({ error: 'errors.chatFailed', message: asked })
    }

    const save = async (text: string, actions: ChatAction[]) =>
      sb.insert<MessageRow>('gardener_chat_messages', {
        chat_id: chatId,
        role: 'assistant',
        content: text.slice(0, 20000),
        actions,
      })

    response.header('content-type', 'application/x-ndjson; charset=utf-8')
    response.header('cache-control', 'no-cache, no-transform')
    response.header('x-accel-buffering', 'no')
    response.stream(
      Readable.from(
        (async function* () {
          yield line({ type: 'user', message: asked })
          let text = ''
          const actions: ChatAction[] = []
          let saved = false
          let spent = noUsage()
          let model: string | null = null
          try {
            let stream = first
            // A second round only when the model proposed something without saying anything.
            for (let round = 0; round < 2; round++) {
              const calls: ToolCall[] = []
              for await (const e of stream) {
                if (e.type === 'text') {
                  text += e.text
                  yield line({ type: 'text', text: e.text })
                } else if (e.type === 'tools') {
                  calls.push(...e.calls)
                } else {
                  spent = addUsage(spent, e.usage)
                  model = e.model ?? model
                }
              }
              const proposed = toActions(calls, ctx)
              if (proposed.length) {
                actions.push(...proposed)
                yield line({ type: 'actions', actions })
              }
              if (!calls.length || text.trim() || round === 1) break
              const ids = calls.map((c, i) => c.id || `call_${i}`)
              thread.push(
                {
                  role: 'assistant',
                  content: '',
                  tool_calls: calls.map((c, i) => ({
                    id: ids[i]!,
                    type: 'function' as const,
                    function: { name: c.name, arguments: c.arguments || '{}' },
                  })),
                },
                ...ids.map((id) => ({
                  role: 'tool' as const,
                  tool_call_id: id,
                  content:
                    'Shown to the person as a button; nothing changes until they press it. Now explain your suggestion to them.',
                }))
              )
              stream = await openRouter.stream(thread, CHAT_TOOLS, abort.signal)
            }
            if (!text.trim() && !actions.length) throw new Error('empty answer')
            const message = await save(text, actions)
            saved = true
            yield line({
              type: 'done',
              message,
              allowance: { ...allowance, spent: allowance.spent + spent.costUsd },
            })
          } catch (error) {
            if (abort.signal.aborted) return
            logger.error({ err: error }, 'chat: answer broke off')
            yield line({ type: 'error', error: 'errors.chatFailed' })
          } finally {
            // Keep what did arrive, also when the person pressed Stop.
            if (!saved && (text.trim() || actions.length)) {
              await save(text, actions).catch(() => {})
            }
            if (spent.costUsd || spent.promptTokens) {
              await usage
                .record(caller.id, 'chat', spent, { homeId: chat.home_id, model })
                .catch((err) => logger.error({ err }, 'chat: could not record usage'))
            }
          }
        })()
      )
    )
  }

  /** System prompt, then the conversation with the latest few photos attached. */
  async #thread(
    sb: SupabaseAs,
    ctx: ChatContext,
    history: MessageRow[],
    language: string
  ): Promise<ChatMessage[]> {
    const withPhoto = history.filter((m) => m.role === 'user' && m.image_path).slice(-PHOTOS)
    const photos = new Map(
      await Promise.all(withPhoto.map(async (m) => [m.id, await sb.photo(m.image_path!)] as const))
    )
    const firstUser = history.find((m) => m.role === 'user')?.id

    const thread: ChatMessage[] = [{ role: 'system', content: systemPrompt(ctx, language) }]
    for (const m of history) {
      if (m.role === 'assistant') {
        const content = m.content + describeActions(m.actions ?? [], ctx)
        if (content.trim()) thread.push({ role: 'assistant', content })
        continue
      }
      const photo = photos.get(m.id) ?? null
      const images = [m.id === firstUser ? ctx.photo : null, photo].filter((u): u is string => !!u)
      const text =
        (m.content || (m.image_path ? '(photo)' : '')) +
        (m.image_path && !photo ? ' [photo sent earlier]' : '')
      if (!images.length) {
        thread.push({ role: 'user', content: text })
        continue
      }
      thread.push({
        role: 'user',
        content: [
          ...images.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
          { type: 'text' as const, text },
        ],
      })
    }
    return thread
  }
}
