import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { journalDateLabel } from '../localizedDate'
import type { JournalEvent } from '../models'
import { useTaipeiToday } from '../useTaipeiToday'

const dayKeyOffsets: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
}

export interface CalendarProps {
  events: JournalEvent[]
  month: string
  selectedDay: string
  reminders: Set<string>
  savedOnly: boolean
  loading: boolean
  error: string
  view: string
}
export function useCalendar(props: CalendarProps, change: (key: string, value: string) => void) {
  const { locale, t } = useI18n({ useScope: 'global' })
  const year = computed(() => Number(props.month.slice(0, 4)))
  const number = computed(() => Number(props.month.slice(5)))
  function date(day: number, monthOffset = 0) {
    const value = new Date(0)
    value.setUTCHours(4, 0, 0, 0)
    value.setUTCFullYear(year.value, number.value - 1 + monthOffset, day)
    return value
  }
  const days = computed(() => date(0, 1).getUTCDate())
  const activeDay = computed(() => {
    if (!/^\d{1,2}$/.test(props.selectedDay)) return null
    const day = Number(props.selectedDay)
    return day >= 1 && day <= days.value ? day : null
  })
  const offset = computed(() => (date(1).getUTCDay() + 6) % 7)
  const canStepPrevious = computed(() => year.value > 0 || number.value > 1)
  const canStepNext = computed(() => year.value < 9999 || number.value < 12)
  const countsKnown = computed(() => !props.loading && !props.error)
  const currentEvents = computed(() =>
    props.savedOnly ? props.events.filter((item) => props.reminders.has(item.id)) : props.events
  )
  const eventsByDay = computed(() => {
    const byDay = new Map<number, JournalEvent[]>()
    for (const event of currentEvents.value) {
      const { day } = event
      const events = byDay.get(day)
      if (events) events.push(event)
      else byDay.set(day, [event])
    }
    return byDay
  })
  const dayEvents = (day: number) => eventsByDay.value.get(day) ?? []
  const visible = computed(() => {
    const day = activeDay.value
    return day === null ? currentEvents.value : dayEvents(day)
  })
  const groups = computed(() => {
    const day = activeDay.value
    if (day !== null) return visible.value.length ? [{ day, events: visible.value }] : []
    return Array.from(eventsByDay.value, ([day, events]) => ({ day, events })).sort(
      (a, b) => a.day - b.day
    )
  })
  const monthName = computed(() =>
    new Intl.DateTimeFormat(locale.value, { month: 'long', timeZone: 'Asia/Taipei' }).format(
      date(1)
    )
  )
  const weekdayFormatter = computed(
    () => new Intl.DateTimeFormat(locale.value, { weekday: 'short', timeZone: 'Asia/Taipei' })
  )
  const today = useTaipeiToday()
  const focusedDay = ref<number | null>(null)
  const tabDay = computed(
    () =>
      focusedDay.value ??
      activeDay.value ??
      (today.value.startsWith(`${props.month}-`) ? Number(today.value.slice(-2)) : 1)
  )
  watch([() => props.month, activeDay], () => {
    focusedDay.value = null
  })
  function focusDay(day: number) {
    focusedDay.value = day
  }
  function navigateDay(event: KeyboardEvent, day: number) {
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.isComposing ||
      event.keyCode === 229
    )
      return
    const offset = dayKeyOffsets[event.key]
    const next =
      event.key === 'Home'
        ? 1
        : event.key === 'End'
          ? days.value
          : offset === undefined
            ? undefined
            : Math.max(1, Math.min(days.value, day + offset))
    if (next === undefined || !(event.currentTarget instanceof HTMLElement)) return
    event.preventDefault()
    event.currentTarget.parentElement
      ?.querySelector<HTMLButtonElement>(`[data-day="${next}"]`)
      ?.focus()
  }
  const isToday = (day: number) => props.month + '-' + String(day).padStart(2, '0') === today.value
  const weekday = (day: number) => weekdayFormatter.value.format(date(day))
  const weekdays = computed(() =>
    Array.from({ length: 7 }, (_, index) => weekday(1 + ((7 - offset.value) % 7) + index))
  )
  function dayLabel(day: number) {
    const label = journalDateLabel(`${props.month}-${String(day).padStart(2, '0')}`, locale.value)
    return countsKnown.value
      ? t('journal.calendar.dayLabel', { date: label, count: dayEvents(day).length })
      : label
  }
  function stepMonth(delta: number) {
    const next = date(1, delta)
    const nextYear = next.getUTCFullYear()
    if (nextYear < 0 || nextYear > 9999) return
    change(
      'month',
      String(nextYear).padStart(4, '0') + '-' + String(next.getUTCMonth() + 1).padStart(2, '0')
    )
  }
  return {
    year,
    number,
    days,
    activeDay,
    tabDay,
    focusDay,
    navigateDay,
    offset,
    countsKnown,
    currentEvents,
    visible,
    groups,
    monthName,
    isToday,
    dayEvents,
    weekday,
    weekdays,
    dayLabel,
    canStepPrevious,
    canStepNext,
    stepMonth,
  }
}
