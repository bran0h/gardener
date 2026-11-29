import env from '#start/env'
import type { Caller } from '#services/supabase_auth_service'

type PlantRow = {
  id: string
  home_id: string
  name: string
  species: string | null
  kind: string
  location: string | null
  light: string | null
  water_every_days: number | null
  last_watered_at: string | null
  snoozed_until: string | null
  photo_path: string | null
  notes: string | null
  acquired_on: string | null
  created_at: string
}

type LogRow = { kind: string; note: string | null; done_at: string }

export interface PlantContext {
  name: string
  /** Everything we know about the plant, as text for the model. */
  facts: string
  /** The cover photo as a data: URL, when there is one and sending it is on. */
  photo: string | null
}

const PHOTO_MAX_BYTES = 5 * 1024 * 1024
const LOG_LIMIT = 80

/**
 * Loads a plant, its diary and its cover photo *as the caller* through the
 * Supabase API, so row level security decides what they may see: no extra
 * grants for the gardener_api role, and someone outside the home gets nothing.
 */
export class PlantContextService {
  #base = env.get('SUPABASE_URL').replace(/\/$/, '')

  #headers(caller: Caller) {
    return { apikey: env.get('SUPABASE_KEY'), authorization: `Bearer ${caller.token}` }
  }

  async #rest<T>(caller: Caller, path: string): Promise<T> {
    const res = await fetch(`${this.#base}/rest/v1/${path}`, { headers: this.#headers(caller) })
    if (!res.ok) throw new Error(`Supabase ${res.status} for ${path.split('?')[0]}`)
    return (await res.json()) as T
  }

  async load(caller: Caller, plantId: string, today: string): Promise<PlantContext | null> {
    const id = encodeURIComponent(plantId)
    const [plants, logs] = await Promise.all([
      this.#rest<PlantRow[]>(caller, `gardener_plants?id=eq.${id}&select=*`),
      this.#rest<LogRow[]>(
        caller,
        `gardener_care_logs?plant_id=eq.${id}&select=kind,note,done_at&order=done_at.desc&limit=${LOG_LIMIT}`
      ),
    ])
    const plant = plants[0]
    if (!plant) return null

    const homes = await this.#rest<{ name: string }[]>(
      caller,
      `gardener_homes?id=eq.${encodeURIComponent(plant.home_id)}&select=name`
    ).catch(() => [])

    const sendPhoto = env.get('OPENROUTER_SEND_PHOTO') ?? true
    const photo = sendPhoto && plant.photo_path ? await this.#photo(caller, plant.photo_path) : null

    return { name: plant.name, facts: describe(plant, logs, homes[0]?.name ?? null, today), photo }
  }

  async #photo(caller: Caller, path: string): Promise<string | null> {
    const url = `${this.#base}/storage/v1/object/authenticated/gardener-photos/${path
      .split('/')
      .map(encodeURIComponent)
      .join('/')}`
    try {
      const res = await fetch(url, { headers: this.#headers(caller) })
      if (!res.ok) return null
      const type = res.headers.get('content-type') ?? 'image/jpeg'
      if (!type.startsWith('image/')) return null
      const bytes = Buffer.from(await res.arrayBuffer())
      if (bytes.length > PHOTO_MAX_BYTES) return null
      return `data:${type};base64,${bytes.toString('base64')}`
    } catch {
      return null
    }
  }
}

const day = (iso: string) => iso.slice(0, 10)

function describe(p: PlantRow, logs: LogRow[], home: string | null, today: string): string {
  const lines: string[] = [`Today is ${today}.`, '', `Name: ${p.name}`]
  if (p.species) lines.push(`Species: ${p.species}`)
  lines.push(`Kind: ${p.kind}`)
  if (home) lines.push(`Home: ${home}`)
  if (p.location) lines.push(`Spot: ${p.location}`)
  if (p.light) lines.push(`Light there: ${p.light}`)
  if (p.acquired_on) lines.push(`Had since: ${p.acquired_on}`)
  lines.push(`Added to the app: ${day(p.created_at)}`)
  lines.push(
    p.water_every_days
      ? `Watering schedule: every ${p.water_every_days} days`
      : 'Watering schedule: none set'
  )
  lines.push(`Last watered: ${p.last_watered_at ? day(p.last_watered_at) : 'never recorded'}`)
  if (p.snoozed_until && p.snoozed_until >= today) {
    lines.push(`Watering skipped (soil still wet) until: ${p.snoozed_until}`)
  }
  if (p.notes) lines.push('', 'Owner notes:', p.notes)

  lines.push('', `Care diary (newest first, up to ${LOG_LIMIT} entries):`)
  if (!logs.length) lines.push('(empty)')
  for (const l of logs) {
    const what = l.kind === 'skip' ? 'skipped watering (soil still wet)' : l.kind
    lines.push(`- ${day(l.done_at)} ${what}${l.note ? `: ${l.note.replace(/\s+/g, ' ')}` : ''}`)
  }
  return lines.join('\n')
}
