<script setup lang="ts">
import {
  LIGHTS, PLANT_KINDS,
  type Light, type Plant, type PlantInput, type PlantKind
} from '~/types/plant'

const props = defineProps<{ plant?: Plant | null }>()
const emit = defineEmits<{ saved: [plant: Plant] }>()
const { t } = useI18n()

const { homePlants: plants, ensureLoaded, savePlant, uploadPhoto, removePhoto, addToTimeline, logCare, photoUrl } = usePlants()
const { ensure: ensureHomes, current: home } = useHomes()
onMounted(() => {
  ensureLoaded().catch(() => {})
  ensureHomes().catch(() => {})
})

const isNew = computed(() => !props.plant)
const p = props.plant

const form = reactive({
  name: p?.name ?? '',
  species: p?.species ?? '',
  kind: (p?.kind ?? 'leafy') as PlantKind,
  location: p?.location ?? '',
  light: (p?.light ?? 'medium') as Light | null,
  water_every_days: (p ? p.water_every_days : 7) as number | string | null,
  water_every_days_winter: (p?.water_every_days_winter ?? null) as number | string | null,
  acquired_on: p?.acquired_on ?? '',
  notes: p?.notes ?? ''
})
const lastWatered = ref(todayInput())

const WATER_PRESETS = [3, 7, 10, 14, 21, 30]
const WINTER_PRESETS = [7, 14, 21, 30]

// Winter (November–February) can have its own, usually longer, interval.
const winterOn = ref(!!p?.water_every_days_winter)
function toggleWinter() {
  winterOn.value = !winterOn.value
  if (winterOn.value && !days(form.water_every_days_winter)) {
    const summer = days(form.water_every_days)
    form.water_every_days_winter = summer ? Math.min(365, summer * 2) : 14
  }
}

const rooms = computed(() =>
  [...new Set(plants.value.map(x => x.location).filter((x): x is string => !!x))].sort()
)

const photoFile = ref<File | null>(null)
const photoPreview = ref<string | null>(photoUrl(p))
const dropPhoto = ref(false)
let objectUrl: string | null = null

function onPhoto(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  objectUrl = URL.createObjectURL(file)
  photoFile.value = file
  photoPreview.value = objectUrl
  dropPhoto.value = false
}

function clearPhoto() {
  photoFile.value = null
  photoPreview.value = null
  dropPhoto.value = !!p?.photo_path
}

onBeforeUnmount(() => {
  if (objectUrl) URL.revokeObjectURL(objectUrl)
})

// Recognising the plant in the photo (the API asks Pl@ntNet and the model) ---------------------

type Guess = {
  name: string | null
  species: string | null
  kind: PlantKind | null
  light: Light | null
  water_every_days: number | null
  water_every_days_winter: number | null
  notes: string | null
  confidence: number | null
  /** Other likely species (botanical names), best first. */
  alternatives?: string[]
  /** Who named the species: Pl@ntNet, or the language model alone. */
  source?: 'plantnet' | 'model'
}

const { api } = useApi()
const { locale } = useI18n()
const identifying = ref(false)
const guess = ref<Guess | null>(null)
const identifyError = ref('')

async function identify() {
  if (!photoPreview.value) return
  identifying.value = true
  identifyError.value = ''
  try {
    const source = photoFile.value ?? await (await fetch(photoPreview.value)).blob()
    const image = await blobToDataUrl(await shrinkImage(source, 1600, 0.88))
    const g = await api<Guess>('/ai/identify', {
      method: 'POST',
      body: { image, locale: locale.value === 'sk' ? 'sk' : 'en', home_id: home.value?.id }
    })
    // Fills what it knows; a name or notes someone already wrote stay.
    if (g.name && !form.name.trim()) form.name = g.name
    if (g.species) form.species = g.species
    if (g.kind) form.kind = g.kind
    if (g.light) form.light = g.light
    if (g.water_every_days) form.water_every_days = g.water_every_days
    if (g.water_every_days_winter && g.water_every_days_winter !== g.water_every_days) {
      form.water_every_days_winter = g.water_every_days_winter
      winterOn.value = true
    }
    if (g.notes && !form.notes.trim()) form.notes = g.notes
    guess.value = g
  } catch (e) {
    identifyError.value = errMsg(e)
  } finally {
    identifying.value = false
  }
}

function blank(v: string) {
  const t = v.trim()
  return t ? t : null
}

function days(v: number | string | null) {
  if (v === null || v === '') return null
  const n = Math.round(Number(v))
  return Number.isFinite(n) && n >= 1 ? n : null
}

const saving = ref(false)
const error = ref('')

async function submit() {
  if (!form.name.trim()) {
    error.value = t('form.needsName')
    return
  }
  saving.value = true
  error.value = ''
  let uploaded: string | null = null
  try {
    let photo_path = p?.photo_path ?? null
    if (photoFile.value) {
      uploaded = await uploadPhoto(photoFile.value)
      photo_path = uploaded
    } else if (dropPhoto.value) {
      photo_path = null
    }

    const homeId = p?.home_id ?? home.value?.id
    if (!homeId) throw new Error('errors.noHome')

    const input: PlantInput = {
      home_id: homeId,
      name: form.name.trim(),
      species: blank(form.species),
      kind: form.kind,
      location: blank(form.location),
      light: form.light,
      water_every_days: days(form.water_every_days),
      water_every_days_winter: winterOn.value && days(form.water_every_days) ? days(form.water_every_days_winter) : null,
      acquired_on: form.acquired_on || null,
      notes: blank(form.notes),
      photo_path
    }
    const saved = await savePlant(input, p?.id)
    uploaded = null

    // A new photo joins the plant's timeline; earlier ones stay there.
    if (saved.photo_path && saved.photo_path !== p?.photo_path) {
      await addToTimeline(saved.id, saved.photo_path).catch(() => {})
    }
    if (!p && lastWatered.value && saved.water_every_days) {
      await logCare([saved.id], 'water', { doneAt: inputToIso(lastWatered.value) })
    }
    emit('saved', saved)
  } catch (e) {
    if (uploaded) removePhoto(uploaded).catch(() => {})
    error.value = errMsg(e)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <form class="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] md:gap-8" @submit.prevent="submit">
    <!-- left: photo + kind -->
    <div class="flex flex-col gap-5">
      <div class="card tape flex flex-col items-center gap-3">
        <PlantPicture
          :src="photoPreview"
          :kind="form.kind"
          :alt="form.name || $t('form.newPlant')"
          class="aspect-square w-full max-w-72"
        />
        <div class="flex flex-wrap justify-center gap-2">
          <label class="btn btn-sun btn-sm">
            <input type="file" accept="image/*" class="sr-only" @change="onPhoto">
            {{ photoPreview ? $t('form.changePhoto') : $t('form.addPhoto') }}
          </label>
          <button v-if="photoPreview" type="button" class="btn btn-ghost btn-sm" @click="clearPhoto">
            {{ $t('common.remove') }}
          </button>
        </div>
        <button
          v-if="photoPreview"
          type="button"
          class="btn btn-water btn-sm"
          :disabled="identifying"
          @click="identify"
        >
          <DoodleIcon name="identify" class="size-4!" />
          {{ identifying ? $t('form.identifying') : $t('form.identify') }}
        </button>
        <p v-if="identifyError" class="text-center text-sm text-rose" role="alert">
          {{ identifyError }}
        </p>
        <p v-else-if="guess" class="text-center text-sm text-ink-soft">
          {{ $t('form.identified', { species: guess.species ?? guess.name ?? '?' }) }}
          <template v-if="guess.confidence !== null">
            ({{ $t('form.confidence', { n: Math.round(guess.confidence * 100) }) }})
          </template>
          <template v-if="guess.alternatives?.length">
            <br>{{ $t('form.alternatives', { list: guess.alternatives.join(', ') }) }}
          </template>
        </p>
      </div>

      <fieldset>
        <legend class="field-label">
          {{ $t('form.whatKind') }}
        </legend>
        <div class="grid grid-cols-4 gap-2">
          <button
            v-for="k in PLANT_KINDS"
            :key="k"
            type="button"
            class="sketch flex flex-col items-center px-1 pt-1 pb-0.5 text-sm transition"
            :class="form.kind === k ? 'bg-leaf-light shadow-sketch-sm' : 'bg-white/70 opacity-75 hover:opacity-100'"
            :aria-pressed="form.kind === k"
            @click="form.kind = k"
          >
            <PlantDoodle :kind="k" class="size-12" />
            {{ $t(`kinds.${k}`) }}
          </button>
        </div>
      </fieldset>
    </div>

    <!-- right: details -->
    <div class="flex flex-col gap-5">
      <div>
        <label for="name" class="field-label">{{ $t('form.name') }}</label>
        <input
          id="name"
          v-model="form.name"
          class="input text-xl!"
          :placeholder="$t('form.namePlaceholder')"
          maxlength="80"
          required
          autocomplete="off"
        >
      </div>

      <div class="grid gap-5 sm:grid-cols-2">
        <div>
          <label for="species" class="field-label">{{ $t('form.species') }}</label>
          <input
            id="species"
            v-model="form.species"
            class="input"
            :placeholder="$t('form.speciesPlaceholder')"
            maxlength="120"
          >
        </div>
        <div>
          <label for="location" class="field-label">{{ $t('form.where') }}</label>
          <input
            id="location"
            v-model="form.location"
            class="input"
            list="rooms"
            :placeholder="$t('form.wherePlaceholder')"
            maxlength="60"
          >
          <datalist id="rooms">
            <option v-for="r in rooms" :key="r" :value="r" />
          </datalist>
        </div>
      </div>

      <fieldset>
        <legend class="field-label">
          {{ $t('form.light') }}
        </legend>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="l in LIGHTS"
            :key="l"
            type="button"
            class="btn btn-sm"
            :class="form.light === l ? 'btn-sun' : 'opacity-75'"
            :aria-pressed="form.light === l"
            @click="form.light = form.light === l ? null : l"
          >
            {{ $t(`lights.${l}`) }}
          </button>
        </div>
      </fieldset>

      <div class="note -rotate-[0.6deg]">
        <label for="water" class="field-label flex items-center gap-2">
          <CareIcon kind="water" class="size-6!" /> {{ $t('form.waterEvery') }}
        </label>
        <div class="flex flex-wrap items-center gap-2">
          <input
            id="water"
            v-model.number="form.water_every_days"
            type="number"
            min="1"
            max="365"
            class="input w-24!"
            placeholder="–"
          >
          <span>{{ $t('form.days') }}</span>
          <span class="mx-1 text-ink-soft">{{ $t('form.or') }}</span>
          <button
            v-for="d in WATER_PRESETS"
            :key="d"
            type="button"
            class="chip"
            :class="form.water_every_days === d ? 'bg-water-light!' : 'bg-white!'"
            @click="form.water_every_days = d"
          >
            {{ d }}
          </button>
        </div>
        <p class="mt-1 text-sm text-ink-soft">
          {{ $t('form.noSchedule') }}
        </p>

        <div v-if="days(form.water_every_days)" class="mt-3">
          <button
            type="button"
            class="btn btn-sm"
            :class="winterOn ? 'btn-water' : 'opacity-75'"
            :aria-pressed="winterOn"
            @click="toggleWinter"
          >
            ❄️ {{ $t('form.winterDifferent') }}
          </button>
          <div v-if="winterOn" class="mt-2 flex flex-wrap items-center gap-2">
            <label for="water-winter">{{ $t('form.winterEvery') }}</label>
            <input
              id="water-winter"
              v-model.number="form.water_every_days_winter"
              type="number"
              min="1"
              max="365"
              class="input w-24!"
              placeholder="–"
            >
            <span>{{ $t('form.days') }}</span>
            <span class="mx-1 text-ink-soft">{{ $t('form.or') }}</span>
            <button
              v-for="d in WINTER_PRESETS"
              :key="d"
              type="button"
              class="chip"
              :class="form.water_every_days_winter === d ? 'bg-water-light!' : 'bg-white!'"
              @click="form.water_every_days_winter = d"
            >
              {{ d }}
            </button>
          </div>
          <p class="mt-1 text-sm text-ink-soft">
            {{ $t('form.winterHint') }}
          </p>
        </div>

        <div v-if="isNew && form.water_every_days" class="mt-3">
          <label for="last-watered" class="text-lg">{{ $t('form.lastWateredOn') }}</label>
          <DatePicker
            id="last-watered"
            v-model="lastWatered"
            :max="todayInput()"
            class="mt-1 sm:w-80"
          />
        </div>
      </div>

      <div class="grid gap-5 sm:grid-cols-2">
        <div>
          <label for="acquired" class="field-label">{{ $t('form.gotItOn') }}</label>
          <DatePicker
            id="acquired"
            v-model="form.acquired_on"
            :max="todayInput()"
            :quick="false"
            clearable
            :placeholder="$t('form.notSure')"
          />
        </div>
      </div>

      <div>
        <label for="notes" class="field-label">{{ $t('form.notes') }}</label>
        <textarea
          id="notes"
          v-model="form.notes"
          rows="4"
          class="input"
          maxlength="4000"
          :placeholder="$t('form.notesPlaceholder')"
        />
      </div>

      <p v-if="error" class="sketch bg-rose-light px-3 py-2" role="alert">
        {{ error }}
      </p>

      <div class="flex flex-wrap items-center gap-3">
        <button type="submit" class="btn btn-leaf text-xl!" :disabled="saving">
          {{ saving ? $t('form.saving') : isNew ? $t('form.plantIt') : $t('form.saveChanges') }}
        </button>
        <NuxtLink :to="p ? `/plants/${p.id}` : '/'" class="btn btn-ghost">
          {{ $t('common.cancel') }}
        </NuxtLink>
      </div>
    </div>
  </form>
</template>
