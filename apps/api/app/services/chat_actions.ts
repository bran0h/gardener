import { randomUUID } from 'node:crypto'
import type { ChatContext } from '#services/plant_context_service'
import type { Tool, ToolCall } from '#services/open_router_service'

const KINDS = ['leafy', 'succulent', 'cactus', 'flower', 'herb', 'hanging', 'tree'] as const
const LIGHTS = ['low', 'medium', 'bright'] as const
const CARE = ['water', 'skip', 'repot', 'prune', 'mist', 'note'] as const

/**
 * A change the assistant proposes. Nothing happens until someone in the home
 * presses its button in the app, which then writes it as them.
 */
export type ChatAction =
  | {
      id: string
      type: 'update_plant'
      plant_id: string
      changes: {
        water_every_days?: number
        water_every_days_winter?: number
        location?: string
        light?: (typeof LIGHTS)[number]
        species?: string
        kind?: (typeof KINDS)[number]
        /** Added to the notes as they are when someone accepts. */
        notes_append?: string
      }
      reason: string
      applied_at: string | null
    }
  | {
      id: string
      type: 'log_care'
      plant_ids: string[]
      kind: (typeof CARE)[number]
      note: string | null
      reason: string
      applied_at: string | null
    }

export const CHAT_TOOLS: Tool[] = [
  {
    type: 'function',
    function: {
      name: 'update_plant',
      description:
        "Propose changing a plant's settings in the app (watering schedule incl. a separate winter interval, spot, light, species, kind) or adding to its notes. The person sees a button and decides; nothing changes until they press it. Only propose what you would really recommend.",
      parameters: {
        type: 'object',
        properties: {
          plant_id: { type: 'string', description: 'The "Plant id" from the plant data.' },
          water_every_days: {
            type: 'integer',
            minimum: 1,
            maximum: 365,
            description:
              'The usual interval (all year, or outside winter when a winter interval is set).',
          },
          water_every_days_winter: {
            type: 'integer',
            minimum: 1,
            maximum: 365,
            description: 'The interval from November to February, usually longer.',
          },
          location: { type: 'string', maxLength: 60, description: 'The room or spot.' },
          light: { type: 'string', enum: LIGHTS },
          species: { type: 'string', maxLength: 120 },
          kind: { type: 'string', enum: KINDS },
          notes_append: {
            type: 'string',
            maxLength: 500,
            description: 'A short line to add to the plant notes (kept for good).',
          },
          reason: { type: 'string', maxLength: 200, description: 'One short sentence: why.' },
        },
        required: ['plant_id', 'reason'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'log_care',
      description:
        'Propose recording care in the diary of one or more plants, e.g. when the person says they just watered, repotted or pruned. "skip" means the soil is still wet: not due again before tomorrow. The person confirms with a button.',
      parameters: {
        type: 'object',
        properties: {
          plant_ids: { type: 'array', items: { type: 'string' }, minItems: 1 },
          kind: { type: 'string', enum: CARE },
          note: { type: 'string', maxLength: 300 },
          reason: { type: 'string', maxLength: 200 },
        },
        required: ['plant_ids', 'kind', 'reason'],
      },
    },
  },
]

const str = (v: unknown, max: number) =>
  typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined

/**
 * Turns the model's tool calls into actions the app can show, keeping only
 * plants from this chat's context and values the database would accept.
 */
export function toActions(calls: ToolCall[], ctx: ChatContext): ChatAction[] {
  const only = ctx.scope === 'plant' ? [...ctx.plants.keys()][0] : undefined
  // In a plant chat the model sometimes drops or garbles the id: it can only mean that plant.
  const known = (id: unknown) =>
    typeof id === 'string' && ctx.plants.has(id) ? id : (only ?? null)

  const out: ChatAction[] = []
  for (const call of calls) {
    let a: Record<string, unknown>
    try {
      a = JSON.parse(call.arguments || '{}')
    } catch {
      continue
    }
    const reason = str(a.reason, 200) ?? ''

    if (call.name === 'update_plant') {
      const plantId = known(a.plant_id)
      if (!plantId) continue
      const changes: Extract<ChatAction, { type: 'update_plant' }>['changes'] = {}
      const every = Number(a.water_every_days)
      if (Number.isInteger(every) && every >= 1 && every <= 365) changes.water_every_days = every
      const winter = Number(a.water_every_days_winter)
      if (Number.isInteger(winter) && winter >= 1 && winter <= 365)
        changes.water_every_days_winter = winter
      const location = str(a.location, 60)
      if (location) changes.location = location
      if (LIGHTS.includes(a.light as never)) changes.light = a.light as (typeof LIGHTS)[number]
      const species = str(a.species, 120)
      if (species) changes.species = species
      if (KINDS.includes(a.kind as never)) changes.kind = a.kind as (typeof KINDS)[number]
      const append = str(a.notes_append, 500)
      if (append) changes.notes_append = append
      if (!Object.keys(changes).length) continue
      out.push({
        id: randomUUID(),
        type: 'update_plant',
        plant_id: plantId,
        changes,
        reason,
        applied_at: null,
      })
    }

    if (call.name === 'log_care') {
      const raw = Array.isArray(a.plant_ids) ? a.plant_ids : [a.plant_ids]
      const ids = [...new Set(raw.map(known).filter((x): x is string => !!x))]
      if (!ids.length || !CARE.includes(a.kind as never)) continue
      out.push({
        id: randomUUID(),
        type: 'log_care',
        plant_ids: ids,
        kind: a.kind as (typeof CARE)[number],
        note: str(a.note, 300) ?? null,
        reason,
        applied_at: null,
      })
    }
  }
  // One per plant of a home, e.g. setting everyone's winter interval.
  return out.slice(0, 12)
}

/** A line about earlier proposals, so the model knows what was accepted. */
export function describeActions(actions: ChatAction[], ctx: ChatContext): string {
  if (!actions.length) return ''
  const name = (id: string) => ctx.plants.get(id)?.name ?? 'a plant'
  const items = actions.map((a) => {
    const what =
      a.type === 'update_plant'
        ? `change ${name(a.plant_id)}: ${Object.entries(a.changes)
            .map(([k, v]) => (k === 'notes_append' ? `add to notes "${v}"` : `${k}=${v}`))
            .join(', ')}`
        : `log ${a.kind} for ${a.plant_ids.map(name).join(', ')}`
    return `${what} (${a.applied_at ? 'accepted' : 'not accepted yet'})`
  })
  return `\n\n[You proposed: ${items.join('; ')}]`
}
