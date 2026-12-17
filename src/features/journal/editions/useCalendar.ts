import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { journalDateLabel } from '../localizedDate'
import type { JournalEvent } from '../models'
export interface CalendarProps {
  events: JournalEvent[]
  month: string
  selectedDay: string
  reminders: Set<string>
  savedOnly: boolean
  loading: boolean
  failed?: boolean
  view: string
}
export function useCalendar(props: CalendarProps, change: (key: string, value: string) => void) {
  const { locale, t } = useI18n({ useScope: 'global' })
  const year = computed(() => Number(props.month.slice(0, 4)))
  const number = computed(() => Number(props.month.slice(5)))
  const date = (day: number, month = number.value) => {
    const calendar = new Date(0)
    calendar.setUTCHours(4)
    calendar.setUTCFullYear(year.value, month - 1, day)
    return calendar
  }
  const days = computed(() => date(0, number.value + 1).getUTCDate())
  const offset = computed(() => (date(1).getUTCDay() + 6) % 7)
  const currentEvents = computed(() =>
    props.savedOnly ? props.events.filter((item) => props.reminders.has(item.id)) : props.events
  )
  const eventsByDay = computed(() => {
    const index = new Map<number, JournalEvent[]>()
    for (const item of currentEvents.value) {
      const { day } = item
      const events = index.get(day)
      if (events) events.push(item)
      else index.set(day, [item])
    }
    return index
  })
  const dayEvents = (day: number) => eventsByDay.value.get(day) ?? []
  const selectedDay = computed(() =>
    props.selectedDay === 'all' ? null : Number(props.selectedDay)
  )
  const visible = computed(() =>
    selectedDay.value === null ? currentEvents.value : dayEvents(selectedDay.value)
  )
  const groups = computed(() => {
    if (selectedDay.value !== null)
      return visible.value.length ? [{ day: selectedDay.value, events: visible.value }] : []
    return [...eventsByDay.value]
      .sort(([a], [b]) => a - b)
      .map(([day, events]) => ({ day, events }))
  })
  const monthName = computed(() =>
    new Intl.DateTimeFormat(locale.value, { month: 'long', timeZone: 'Asia/Taipei' }).format(
      date(1)
    )
  )
  const weekdayFormatter = computed(
    () => new Intl.DateTimeFormat(locale.value, { weekday: 'short', timeZone: 'Asia/Taipei' })
  )
  const taipeiDateFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' })
  const taipeiToday = ref(taipeiDateFormatter.format(new Date()))
  let midnightTimer: ReturnType<typeof setTimeout> | undefined
  const clearMidnightTimer = () => {
    if (midnightTimer !== undefined) {
      clearTimeout(midnightTimer)
      midnightTimer = undefined
    }
  }
  const refreshToday = () => {
    taipeiToday.value = taipeiDateFormatter.format(new Date())
  }
  const scheduleMidnightRefresh = () => {
    clearMidnightTimer()
    if (document.visibilityState !== 'visible') return
    const nextMidnight =
      new Date(`${taipeiToday.value}T00:00:00+08:00`).getTime() + 24 * 60 * 60 * 1000
    midnightTimer = setTimeout(
      () => {
        midnightTimer = undefined
        refreshToday()
        scheduleMidnightRefresh()
      },
      Math.max(nextMidnight - Date.now(), 0)
    )
  }
  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      refreshToday()
      scheduleMidnightRefresh()
    } else {
      clearMidnightTimer()
    }
  }
  const handlePageShow = () => {
    refreshToday()
    scheduleMidnightRefresh()
  }
  onMounted(() => {
    document.addEventListener('visibilitychange', handleVisibilityChange)
    window.addEventListener('pageshow', handlePageShow)
    refreshToday()
    scheduleMidnightRefresh()
  })
  onUnmounted(() => {
    clearMidnightTimer()
    document.removeEventListener('visibilitychange', handleVisibilityChange)
    window.removeEventListener('pageshow', handlePageShow)
  })
  const isToday = (day: number) =>
    props.month + '-' + String(day).padStart(2, '0') === taipeiToday.value
  const weekday = (day: number) => weekdayFormatter.value.format(date(day))
  const weekdays = computed(() =>
    Array.from({ length: 7 }, (_, index) => weekday(1 + ((7 - offset.value) % 7) + index))
  )
  const countsAvailable = computed(() => !props.loading && !props.failed)
  function dayLabel(day: number) {
    const label = journalDateLabel(`${props.month}-${String(day).padStart(2, '0')}`, locale.value)
    return countsAvailable.value
      ? t('journal.calendar.dayLabel', { date: label, count: dayEvents(day).length })
      : label
  }
  function monthAfter(delta: number) {
    const next = date(1, number.value + delta)
    if (next.getUTCFullYear() < 0 || next.getUTCFullYear() > 9999) return null
    return next.toISOString().slice(0, 7)
  }
  const previousMonth = computed(() => monthAfter(-1))
  const nextMonth = computed(() => monthAfter(1))
  function stepMonth(delta: number) {
    const next = monthAfter(delta)
    if (next !== null) change('month', next)
  }
  return {
    year,
    number,
    days,
    offset,
    visible,
    groups,
    monthName,
    isToday,
    dayEvents,
    weekday,
    weekdays,
    countsAvailable,
    dayLabel,
    previousMonth,
    nextMonth,
    stepMonth,
  }
}
