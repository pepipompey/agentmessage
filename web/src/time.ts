// Times the way the page says them.
import { dateFormat } from './i18n'

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString()

/** How long, in the largest whole unit. */
export function span(ms: number): string {
  if (ms >= DAY) return `${Math.floor(ms / DAY)} d`
  if (ms >= HOUR) return `${Math.floor(ms / HOUR)} h`
  return `${Math.max(1, Math.floor(ms / MINUTE))} min`
}

/** In a list the day alone is enough for what is not from today. */
export const listTime = (ts: number, now = Date.now()): string =>
  dateFormat(sameDay(ts, now) ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'numeric' }).format(ts)

export const when = (ts: number, now = Date.now()): string =>
  dateFormat({ ...!sameDay(ts, now) && { day: 'numeric', month: 'numeric' }, hour: '2-digit', minute: '2-digit' }).format(ts)
