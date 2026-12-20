import type { Ref } from 'vue'
import type { PlannerView } from '@/types'
import { isBrowseDateInRange } from '@/utils/browseState'
import {
  formatCalendarDateKey,
  parseScheduleDateJumpValue,
  resolveScheduleMonthStep,
  resolveSchedulePlannerStepTarget,
  resolveScheduleTodayTransition,
  type CalendarDay,
  type ScheduleMonthTransitionName,
} from './schedulePageModel'

export function useScheduleDateNavigation({
  currentYear,
  currentMonth,
  plannerView,
  selectedDay,
  monthTransition,
  plannerAnchorDate,
  dateJumpValue,
  buildCalendarDay,
}: {
  currentYear: Ref<number>
  currentMonth: Ref<number>
  plannerView: Ref<PlannerView>
  selectedDay: Ref<CalendarDay | null>
  monthTransition: Ref<ScheduleMonthTransitionName>
  plannerAnchorDate: Readonly<Ref<Date>>
  dateJumpValue: Readonly<Ref<string>>
  buildCalendarDay: (date: Date) => CalendarDay
}) {
  function jumpToDate(date: Date) {
    if (!isBrowseDateInRange(date)) return
    currentYear.value = date.getFullYear()
    currentMonth.value = date.getMonth()
    selectedDay.value = buildCalendarDay(date)
  }

  function canStepSchedule(direction: -1 | 1) {
    if (plannerView.value === 'month') {
      return resolveScheduleMonthStep(currentYear.value, currentMonth.value, direction) !== null
    }
    const target = resolveSchedulePlannerStepTarget(
      plannerView.value,
      direction,
      plannerAnchorDate.value
    )
    return (
      target !== null &&
      formatCalendarDateKey(target) !== formatCalendarDateKey(plannerAnchorDate.value)
    )
  }

  function applyScheduleStep(direction: -1 | 1) {
    const target = resolveSchedulePlannerStepTarget(
      plannerView.value,
      direction,
      plannerAnchorDate.value
    )
    if (target) {
      jumpToDate(target)
      return
    }
    const next = resolveScheduleMonthStep(currentYear.value, currentMonth.value, direction)
    if (!next) return
    monthTransition.value = next.transition
    currentYear.value = next.year
    currentMonth.value = next.month
  }

  function prevMonth() {
    applyScheduleStep(-1)
  }

  function nextMonth() {
    applyScheduleStep(1)
  }

  function goToday() {
    const now = new Date()
    monthTransition.value = resolveScheduleTodayTransition(
      currentYear.value,
      currentMonth.value,
      now
    )
    jumpToDate(now)
  }

  function handleDateJumpInput(event: Event) {
    const input = event.target as HTMLInputElement | null
    const parsed = parseScheduleDateJumpValue(input?.value)
    if (!parsed) {
      if (input) input.value = dateJumpValue.value
      return
    }
    jumpToDate(parsed)
  }

  return { canStepSchedule, jumpToDate, prevMonth, nextMonth, goToday, handleDateJumpInput }
}
