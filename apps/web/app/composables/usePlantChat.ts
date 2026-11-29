import type { Database } from '~/types/database'

export type ChatMessage = {
  role: 'user' | 'assistant'
  content: string
  /** A photo attached to the message, as a data: URL. */
  image?: string
}

/** The API's way of saying "the answer broke off" once the text has started. */
const ERROR_MARK = '\u0000'

/** Keeps a bit of the conversation; the API accepts up to 40 messages. */
const MAX_HISTORY = 30

/** Only the latest few photos go along again with each question (the API allows 4). */
const MAX_IMAGES = 3

/** A picked or just-taken photo, shrunk and ready to send. */
export async function photoToDataUrl(file: File): Promise<string> {
  const blob = await shrinkImage(file, 1280, 0.8)
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error('errors.imageProcess'))
    reader.readAsDataURL(blob)
  })
}

/** Older photos are left out of the request; the model already saw them. */
function forRequest(history: ChatMessage[]): ChatMessage[] {
  let kept = 0
  return [...history].reverse().map((m) => {
    if (!m.image) return m
    if (kept++ < MAX_IMAGES) return m
    return { role: m.role, content: m.content || '(photo sent earlier)' }
  }).reverse()
}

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

  async function ask(question: string, image?: string) {
    const text = question.trim()
    if ((!text && !image) || busy.value) return
    error.value = ''
    busy.value = true
    const asked: ChatMessage = image ? { role: 'user', content: text, image } : { role: 'user', content: text }
    const history = [...messages.value, asked].slice(-MAX_HISTORY)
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
          messages: forRequest(history),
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
