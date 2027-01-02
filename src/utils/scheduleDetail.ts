import type { InjectionKey } from 'vue'
import type { ScheduleResponse } from '@/api/scheduleService'
import { matchesPublicId } from '@/types/publicId'
import { parseScheduleInstant } from './scheduleSourceTime'

// Only a current, live detail (or confirmed removal) can supersede a calendar row.
export const liveScheduleDetailKey: InjectionKey<
  (id: string, detail: ScheduleResponse | null) => void
> = Symbol('live-schedule-detail')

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
