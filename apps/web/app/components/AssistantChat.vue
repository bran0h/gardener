<script setup lang="ts">
import type { Chat, ChatAction } from '~/types/plant'
import type { ChatBubble } from '~/composables/useChat'

/**
 * The assistant: a floating button that opens the home's chats in a dialog.
 * New chats are about the plant on screen, or the whole home elsewhere.
 */
const route = useRoute()
const { plants } = usePlants()
const { current: home, isShared, firstName } = useHomes()
const user = useSupabaseUser()
const { push } = useToast()
const { ask: confirm } = useConfirm()
const { t } = useI18n()
const { formatDay } = useFormat()
const money = useMoney()

// A plant's page and its edit page both chat about that plant.
const PLANT_ROUTES = ['plants-id', 'plants-id-edit']
const pagePlant = computed(() =>
  PLANT_ROUTES.includes(String(route.name)) ? plants.value.find(p => p.id === String(route.params.id)) ?? null : null
)
const homeId = computed(() => pagePlant.value?.home_id ?? home.value?.id ?? null)

const {
  chats, chatId, current, messages, loading, busy, error, allowance,
  load, open: openChat, fresh, remove, ask, stop, apply, saveToDiary, imageUrl
} = useChat(() => ({ homeId: homeId.value, plantId: pagePlant.value?.id ?? null }))

const open = ref(false)
/** Phones show either the list of chats or one chat. */
const showList = ref(false)
const draft = ref('')
const list = ref<HTMLElement | null>(null)
const input = ref<HTMLTextAreaElement | null>(null)

/** What the open chat is about: its plant, or the page's plant for a new one. */
const plantId = computed(() => (chatId.value ? current.value?.plant_id ?? null : pagePlant.value?.id ?? null))
const plantName = (id: string) => plants.value.find(p => p.id === id)?.name ?? t('plant.plantFallback')
const subject = computed(() => (plantId.value ? plantName(plantId.value) : home.value?.name ?? ''))
const chatSubject = (c: Chat) => (c.plant_id ? plantName(c.plant_id) : t('chat.wholeHome'))

const suggestions = computed(() => plantId.value
  ? [t('chat.suggest.watering'), t('chat.suggest.health'), t('chat.suggest.repot')]
  : [t('chat.suggest.attention'), t('chat.suggest.away'), t('chat.suggest.rooms')])

async function show() {
  open.value = true
  showList.value = false
  await load()
  nextTick(() => input.value?.focus())
}

function close() {
  open.value = false
}

// The page behind stays put while the dialog is open.
watch(open, (v) => {
  document.documentElement.style.overflow = v ? 'hidden' : ''
})
// Leaving the page (or switching homes) closes it.
watch(() => [route.fullPath, homeId.value], () => {
  if (open.value) close()
})
onBeforeUnmount(() => {
  stop()
  document.documentElement.style.overflow = ''
})

function startFresh() {
  fresh()
  showList.value = false
  nextTick(() => input.value?.focus())
}

async function pick(id: string) {
  showList.value = false
  await openChat(id)
}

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
watch(() => [messages.value.length, messages.value.at(-1)?.content, open.value], () => {
  nextTick(() => list.value?.scrollTo({ top: list.value.scrollHeight }))
})

async function removeChat(id: string) {
  if (!await confirm({ title: t('chat.deleteTitle'), message: t('chat.deleteText'), confirm: t('common.delete') })) return
  try {
    await remove(id)
  } catch (e) {
    push(errMsg(e), 'rose')
  }
}

/** "Lucka" / "you" over questions in shared homes. */
function who(m: ChatBubble) {
  if (!homeId.value || !isShared(homeId.value) || !m.user_id) return ''
  if (m.user_id === user.value?.sub) return t('common.you')
  return firstName(homeId.value, m.user_id) ?? t('plant.someoneWhoLeft')
}

function describe(a: ChatAction): string[] {
  if (a.type === 'log_care') {
    return [`${t(`care.${a.kind}.verb`)}: ${a.plant_ids.map(plantName).join(', ')}${a.note ? ` – ${a.note}` : ''}`]
  }
  const c = a.changes
  const out: string[] = []
  if (c.water_every_days) out.push(t('chat.change.water', { n: c.water_every_days }, c.water_every_days))
  if (c.water_every_days_winter) out.push(t('chat.change.waterWinter', { n: c.water_every_days_winter }, c.water_every_days_winter))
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
  <!-- Phones: above the + button on the home screen, in the corner elsewhere. Larger screens: bottom right. -->
  <button
    v-if="homeId && !open"
    type="button"
    class="btn btn-water fixed right-4 z-40 size-14 p-0! sm:right-8 sm:bottom-8 sm:size-16"
    :class="route.name === 'index' ? 'bottom-[calc(5.5rem+env(safe-area-inset-bottom))]' : 'bottom-[calc(1.25rem+env(safe-area-inset-bottom))]'"
    :aria-label="$t('chat.fab')"
    :title="$t('chat.fab')"
    @click="show"
  >
    <svg viewBox="0 0 32 32" class="size-8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M5.5 7.5c0-1.6 1.2-2.7 2.8-2.8 5.3-.3 10.4-.2 15.6.1 1.5.1 2.6 1.3 2.6 2.8l-.2 10.2c0 1.5-1.2 2.7-2.7 2.7l-8.9.2-5.6 4.7.6-4.6-1.6-.1c-1.5-.1-2.6-1.3-2.6-2.8z" />
      <path d="M11 11.6c3.3-.2 6.6-.2 10 0M11 15.4c2.3-.1 4.3-.1 6.3 0" />
    </svg>
  </button>

  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="open"
        class="fixed inset-0 z-50 flex items-stretch justify-center bg-ink/40 sm:items-center sm:p-6"
        @click.self="close"
        @keydown.esc="close"
      >
        <div
          class="card-solid flex h-dvh w-full max-w-5xl overflow-hidden p-0! sm:h-[min(88dvh,56rem)]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="chat-title"
        >
          <!-- chats -->
          <aside
            class="w-full shrink-0 flex-col border-ink/20 bg-paper pt-[env(safe-area-inset-top)] sm:flex sm:w-72 sm:border-r-2 sm:border-dashed sm:pt-0"
            :class="showList ? 'flex' : 'hidden'"
          >
            <div class="flex items-center justify-between gap-2 p-4 pb-2">
              <h2 class="font-script text-3xl font-bold">
                {{ $t('chat.chats') }}
              </h2>
              <button type="button" class="btn btn-ghost btn-sm sm:hidden" :aria-label="$t('common.close')" @click="close">
                ✕
              </button>
            </div>
            <div class="px-4 pb-3">
              <button type="button" class="btn btn-leaf btn-sm w-full" :disabled="busy" @click="startFresh">
                {{ $t('chat.newChat') }}
              </button>
              <p class="mt-1 text-center text-xs text-ink-soft">
                {{ $t('chat.about', { name: pagePlant?.name ?? $t('chat.wholeHome') }) }}
              </p>
            </div>
            <ol class="flex-1 overflow-y-auto px-2 pb-4">
              <li v-if="!chats.length && !loading" class="px-2 text-sm text-ink-soft">
                {{ $t('chat.noChats') }}
              </li>
              <li v-for="c in chats" :key="c.id" class="group flex items-center">
                <button
                  type="button"
                  class="min-w-0 flex-1 rounded-sm px-2 py-1.5 text-left hover:bg-sun-light/70"
                  :class="c.id === chatId ? 'bg-sun-light' : ''"
                  :disabled="busy"
                  @click="pick(c.id)"
                >
                  <span class="block truncate">{{ c.title || '…' }}</span>
                  <span class="block truncate text-xs text-ink-soft">{{ chatSubject(c) }} · {{ formatDay(c.updated_at) }}</span>
                </button>
                <button
                  type="button"
                  class="btn btn-ghost btn-sm shrink-0 px-2! opacity-60 group-hover:opacity-100"
                  :disabled="busy"
                  :aria-label="$t('chat.deleteChat')"
                  :title="$t('chat.deleteChat')"
                  @click="removeChat(c.id)"
                >
                  ✕
                </button>
              </li>
            </ol>
            <!-- Today's spending against the daily limit. -->
            <p v-if="allowance" class="border-t-2 border-dashed border-ink/20 px-4 py-3 text-xs text-ink-soft" :class="allowance.spent >= allowance.limit ? 'text-rose!' : ''">
              {{ $t('chat.usage', { spent: money(allowance.spent), limit: money(allowance.limit) }) }}
            </p>
          </aside>

          <!-- the conversation -->
          <section
            class="min-w-0 flex-1 flex-col pt-[env(safe-area-inset-top)] sm:flex sm:pt-0"
            :class="showList ? 'hidden' : 'flex'"
          >
            <header class="flex items-center gap-2 border-b-2 border-dashed border-ink/20 px-4 py-3">
              <button type="button" class="btn btn-icon sm:hidden" :aria-label="$t('chat.chats')" @click="showList = true">
                <DoodleIcon name="menu" />
              </button>
              <div class="min-w-0 flex-1">
                <h2 id="chat-title" class="truncate font-script text-3xl leading-tight font-bold">
                  {{ subject }}
                </h2>
                <p class="truncate text-xs text-ink-soft">
                  {{ current?.title || (plantId ? $t('chat.title') : $t('chat.homeTitle')) }}
                </p>
              </div>
              <button type="button" class="btn btn-ghost btn-sm" :aria-label="$t('common.close')" @click="close">
                ✕
              </button>
            </header>

            <div ref="list" class="flex-1 overflow-y-auto px-4 py-4" aria-live="polite">
              <p v-if="loading" class="text-ink-soft">
                {{ $t('common.loading') }}
              </p>

              <div v-else-if="!messages.length" class="mx-auto flex max-w-md flex-col items-center gap-3 pt-6 text-center">
                <PlantDoodle kind="leafy" class="size-20 -rotate-6 text-ink" />
                <p class="text-ink-soft">
                  {{ plantId ? $t('chat.intro', { name: subject }) : $t('chat.introHome', { name: subject }) }}
                </p>
                <div class="flex flex-col items-center gap-2">
                  <button
                    v-for="s in suggestions"
                    :key="s"
                    type="button"
                    class="chip bg-white! whitespace-normal!"
                    :disabled="busy"
                    @click="send(s)"
                  >
                    {{ s }}
                  </button>
                </div>
              </div>

              <ol v-else class="flex flex-col gap-3">
                <li
                  v-for="m in messages"
                  :key="m.id"
                  class="flex max-w-[88%] flex-col gap-1"
                  :class="m.role === 'user' ? 'self-end items-end' : 'self-start'"
                >
                  <span v-if="m.role === 'user' && who(m)" class="text-xs text-ink-soft">{{ who(m) }}</span>
                  <div
                    class="sketch px-3 py-2 whitespace-pre-line"
                    :class="m.role === 'user' ? 'bg-water-light' : 'bg-paper'"
                  >
                    <template v-if="m.role === 'user'">
                      <img v-if="imageUrl(m)" :src="imageUrl(m)!" alt="" class="sketch mb-1 max-h-56 w-auto bg-white">
                      <DoodleIcon v-else-if="m.image_path" name="image" class="mb-1 text-ink-soft" />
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
                    class="note flex flex-col gap-1 px-3! py-2!"
                  >
                    <p v-if="a.type === 'update_plant' && !plantId" class="font-bold">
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

                  <div v-if="plantId && m.role === 'assistant' && !m.pending && m.content.trim()">
                    <span v-if="m.saved_to_diary_at" class="text-xs text-ink-soft">✓ {{ $t('chat.inDiary') }}</span>
                    <button
                      v-else
                      type="button"
                      class="btn btn-ghost btn-sm text-sm!"
                      :disabled="saving === m.id"
                      @click="keep(m)"
                    >
                      <DoodleIcon name="diary" class="size-4!" /> {{ $t('chat.saveToDiary') }}
                    </button>
                  </div>
                </li>
              </ol>
            </div>

            <footer class="flex flex-col gap-2 border-t-2 border-dashed border-ink/20 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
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
                <!-- Camera straight away (phones); the other one offers library, files and camera. -->
                <label
                  class="btn btn-icon hidden shrink-0 pointer-coarse:inline-flex"
                  :class="busy ? 'pointer-events-none opacity-60' : ''"
                  :title="$t('chat.takePhoto')"
                >
                  <input type="file" accept="image/*" capture="environment" class="sr-only" :disabled="busy" :aria-label="$t('chat.takePhoto')" @change="onPhoto">
                  <DoodleIcon name="camera" />
                </label>
                <label
                  class="btn btn-icon shrink-0"
                  :class="busy ? 'pointer-events-none opacity-60' : ''"
                  :title="$t('chat.attachPhoto')"
                >
                  <input type="file" accept="image/*" class="sr-only" :disabled="busy" :aria-label="$t('chat.attachPhoto')" @change="onPhoto">
                  <DoodleIcon name="image" />
                </label>
                <textarea
                  ref="input"
                  v-model="draft"
                  rows="1"
                  maxlength="2000"
                  class="input max-h-32 flex-1 resize-none field-sizing-content"
                  :placeholder="plantId ? $t('chat.placeholder', { name: subject }) : $t('chat.placeholderHome')"
                  :aria-label="plantId ? $t('chat.placeholder', { name: subject }) : $t('chat.placeholderHome')"
                  @keydown="onKey"
                />
                <button v-if="busy" type="button" class="btn shrink-0" @click="stop">
                  {{ $t('chat.stop') }}
                </button>
                <button v-else type="submit" class="btn btn-leaf shrink-0" :disabled="!draft.trim() && !photo">
                  {{ $t('chat.send') }}
                </button>
              </form>
            </footer>
          </section>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
