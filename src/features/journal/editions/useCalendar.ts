import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { journalDateLabel } from '../localizedDate'
import type { JournalEvent } from '../models'

const taipeiDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' })
const taipeiOffsetMs = 8 * 60 * 60 * 1000
const dayMs = 24 * 60 * 60 * 1000
const dayKeyOffsets: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
}

function useTaipeiToday() {
  const today = ref(taipeiDay.format(Date.now()))
  let timer: ReturnType<typeof setTimeout> | undefined

  function refresh() {
    clearTimeout(timer)
    if (document.hidden) return
    const now = Date.now()
    today.value = taipeiDay.format(now)
    const elapsed = (now + taipeiOffsetMs) % dayMs
    timer = setTimeout(refresh, dayMs - elapsed)
  }

  onMounted(() => {
    refresh()
    document.addEventListener('visibilitychange', refresh)
  })
  onBeforeUnmount(() => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', refresh)
  })
  return today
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
  const days = computed(() => new Date(year.value, number.value, 0).getDate())
  const activeDay = computed(() => {
    if (!/^\d{1,2}$/.test(props.selectedDay)) return null
    const day = Number(props.selectedDay)
    return day >= 1 && day <= days.value ? day : null
  })
  const offset = computed(() => (new Date(year.value, number.value - 1, 1).getDay() + 6) % 7)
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
  const date = (day: number) => new Date(Date.UTC(year.value, number.value - 1, day, 4))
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
    const next = new Date(year.value, number.value - 1 + delta, 1)
    change('month', next.getFullYear() + '-' + String(next.getMonth() + 1).padStart(2, '0'))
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
    stepMonth,
  }
}
