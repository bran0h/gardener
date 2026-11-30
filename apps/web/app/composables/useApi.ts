/**
 * Calls the Adonis API (apps/api) as the signed-in person. Errors carry the
 * API's translation key in data.error, which errMsg() understands.
 */
export function useApi() {
  const supabase = useSupabaseClient()
  const base = useRuntimeConfig().public.apiUrl.replace(/\/$/, '')

  async function token() {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) throw new Error('errors.signInFirst')
    return session.access_token
  }

  async function api<T>(path: string, options: { method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: Record<string, unknown> } = {}) {
    return await $fetch<T>(`${base}${path}`, {
      method: options.method ?? 'GET',
      body: options.body,
      headers: { authorization: `Bearer ${await token()}` }
    })
  }

  return { api, base, token }
}

/** What someone may still spend on the assistant today, in USD. */
export type Allowance = { spent: number, limit: number, custom: boolean }

/** "$0.12" in the person's language. */
export function useMoney() {
  const { locale } = useI18n()
  return (usd: number) => new Intl.NumberFormat(locale.value === 'sk' ? 'sk-SK' : 'en-GB', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: usd > 0 && usd < 0.01 ? 4 : 2
  }).format(usd)
}
