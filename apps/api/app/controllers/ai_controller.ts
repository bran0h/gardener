import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import { OpenRouterService } from '#services/open_router_service'
import { AiUsageService } from '#services/ai_usage_service'
import { identifyValidator } from '#validators/ai'

const KINDS = ['leafy', 'succulent', 'cactus', 'flower', 'herb', 'hanging', 'tree'] as const
const LIGHTS = ['low', 'medium', 'bright'] as const
const LANGUAGES = { en: 'English', sk: 'Slovak' } as const

const PROMPT = (language: string) =>
  [
    'Identify the houseplant in the photo for a plant care app. Reply with JSON only:',
    '{',
    '  "is_plant": boolean,',
    '  "name": short friendly common name,',
    '  "species": botanical name (genus species, cultivar if clear),',
    `  "kind": one of ${KINDS.join(', ')},`,
    `  "light": one of ${LIGHTS.join(', ')} (what it wants indoors),`,
    '  "water_every_days": typical indoor watering interval in days (integer),',
    '  "notes": 1-3 short sentences of the most useful care tips, plus anything worrying you see in the photo,',
    '  "confidence": 0..1',
    '}',
    `Write "name" and "notes" in ${language}. If unsure, give your best guess with a lower confidence.`,
  ].join('\n')

/** First {...} in a reply, for models that wrap JSON in prose or fences. */
function parseJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
}

const str = (v: unknown, max: number) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null

export default class AiController {
  /** Today's spending and limit, for the person asking. */
  @inject()
  async usage({ caller }: HttpContext, usage: AiUsageService) {
    return usage.allowance(caller.id)
  }

  /** Recognises a plant from a photo and suggests what to fill in. */
  @inject()
  async identify(
    { request, response, caller, logger }: HttpContext,
    openRouter: OpenRouterService,
    usage: AiUsageService
  ) {
    if (!OpenRouterService.enabled) return response.serviceUnavailable({ error: 'errors.chatOff' })
    const input = await request.validateUsing(identifyValidator)

    const allowance = await usage.allowance(caller.id)
    if (allowance.spent >= allowance.limit) {
      return response.tooManyRequests({ error: 'errors.aiLimit', allowance })
    }

    let reply: Awaited<ReturnType<OpenRouterService['complete']>>
    try {
      reply = await openRouter.complete(
        [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: input.image } },
              { type: 'text', text: PROMPT(LANGUAGES[input.locale ?? 'en']) },
            ],
          },
        ],
        { json: true, maxTokens: 600 }
      )
    } catch (error) {
      logger.error({ err: error }, 'identify: OpenRouter refused')
      return response.badGateway({ error: 'errors.chatFailed' })
    }
    await usage
      .record(caller.id, 'identify', reply.usage, { homeId: input.home_id, model: reply.model })
      .catch((err) => logger.error({ err }, 'identify: could not record usage'))

    const data = parseJson(reply.text)
    if (!data) {
      logger.warn({ reply: reply.text.slice(0, 300) }, 'identify: no JSON in the reply')
      return response.badGateway({ error: 'errors.chatFailed' })
    }
    if (data.is_plant === false) return response.unprocessableEntity({ error: 'errors.notAPlant' })

    const every = Math.round(Number(data.water_every_days))
    const confidence = Number(data.confidence)
    return {
      name: str(data.name, 80),
      species: str(data.species, 120),
      kind: KINDS.includes(data.kind as never) ? data.kind : null,
      light: LIGHTS.includes(data.light as never) ? data.light : null,
      water_every_days: every >= 1 && every <= 365 ? every : null,
      notes: str(data.notes, 600),
      confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : null,
    }
  }
}
