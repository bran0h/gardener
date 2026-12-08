import { inject } from '@adonisjs/core'
import type { HttpContext } from '@adonisjs/core/http'
import env from '#start/env'
import { OpenRouterService } from '#services/open_router_service'
import { PlantNetService, type PlantNetCandidate } from '#services/plantnet_service'
import { AiUsageService } from '#services/ai_usage_service'
import { identifyValidator } from '#validators/ai'

const KINDS = ['leafy', 'succulent', 'cactus', 'flower', 'herb', 'hanging', 'tree'] as const
const LIGHTS = ['low', 'medium', 'bright'] as const
const LANGUAGES = { en: 'English', sk: 'Slovak' } as const

/** Pl@ntNet's guesses for the prompt; null when it was not asked or failed. */
function candidatesText(candidates: PlantNetCandidate[] | null): string[] {
  if (candidates === null) return []
  if (!candidates.length) {
    return [
      'Pl@ntNet, a plant recognition service, found no plant it knows in this photo.',
      'It may still be a plant (it knows houseplant cultivars less well), so decide from the photo.',
    ]
  }
  return [
    'Pl@ntNet, a recognition model trained only on plants, suggests (best first, score 0..1):',
    ...candidates.map(
      (c, i) =>
        `${i + 1}. ${c.species} (${c.family ?? '?'}) – ${c.score.toFixed(2)}${c.commonNames.length ? ` – ${c.commonNames.join(', ')}` : ''}`
    ),
    'It names species much more reliably than a general model: take its first suggestion unless',
    'the photo clearly shows one of the others, or clearly shows it is wrong (then say so in "seen").',
    'Use the botanical name exactly as listed when you pick one of them.',
  ]
}

const PROMPT = (language: string, candidates: PlantNetCandidate[] | null) =>
  [
    'Identify the houseplant in the photo for a plant care app.',
    ...candidatesText(candidates),
    '',
    'Reply with JSON only, keys in this order:',
    '{',
    '  "seen": what you see that tells the plant apart (leaf shape, margin, venation, variegation, stem, growth habit), 1-2 sentences in English,',
    '  "is_plant": boolean,',
    '  "species": botanical name (genus species, cultivar if clear),',
    '  "name": short friendly common name people use at home,',
    `  "kind": one of ${KINDS.join(', ')},`,
    `  "light": one of ${LIGHTS.join(', ')} (what it wants indoors),`,
    '  "water_every_days": typical indoor watering interval in days in spring and summer (integer),',
    '  "water_every_days_winter": the interval from November to February, when most houseplants rest (integer; the same number if it does not change),',
    '  "notes": 1-3 short sentences of the most useful care tips, plus anything worrying you see in the photo,',
    '  "confidence": 0..1, how sure you are of the species',
    '}',
    `Write "name" and "notes" in ${language}. If unsure, give your best guess with a lower confidence.`,
  ].join('\n')

const sameSpecies = (a: string, b: string) => {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/['"‘’]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
  return norm(a) === norm(b) || norm(a).startsWith(`${norm(b)} `)
}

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

  /**
   * Recognises a plant from a photo and suggests what to fill in. Pl@ntNet, when
   * configured, names the species; the language model picks among its guesses
   * and fills in the care.
   */
  @inject()
  async identify(
    { request, response, caller, logger }: HttpContext,
    openRouter: OpenRouterService,
    plantNet: PlantNetService,
    usage: AiUsageService
  ) {
    if (!OpenRouterService.enabled) return response.serviceUnavailable({ error: 'errors.chatOff' })
    const input = await request.validateUsing(identifyValidator)

    const allowance = await usage.allowance(caller.id)
    if (allowance.spent >= allowance.limit) {
      return response.tooManyRequests({ error: 'errors.aiLimit', allowance })
    }

    let candidates: PlantNetCandidate[] | null = null
    if (PlantNetService.enabled) {
      try {
        candidates = await plantNet.identify(input.image)
      } catch (error) {
        // Without it the model still answers, only less reliably.
        logger.warn({ err: error }, 'identify: Pl@ntNet failed')
      }
    }

    let reply: Awaited<ReturnType<OpenRouterService['complete']>>
    try {
      reply = await openRouter.complete(
        [
          {
            role: 'user',
            content: [
              { type: 'image_url', image_url: { url: input.image } },
              { type: 'text', text: PROMPT(LANGUAGES[input.locale ?? 'en'], candidates) },
            ],
          },
        ],
        { json: true, maxTokens: 2000, model: env.get('OPENROUTER_IDENTIFY_MODEL') || undefined }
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

    const species = str(data.species, 120)
    // When the model took one of Pl@ntNet's species, its score is the better confidence.
    const picked = species ? candidates?.find((c) => sameSpecies(species, c.species)) : undefined
    logger.info(
      {
        plantnet: candidates?.slice(0, 3).map((c) => `${c.species} ${c.score.toFixed(2)}`),
        species,
        model: reply.model,
      },
      'identify'
    )

    const interval = (v: unknown) => {
      const n = Math.round(Number(v))
      return n >= 1 && n <= 365 ? n : null
    }
    const every = interval(data.water_every_days)
    const winter = interval(data.water_every_days_winter)
    const confidence = picked ? picked.score : Number(data.confidence)
    return {
      name: str(data.name, 80),
      species,
      kind: KINDS.includes(data.kind as never) ? data.kind : null,
      light: LIGHTS.includes(data.light as never) ? data.light : null,
      water_every_days: every,
      water_every_days_winter: every && winter && winter !== every ? winter : null,
      notes: str(data.notes, 600),
      confidence: Number.isFinite(confidence) ? Math.min(1, Math.max(0, confidence)) : null,
      alternatives: (candidates ?? [])
        .filter(
          (c) => c !== picked && c.score >= 0.05 && !(species && sameSpecies(species, c.species))
        )
        .slice(0, 3)
        .map((c) => c.species),
      source: picked ? 'plantnet' : 'model',
    }
  }
}
