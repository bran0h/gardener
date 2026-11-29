import env from '#start/env'
import type { Caller } from '#services/supabase_auth_service'

const PHOTO_MAX_BYTES = 5 * 1024 * 1024
const BUCKET = 'gardener-photos'

/**
 * The Supabase API *as the caller*: their token, so row level security decides
 * what they may read and write. The gardener_api database role needs no grants
 * for anything done through here.
 */
export class SupabaseAs {
  #base = env.get('SUPABASE_URL').replace(/\/$/, '')
  #headers: Record<string, string>

  constructor(caller: Caller) {
    this.#headers = { apikey: env.get('SUPABASE_KEY'), authorization: `Bearer ${caller.token}` }
  }

  async select<T>(path: string): Promise<T[]> {
    const res = await fetch(`${this.#base}/rest/v1/${path}`, { headers: this.#headers })
    if (!res.ok) throw new Error(`Supabase ${res.status} reading ${path.split('?')[0]}`)
    return (await res.json()) as T[]
  }

  async insert<T>(table: string, row: Record<string, unknown>): Promise<T> {
    const res = await fetch(`${this.#base}/rest/v1/${table}`, {
      method: 'POST',
      headers: {
        ...this.#headers,
        'content-type': 'application/json',
        'prefer': 'return=representation',
      },
      body: JSON.stringify(row),
    })
    if (!res.ok) {
      const detail = await res.text()
      throw new Error(`Supabase ${res.status} writing ${table}: ${detail.slice(0, 300)}`)
    }
    const rows = (await res.json()) as T[]
    return rows[0]!
  }

  async update(table: string, filter: string, fields: Record<string, unknown>): Promise<void> {
    const res = await fetch(`${this.#base}/rest/v1/${table}?${filter}`, {
      method: 'PATCH',
      headers: { ...this.#headers, 'content-type': 'application/json', 'prefer': 'return=minimal' },
      body: JSON.stringify(fields),
    })
    if (!res.ok) throw new Error(`Supabase ${res.status} updating ${table}`)
  }

  /** A photo from the bucket as a data: URL, or null when it cannot be had. */
  async photo(path: string): Promise<string | null> {
    const url = `${this.#base}/storage/v1/object/authenticated/${BUCKET}/${path
      .split('/')
      .map(encodeURIComponent)
      .join('/')}`
    try {
      const res = await fetch(url, { headers: this.#headers })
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

export const eq = (value: string) => `eq.${encodeURIComponent(value)}`
