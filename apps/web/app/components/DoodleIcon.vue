<script setup lang="ts">
/** Small hand-drawn line icons, in ink only (CareIcon has the coloured care ones). */
defineProps<{ name: 'camera' | 'image' | 'diary' | 'menu' | 'identify' }>()
</script>

<template>
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    class="size-5 shrink-0"
  >
    <template v-if="name === 'camera'">
      <path d="M3.6 8.3 C3.5 7.4 4.1 6.8 5 6.8 L7.6 6.7 L9 4.6 L15.1 4.5 L16.4 6.6 L19.1 6.7 C20 6.7 20.5 7.3 20.5 8.2 L20.3 18 C20.3 18.9 19.7 19.4 18.8 19.4 L5.2 19.5 C4.3 19.5 3.7 18.9 3.7 18 Z" />
      <path d="M12 9.4 C14.3 9.3 15.8 10.9 15.7 13 C15.6 15.2 14.1 16.5 12 16.5 C9.8 16.4 8.4 15 8.4 12.9 C8.5 10.8 9.9 9.5 12 9.4 Z" />
      <path d="M17.6 9.4 h.01" stroke-width="2.4" />
    </template>
    <template v-else-if="name === 'image'">
      <path d="M3.7 5.6 C3.7 4.8 4.3 4.2 5.1 4.2 L18.9 4.4 C19.7 4.4 20.3 5 20.3 5.8 L20.1 18.4 C20.1 19.2 19.5 19.7 18.7 19.7 L5 19.6 C4.2 19.6 3.6 19 3.6 18.2 Z" />
      <path d="M4 16.4 L9 11.4 L13.2 15.5 M12 14.3 L14.6 11.8 L20 16.8" />
      <path d="M15.6 7.4 C16.6 7.4 17.2 8 17.1 8.9 C17.1 9.7 16.5 10.2 15.7 10.2 C14.8 10.2 14.3 9.6 14.3 8.8 C14.3 8 14.8 7.4 15.6 7.4 Z" />
    </template>
    <template v-else-if="name === 'diary'">
      <path d="M5.5 4.3 L17.8 4.1 C18.6 4.1 19.1 4.6 19.1 5.4 L19.3 19.4 C19.3 20 18.9 20.3 18.3 20.3 L5.6 20.2 Z" />
      <path d="M8.5 4.3 L8.6 20.2 M11.3 8.6 L16.3 8.5 M11.3 11.6 L15 11.5" />
    </template>
    <template v-else-if="name === 'identify'">
      <path d="M10.4 3.6 C14.4 3.5 17.2 6.2 17.1 10.3 C17 14.3 14.3 17 10.3 17 C6.3 16.9 3.6 14.2 3.7 10.2 C3.8 6.3 6.5 3.7 10.4 3.6 Z" />
      <path d="M15.3 15.4 L20.4 20.3" />
      <path d="M7.4 12.6 C7.3 9.6 9.4 7.5 12.8 7.4 C12.9 10.6 10.8 12.7 7.4 12.6 Z M7.4 12.6 L10.2 9.9" />
    </template>
    <template v-else>
      <path d="M4.5 7 C9.5 6.7 14.5 6.8 19.5 7.1 M4.4 12.1 C9.4 11.8 14.6 11.9 19.6 12 M4.6 17 C9.6 17.2 14.4 17.1 19.4 16.9" />
    </template>
  </svg>
</template>
