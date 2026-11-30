import vine from '@vinejs/vine'

/** POST /ai/identify: a photo the app shrank (data: URL) and the answer's language. */
export const identifyValidator = vine.compile(
  vine.object({
    image: vine
      .string()
      .maxLength(900_000)
      .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/),
    locale: vine.enum(['en', 'sk'] as const).optional(),
    home_id: vine.string().uuid().optional(),
  })
)

export const adminHomeValidator = vine.compile(
  vine.object({ name: vine.string().trim().minLength(1).maxLength(60) })
)

export const adminMemberValidator = vine.compile(
  vine.object({ role: vine.enum(['owner', 'member'] as const) })
)

/** null puts the person back on the default limit. */
export const adminLimitValidator = vine.compile(
  vine.object({ daily_usd: vine.number().min(0).max(1000).nullable() })
)
