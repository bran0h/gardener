export const PLANT_KINDS = ['leafy', 'succulent', 'cactus', 'flower', 'herb', 'hanging', 'tree'] as const
export type PlantKind = typeof PLANT_KINDS[number]

export const LIGHTS = ['low', 'medium', 'bright'] as const
export type Light = typeof LIGHTS[number]

export const CARE_KINDS = ['water', 'skip', 'repot', 'prune', 'mist', 'note'] as const
export type CareKind = typeof CARE_KINDS[number]

/** Kinds you can write into the diary by hand (skip has its own button). */
export const LOGGABLE_KINDS = ['water', 'repot', 'prune', 'mist', 'note'] as const satisfies readonly CareKind[]

export type Plant = {
  id: string
  /** Who added it. Access is by home. */
  user_id: string
  home_id: string
  name: string
  species: string | null
  kind: PlantKind
  location: string | null
  light: Light | null
  water_every_days: number | null
  /** November–February; null waters the same all year. */
  water_every_days_winter: number | null
  last_watered_at: string | null
  /** Who logged the latest watering. */
  last_watered_by: string | null
  /** yyyy-mm-dd: "soil still wet", not due again before this day. */
  snoozed_until: string | null
  photo_path: string | null
  notes: string | null
  acquired_on: string | null
  created_at: string
  updated_at: string
}

/** What the form writes. The last_* dates follow the care log and are never written directly. */
export type PlantInput = Pick<Plant,
  'home_id' | 'name' | 'species' | 'kind' | 'location' | 'light' | 'water_every_days'
  | 'water_every_days_winter' | 'photo_path' | 'notes' | 'acquired_on'>

export type CareLog = {
  id: string
  plant_id: string
  user_id: string
  kind: CareKind
  note: string | null
  done_at: string
  created_at: string
}

/** A device that asked for reminders. The API marks last_reminded_on / last_sent_at. */
export type PushSubscriptionRow = {
  id: string
  user_id: string
  endpoint: string
  p256dh: string
  auth: string
  remind_hour: number
  timezone: string
  locale: 'en' | 'sk'
  user_agent: string | null
  last_reminded_on: string | null
  last_sent_at: string | null
  created_at: string
}

export type HomeRole = 'owner' | 'member'

export type HomeRow = {
  id: string
  name: string
  created_by: string | null
  created_at: string
  updated_at: string
}

/** A home as the signed-in person sees it, with their own role in it. */
export type Home = HomeRow & { role: HomeRole }

export type HomeMemberRow = {
  home_id: string
  user_id: string
  role: HomeRole
  joined_at: string
}

/** Someone in a home, with the name and avatar from their profile. */
export type HomePerson = {
  user_id: string
  role: HomeRole
  joined_at: string
  full_name: string | null
  avatar_url: string | null
  email: string | null
}

export type HomeInvite = {
  id: string
  home_id: string
  token: string
  created_by: string | null
  expires_at: string
  created_at: string
}

export type InvitePreview = {
  home_id: string
  home_name: string
  invited_by: string | null
  expires_at: string
  already_member: boolean
}

/** One photo in a plant's timeline (the plant's photo_path is the cover). */
export type PlantPhoto = {
  id: string
  plant_id: string
  path: string
  taken_at: string
  created_by: string | null
  created_at: string
}

/** A conversation with the assistant: about one plant, or the whole home (plant_id null). */
export type Chat = {
  id: string
  home_id: string
  plant_id: string | null
  title: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

/** Something the assistant proposed; it happens only when someone accepts it. */
export type ChatAction =
  | {
    id: string
    type: 'update_plant'
    plant_id: string
    changes: Partial<Pick<Plant, 'water_every_days' | 'water_every_days_winter' | 'location' | 'light' | 'species' | 'kind'>> & {
      /** Added to the plant's notes as they are when accepted. */
      notes_append?: string
    }
    reason: string
    applied_at: string | null
  }
  | {
    id: string
    type: 'log_care'
    plant_ids: string[]
    kind: CareKind
    note: string | null
    reason: string
    applied_at: string | null
  }

export type ChatMessageRow = {
  id: string
  chat_id: string
  /** Who asked (on an answer: whose question it answers). */
  user_id: string | null
  role: 'user' | 'assistant'
  content: string
  image_path: string | null
  actions: ChatAction[]
  saved_to_diary_at: string | null
  created_at: string
}
