import type { HttpContext } from '@adonisjs/core/http'
import db from '@adonisjs/lucid/services/db'
import { DateTime } from 'luxon'
import { dayStart, defaultLimit } from '#services/ai_usage_service'
import {
  adminHomeValidator,
  adminInviteValidator,
  adminLimitValidator,
  adminMemberValidator,
} from '#validators/ai'

type Row = Record<string, any>

/** Database errors that are our translation keys (e.g. errors.homeNeedsOwner). */
function keyed(error: unknown) {
  const message = (error as Error)?.message ?? ''
  const key = message.match(/errors\.[A-Za-z0-9_.]+/)?.[0]
  return key ?? null
}

/**
 * Everything across homes, for people holding `admin`. Runs as gardener_api
 * (no RLS), with only the grants from the ai_admin migration.
 */
export default class AdminController {
  async overview() {
    const monthAgo = DateTime.now().minus({ days: 30 }).toJSDate()
    const today = dayStart()

    const [homes, members, plants, people, spentToday, spentMonth, limits, invites] =
      await Promise.all([
        db.from('gardener_homes').select('id', 'name', 'created_at').orderBy('name'),
        db
          .from('gardener_home_members as m')
          .leftJoin('profiles as p', 'p.id', 'm.user_id')
          .select('m.home_id', 'm.user_id', 'm.role', 'm.joined_at', 'p.full_name', 'p.email')
          .orderBy('m.joined_at'),
        db.from('gardener_plants').select('home_id').count('id as n').groupBy('home_id'),
        db
          .from('profiles')
          .select('id', 'full_name', 'avatar_url', 'email', 'roles')
          .whereRaw(`roles && array['gardener', 'admin']::text[]`),
        db
          .from('gardener_ai_usage')
          .select('user_id')
          .sum('cost_usd as cost')
          .count('id as calls')
          .where('created_at', '>=', today)
          .groupBy('user_id'),
        db
          .from('gardener_ai_usage')
          .select('user_id')
          .sum('cost_usd as cost')
          .count('id as calls')
          .where('created_at', '>=', monthAgo)
          .groupBy('user_id'),
        db.from('gardener_ai_limits').select('user_id', 'daily_usd'),
        db
          .from('gardener_app_invites as i')
          .leftJoin('profiles as p', 'p.id', 'i.used_by')
          .select(
            'i.id',
            'i.token',
            'i.note',
            'i.expires_at',
            'i.used_at',
            'i.created_at',
            'p.full_name as used_by_name',
            'p.email as used_by_email'
          )
          .where((q) => q.whereNotNull('i.used_at').orWhere('i.expires_at', '>', monthAgo))
          .orderBy('i.created_at', 'desc')
          .limit(50),
      ])

    const by = (rows: Row[]) => new Map(rows.map((r) => [r.user_id as string, r]))
    const todayBy = by(spentToday)
    const monthBy = by(spentMonth)
    const limitBy = by(limits)
    const plantsBy = new Map(plants.map((r: Row) => [r.home_id as string, Number(r.n)]))

    return {
      defaultLimit: defaultLimit(),
      invites: invites.map((i: Row) => ({
        id: i.id,
        token: i.token,
        note: i.note,
        expires_at: i.expires_at,
        used_at: i.used_at,
        created_at: i.created_at,
        used_by: i.used_at ? i.used_by_name || i.used_by_email || null : null,
      })),
      homes: homes.map((h: Row) => ({
        id: h.id,
        name: h.name,
        created_at: h.created_at,
        plants: plantsBy.get(h.id) ?? 0,
        members: members
          .filter((m: Row) => m.home_id === h.id)
          .map((m: Row) => ({
            user_id: m.user_id,
            role: m.role,
            joined_at: m.joined_at,
            name: m.full_name,
            email: m.email,
          })),
      })),
      people: people
        .map((p: Row) => {
          const limit = limitBy.get(p.id)
          return {
            id: p.id,
            name: p.full_name,
            email: p.email,
            avatar_url: p.avatar_url,
            admin: (p.roles ?? []).includes('admin'),
            today: Number(todayBy.get(p.id)?.cost ?? 0),
            todayCalls: Number(todayBy.get(p.id)?.calls ?? 0),
            month: Number(monthBy.get(p.id)?.cost ?? 0),
            monthCalls: Number(monthBy.get(p.id)?.calls ?? 0),
            limit: limit ? Number(limit.daily_usd) : null,
          }
        })
        .sort(
          (a: Row, b: Row) => b.month - a.month || String(a.name).localeCompare(String(b.name))
        ),
    }
  }

  async renameHome({ request, params, response }: HttpContext) {
    const { name } = await request.validateUsing(adminHomeValidator)
    const home = await db.from('gardener_homes').select('id').where('id', params.id).first()
    if (!home) return response.notFound({ error: 'errors.notFound' })
    await db.from('gardener_homes').where('id', params.id).update({ name })
    return { ok: true }
  }

  async deleteHome({ params }: HttpContext) {
    await db.from('gardener_homes').where('id', params.id).delete()
    return { ok: true }
  }

  async setRole({ request, params, response }: HttpContext) {
    const { role } = await request.validateUsing(adminMemberValidator)
    try {
      await db
        .from('gardener_home_members')
        .where({ home_id: params.id, user_id: params.userId })
        .update({ role })
    } catch (error) {
      const key = keyed(error)
      if (key) return response.conflict({ error: key })
      throw error
    }
    return { ok: true }
  }

  async removeMember({ params, response }: HttpContext) {
    try {
      await db
        .from('gardener_home_members')
        .where({ home_id: params.id, user_id: params.userId })
        .delete()
    } catch (error) {
      const key = keyed(error)
      if (key) return response.conflict({ error: key })
      throw error
    }
    return { ok: true }
  }

  /** An invite to the app: whoever accepts gets the gardener role and a home. */
  async createInvite({ request, caller }: HttpContext) {
    const { note, days } = await request.validateUsing(adminInviteValidator)
    const [invite] = await db
      .table('gardener_app_invites')
      .insert({
        note: note || null,
        created_by: caller.id,
        expires_at: DateTime.now()
          .plus({ days: days ?? 14 })
          .toJSDate(),
      })
      .returning(['id', 'token', 'expires_at'])
    return invite
  }

  async deleteInvite({ params }: HttpContext) {
    await db.from('gardener_app_invites').where('id', params.id).delete()
    return { ok: true }
  }

  async setLimit({ request, params }: HttpContext) {
    const { daily_usd: daily } = await request.validateUsing(adminLimitValidator)
    if (daily === null) {
      await db.from('gardener_ai_limits').where('user_id', params.userId).delete()
    } else {
      await db
        .table('gardener_ai_limits')
        .insert({ user_id: params.userId, daily_usd: daily, updated_at: new Date() })
        .onConflict('user_id')
        .merge(['daily_usd', 'updated_at'])
    }
    return { ok: true }
  }
}
