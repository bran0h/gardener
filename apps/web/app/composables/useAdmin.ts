import type { Database } from '~/types/database'
import type { HomeRole } from '~/types/plant'

export type AppInvite = {
  id: string
  token: string
  note: string | null
  expires_at: string
  used_at: string | null
  created_at: string
  /** Name or email of who accepted it. */
  used_by: string | null
}

export type AdminOverview = {
  defaultLimit: number
  invites: AppInvite[]
  homes: {
    id: string
    name: string
    created_at: string
    plants: number
    members: { user_id: string, role: HomeRole, joined_at: string, name: string | null, email: string | null }[]
  }[]
  people: {
    id: string
    name: string | null
    email: string | null
    avatar_url: string | null
    admin: boolean
    today: number
    todayCalls: number
    month: number
    monthCalls: number
    /** null: the default limit applies. */
    limit: number | null
  }[]
}

/**
 * The admin page: every home and everyone's AI spending, for people holding
 * `admin`. The API checks the role again on every call.
 */
export function useAdmin() {
  const supabase = useSupabaseClient<Database>()
  const { api } = useApi()
  const isAdmin = useState<boolean | null>('is-admin', () => null)

  async function checkAdmin() {
    if (isAdmin.value !== null) return isAdmin.value
    const { data } = await supabase.rpc('has_role', { role_name: 'admin' })
    isAdmin.value = data === true
    return isAdmin.value
  }

  const overview = () => api<AdminOverview>('/admin/overview')
  const renameHome = (id: string, name: string) => api(`/admin/homes/${id}`, { method: 'PATCH', body: { name } })
  const deleteHome = (id: string) => api(`/admin/homes/${id}`, { method: 'DELETE' })
  const setRole = (homeId: string, userId: string, role: HomeRole) =>
    api(`/admin/homes/${homeId}/members/${userId}`, { method: 'PATCH', body: { role } })
  const removeMember = (homeId: string, userId: string) =>
    api(`/admin/homes/${homeId}/members/${userId}`, { method: 'DELETE' })
  const setLimit = (userId: string, dailyUsd: number | null) =>
    api(`/admin/limits/${userId}`, { method: 'PUT', body: { daily_usd: dailyUsd } })

  const createInvite = (note: string | null) =>
    api<Pick<AppInvite, 'id' | 'token' | 'expires_at'>>('/admin/invites', { method: 'POST', body: { note } })
  const deleteInvite = (id: string) => api(`/admin/invites/${id}`, { method: 'DELETE' })
  const joinUrl = (token: string) => `${window.location.origin}/join/${token}`

  return { isAdmin, checkAdmin, overview, createInvite, deleteInvite, joinUrl, renameHome, deleteHome, setRole, removeMember, setLimit }
}
