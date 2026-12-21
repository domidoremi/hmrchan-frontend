import { computed, nextTick, ref, watch, type ComputedRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useIntervalFn, useNow } from '@vueuse/core'
import {
  resolveSchedulePlannerStepTarget,
  type CalendarDay,
} from '@/views/schedule/schedulePageModel'
import {
  isScheduleDateInRange,
  MIN_SCHEDULE_YEAR,
  MAX_SCHEDULE_YEAR,
  readScheduleState,
} from '@/utils/browseState'

export function useScheduleBrowseState() {
  const route = useRoute()
  const router = useRouter()
  const currentTime = useNow({ scheduler: (update) => useIntervalFn(update, 60_000) })
  const initial = readScheduleState(route.query)
  const currentYear = ref(initial.year)
  const currentMonth = ref(initial.month)
  const activeCategory = ref(initial.category)
  const selectedDay = ref<CalendarDay | null>(null)
  const plannerView = ref(initial.view)
  const isCurrentMonth = computed(() => {
    const now = currentTime.value
    return currentYear.value === now.getFullYear() && currentMonth.value === now.getMonth()
  })
  const plannerAnchorDate = computed(
    () =>
      selectedDay.value?.fullDate ??
      (isCurrentMonth.value
        ? currentTime.value
        : new Date(currentYear.value, currentMonth.value, 1))
  )
  let selectionRevision = 0
  watch(
    selectedDay,
    () => {
      selectionRevision += 1
    },
    { flush: 'sync' }
  )

  function createCalendarNavigator(buildDay: (date: Date) => CalendarDay) {
    function jumpToDate(date: Date) {
      if (!isScheduleDateInRange(date)) return false

      currentYear.value = date.getFullYear()
      currentMonth.value = date.getMonth()
      selectedDay.value = buildDay(date)
      return true
    }

    function resolvePeriodStepTarget(direction: -1 | 1): Date | null {
      const target =
        resolveSchedulePlannerStepTarget(plannerView.value, direction, plannerAnchorDate.value) ??
        new Date(currentYear.value, currentMonth.value + direction, 1)
      if (isScheduleDateInRange(target)) return target
      if (plannerView.value !== 'week') return null

      const weekStart = new Date(
        target.getFullYear(),
        target.getMonth(),
        target.getDate() - target.getDay()
      )
      const weekEnd = new Date(
        weekStart.getFullYear(),
        weekStart.getMonth(),
        weekStart.getDate() + 6
      )
      if (direction < 0 && isScheduleDateInRange(weekEnd)) return new Date(MIN_SCHEDULE_YEAR, 0, 1)
      if (direction > 0 && isScheduleDateInRange(weekStart))
        return new Date(MAX_SCHEDULE_YEAR, 11, 31)
      return null
    }

    return { jumpToDate, resolvePeriodStepTarget }
  }

  function createDefaultDaySelector(buildDay: (date: Date) => CalendarDay) {
    const revision = selectionRevision
    return () => {
      if (revision === selectionRevision && !selectedDay.value && plannerView.value !== 'month') {
        selectedDay.value = buildDay(plannerAnchorDate.value)
      }
    }
  }

  function connectCalendar(
    buildDay: (date: Date) => CalendarDay,
    calendarDays: ComputedRef<CalendarDay[]>
  ) {
    if (initial.date) selectedDay.value = buildDay(initial.date)
    let restoring = false
    const isScheduleRoute = () => route.name === 'schedule' || route.name === 'schedule-detail'
    watch(
      () => route.fullPath,
      () => {
        if (!isScheduleRoute()) return
        const state = readScheduleState(route.query)
        const restoreDefaultDay =
          !state.date &&
          selectedDay.value !== null &&
          state.view !== 'month' &&
          state.year === currentYear.value &&
          state.month === currentMonth.value &&
          state.view === plannerView.value
        restoring = true
        currentYear.value = state.year
        currentMonth.value = state.month
        activeCategory.value = state.category
        plannerView.value = state.view
        selectedDay.value = state.date ? buildDay(state.date) : null
        if (restoreDefaultDay) selectedDay.value = buildDay(plannerAnchorDate.value)
        void nextTick(() => {
          restoring = false
        })
      }
    )
    watch(
      [currentYear, currentMonth, activeCategory, plannerView, () => selectedDay.value?.key],
      () => {
        if (restoring || !isScheduleRoute()) return
        void router.replace({
          query: {
            ...route.query,
            month: `${currentYear.value}-${String(currentMonth.value + 1).padStart(2, '0')}`,
            date: selectedDay.value?.key,
            view: plannerView.value,
            category: activeCategory.value === 'all' ? undefined : activeCategory.value,
          },
        })
      }
    )
    return computed(
      () =>
        calendarDays.value.find((day) => day.key === selectedDay.value?.key)?.key ??
        calendarDays.value.find((day) => day.isToday)?.key ??
        calendarDays.value.find((day) => day.currentMonth)?.key
    )
  }

  return {
    currentTime,
    currentYear,
    currentMonth,
    activeCategory,
    selectedDay,
    plannerView,
    isCurrentMonth,
    plannerAnchorDate,
    createCalendarNavigator,
    createDefaultDaySelector,
    connectCalendar,
  }
}
