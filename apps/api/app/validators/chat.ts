import vine from '@vinejs/vine'

/** POST /chats/:id/messages: the new question. The history comes from the database. */
export const chatMessageValidator = vine.compile(
  vine.object({
    // Empty arrives as null (bodyparser); fine when a photo carries the message.
    content: vine.string().trim().maxLength(4000).nullable().optional(),
    /** A photo the app uploaded to gardener-photos (the caller's own folder). */
    image_path: vine
      .string()
      .maxLength(300)
      .regex(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.jpg$/)
      .optional(),
    locale: vine.enum(['en', 'sk'] as const).optional(),
    /** The person's calendar day (yyyy-mm-dd), so "today" means their today. */
    today: vine
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
)
