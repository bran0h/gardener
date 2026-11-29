<script setup lang="ts">
const { startLive, refresh, loaded } = usePlants()
const route = useRoute()
/** The floating + lives on the home screen only (phones). */
const onHome = computed(() => route.name === 'index')

// Changes by others in the same home stream in live. A backgrounded app (an
// iPhone Home Screen app especially) can miss some, so catch up on return.
function onVisible() {
  if (document.visibilityState === 'visible' && loaded.value) refresh().catch(() => {})
}

onMounted(() => {
  startLive()
  document.addEventListener('visibilitychange', onVisible)
})
onBeforeUnmount(() => document.removeEventListener('visibilitychange', onVisible))
</script>

<template>
  <div
    class="mx-auto flex min-h-dvh max-w-6xl flex-col px-4 pt-[env(safe-area-inset-top)] sm:px-6 sm:pb-28"
    :class="onHome ? 'pb-[calc(9.5rem+env(safe-area-inset-bottom))]' : 'pb-[calc(5.5rem+env(safe-area-inset-bottom))]'"
  >
    <header class="flex items-center justify-between gap-3 py-4 sm:py-6">
      <div class="flex min-w-0 items-center gap-2 sm:gap-4">
        <NuxtLink to="/" class="flex shrink-0 items-center gap-2" :aria-label="$t('header.homeAria')">
          <PlantDoodle kind="leafy" class="size-12 -rotate-6 text-ink sm:size-14" />
          <span class="hidden font-script text-4xl font-bold sm:inline sm:text-5xl">{{ $t('app.name') }}</span>
        </NuxtLink>
        <HomeSwitcher />
      </div>
      <div class="flex shrink-0 items-center gap-1 sm:gap-2">
        <ReminderBell />
        <NuxtLink to="/plants/new" class="btn btn-leaf hidden sm:inline-flex">
          {{ $t('header.newPlant') }}
        </NuxtLink>
        <UserMenu />
      </div>
    </header>

    <main class="flex-1">
      <slot />
    </main>

    <!-- The assistant: floating button, chats in a dialog. -->
    <AssistantChat />

    <!-- Floating add button on phones, on the home screen. -->
    <NuxtLink
      v-if="onHome"
      to="/plants/new"
      class="btn btn-leaf fixed right-4 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] z-40 size-14 p-0! text-3xl! sm:hidden"
      :aria-label="$t('form.newPlant')"
    >
      +
    </NuxtLink>
  </div>
</template>
