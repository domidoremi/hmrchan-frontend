import type { ScheduleResponse } from '@/api/scheduleService'

const RFC3339 =
  /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,9}))?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/
const FIXED_ZONE = /^UTC([+-])([01]\d|2[0-3]):([0-5]\d)$/

export function parseScheduleInstant(value: unknown) {
  if (typeof value !== 'string') return null
  const fields = RFC3339.exec(value)
  const day = fields?.[1]
  if (!day) return null
  const utcDay = new Date(day)
  if (!Number.isFinite(utcDay.getTime()) || !utcDay.toISOString().startsWith(day)) return null
  const date = new Date(value)
  const subMillisecond = (fields?.[2] ?? '').slice(3).padEnd(6, '0')
  return { date, subMillisecond }
}

function matchingInstant(stored: string, snapshot: unknown): Date | null {
  const row = parseScheduleInstant(stored)
  const marker = parseScheduleInstant(snapshot)
  if (row && marker && +row.date === +marker.date && row.subMillisecond === marker.subMillisecond) {
    return row.date
  }
  return null
}

function sourceDayFormatter(zone: string) {
  const fixed = FIXED_ZONE.exec(zone)
  const offset = fixed
    ? (fixed[1] === '-' ? -1 : 1) * (Number(fixed[2]) * 60 + Number(fixed[3])) * 60_000
    : 0
  const formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: fixed ? 'UTC' : zone })
  return (date: Date) => formatter.format(date.getTime() + offset)
}

// Match the Go calendar's versioned source snapshot against the current row.
export function resolveScheduleSourceDays(event: ScheduleResponse) {
  const marker = event.metadata?.['schedule_time']
  if (event.is_all_day !== true || !marker || typeof marker !== 'object') return null
  const { version, zone, all_day, start, end, start_day, end_day } = marker as Record<
    string,
    unknown
  >
  if (version !== 1 || all_day !== true || typeof start_day !== 'string') return null
  if (typeof zone !== 'string' || !zone || /^[+-]/.test(zone)) return null
  const startTime = matchingInstant(event.start_date, start)
  if (!startTime) return null

  try {
    const sourceDay = sourceDayFormatter(zone)
    if (sourceDay(startTime) !== start_day) return null
    if (event.end_date == null) {
      return end == null && end_day == null ? { start: start_day, end: null } : null
    }

    const endTime = matchingInstant(event.end_date, end)
    if (!endTime || typeof end_day !== 'string' || end_day <= start_day) return null
    if (sourceDay(endTime) !== end_day) return null

    // A trusted source's end boundary is exclusive. Use civil days even at DST changes.
    const lastDay = new Date(end_day)
    lastDay.setUTCDate(lastDay.getUTCDate() - 1)
    const last = lastDay.toISOString().slice(0, 10)
    return { start: start_day, end: last === start_day ? null : last }
  } catch {
    return null
  }
}
