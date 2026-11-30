import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import Profile from '#models/profile'

/** After supabaseAuth: only people holding the `admin` role (auth.hozza.dev). */
export default class AdminMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    const profile = await Profile.query()
      .select(Profile.readable)
      .where('id', ctx.caller.id)
      .first()
    if (!profile?.roles?.includes('admin')) {
      return ctx.response.forbidden({ error: 'errors.forbidden' })
    }
    return next()
  }
}
