<script setup lang="ts">
import type { HomeRole } from '~/types/plant'
import type { AdminOverview } from '~/composables/useAdmin'

const { checkAdmin, overview, renameHome, deleteHome, setRole, removeMember, setLimit, createInvite, deleteInvite, joinUrl } = useAdmin()
const { push } = useToast()
const { ask } = useConfirm()
const { t } = useI18n()
const { formatDay } = useFormat()
const money = useMoney()

useHead({ title: () => `${t('admin.title')} · Gardener` })

const data = ref<AdminOverview | null>(null)
const loading = ref(true)
const error = ref('')
const allowed = ref(true)

/** Limit inputs per person (empty = default) and home names being edited. */
const limits = reactive<Record<string, string>>({})
const names = reactive<Record<string, string>>({})

async function reload() {
  try {
    const d = await overview()
    data.value = d
    for (const p of d.people) limits[p.id] = p.limit === null ? '' : String(p.limit)
    for (const h of d.homes) names[h.id] = h.name
  } catch (e) {
    error.value = errMsg(e)
  }
}

onMounted(async () => {
  allowed.value = await checkAdmin()
  if (allowed.value) await reload()
  loading.value = false
})

const busy = ref<string | null>(null)
async function run(key: string, fn: () => Promise<unknown>, done?: string) {
  busy.value = key
  try {
    await fn()
    if (done) push(done)
    await reload()
  } catch (e) {
    push(errMsg(e), 'rose')
  } finally {
    busy.value = null
  }
}

function personName(p: { name: string | null, email: string | null }) {
  return p.name || p.email || '—'
}

function saveLimit(userId: string) {
  const raw = limits[userId]?.trim().replace(',', '.') ?? ''
  const value = raw === '' ? null : Number(raw)
  if (value !== null && (!Number.isFinite(value) || value < 0)) {
    push(t('errors.invalid'), 'rose')
    return
  }
  run(`limit-${userId}`, () => setLimit(userId, value), t('admin.limitSaved'))
}

function resetLimit(userId: string) {
  limits[userId] = ''
  run(`limit-${userId}`, () => setLimit(userId, null), t('admin.limitSaved'))
}

function rename(id: string) {
  const name = names[id]?.trim()
  if (!name) return
  run(`home-${id}`, () => renameHome(id, name), t('admin.saved'))
}

async function destroy(h: AdminOverview['homes'][number]) {
  const ok = await ask({
    title: t('confirm.deleteHomeTitle', { name: h.name }),
    message: t('admin.deleteHomeText', { n: h.plants }, h.plants),
    confirm: t('common.delete'),
    requireText: h.name
  })
  if (ok) run(`home-${h.id}`, () => deleteHome(h.id), t('admin.homeDeleted', { name: h.name }))
}

function changeRole(homeId: string, userId: string, role: HomeRole) {
  run(`member-${homeId}-${userId}`, () => setRole(homeId, userId, role), t('admin.saved'))
}

async function kick(h: AdminOverview['homes'][number], m: AdminOverview['homes'][number]['members'][number]) {
  const ok = await ask({
    title: t('confirm.removePersonTitle', { name: personName(m), home: h.name }),
    message: t('confirm.removePersonText'),
    confirm: t('common.remove')
  })
  if (ok) run(`member-${h.id}-${m.user_id}`, () => removeMember(h.id, m.user_id))
}

// App invites ------------------------------------------------------------------

const inviteNote = ref('')
const now = Date.now()

function inviteState(i: AdminOverview['invites'][number]) {
  if (i.used_at) return 'used'
  return new Date(i.expires_at).getTime() < now ? 'expired' : 'open'
}

async function share(token: string, note: string | null) {
  const url = joinUrl(token)
  // Phones: the share sheet (Messages, WhatsApp…). Elsewhere: the clipboard.
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Gardener', text: t('admin.inviteShareText'), url })
      return
    } catch (e) {
      if ((e as Error).name === 'AbortError') return
    }
  }
  await navigator.clipboard.writeText(url)
  push(note ? t('admin.inviteCopiedFor', { name: note }) : t('admin.inviteCopied'))
}

function newInvite() {
  const note = inviteNote.value.trim() || null
  run('invite-new', async () => {
    const created = await createInvite(note)
    inviteNote.value = ''
    await share(created.token, note).catch(() => {})
  })
}

async function revokeInvite(id: string) {
  if (!await ask({ title: t('confirm.revokeTitle'), message: t('confirm.revokeText'), confirm: t('admin.revoke') })) return
  run(`invite-${id}`, () => deleteInvite(id))
}

const totalToday = computed(() => data.value?.people.reduce((s, p) => s + p.today, 0) ?? 0)
const totalMonth = computed(() => data.value?.people.reduce((s, p) => s + p.month, 0) ?? 0)
</script>

<template>
  <div class="flex flex-col gap-8">
    <NuxtLink to="/" class="text-ink-soft hover:underline">
      {{ $t('plant.allPlants') }}
    </NuxtLink>
    <h1 class="text-6xl">
      {{ $t('admin.title') }}
    </h1>

    <p v-if="loading" class="text-ink-soft">
      {{ $t('common.loading') }}
    </p>
    <p v-else-if="!allowed" class="sketch bg-rose-light px-4 py-3" role="alert">
      {{ $t('admin.notAdmin') }}
    </p>
    <p v-else-if="error" class="sketch bg-rose-light px-4 py-3" role="alert">
      {{ error }}
    </p>

    <template v-else-if="data">
      <!-- invites to the app -->
      <section class="flex flex-col gap-4">
        <h2 class="squiggle self-start text-4xl">
          {{ $t('admin.invites') }}
        </h2>
        <p class="text-sm text-ink-soft">
          {{ $t('admin.invitesHint') }}
        </p>
        <form class="flex max-w-xl gap-2" @submit.prevent="newInvite">
          <input
            v-model="inviteNote"
            class="input"
            maxlength="80"
            :placeholder="$t('admin.inviteNote')"
            :aria-label="$t('admin.inviteNote')"
          >
          <button type="submit" class="btn btn-leaf shrink-0" :disabled="busy === 'invite-new'">
            {{ $t('admin.inviteCreate') }}
          </button>
        </form>

        <ul v-if="data.invites.length" class="flex max-w-3xl flex-col divide-y-2 divide-dashed divide-ink/15">
          <li v-for="i in data.invites" :key="i.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
            <div class="min-w-0 flex-1 basis-48">
              <p class="truncate">
                {{ i.note || $t('admin.inviteNoNote') }}
              </p>
              <p class="text-sm text-ink-soft">
                <template v-if="inviteState(i) === 'used'">
                  {{ $t('admin.inviteUsed', { name: i.used_by || $t('common.someone'), date: formatDay(i.used_at!) }) }}
                </template>
                <template v-else-if="inviteState(i) === 'expired'">
                  {{ $t('admin.inviteExpired') }}
                </template>
                <template v-else>
                  {{ $t('admin.inviteOpen', { date: formatDay(i.expires_at) }) }}
                </template>
              </p>
            </div>
            <template v-if="inviteState(i) === 'open'">
              <button type="button" class="btn btn-sm" @click="share(i.token, i.note)">
                {{ $t('admin.inviteShare') }}
              </button>
              <button type="button" class="btn btn-ghost btn-sm" :disabled="busy === `invite-${i.id}`" @click="revokeInvite(i.id)">
                {{ $t('admin.revoke') }}
              </button>
            </template>
          </li>
        </ul>
      </section>

      <!-- AI spending and limits -->
      <section class="flex flex-col gap-4">
        <div class="flex flex-wrap items-end justify-between gap-2">
          <h2 class="squiggle text-4xl">
            {{ $t('admin.ai') }}
          </h2>
          <p class="text-ink-soft">
            {{ $t('admin.totals', { today: money(totalToday), month: money(totalMonth) }) }}
          </p>
        </div>
        <p class="text-sm text-ink-soft">
          {{ $t('admin.limitHint', { limit: money(data.defaultLimit) }) }}
        </p>

        <ul class="flex flex-col gap-3">
          <li v-for="p in data.people" :key="p.id" class="card flex flex-wrap items-center gap-x-6 gap-y-3">
            <div class="flex min-w-0 flex-1 basis-56 items-center gap-3">
              <img v-if="p.avatar_url" :src="p.avatar_url" alt="" class="sketch size-10 shrink-0 object-cover" referrerpolicy="no-referrer">
              <span v-else class="sketch flex size-10 shrink-0 items-center justify-center bg-leaf-light font-script text-xl font-bold">
                {{ personName(p).charAt(0).toUpperCase() }}
              </span>
              <div class="min-w-0">
                <p class="truncate">
                  {{ personName(p) }}
                  <span v-if="p.admin" class="chip ml-1 bg-sun-light! text-xs!">admin</span>
                </p>
                <p v-if="p.name && p.email" class="truncate text-sm text-ink-soft">
                  {{ p.email }}
                </p>
              </div>
            </div>

            <div class="text-sm">
              <p>
                <span class="text-ink-soft">{{ $t('admin.today') }}</span>
                <span :class="p.today >= (p.limit ?? data.defaultLimit) ? 'font-bold text-rose' : ''">
                  {{ money(p.today) }} / {{ money(p.limit ?? data.defaultLimit) }}
                </span>
                <span class="text-ink-soft"> · {{ $t('admin.calls', { n: p.todayCalls }, p.todayCalls) }}</span>
              </p>
              <p>
                <span class="text-ink-soft">{{ $t('admin.month') }}</span>
                {{ money(p.month) }}
                <span class="text-ink-soft"> · {{ $t('admin.calls', { n: p.monthCalls }, p.monthCalls) }}</span>
              </p>
            </div>

            <form class="flex items-center gap-2" @submit.prevent="saveLimit(p.id)">
              <label :for="`limit-${p.id}`" class="text-sm text-ink-soft">{{ $t('admin.limit') }}</label>
              <input
                :id="`limit-${p.id}`"
                v-model="limits[p.id]"
                inputmode="decimal"
                class="input w-24!"
                :placeholder="String(data.defaultLimit)"
              >
              <button type="submit" class="btn btn-sm" :disabled="busy === `limit-${p.id}`">
                {{ $t('common.save') }}
              </button>
              <button
                v-if="p.limit !== null"
                type="button"
                class="btn btn-ghost btn-sm"
                :disabled="busy === `limit-${p.id}`"
                :title="$t('admin.useDefault')"
                @click="resetLimit(p.id)"
              >
                {{ $t('admin.useDefault') }}
              </button>
            </form>
          </li>
        </ul>
      </section>

      <!-- every home -->
      <section class="flex flex-col gap-4">
        <h2 class="squiggle self-start text-4xl">
          {{ $t('admin.homes') }} <span class="text-2xl text-ink-soft">({{ data.homes.length }})</span>
        </h2>

        <div class="grid gap-4 md:grid-cols-2">
          <article v-for="h in data.homes" :key="h.id" class="card flex flex-col gap-3">
            <form class="flex items-center gap-2" @submit.prevent="rename(h.id)">
              <input v-model="names[h.id]" class="input text-xl!" maxlength="60" :aria-label="$t('admin.homeName')">
              <button
                v-if="names[h.id]?.trim() && names[h.id]?.trim() !== h.name"
                type="submit"
                class="btn btn-sm shrink-0"
                :disabled="busy === `home-${h.id}`"
              >
                {{ $t('common.save') }}
              </button>
            </form>
            <p class="text-sm text-ink-soft">
              {{ $t('admin.homeFacts', { n: h.plants, date: formatDay(h.created_at) }, h.plants) }}
            </p>

            <ul class="flex flex-col divide-y-2 divide-dashed divide-ink/15">
              <li v-for="m in h.members" :key="m.user_id" class="flex items-center gap-2 py-1.5">
                <span class="min-w-0 flex-1 truncate">{{ personName(m) }}</span>
                <select
                  class="input w-auto! py-0!"
                  :value="m.role"
                  :disabled="busy === `member-${h.id}-${m.user_id}`"
                  :aria-label="$t('admin.role')"
                  @change="changeRole(h.id, m.user_id, ($event.target as HTMLSelectElement).value as HomeRole)"
                >
                  <option value="owner">
                    {{ $t('admin.owner') }}
                  </option>
                  <option value="member">
                    {{ $t('admin.member') }}
                  </option>
                </select>
                <button
                  type="button"
                  class="btn btn-ghost btn-sm btn-icon"
                  :disabled="busy === `member-${h.id}-${m.user_id}`"
                  :aria-label="$t('common.remove')"
                  :title="$t('common.remove')"
                  @click="kick(h, m)"
                >
                  ✕
                </button>
              </li>
              <li v-if="!h.members.length" class="py-1.5 text-sm text-ink-soft">
                {{ $t('admin.noMembers') }}
              </li>
            </ul>

            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-danger btn-sm" :disabled="busy === `home-${h.id}`" @click="destroy(h)">
                {{ $t('common.delete') }}
              </button>
            </div>
          </article>
        </div>
      </section>
    </template>
  </div>
</template>
