import vine from '@vinejs/vine'

/** POST /plants/:id/chat: the conversation so far, the last message being the question. */
export const plantChatValidator = vine.compile(
  vine.object({
    messages: vine
      .array(
        vine.object({
          role: vine.enum(['user', 'assistant'] as const),
          content: vine.string().trim().minLength(1).maxLength(8000),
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
