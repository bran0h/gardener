<script setup lang="ts">
import type { Database } from '~/types/database'

definePageMeta({ layout: 'blank' })

/**
 * An invite to the app from an admin: accepting grants the `gardener` role and
 * gives the person their own home. Reachable without the role (see access.global).
 */
const route = useRoute()
const token = String(route.params.token)
const supabase = useSupabaseClient<Database>()
const { reset } = useAccess()
const { refresh, select } = useHomes()
const { push } = useToast()
const { t } = useI18n()

type Preview = Database['public']['Functions']['gardener_app_invite_preview']['Returns'][number]

const invite = ref<Preview | null>(null)
const loading = ref(true)
const joining = ref(false)
const error = ref('')

onMounted(async () => {
  try {
    const { data, error: e } = await supabase.rpc('gardener_app_invite_preview', { invite_token: token })
    if (e) throw e
    invite.value = data[0] ?? null
    if (!invite.value) error.value = t('errors.inviteExpired')
  } catch (e) {
    error.value = errMsg(e)
  } finally {
    loading.value = false
  }
})

async function join() {
  joining.value = true
  try {
    const { data, error: e } = await supabase.rpc('gardener_accept_app_invite', { invite_token: token })
    if (e) throw e
    reset()
    await refresh().catch(() => {})
    select(data)
    push(t('join.welcome'))
    await navigateTo('/')
  } catch (e) {
    error.value = errMsg(e)
  } finally {
    joining.value = false
  }
}
</script>

<template>
  <div class="card tape w-full max-w-sm px-6! py-8! text-center">
    <div class="flex items-end justify-center -space-x-3">
      <PlantDoodle kind="flower" class="size-16 -rotate-6" />
      <PlantDoodle kind="leafy" class="size-24" />
      <PlantDoodle kind="cactus" class="size-16 rotate-6" />
    </div>

    <p v-if="loading" class="mt-4 text-ink-soft">
      {{ $t('invite.opening') }}
    </p>

    <template v-else-if="invite && !error">
      <p class="mt-3 text-lg text-ink-soft">
        {{ $t('join.invitedYou', { name: invite.invited_by || $t('common.someone') }) }}
      </p>
      <h1 class="squiggle mx-auto mt-1 inline-block text-5xl">
        Gardener
      </h1>
      <p class="mt-3 text-ink-soft">
        {{ $t('join.text') }}
      </p>
      <button v-if="!invite.already_in" type="button" class="btn btn-leaf mt-6 w-full text-xl!" :disabled="joining" @click="join">
        {{ joining ? $t('invite.joining') : $t('join.join') }}
      </button>
      <template v-else>
        <p class="mt-6">
          {{ $t('join.alreadyIn') }}
        </p>
        <NuxtLink to="/" class="btn btn-leaf mt-3 w-full">
          {{ $t('invite.goTo') }}
        </NuxtLink>
      </template>
    </template>

    <template v-else>
      <h1 class="mt-3 text-4xl">
        {{ $t('invite.hmm') }}
      </h1>
      <p class="sketch mt-4 bg-rose-light px-3 py-2 text-left" role="alert">
        {{ error }}
      </p>
    </template>
  </div>
</template>
