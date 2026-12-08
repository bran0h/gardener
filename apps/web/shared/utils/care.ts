const DAY = 86_400_000

function startOfDay(d: Date) {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

/** Months (1–12) with the winter watering interval: November to February. */
export const WINTER_MONTHS = [11, 12, 1, 2] as const

export function isWinter(d: Date): boolean {
  return (WINTER_MONTHS as readonly number[]).includes(d.getMonth() + 1)
}

/** The interval that applies on a day: the winter one in winter, when the plant has one. */
export function waterEvery(
  p: { water_every_days: number | null, water_every_days_winter?: number | null },
  on = new Date()
): number | null {
  if (!p.water_every_days) return null
  return (isWinter(on) && p.water_every_days_winter) || p.water_every_days
}

/**
 * Whole days until the next care is due: negative when late, 0 for today,
 * null when the plant has no schedule. Never done counts as due today.
 *
 * With a winter interval, the due day is the first day on which the days since
 * the last care reach the interval of that day's season: watered on 28 October
 * every 7 days, but every 14 in winter, it is due on 11 November.
 */
export function daysUntilDue(
  last: string | null,
  everyDays: number | null,
  now = new Date(),
  winterEveryDays: number | null = null
): number | null {
  if (!everyDays) return null
  if (!last) return 0
  const start = startOfDay(new Date(last))
  const longest = Math.max(everyDays, winterEveryDays ?? 0)
  const day = new Date(start)
  let k = 1
  for (; k < longest; k++) {
    day.setDate(day.getDate() + 1)
    if (k >= ((isWinter(day) && winterEveryDays) || everyDays)) break
  }
  const due = new Date(start)
  due.setDate(due.getDate() + k)
  return Math.round((due.getTime() - startOfDay(now).getTime()) / DAY)
}

/** Days from today until a yyyy-mm-dd date (negative when it has passed). */
export function daysUntilDate(isoDate: string, now = new Date()): number {
  return Math.round((startOfDay(new Date(`${isoDate}T00:00:00`)).getTime() - startOfDay(now).getTime()) / DAY)
}

/**
 * Days until a plant needs water, honouring "skip today": a skipped plant is
 * not due before its snooze date. Null when it has no schedule.
 */
export function plantDue(
  p: {
    last_watered_at: string | null
    water_every_days: number | null
    water_every_days_winter?: number | null
    snoozed_until?: string | null
  },
  now = new Date()
): number | null {
  const days = daysUntilDue(p.last_watered_at, p.water_every_days, now, p.water_every_days_winter ?? null)
  if (days === null || !p.snoozed_until) return days
  return Math.max(days, daysUntilDate(p.snoozed_until, now))
}

/** Tomorrow as yyyy-mm-dd in local time: what "skip today" snoozes until. */
export function tomorrowInput(): string {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export type DueState = 'none' | 'late' | 'today' | 'soon' | 'ok'

export function dueState(days: number | null): DueState {
  if (days === null) return 'none'
  if (days < 0) return 'late'
  if (days === 0) return 'today'
  if (days <= 2) return 'soon'
  return 'ok'
}

/** Whole calendar days from an instant until today (0 = today). */
export function daysSince(iso: string, now = new Date()): number {
  return Math.round((startOfDay(now).getTime() - startOfDay(new Date(iso)).getTime()) / DAY)
}

/** Today as yyyy-mm-dd in local time, for <input type="date">. */
export function todayInput(): string {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** A date input value as a timestamp: now for today, midday for other days. */
export function inputToIso(value: string): string {
  if (!value || value === todayInput()) return new Date().toISOString()
  return new Date(`${value}T12:00:00`).toISOString()
}

/** A small, stable tilt per id so cards look pinned by hand. */
export function tilt(id: string, max = 1.2): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  const deg = ((Math.abs(h) % 1000) / 1000) * max * 2 - max
  return `rotate(${deg.toFixed(2)}deg)`
}
