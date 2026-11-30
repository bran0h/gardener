import type { Database } from '~/types/database'
import type { Chat, ChatAction, ChatMessageRow } from '~/types/plant'
import type { Allowance } from '~/composables/useApi'

const CHATS = 'gardener_chats'
const MESSAGES = 'gardener_chat_messages'
const NOTE_MAX = 1000

/** A message on screen: saved rows, plus the question and answer in flight. */
export type ChatBubble = ChatMessageRow & { pending?: boolean }

type StreamLine =
  | { type: 'user', message: ChatMessageRow }
  | { type: 'text', text: string }
  | { type: 'actions', actions: ChatAction[] }
  | { type: 'done', message: ChatMessageRow, allowance?: Allowance }
  | { type: 'error', error: string }

/**
 * The assistant chats of a home. New chats are about what is on screen: the
 * plant (plantId) or the whole home (plantId null).
 * Chats are kept in Supabase and shared by the home; the API (POST
 * /chats/:id/messages) adds the question, asks OpenRouter with the plant or
 * home data, streams the answer back and saves it.
 */
export function useChat(scope: () => { homeId: string | null, plantId: string | null }) {
  const supabase = useSupabaseClient<Database>()
  const apiUrl = useRuntimeConfig().public.apiUrl.replace(/\/$/, '')
  const i18n = useNuxtApp().$i18n
  const { uploadPhoto, signPaths, pathUrl, plants, savePlantFields, logCare, skipToday } = usePlants()

  const chats = ref<Chat[]>([])
  const chatId = ref<string | null>(null)
  const messages = ref<ChatBubble[]>([])
  const loading = ref(false)
  const busy = ref(false)
  const error = ref('')
  /** Today's AI spending against the person's limit. */
  const allowance = useState<Allowance | null>('ai-allowance', () => null)
  const { api } = useApi()

  function refreshAllowance() {
    api<Allowance>('/ai/usage').then((a) => {
      allowance.value = a
    }).catch(() => {})
  }
  let controller: AbortController | null = null

  const current = computed(() => chats.value.find(c => c.id === chatId.value) ?? null)

  /** Every chat of the home, newest first: about the home and about each plant. */
  async function listChats() {
    const { homeId } = scope()
    if (!homeId) return
    const { data, error: e } = await supabase.from(CHATS).select('*').eq('home_id', homeId)
      .order('updated_at', { ascending: false }).limit(100)
    if (e) throw e
    chats.value = (data ?? []) as Chat[]
  }

  async function loadMessages(id: string) {
    const { data, error: e } = await supabase.from(MESSAGES).select('*')
      .eq('chat_id', id).order('created_at').limit(200)
    if (e) throw e
    const rows = (data ?? []) as ChatMessageRow[]
    await signPaths(rows.map(r => r.image_path))
    return rows
  }

  /** Lists the home's chats and opens the latest one about what is on screen. */
  async function load() {
    refreshAllowance()
    loading.value = true
    error.value = ''
    try {
      await listChats()
      const { plantId } = scope()
      const latest = chats.value.find(c => c.plant_id === plantId)
      chatId.value = latest?.id ?? null
      messages.value = latest ? await loadMessages(latest.id) : []
    } catch (e) {
      error.value = errMsg(e)
    } finally {
      loading.value = false
    }
  }

  async function open(id: string) {
    stop()
    error.value = ''
    chatId.value = id
    try {
      messages.value = await loadMessages(id)
    } catch (e) {
      error.value = errMsg(e)
    }
  }

  /** Starts a fresh chat; it is created with the first question. */
  function fresh() {
    stop()
    error.value = ''
    chatId.value = null
    messages.value = []
  }

  async function remove(id: string) {
    const { data } = await supabase.from(MESSAGES).select('image_path').eq('chat_id', id).not('image_path', 'is', null)
    const paths = (data ?? []).map(r => r.image_path).filter((p): p is string => !!p)
    // Files first: who may remove them is decided by the messages that still point at them.
    if (paths.length) await supabase.storage.from('gardener-photos').remove(paths).catch(() => {})
    const { error: e } = await supabase.from(CHATS).delete().eq('id', id)
    if (e) throw e
    chats.value = chats.value.filter(c => c.id !== id)
    if (chatId.value === id) fresh()
  }

  async function ensureChat(): Promise<string> {
    if (chatId.value) return chatId.value
    const { homeId, plantId } = scope()
    if (!homeId) throw new Error('errors.noHome')
    const { data, error: e } = await supabase.from(CHATS)
      .insert({ home_id: homeId, plant_id: plantId })
      .select().single()
    if (e) throw e
    const chat = data as Chat
    chats.value = [chat, ...chats.value]
    chatId.value = chat.id
    return chat.id
  }

  function bubble(fields: Partial<ChatBubble> & Pick<ChatBubble, 'role'>): ChatBubble {
    return {
      id: `pending-${crypto.randomUUID()}`,
      chat_id: chatId.value ?? '',
      user_id: null,
      content: '',
      image_path: null,
      actions: [],
      saved_to_diary_at: null,
      created_at: new Date().toISOString(),
      pending: true,
      ...fields
    }
  }

  async function ask(question: string, photo?: File | null) {
    const text = question.trim()
    if ((!text && !photo) || busy.value) return
    error.value = ''
    busy.value = true
    controller = new AbortController()

    const asked = bubble({ role: 'user', content: text })
    const answer = bubble({ role: 'assistant' })
    messages.value = [...messages.value, asked, answer]
    const patch = (id: string, fields: Partial<ChatBubble>) => {
      messages.value = messages.value.map(m => (m.id === id ? { ...m, ...fields } : m))
    }
    let answerId = answer.id
    let askedId = asked.id

    try {
      const id = await ensureChat()
      let imagePath: string | undefined
      if (photo) {
        imagePath = await uploadPhoto(photo)
        await signPaths([imagePath])
        patch(askedId, { image_path: imagePath })
      }

      const { data: { session } } = await supabase.auth.getSession()
      if (!session) throw new Error('errors.signInFirst')
      const res = await fetch(`${apiUrl}/chats/${id}/messages`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'authorization': `Bearer ${session.access_token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          content: text || null,
          image_path: imagePath,
          locale: i18n.locale.value === 'sk' ? 'sk' : 'en',
          today: todayInput()
        })
      })
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({})) as { error?: string, message?: ChatMessageRow, allowance?: Allowance }
        if (body.allowance) allowance.value = body.allowance
        if (body.message) {
          patch(askedId, { ...body.message, pending: false })
          askedId = body.message.id
        }
        throw Object.assign(new Error(body.error ?? `HTTP ${res.status}`), { status: res.status, data: body })
      }

      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
      let buffer = ''
      let finished = false
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += value
        let nl: number
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const raw = buffer.slice(0, nl).trim()
          buffer = buffer.slice(nl + 1)
          if (!raw) continue
          const event = JSON.parse(raw) as StreamLine
          const now = messages.value.find(m => m.id === answerId)
          if (event.type === 'user') {
            patch(askedId, { ...event.message, pending: false })
            askedId = event.message.id
          } else if (event.type === 'text') {
            patch(answerId, { content: (now?.content ?? '') + event.text })
          } else if (event.type === 'actions') {
            patch(answerId, { actions: event.actions })
          } else if (event.type === 'done') {
            patch(answerId, { ...event.message, pending: false })
            answerId = event.message.id
            if (event.allowance) allowance.value = event.allowance
            finished = true
          } else if (event.type === 'error') {
            throw new Error(event.error)
          }
        }
      }
      if (!finished) throw new Error('errors.chatFailed')
      listChats().catch(() => {})
    } catch (e) {
      if ((e as Error).name !== 'AbortError') error.value = errMsg(e)
      const last = messages.value.find(m => m.id === answerId)
      if (last && !last.content.trim() && !last.actions.length) {
        messages.value = messages.value.filter(m => m.id !== answerId)
      }
    } finally {
      busy.value = false
      controller = null
    }
  }

  function stop() {
    controller?.abort()
  }

  async function markMessage(m: ChatBubble, fields: Partial<Pick<ChatMessageRow, 'actions' | 'saved_to_diary_at'>>) {
    messages.value = messages.value.map(x => (x.id === m.id ? { ...x, ...fields } : x))
    if (m.pending) return
    const { error: e } = await supabase.from(MESSAGES).update(fields).eq('id', m.id)
    if (e) throw e
  }

  /** Does what the assistant proposed, as the person pressing the button. */
  async function apply(m: ChatBubble, action: ChatAction) {
    if (action.type === 'update_plant') {
      const { notes_append, ...changes } = action.changes
      const fields: Parameters<typeof savePlantFields>[1] = { ...changes }
      if (notes_append) {
        const notes = plants.value.find(p => p.id === action.plant_id)?.notes?.trim()
        fields.notes = (notes ? `${notes}\n${notes_append}` : notes_append).slice(0, 4000)
      }
      await savePlantFields(action.plant_id, fields)
    } else if (action.kind === 'skip') {
      await skipToday(action.plant_ids)
    } else {
      await logCare(action.plant_ids, action.kind, { note: action.note })
    }
    const now = new Date().toISOString()
    await markMessage(m, { actions: m.actions.map(a => (a.id === action.id ? { ...a, applied_at: now } : a)) })
  }

  /** Keeps an answer as a note in the plant's diary. */
  async function saveToDiary(m: ChatBubble) {
    // The plant this chat is about, whatever page is open now.
    const plantId = current.value?.plant_id
    if (!plantId) return
    const text = m.content.trim()
    const note = text.length > NOTE_MAX ? `${text.slice(0, NOTE_MAX - 1)}…` : text
    await logCare([plantId], 'note', { note })
    await markMessage(m, { saved_to_diary_at: new Date().toISOString() })
  }

  const imageUrl = (m: ChatBubble) => (m.image_path ? pathUrl(m.image_path) : null)

  return {
    chats, chatId, current, messages, loading, busy, error, allowance,
    load, open, fresh, remove, ask, stop, apply, saveToDiary, imageUrl
  }
}
