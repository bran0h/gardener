import vine from '@vinejs/vine'

/** ~2 MB of image per photo once decoded. */
const MAX_IMAGE_CHARS = 2_800_000

/** Photos in one request; the app sends only the latest few. */
export const MAX_CHAT_IMAGES = 4

/** POST /plants/:id/chat: the conversation so far, the last message being the question. */
export const plantChatValidator = vine.compile(
  vine.object({
    messages: vine
      .array(
        vine.object({
          role: vine.enum(['user', 'assistant'] as const),
          // Empty arrives as null (bodyparser); fine when a photo carries the message.
          content: vine.string().trim().maxLength(8000).nullable().optional(),
          /** A photo the person attached, as a data: URL (shrunk by the app). */
          image: vine
            .string()
            .maxLength(MAX_IMAGE_CHARS)
            .regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/)
            .optional(),
        })
      )
      .minLength(1)
      .maxLength(40),
    locale: vine.enum(['en', 'sk'] as const).optional(),
    /** The person's calendar day (yyyy-mm-dd), so "today" means their today. */
    today: vine
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
  })
)
