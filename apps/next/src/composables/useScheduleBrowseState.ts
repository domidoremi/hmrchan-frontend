import {
  computed,
  nextTick,
  onActivated,
  onDeactivated,
  ref,
  watch,
  type ComputedRef,
  type Ref,
} from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { CalendarDay } from '@/views/schedule/schedulePageModel'
import { readScheduleState } from '@/utils/browseState'

export function useScheduleBrowseState(today: Readonly<Ref<Date>>) {
  const route = useRoute()
  const router = useRouter()
  const initial = readScheduleState(route.query)
  const currentYear = ref(initial.year)
  const currentMonth = ref(initial.month)
  const activeCategory = ref(initial.category)
  const selectedDay = ref<CalendarDay | null>(null)
  const plannerView = ref(initial.view)
  const active = ref(true)

  onActivated(() => {
    active.value = true
  })
  onDeactivated(() => {
    active.value = false
  })

  function isBrowsedMonth(date: Date) {
    return date.getFullYear() === currentYear.value && date.getMonth() === currentMonth.value
  }

  function resolvePlannerDate() {
    const selected = selectedDay.value?.fullDate
    if (selected && isBrowsedMonth(selected)) return selected
    if (isBrowsedMonth(today.value)) return today.value
    return new Date(currentYear.value, currentMonth.value, 1)
  }

  function connectCalendar(
    buildDay: (date: Date) => CalendarDay,
    calendarDays: ComputedRef<CalendarDay[]>
  ) {
    if (initial.date) selectedDay.value = buildDay(initial.date)
    let restoring: symbol | undefined
    const isScheduleRoute = () =>
      active.value && (route.name === 'schedule' || route.name === 'schedule-detail')
    watch([() => route.fullPath, active], async ([path], _, onCleanup) => {
      let current = true
      onCleanup(() => {
        current = false
      })
      // The outgoing KeepAlive view is deactivated after route watchers run.
      await nextTick()
      if (!current || !isScheduleRoute() || route.fullPath !== path) return
      const state = readScheduleState(route.query)
      const restoration = Symbol()
      restoring = restoration
      currentYear.value = state.year
      currentMonth.value = state.month
      activeCategory.value = state.category
      plannerView.value = state.view
      selectedDay.value = state.date ? buildDay(state.date) : null
      await nextTick()
      if (restoring === restoration) restoring = undefined
    })
    watch(
      [currentYear, currentMonth, activeCategory, plannerView, () => selectedDay.value?.key],
      async (_, __, onCleanup) => {
        if (restoring || !isScheduleRoute()) return
        const path = route.fullPath
        let current = true
        onCleanup(() => {
          current = false
        })
        await nextTick()
        if (!current || restoring || !isScheduleRoute() || route.fullPath !== path) return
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
    watch(
      [() => route.fullPath, active],
      async ([path], _, onCleanup) => {
        let current = true
        onCleanup(() => {
          current = false
        })
        await nextTick()
        if (
          !current ||
          !isScheduleRoute() ||
          route.fullPath !== path ||
          route.name !== 'schedule' ||
          plannerView.value === 'month' ||
          !selectedDay.value
        )
          return
        if (!isBrowsedMonth(selectedDay.value.fullDate)) {
          const day = selectedDay.value
          currentYear.value = day.fullDate.getFullYear()
          currentMonth.value = day.fullDate.getMonth()
          selectedDay.value = buildDay(day.fullDate)
          // An explicit planner date takes priority over a conflicting month in the address.
          void router.replace({ query: { ...route.query, month: day.key.slice(0, 7) } })
        }
      },
      { immediate: true }
    )
    return computed(
      () =>
        calendarDays.value.find((day) => day.key === selectedDay.value?.key)?.key ??
        calendarDays.value.find((day) => day.isToday)?.key ??
        calendarDays.value.find((day) => day.currentMonth)?.key
    )
  }

  return {
    currentYear,
    currentMonth,
    activeCategory,
    selectedDay,
    plannerView,
    connectCalendar,
    resolvePlannerDate,
  }
}
