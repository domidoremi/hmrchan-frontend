import type { ScheduleResponse } from '@/api/scheduleService'
import { matchesPublicId } from '@/types/publicId'
import { parseScheduleInstant } from './scheduleSourceTime'

export function matchScheduleDetail(event: ScheduleResponse | undefined, id: string) {
  if (
    !event ||
    !matchesPublicId(event.id, id) ||
    typeof event.title !== 'string' ||
    !event.title.trim() ||
    (event.description != null && typeof event.description !== 'string') ||
    !parseScheduleInstant(event.start_date) ||
    (event.end_date != null && !parseScheduleInstant(event.end_date))
  ) {
    return undefined
  }
  // Share links, metadata and reminders use the originally requested ID.
  return event.id === id ? event : { ...event, id }
}
