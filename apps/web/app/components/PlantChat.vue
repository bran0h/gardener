<script setup lang="ts">
import type { Plant } from '~/types/plant'

const props = defineProps<{ plant: Plant }>()

const { messages, busy, error, ask, stop, reset } = usePlantChat(props.plant.id)
const { t } = useI18n()

const open = ref(messages.value.length > 0)
const draft = ref('')
const list = ref<HTMLElement | null>(null)
const input = ref<HTMLTextAreaElement | null>(null)

const suggestions = computed(() => [
  t('chat.suggest.watering'),
  t('chat.suggest.health'),
  t('chat.suggest.repot')
])

async function send(text = draft.value) {
  if (!text.trim() || busy.value) return
  draft.value = ''
  await ask(text)
  input.value?.focus()
}

// Enter sends, Shift+Enter makes a new line (phones keep their return key).
function onKey(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(pointer: fine)').matches) {
    e.preventDefault()
    send()
  }
}

// Follow the answer while it streams in.
watch(() => messages.value.at(-1)?.content, () => {
  nextTick(() => list.value?.scrollTo({ top: list.value.scrollHeight }))
})

watch(open, (v) => {
  if (v) nextTick(() => input.value?.focus())
})

onBeforeUnmount(stop)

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
    <div class="flex items-center justify-between gap-2">
      <h2 class="squiggle text-4xl">
        {{ $t('chat.title') }}
      </h2>
      <div class="flex gap-2">
        <button
          v-if="open && messages.length"
          type="button"
          class="btn btn-ghost btn-sm"
          :disabled="busy"
          @click="reset"
        >
          {{ $t('chat.newChat') }}
        </button>
        <button type="button" class="btn btn-water btn-sm" @click="open = !open">
          {{ open ? $t('common.close') : $t('chat.open') }}
        </button>
      </div>
    </div>

    <div v-if="open" class="card flex flex-col gap-3">
      <div v-if="!messages.length" class="flex flex-col gap-2">
        <p class="text-ink-soft">
          {{ $t('chat.intro', { name: plant.name }) }}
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

      <ol v-else ref="list" class="flex max-h-[28rem] flex-col gap-3 overflow-y-auto pr-1" aria-live="polite">
        <li
          v-for="(m, i) in messages"
          :key="i"
          class="sketch max-w-[90%] px-3 py-2 whitespace-pre-line"
          :class="m.role === 'user' ? 'self-end bg-water-light rotate-[0.4deg]' : 'self-start bg-paper -rotate-[0.2deg]'"
        >
          <span v-if="m.role === 'assistant' && !m.content" class="text-ink-soft">{{ $t('chat.thinking') }}</span>
          <!-- eslint-disable-next-line vue/no-v-html -->
          <span v-else-if="m.role === 'assistant'" v-html="format(m.content)" />
          <span v-else>{{ m.content }}</span>
        </li>
      </ol>

      <p v-if="error" class="sketch bg-rose-light px-3 py-2" role="alert">
        {{ error }}
      </p>

      <form class="flex items-end gap-2" @submit.prevent="send()">
        <textarea
          ref="input"
          v-model="draft"
          rows="2"
          maxlength="2000"
          class="input flex-1"
          :placeholder="$t('chat.placeholder', { name: plant.name })"
          :aria-label="$t('chat.placeholder', { name: plant.name })"
          @keydown="onKey"
        />
        <button v-if="busy" type="button" class="btn btn-sm shrink-0" @click="stop">
          {{ $t('chat.stop') }}
        </button>
        <button v-else type="submit" class="btn btn-leaf btn-sm shrink-0" :disabled="!draft.trim()">
          {{ $t('chat.send') }}
        </button>
      </form>
      <p class="text-xs text-ink-soft">
        {{ $t('chat.disclaimer') }}
      </p>
    </div>
  </section>
</template>
