/**
 * When a plant needs water: the same rule as the web app (shared/utils/care.ts),
 * on calendar days (yyyy-mm-dd) so callers decide the timezone.
 */

const DAY = 86_400_000

/** Months (1–12) with the winter watering interval: November to February. */
export const WINTER_MONTHS: readonly number[] = [11, 12, 1, 2]

/** A yyyy-mm-dd day as a whole number of days. */
export function dayNumber(isoDate: string): number {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number)
  return Date.UTC(y!, m! - 1, d!) / DAY
}

function monthOf(day: number): number {
  return new Date(day * DAY).getUTCMonth() + 1
}

export function isWinter(isoDate: string): boolean {
  return WINTER_MONTHS.includes(monthOf(dayNumber(isoDate)))
}

export interface Schedule {
  everyDays: number | null
  /** November–February; null waters the same all year. */
  winterEveryDays: number | null
}

/** The interval in force on a day. */
export function intervalOn(s: Schedule, isoDate: string): number | null {
  if (!s.everyDays) return null
  return (isWinter(isoDate) && s.winterEveryDays) || s.everyDays
}

/**
 * Whole days from `today` until water is due: negative when late, 0 for today,
 * null without a schedule; never watered counts as due today. `lastDay` is the
 * day of the last watering, in the same calendar as `today`.
 *
 * The due day is the first day on which the days since watering reach that
 * day's interval: watered on 28 October every 7 days, but every 14 in winter,
 * it is due on 11 November.
 */
export function daysUntilWater(s: Schedule, lastDay: string | null, today: string): number | null {
  if (!s.everyDays) return null
  if (!lastDay) return 0
  const start = dayNumber(lastDay)
  const longest = Math.max(s.everyDays, s.winterEveryDays ?? 0)
  let k = 1
  for (; k < longest; k++) {
    const winter = WINTER_MONTHS.includes(monthOf(start + k))
    if (k >= ((winter && s.winterEveryDays) || s.everyDays)) break
  }
  return start + k - dayNumber(today)
}
