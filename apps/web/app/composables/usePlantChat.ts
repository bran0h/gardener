import type { Database } from '~/types/database'

export type ChatMessage = { role: 'user' | 'assistant', content: string }

/** The API's way of saying "the answer broke off" once the text has started. */
const ERROR_MARK = '\u0000'

/** Keeps a bit of the conversation; the API accepts up to 40 messages. */
const MAX_HISTORY = 30

/**
 * Chat about one plant. The API (apps/api, POST /plants/:id/chat) adds the
 * plant's data, diary and photo, asks OpenRouter, and streams the answer back.
 * Conversations live in memory per plant: they survive moving around the app,
 * not a reload.
 */
export function usePlantChat(plantId: string) {
  const supabase = useSupabaseClient<Database>()
  const apiUrl = useRuntimeConfig().public.apiUrl.replace(/\/$/, '')
  const i18n = useNuxtApp().$i18n

  const all = useState<Record<string, ChatMessage[]>>('plant-chats', () => ({}))
  const messages = computed(() => all.value[plantId] ?? [])
  const busy = ref(false)
  const error = ref('')
  let controller: AbortController | null = null

  function set(list: ChatMessage[]) {
    all.value = { ...all.value, [plantId]: list }
  }

  async function ask(question: string) {
    const text = question.trim()
    if (!text || busy.value) return
    error.value = ''
    busy.value = true
    const history = [...messages.value, { role: 'user' as const, content: text }].slice(-MAX_HISTORY)
    set([...history, { role: 'assistant', content: '' }])

    controller = new AbortController()
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) throw new Error('errors.signInFirst')

      const res = await fetch(`${apiUrl}/plants/${plantId}/chat`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'authorization': `Bearer ${session.access_token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          messages: history,
          locale: i18n.locale.value === 'sk' ? 'sk' : 'en',
          today: todayInput()
        })
      })
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({})) as { error?: string }
        throw Object.assign(new Error(body.error ?? `HTTP ${res.status}`), { status: res.status, data: body })
      }

      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let answer = ''
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        answer += value
        const mark = answer.indexOf(ERROR_MARK)
        if (mark >= 0) {
          set([...history, { role: 'assistant', content: answer.slice(0, mark).trim() }])
          throw new Error(answer.slice(mark + 1).trim() || 'errors.chatFailed')
        }
        set([...history, { role: 'assistant', content: answer }])
      }
      if (!answer.trim()) throw new Error('errors.chatFailed')
    } catch (e) {
      if ((e as Error).name !== 'AbortError') error.value = errMsg(e)
      // Drop an empty answer bubble; keep whatever text did arrive.
      const list = all.value[plantId] ?? []
      const last = list.at(-1)
      if (last?.role === 'assistant' && !last.content.trim()) set(list.slice(0, -1))
    } finally {
      busy.value = false
      controller = null
    }
  }

  function stop() {
    controller?.abort()
  }

  function reset() {
    stop()
    error.value = ''
    set([])
  }

  return { messages, busy, error, ask, stop, reset }
}
