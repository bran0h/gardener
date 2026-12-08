import env from '#start/env'
import { eq, type SupabaseAs } from '#services/supabase_as'
import { dayNumber, daysUntilWater, isWinter } from '#services/watering'

type PlantRow = {
  id: string
  home_id: string
  name: string
  species: string | null
  kind: string
  location: string | null
  light: string | null
  water_every_days: number | null
  water_every_days_winter: number | null
  last_watered_at: string | null
  snoozed_until: string | null
  photo_path: string | null
  notes: string | null
  acquired_on: string | null
  created_at: string
}

type LogRow = { plant_id: string; kind: string; note: string | null; done_at: string }

export interface ChatContext {
  /** What the chat is about, for the prompt: a plant's name or the home's. */
  subject: string
  scope: 'plant' | 'home'
  /** Everything we know, as text for the model. */
  facts: string
  /** Plants the assistant may propose changes for: id → current notes. */
  plants: Map<string, { name: string; notes: string | null }>
  /** The plant's cover photo as a data: URL (plant chats only). */
  photo: string | null
}

const PLANT_LOGS = 80
const HOME_LOGS_PER_PLANT = 6

/**
 * What the assistant is told about a plant or a whole home. Everything is read
 * as the caller (SupabaseAs), so they only ever get what they may see.
 */
export class PlantContextService {
  async plant(sb: SupabaseAs, plantId: string, today: string): Promise<ChatContext | null> {
    const [plants, logs] = await Promise.all([
      sb.select<PlantRow>(`gardener_plants?id=${eq(plantId)}&select=*`),
      sb.select<LogRow>(
        `gardener_care_logs?plant_id=${eq(plantId)}&select=plant_id,kind,note,done_at&order=done_at.desc&limit=${PLANT_LOGS}`
      ),
    ])
    const plant = plants[0]
    if (!plant) return null
    const home = await this.#homeName(sb, plant.home_id)

    const sendPhoto = env.get('OPENROUTER_SEND_PHOTO') ?? true
    const photo = sendPhoto && plant.photo_path ? await sb.photo(plant.photo_path) : null

    const lines = [`Today is ${today}.`, '']
    if (home) lines.push(`Home: ${home}`)
    lines.push(...describePlant(plant, today), '')
    lines.push(`Owner notes: ${plant.notes ? `\n${plant.notes}` : '(none)'}`, '')
    lines.push(`Care diary (newest first, up to ${PLANT_LOGS} entries):`)
    lines.push(...diary(logs))

    return {
      subject: plant.name,
      scope: 'plant',
      facts: lines.join('\n'),
      plants: new Map([[plant.id, { name: plant.name, notes: plant.notes }]]),
      photo,
    }
  }

  async home(sb: SupabaseAs, homeId: string, today: string): Promise<ChatContext | null> {
    const name = await this.#homeName(sb, homeId)
    if (name === null) return null
    const plants = await sb.select<PlantRow>(
      `gardener_plants?home_id=${eq(homeId)}&select=*&order=location.asc.nullslast,name.asc`
    )
    const ids = plants.map((p) => p.id)
    const logs = ids.length
      ? await sb.select<LogRow>(
          `gardener_care_logs?plant_id=in.(${ids.join(',')})&select=plant_id,kind,note,done_at&order=done_at.desc&limit=${Math.min(1000, ids.length * 15)}`
        )
      : []

    const lines = [`Today is ${today}.`, `Home: ${name}`, `Plants: ${plants.length}`]
    for (const p of plants) {
      lines.push('', `### ${p.name}`, ...describePlant(p, today))
      if (p.notes) lines.push(`Notes: ${p.notes.replace(/\s+/g, ' ').slice(0, 400)}`)
      const recent = logs.filter((l) => l.plant_id === p.id).slice(0, HOME_LOGS_PER_PLANT)
      lines.push('Recent diary:', ...diary(recent))
    }
    if (!plants.length) lines.push('', '(no plants yet)')

    return {
      subject: name,
      scope: 'home',
      facts: lines.join('\n'),
      plants: new Map(plants.map((p) => [p.id, { name: p.name, notes: p.notes }])),
      photo: null,
    }
  }

  async #homeName(sb: SupabaseAs, homeId: string): Promise<string | null> {
    const rows = await sb.select<{ name: string }>(`gardener_homes?id=${eq(homeId)}&select=name`)
    return rows[0]?.name ?? null
  }
}

const day = (iso: string) => iso.slice(0, 10)

/** Same rule as the app (shared/utils/care.ts): days until water is due, honouring "skip". */
function dueIn(p: PlantRow, today: string): number | null {
  const days = daysUntilWater(
    { everyDays: p.water_every_days, winterEveryDays: p.water_every_days_winter },
    p.last_watered_at ? day(p.last_watered_at) : null,
    today
  )
  if (days === null || !p.snoozed_until) return days
  return Math.max(days, dayNumber(p.snoozed_until) - dayNumber(today))
}

function describePlant(p: PlantRow, today: string): string[] {
  const lines = [`Plant id: ${p.id}`, `Name: ${p.name}`]
  if (p.species) lines.push(`Species: ${p.species}`)
  lines.push(`Kind: ${p.kind}`)
  lines.push(`Spot: ${p.location ?? '(not set)'}`)
  lines.push(`Light there: ${p.light ?? '(not set)'}`)
  if (p.acquired_on) lines.push(`Had since: ${p.acquired_on}`)
  if (!p.water_every_days) lines.push('Watering schedule: none set')
  else if (p.water_every_days_winter && p.water_every_days_winter !== p.water_every_days) {
    lines.push(
      `Watering schedule: every ${p.water_every_days} days, in winter (November–February) every ${p.water_every_days_winter} days`,
      `Season now: ${isWinter(today) ? 'winter' : 'not winter'}`
    )
  } else {
    lines.push(
      `Watering schedule: every ${p.water_every_days} days all year (no separate winter interval)`
    )
  }
  lines.push(`Last watered: ${p.last_watered_at ? day(p.last_watered_at) : 'never recorded'}`)
  if (p.snoozed_until && p.snoozed_until >= today) {
    lines.push(`Watering skipped (soil still wet) until: ${p.snoozed_until}`)
  }
  const due = dueIn(p, today)
  if (due !== null) {
    lines.push(
      due < 0
        ? `Water: overdue by ${-due} days`
        : due === 0
          ? 'Water: due today'
          : `Water: due in ${due} days`
    )
  }
  return lines
}

function diary(logs: LogRow[]): string[] {
  if (!logs.length) return ['(empty)']
  return logs.map((l) => {
    const what = l.kind === 'skip' ? 'skipped watering (soil still wet)' : l.kind
    return `- ${day(l.done_at)} ${what}${l.note ? `: ${l.note.replace(/\s+/g, ' ')}` : ''}`
  })
}
