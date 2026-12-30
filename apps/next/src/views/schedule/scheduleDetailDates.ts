import type { ScheduleResponse } from '@/api/scheduleService'
import type { LocationQuery } from 'vue-router'
import { parseScheduleInstant, resolveScheduleSourceDays } from '@/utils/scheduleSourceTime'
import { parseLocalDate } from '@/utils/browseState'

export function resolveScheduleDetailDates(event: ScheduleResponse | null) {
  if (!event?.start_date) return null
  const source = resolveScheduleSourceDays(event)
  if (source) return { ...source, civil: true }
  return {
    start: event.start_date,
    end: event.end_date && event.end_date !== event.start_date ? event.end_date : null,
    civil: false,
  }
}

const taipeiDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' })

export function scheduleReturnQuery(
  current: LocationQuery,
  dates: ReturnType<typeof resolveScheduleDetailDates>
): LocationQuery {
  const query = { ...current }
  if (query['calendar'] == null && query['view'] === 'month') query['calendar'] = 'month'
  delete query['view']
  delete query['date']

  // Journal uses Taipei days unless an all-day event has a validated source date.
  const instant = dates && !dates.civil ? parseScheduleInstant(dates.start)?.date : undefined
  const day = dates?.civil
    ? dates.start
    : instant && Number.isFinite(instant.getTime())
      ? taipeiDay.format(instant)
      : null
  if (day && parseLocalDate(day)) {
    query['month'] = day.slice(0, 7)
    query['day'] = String(Number(day.slice(-2)))
  }
  return query
}
