import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import env from '#start/env'

export type Usage = { promptTokens: number; completionTokens: number; costUsd: number }

export type Allowance = {
  /** Spent today, in USD. */
  spent: number
  /** The day's limit in USD; `custom` when an admin set one for this person. */
  limit: number
  custom: boolean
}

const TABLE = 'gardener_ai_usage'
const LIMITS = 'gardener_ai_limits'

export const defaultLimit = () => env.get('AI_DAILY_LIMIT_USD') ?? 0.1
const zone = () => env.get('AI_LIMIT_TIMEZONE') || 'Europe/Bratislava'

/** Midnight that starts "today" for the limit. */
export function dayStart(): Date {
  return DateTime.now().setZone(zone()).startOf('day').toJSDate()
}

/**
 * What people spend on the model. Written by the API only (gardener_api), so
 * nobody can wipe their own count; checked before every call.
 */
export class AiUsageService {
  async allowance(userId: string): Promise<Allowance> {
    const [spentRow, limitRow] = await Promise.all([
      db
        .from(TABLE)
        .where('user_id', userId)
        .where('created_at', '>=', dayStart())
        .sum('cost_usd as total')
        .first(),
      db.from(LIMITS).select('daily_usd').where('user_id', userId).first(),
    ])
    const custom = limitRow?.daily_usd !== undefined && limitRow?.daily_usd !== null
    return {
      spent: Number(spentRow?.total ?? 0),
      limit: custom ? Number(limitRow.daily_usd) : defaultLimit(),
      custom,
    }
  }

  async record(
    userId: string,
    kind: 'chat' | 'identify',
    usage: Usage,
    extra: { homeId?: string | null; model?: string | null } = {}
  ) {
    await db.table(TABLE).insert({
      user_id: userId,
      home_id: extra.homeId ?? null,
      kind,
      model: extra.model ?? null,
      prompt_tokens: Math.round(usage.promptTokens),
      completion_tokens: Math.round(usage.completionTokens),
      cost_usd: usage.costUsd,
    })
  }
}

export const addUsage = (a: Usage, b?: Partial<Usage> | null): Usage => ({
  promptTokens: a.promptTokens + (b?.promptTokens ?? 0),
  completionTokens: a.completionTokens + (b?.completionTokens ?? 0),
  costUsd: a.costUsd + (b?.costUsd ?? 0),
})

export const noUsage = (): Usage => ({ promptTokens: 0, completionTokens: 0, costUsd: 0 })
