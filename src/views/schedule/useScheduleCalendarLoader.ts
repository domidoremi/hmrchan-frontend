import { onWatcherCleanup, type Ref } from 'vue'
import { ApiError } from '@/api'
import { scheduleService, type ScheduleCalendarItem } from '@/api/scheduleService'
import {
  isServiceUnavailableError,
  type PublicPageDataSource,
} from '@/fallbacks/publicPageFallback'
import { getFallbackScheduleCalendar } from '@/fallbacks/scheduleFallback'
import { getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
import { reportClientError } from '@/utils/clientReporter'
import { isScheduleCalendar } from './schedulePageModel'

interface ScheduleCalendarLoaderOptions {
  events: Ref<ScheduleCalendarItem[]>
  isLoading: Ref<boolean>
  errorSource: Ref<ApiError | 'fallback' | null>
  eventsSource: Ref<PublicPageDataSource | null>
  currentYear: Readonly<Ref<number>>
  currentMonth: Readonly<Ref<number>>
  routeScheduleId: Readonly<Ref<string | null>>
  initialDetailLoadPending: Readonly<Ref<boolean>>
  createDefaultDaySelector: () => () => void
}

const SCHEDULE_CALENDAR_SNAPSHOT_SCOPE = 'schedule/calendar'

export function useScheduleCalendarLoader({
  events,
  isLoading,
  errorSource,
  eventsSource,
  currentYear,
  currentMonth,
  routeScheduleId,
  initialDetailLoadPending,
  createDefaultDaySelector,
}: ScheduleCalendarLoaderOptions) {
  return async () => {
    if (initialDetailLoadPending.value) return
    const selectDefaultDay = createDefaultDaySelector()
    const controller = new AbortController()
    onWatcherCleanup(() => controller.abort())
    const { signal } = controller
    isLoading.value = true
    errorSource.value = null
    if (!routeScheduleId.value) eventsSource.value = null
    const start = new Date(currentYear.value, currentMonth.value - 1, 1).toISOString()
    const end = new Date(currentYear.value, currentMonth.value + 2, 0).toISOString()

    if (import.meta.env.VITE_ENABLE_SCHEDULE_API === 'false') {
      events.value = getFallbackScheduleCalendar({ start, end })
      eventsSource.value = 'fallback'
      selectDefaultDay()
      isLoading.value = false
      return
    }

    function applyLiveCalendar(result: ScheduleCalendarItem[]) {
      events.value = result
      eventsSource.value = 'live'
      isLoading.value = false
      selectDefaultDay()
      void setPublicSnapshot(SCHEDULE_CALENDAR_SNAPSHOT_SCOPE, { start, end }, result).catch(() => {
        // Snapshot persistence is best effort; keep the successful live response.
      })
    }

    try {
      const result = await scheduleService.calendar({ start, end }, { signal })
      if (signal.aborted) return
      if (!isScheduleCalendar(result)) throw new Error('Invalid schedule calendar')
      applyLiveCalendar(result)
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) return

      if (err instanceof ApiError && err.status === 404) {
        applyLiveCalendar([])
      } else if (isServiceUnavailableError(err)) {
        const cachedEvents = await getPublicSnapshot<unknown>(SCHEDULE_CALENDAR_SNAPSHOT_SCOPE, {
          start,
          end,
        }).catch((readError: unknown) => {
          reportClientError('schedule.cache_read_failed', readError, { source: 'calendar' })
          return undefined
        })
        if (signal.aborted) return
        if (isScheduleCalendar(cachedEvents)) {
          events.value = cachedEvents
          eventsSource.value = 'cached'
        } else {
          events.value = getFallbackScheduleCalendar({ start, end })
          eventsSource.value = 'fallback'
        }
        selectDefaultDay()
      } else {
        events.value = []
        errorSource.value = err instanceof ApiError ? err : 'fallback'
      }
    } finally {
      if (!signal.aborted) isLoading.value = false
    }
  }
}
