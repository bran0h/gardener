<script setup lang="ts">
import type { ChatAction } from '~/types/plant'
import type { ChatBubble } from '~/composables/useChat'

/** The assistant: about one plant (plantId) or the whole home (no plantId). */
const props = defineProps<{ homeId: string | null, plantId?: string | null, subject: string }>()

const {
  chats, chatId, messages, loading, busy, error,
  load, open: openChat, fresh, remove, ask, stop, apply, saveToDiary, imageUrl
} = useChat(() => ({ homeId: props.homeId, plantId: props.plantId ?? null }))
const { plants } = usePlants()
const { isShared, firstName } = useHomes()
const user = useSupabaseUser()
const { push } = useToast()
const { ask: confirm } = useConfirm()
const { t } = useI18n()
const { formatDay } = useFormat()

const isPlant = computed(() => !!props.plantId)
const open = ref(false)
const loadedOnce = ref(false)
const draft = ref('')
const list = ref<HTMLElement | null>(null)
const input = ref<HTMLTextAreaElement | null>(null)

const suggestions = computed(() => isPlant.value
  ? [t('chat.suggest.watering'), t('chat.suggest.health'), t('chat.suggest.repot')]
  : [t('chat.suggest.attention'), t('chat.suggest.away'), t('chat.suggest.rooms')])

async function toggle() {
  open.value = !open.value
  if (open.value && !loadedOnce.value) {
    loadedOnce.value = true
    await load()
  }
  if (open.value) nextTick(() => input.value?.focus())
}

// Another plant or home: start over.
watch(() => [props.homeId, props.plantId], () => {
  loadedOnce.value = false
  if (open.value) {
    loadedOnce.value = true
    load()
  }
})

// A photo waiting to go with the next message.
const photo = ref<File | null>(null)
const photoPreview = ref<string | null>(null)
watch(photo, (f, _, onCleanup) => {
  photoPreview.value = f ? URL.createObjectURL(f) : null
  const url = photoPreview.value
  onCleanup(() => url && URL.revokeObjectURL(url))
})

function onPhoto(e: Event) {
  const el = e.target as HTMLInputElement
  photo.value = el.files?.[0] ?? null
  el.value = ''
  input.value?.focus()
}

async function send(text = draft.value) {
  if ((!text.trim() && !photo.value) || busy.value) return
  const file = photo.value
  draft.value = ''
  photo.value = null
  await ask(text, file)
  input.value?.focus()
}

// Enter sends, Shift+Enter makes a new line (phones keep their return key).
function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(pointer: fine)').matches) {
    e.preventDefault()
    send()
  }
}

// Follow the conversation as it grows.
watch(() => [messages.value.length, messages.value.at(-1)?.content], () => {
  nextTick(() => list.value?.scrollTo({ top: list.value.scrollHeight }))
})

onBeforeUnmount(stop)

async function removeChat() {
  if (!chatId.value) return
  if (!await confirm({ title: t('chat.deleteTitle'), message: t('chat.deleteText'), confirm: t('common.delete') })) return
  try {
    await remove(chatId.value)
  } catch (e) {
    push(errMsg(e), 'rose')
  }
}

function pick(e: Event) {
  const id = (e.target as HTMLSelectElement).value
  if (id) openChat(id)
  else fresh()
}

/** "Lucka" / "you" over questions in shared homes. */
function who(m: ChatBubble) {
  if (!props.homeId || !isShared(props.homeId) || !m.user_id) return ''
  if (m.user_id === user.value?.sub) return t('common.you')
  return firstName(props.homeId, m.user_id) ?? t('plant.someoneWhoLeft')
}

const plantName = (id: string) => plants.value.find(p => p.id === id)?.name ?? t('plant.plantFallback')

function describe(a: ChatAction): string[] {
  if (a.type === 'log_care') {
    return [`${t(`care.${a.kind}.verb`)}: ${a.plant_ids.map(plantName).join(', ')}${a.note ? ` – ${a.note}` : ''}`]
  }
  const c = a.changes
  const out: string[] = []
  if (c.water_every_days) out.push(t('chat.change.water', { n: c.water_every_days }, c.water_every_days))
  if (c.location) out.push(t('chat.change.location', { v: c.location }))
  if (c.light) out.push(t('chat.change.light', { v: t(`lights.${c.light}`) }))
  if (c.species) out.push(t('chat.change.species', { v: c.species }))
  if (c.kind) out.push(t('chat.change.kind', { v: t(`kinds.${c.kind}`) }))
  if (c.notes_append) out.push(t('chat.change.notes', { v: c.notes_append }))
  return out
}

const applying = ref<string | null>(null)
async function accept(m: ChatBubble, a: ChatAction) {
  applying.value = a.id
  try {
    await apply(m, a)
    push(t('chat.applied'))
  } catch (e) {
    push(errMsg(e), 'rose')
  } finally {
    applying.value = null
  }
}

const saving = ref<string | null>(null)
async function keep(m: ChatBubble) {
  saving.value = m.id
  try {
    await saveToDiary(m)
    push(t('plant.noteSaved'))
  } catch (e) {
    push(errMsg(e), 'rose')
  } finally {
    saving.value = null
  }
}

/** Answers are plain text; **bold** is the only markup kept. Escaped first, so v-html is safe. */
function format(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/^#{1,6}\s+/gm, '')
}
</script>

<template>
  <section class="flex flex-col gap-3">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="squiggle text-4xl">
        {{ isPlant ? $t('chat.title') : $t('chat.homeTitle') }}
      </h2>
      <button type="button" class="btn btn-water btn-sm" @click="toggle">
        {{ open ? $t('common.close') : (isPlant ? $t('chat.open') : $t('chat.openHome')) }}
      </button>
    </div>

    <div v-if="open" class="card flex flex-col gap-3">
      <!-- earlier chats -->
      <div v-if="chats.length" class="flex flex-wrap items-center gap-2">
        <select class="input min-w-0 flex-1 py-1!" :value="chatId ?? ''" :disabled="busy" :aria-label="$t('chat.earlier')" @change="pick">
          <option value="">
            {{ $t('chat.newChat') }}
          </option>
          <option v-for="c in chats" :key="c.id" :value="c.id">
            {{ formatDay(c.updated_at) }} · {{ c.title || '…' }}
          </option>
        </select>
        <button v-if="chatId" type="button" class="btn btn-sm" :disabled="busy" @click="fresh">
          {{ $t('chat.newChat') }}
        </button>
        <button
          v-if="chatId"
          type="button"
          class="btn btn-ghost btn-sm"
          :disabled="busy"
          :aria-label="$t('chat.deleteChat')"
          :title="$t('chat.deleteChat')"
          @click="removeChat"
        >
          ✕
        </button>
      </div>

      <p v-if="loading" class="text-ink-soft">
        {{ $t('common.loading') }}
      </p>

      <div v-else-if="!messages.length" class="flex flex-col gap-2">
        <p class="text-ink-soft">
          {{ isPlant ? $t('chat.intro', { name: subject }) : $t('chat.introHome', { name: subject }) }}
        </p>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="s in suggestions"
            :key="s"
            type="button"
            class="chip bg-white! text-left whitespace-normal!"
            :disabled="busy"
            @click="send(s)"
          >
            {{ s }}
          </button>
        </div>
      </div>

      <ol v-else ref="list" class="flex max-h-[32rem] flex-col gap-3 overflow-y-auto pr-1" aria-live="polite">
        <li
          v-for="m in messages"
          :key="m.id"
          class="flex max-w-[92%] flex-col gap-1"
          :class="m.role === 'user' ? 'self-end items-end' : 'self-start'"
        >
          <span v-if="m.role === 'user' && who(m)" class="text-xs text-ink-soft">{{ who(m) }}</span>
          <div
            class="sketch px-3 py-2 whitespace-pre-line"
            :class="m.role === 'user' ? 'bg-water-light rotate-[0.4deg]' : 'bg-paper -rotate-[0.2deg]'"
          >
            <template v-if="m.role === 'user'">
              <img v-if="imageUrl(m)" :src="imageUrl(m)!" alt="" class="sketch mb-1 max-h-56 w-auto bg-white">
              <span v-else-if="m.image_path" class="block text-sm text-ink-soft">📷</span>
              <span v-if="m.content">{{ m.content }}</span>
            </template>
            <template v-else>
              <span v-if="!m.content && !m.actions.length" class="text-ink-soft">{{ $t('chat.thinking') }}</span>
              <!-- eslint-disable-next-line vue/no-v-html -->
              <span v-else v-html="format(m.content)" />
            </template>
          </div>

          <!-- proposals -->
          <div
            v-for="a in (m.role === 'assistant' ? m.actions : [])"
            :key="a.id"
            class="note flex flex-col gap-1 px-3! py-2! rotate-[0.3deg]"
          >
            <p v-if="a.type === 'update_plant' && !isPlant" class="font-bold">
              {{ plantName(a.plant_id) }}
            </p>
            <p v-for="d in describe(a)" :key="d">
              {{ d }}
            </p>
            <p v-if="a.reason" class="text-sm text-ink-soft">
              {{ a.reason }}
            </p>
            <div>
              <span v-if="a.applied_at" class="text-sm text-leaf-dark">✓ {{ $t('chat.done') }}</span>
              <button
                v-else
                type="button"
                class="btn btn-leaf btn-sm"
                :disabled="m.pending || applying === a.id"
                @click="accept(m, a)"
              >
                {{ $t('chat.apply') }}
              </button>
            </div>
          </div>

          <div v-if="isPlant && m.role === 'assistant' && !m.pending && m.content.trim()" class="flex">
            <span v-if="m.saved_to_diary_at" class="text-xs text-ink-soft">✓ {{ $t('chat.inDiary') }}</span>
            <button
              v-else
              type="button"
              class="btn btn-ghost btn-sm text-sm!"
              :disabled="saving === m.id"
              @click="keep(m)"
            >
              📓 {{ $t('chat.saveToDiary') }}
            </button>
          </div>
        </li>
      </ol>

      <p v-if="error" class="sketch bg-rose-light px-3 py-2" role="alert">
        {{ error }}
      </p>

      <div v-if="photoPreview" class="flex items-center gap-2">
        <img :src="photoPreview" alt="" class="sketch size-16 bg-white object-cover">
        <button type="button" class="btn btn-ghost btn-sm" :aria-label="$t('chat.removePhoto')" :title="$t('chat.removePhoto')" @click="photo = null">
          ✕
        </button>
      </div>

      <form class="flex items-end gap-2" @submit.prevent="send()">
        <textarea
          ref="input"
          v-model="draft"
          rows="2"
          maxlength="2000"
          class="input flex-1"
          :placeholder="isPlant ? $t('chat.placeholder', { name: subject }) : $t('chat.placeholderHome')"
          :aria-label="isPlant ? $t('chat.placeholder', { name: subject }) : $t('chat.placeholderHome')"
          @keydown="onKey"
        />
        <div class="flex shrink-0 flex-col gap-2">
          <!-- Camera straight away (phones); the other one offers library, files and camera. -->
          <label
            class="btn btn-sun btn-sm hidden px-2! pointer-coarse:inline-flex"
            :class="busy ? 'pointer-events-none opacity-60' : ''"
            :title="$t('chat.takePhoto')"
          >
            <input type="file" accept="image/*" capture="environment" class="sr-only" :disabled="busy" :aria-label="$t('chat.takePhoto')" @change="onPhoto">
            📷
          </label>
          <label
            class="btn btn-sm px-2!"
            :class="busy ? 'pointer-events-none opacity-60' : ''"
            :title="$t('chat.attachPhoto')"
          >
            <input type="file" accept="image/*" class="sr-only" :disabled="busy" :aria-label="$t('chat.attachPhoto')" @change="onPhoto">
            🖼️
          </label>
        </div>
        <button v-if="busy" type="button" class="btn btn-sm shrink-0" @click="stop">
          {{ $t('chat.stop') }}
        </button>
        <button v-else type="submit" class="btn btn-leaf btn-sm shrink-0" :disabled="!draft.trim() && !photo">
          {{ $t('chat.send') }}
        </button>
      </form>
      <p class="text-xs text-ink-soft">
        {{ $t('chat.disclaimer') }}
      </p>
    </div>
  </section>
</template>
