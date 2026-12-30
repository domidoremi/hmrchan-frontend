import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import EditorialSchedule from '../editions/EditorialSchedule.vue'
import ArchiveSchedule from '../editions/ArchiveSchedule.vue'
import JournalEventCard from '../JournalEventCard.vue'
import { journalDateLabel } from '../localizedDate'
import type { JournalEvent } from '../models'
import { createJournalTestI18n, type JournalTestLocale } from './journalTestI18n'

const wrappers: VueWrapper[] = []
const event: JournalEvent = {
  id: 'calendar-event',
  title: '作者原活動「夏」',
  date: '2026-11-14',
  day: 14,
  month: 11,
  week: '作者の曜日表記',
  time: '全天',
  allDay: true,
  venue: '作者原会場',
  type: '作者自訂類別',
  tone: 'purple',
  description: '作者原説明',
  url: null,
}
const props = {
  events: [event],
  month: '2026-11',
  selectedDay: '14',
  reminders: new Set([event.id]),
  savedOnly: false,
  loading: false,
  error: '',
  view: 'month',
}
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.body.innerHTML = ''
})

describe.each([
  ['Journal', EditorialSchedule],
  ['Archive', ArchiveSchedule],
] as const)('%s calendar language', (edition, component) => {
  it('moves the calendar focus by day, week and month edges without selecting a date', async () => {
    const wrapper = mount(component, {
      attachTo: document.body,
      props,
      global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    const selected = wrapper.get<HTMLButtonElement>('[data-day="14"]')
    selected.element.focus()
    const assertTabStop = (day: number) => {
      expect(document.activeElement).toBe(wrapper.get(`[data-day="${day}"]`).element)
      expect(wrapper.findAll('[data-day][tabindex="0"]')).toHaveLength(1)
      expect(wrapper.get(`[data-day="${day}"]`).attributes('tabindex')).toBe('0')
    }
    for (const [key, day] of [
      ['ArrowRight', 15],
      ['ArrowDown', 22],
      ['ArrowLeft', 21],
      ['ArrowUp', 14],
      ['Home', 1],
      ['ArrowLeft', 1],
      ['ArrowUp', 1],
      ['End', 30],
      ['ArrowRight', 30],
      ['ArrowDown', 30],
    ] as const) {
      const keyEvent = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      document.activeElement?.dispatchEvent(keyEvent)
      await nextTick()
      expect(keyEvent.defaultPrevented).toBe(true)
      assertTabStop(day)
    }
    expect(selected.attributes('aria-pressed')).toBe('true')
    expect(wrapper.emitted('change')).toBeUndefined()
    await wrapper.get('[data-day="30"]').trigger('click')
    expect(wrapper.emitted('change')).toEqual([['day', '30']])
  })

  it('keeps modified keys, composition and ordinary activation keys available', async () => {
    const wrapper = mount(component, {
      attachTo: document.body,
      props,
      global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    const selected = wrapper.get<HTMLButtonElement>('[data-day="14"]')
    selected.element.focus()
    for (const options of [
      { key: 'ArrowRight', altKey: true },
      { key: 'ArrowLeft', ctrlKey: true },
      { key: 'Home', metaKey: true },
      { key: 'End', shiftKey: true },
      { key: 'ArrowDown', isComposing: true },
      { key: 'ArrowUp', keyCode: 229 },
      { key: 'Enter' },
      { key: ' ' },
      { key: 'Tab' },
    ]) {
      const keyEvent = new KeyboardEvent('keydown', { ...options, bubbles: true, cancelable: true })
      selected.element.dispatchEvent(keyEvent)
      await nextTick()
      expect(keyEvent.defaultPrevented).toBe(false)
      expect(document.activeElement).toBe(selected.element)
    }
    expect(wrapper.emitted('change')).toBeUndefined()
  })

  it('uses the selected date, today or the first date as the calendar tab stop', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-14T04:00:00Z'))
    const wrapper = mount(component, {
      attachTo: document.body,
      props: { ...props, selectedDay: 'all' },
      global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    const tabDay = () => wrapper.get('[data-day][tabindex="0"]').attributes('data-day')
    expect(tabDay()).toBe('14')
    wrapper.get<HTMLButtonElement>('[data-day="28"]').element.focus()
    await nextTick()
    expect(tabDay()).toBe('28')
    await wrapper.setProps({ selectedDay: '30' })
    expect(tabDay()).toBe('30')
    expect(document.activeElement).toBe(wrapper.get('[data-day="28"]').element)
    await wrapper.setProps({ month: '2024-02', selectedDay: 'all' })
    expect(wrapper.findAll('[data-day]')).toHaveLength(29)
    expect(tabDay()).toBe('1')
    await wrapper.setProps({ selectedDay: '29' })
    expect(tabDay()).toBe('29')
    expect(wrapper.findAll('[data-day][tabindex="0"]')).toHaveLength(1)
    expect(wrapper.emitted('change')).toBeUndefined()
  })

  it('keeps same-day order and other date counts when switching days and reminders', async () => {
    const i18n = createJournalTestI18n('en')
    const later = { ...event, id: 'later', day: 15, date: '2026-11-15' }
    const second = { ...event, id: 'second' }
    const third = { ...event, id: 'third' }
    const wrapper = mount(component, {
      props: { ...props, events: [later, event, second, third], selectedDay: 'all' },
      global: { plugins: [i18n], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    const listed = () =>
      wrapper.findAll('[data-event]').map((item) => item.attributes('data-event'))
    const day = wrapper.get('[data-day="14"]')
    const label = () =>
      edition === 'Archive' ? day.get('.month-day-context').text() : day.attributes('aria-label')
    const caption = (count: number) =>
      i18n.global.t('journal.calendar.dayLabel', {
        date: journalDateLabel(event.date, 'en'),
        count,
      })
    const sameDay = [event.id, second.id, third.id]
    expect(listed()).toEqual(
      edition === 'Archive' ? [later.id, ...sameDay] : [...sameDay, later.id]
    )
    await wrapper.setProps({ selectedDay: '15' })
    expect(listed()).toEqual([later.id])
    expect(label()).toBe(caption(3))
    await wrapper.setProps({ savedOnly: true, reminders: new Set([third.id, event.id]) })
    expect(listed()).toEqual([])
    expect(label()).toBe(caption(2))
    await wrapper.setProps({ selectedDay: '14' })
    expect(listed()).toEqual([event.id, third.id])
    await wrapper.setProps({ events: [later, second] })
    expect(listed()).toEqual([])
    expect(label()).toBe(caption(0))
  })

  it('moves today at Taipei midnight without moving the selected day', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-14T15:59:59Z'))
    const i18n = createJournalTestI18n('en')
    const wrapper = mount(component, {
      props,
      global: { plugins: [i18n], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    const selected = wrapper.get('[data-day="14"]')
    expect(selected.classes()).toContain('today')
    await vi.advanceTimersByTimeAsync(1000)
    expect(selected.classes()).not.toContain('today')
    expect(selected.attributes('aria-current')).toBeUndefined()
    expect(selected.attributes('aria-pressed')).toBe('true')
    const today = wrapper.get('[data-day="15"]')
    expect(today.classes()).toContain('today')
    expect(today.attributes('aria-current')).toBe('date')
    const caption = edition === 'Archive' ? i18n.global.t('schedule.today') : 'Sun'
    expect(today.get('small').text()).toBe(caption)
    expect(wrapper.emitted('change')).toBeUndefined()
  })

  it('reschedules midnight after a clock change without changing the selected day', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-14T15:30:00Z'))
    const wrapper = mount(component, {
      props,
      global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    vi.setSystemTime(new Date('2026-11-15T15:59:59Z'))
    window.dispatchEvent(new Event('focus'))
    await nextTick()
    expect(wrapper.get('[aria-current="date"]').attributes('data-day')).toBe('15')
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.get('[aria-current="date"]').attributes('data-day')).toBe('16')
    expect(wrapper.get('[data-day="14"]').attributes('aria-pressed')).toBe('true')
    expect(wrapper.emitted('change')).toBeUndefined()
    wrappers.pop()?.unmount()
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('pageshow'))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('refreshes today after a hidden month rollover and stops on unmount', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T15:59:59Z'))
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const wrapper = mount(component, {
      props,
      global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    expect(wrapper.get('[data-day="30"]').classes()).toContain('today')
    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(vi.getTimerCount()).toBe(0)
    vi.setSystemTime(new Date('2026-12-01T15:59:59Z'))
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    expect(wrapper.find('[data-day].today').exists()).toBe(false)
    expect(wrapper.emitted('change')).toBeUndefined()
    await wrapper.setProps({ month: '2026-12' })
    expect(wrapper.get('[data-day="1"]').classes()).toContain('today')
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.get('[data-day="2"]').classes()).toContain('today')
    wrappers.pop()?.unmount()
    document.dispatchEvent(new Event('visibilitychange'))
    expect(vi.getTimerCount()).toBe(0)
  })

  it('updates four languages in place without changing the date, reminder, author content or focus', async () => {
    const i18n = createJournalTestI18n('en')
    const wrapper = mount(component, {
      attachTo: document.body,
      props,
      global: { plugins: [i18n], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    const previous = wrapper.get<HTMLButtonElement>('.journal-month-prev')
    const day = wrapper.get('[data-day="14"]')
    const reminder = wrapper.get('[data-remind="calendar-event"]')
    previous.element.focus()
    for (const language of ['en', 'ja', 'zh-CN', 'zh-TW'] as JournalTestLocale[]) {
      i18n.global.locale.value = language
      await nextTick()
      expect(wrapper.get('.journal-month-prev').element).toBe(previous.element)
      expect(document.activeElement).toBe(previous.element)
      expect(previous.attributes('aria-label')).toBe(i18n.global.t('schedule.prevMonth'))
      expect(wrapper.get('.journal-month-next').attributes('aria-label')).toBe(
        i18n.global.t('schedule.nextMonth')
      )
      expect(wrapper.get('[data-day="14"]').element).toBe(day.element)
      expect(day.attributes('aria-pressed')).toBe('true')
      const dateContext = i18n.global.t('journal.calendar.dayLabel', {
        date: journalDateLabel(event.date, language),
        count: 1,
      })
      const accessibleDate =
        edition === 'Archive'
          ? {
              context: day.get('.month-day-context').text(),
              includesEvents: day
                .attributes('aria-labelledby')
                ?.split(' ')
                .includes(day.get('.month-day-events').attributes('id')!),
            }
          : { context: day.attributes('aria-label'), includesEvents: true }
      expect(accessibleDate).toEqual({ context: dateContext, includesEvents: true })
      expect(reminder.attributes('aria-pressed')).toBe('true')
      expect(reminder.attributes('aria-label')).toBe(
        i18n.global.t('journal.actions.removeReminderNamed', { title: event.title })
      )
      expect(wrapper.text()).toContain(event.title)
      expect(wrapper.text()).toContain(event.venue)
      expect(wrapper.text()).toContain(i18n.global.t('journal.calendar.taipeiTime'))
      expect(wrapper.text()).toContain(i18n.global.t('schedule.allDay'))
      expect(wrapper.emitted('change')).toBeUndefined()
    }
  })

  it.each([
    { month: '0099-12', direction: 'next', expected: '0100-01' },
    { month: '0100-01', direction: 'prev', expected: '0099-12' },
    { month: '0000-12', direction: 'next', expected: '0001-01' },
    { month: '0001-01', direction: 'prev', expected: '0000-12' },
    { month: '2026-12', direction: 'next', expected: '2027-01' },
    { month: '2027-01', direction: 'prev', expected: '2026-12' },
  ])(
    'preserves the four-digit year when stepping $direction from $month',
    async ({ month, direction, expected }) => {
      const wrapper = mount(component, {
        props: { ...props, month, events: [], selectedDay: 'all' },
        global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
      })
      wrappers.push(wrapper)

      await wrapper.get('.journal-month-' + direction).trigger('click')

      expect(wrapper.emitted('change')).toEqual([['month', expected]])
    }
  )

  it.each([
    { month: '0000-01', blocked: 'prev', allowed: 'next', adjacent: '0000-02' },
    { month: '9999-12', blocked: 'next', allowed: 'prev', adjacent: '9999-11' },
  ])(
    'keeps month navigation within the four-digit year range at $month',
    async ({ month, blocked, allowed, adjacent }) => {
      const wrapper = mount(component, {
        props: { ...props, month, events: [], selectedDay: 'all' },
        global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
      })
      wrappers.push(wrapper)
      const boundary = wrapper.get<HTMLButtonElement>('.journal-month-' + blocked)

      expect(boundary.element.disabled).toBe(true)
      await boundary.trigger('click')
      expect(wrapper.emitted('change')).toBeUndefined()
      await wrapper.get('.journal-month-' + allowed).trigger('click')
      expect(wrapper.emitted('change')).toEqual([['month', adjacent]])

      await wrapper.setProps({ month: adjacent })
      expect(boundary.element.disabled).toBe(false)
      await boundary.trigger('click')
      expect(wrapper.emitted('change')).toEqual([
        ['month', adjacent],
        ['month', month],
      ])
    }
  )

  it.each([
    { month: '0000-02', count: 29, weekday: 'Tue', blanks: 1 },
    { month: '0099-12', count: 31, weekday: 'Tue', blanks: 1 },
    { month: '0100-02', count: 28, weekday: 'Mon', blanks: 0 },
  ])(
    'renders the accepted early year $month without a 1900 offset',
    ({ month, count, weekday, blanks }) => {
      const wrapper = mount(component, {
        props: { ...props, month, events: [], selectedDay: 'all' },
        global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
      })
      wrappers.push(wrapper)
      expect(wrapper.findAll('[data-day]')).toHaveLength(count)
      const first = wrapper.get('[data-day="1"]')
      expect(wrapper.findAll('.month-blank')).toHaveLength(edition === 'Archive' ? blanks : 0)
      expect(first.get(edition === 'Archive' ? '.month-day-context' : 'small').text()).toContain(
        weekday
      )
    }
  )

  it('keeps leap-month days and month navigation independent of interface language', async () => {
    const i18n = createJournalTestI18n('ja')
    const wrapper = mount(component, {
      props: { ...props, month: '2024-02', events: [], selectedDay: 'all' },
      global: { plugins: [i18n], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    expect(wrapper.findAll('[data-day]')).toHaveLength(29)
    const leapDay = wrapper.get('[data-day="29"]')
    expect(
      edition === 'Archive'
        ? leapDay.get('.month-day-context').text()
        : leapDay.attributes('aria-label')
    ).toContain(journalDateLabel('2024-02-29', 'ja'))
    await wrapper.get('.journal-month-prev').trigger('click')
    await wrapper.get('.journal-month-next').trigger('click')
    expect(wrapper.emitted('change')).toEqual([
      ['month', '2024-01'],
      ['month', '2024-03'],
    ])
    const weekdays = component === ArchiveSchedule ? ['月', '火', '水', '木', '金', '土', '日'] : []
    expect(wrapper.findAll('.calendar-weekdays span').map((node) => node.text())).toEqual(weekdays)
  })
})

it.each([true, false])(
  'retains focus when clearing an empty Editorial date (has events: %s)',
  async (hasEvents) => {
    const wrapper = mount(EditorialSchedule, {
      attachTo: document.body,
      props: { ...props, selectedDay: '15', events: hasEvents ? [event] : [] },
      global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    const clear = wrapper.get<HTMLButtonElement>('.empty-state button')
    clear.element.focus()
    await clear.trigger('click')
    expect(document.activeElement).toBe(clear.element)
    const toolbar = wrapper.get('.schedule-page-tools > button:first-child')
    let pressedOnFocus: string | undefined
    toolbar.element.addEventListener('focus', () => {
      pressedOnFocus = toolbar.attributes('aria-pressed')
    })
    await wrapper.setProps({ selectedDay: 'all' })
    await nextTick()
    expect(pressedOnFocus).toBe('true')
    expect(document.activeElement).toBe(toolbar.element)

    await wrapper.setProps({ selectedDay: '15' })
    const day = wrapper.get<HTMLButtonElement>('[data-day="14"]').element
    day.focus()
    await wrapper.setProps({ selectedDay: 'all' })
    expect(document.activeElement).toBe(day)
  }
)

it('counts saved events across all dates when clearing the Editorial day filter', async () => {
  const i18n = createJournalTestI18n('zh-CN')
  const wrapper = mount(EditorialSchedule, {
    props: {
      ...props,
      events: [event, { ...event, id: 'unsaved', date: '2026-11-15', day: 15 }],
      selectedDay: '15',
      savedOnly: true,
    },
    global: { plugins: [i18n], stubs: { JournalIcon: true } },
  })
  wrappers.push(wrapper)
  const allDates = wrapper.get('.schedule-page-tools > button:first-child')
  const clearDay = wrapper.get('.empty-state button')
  expect(allDates.get('span').text()).toBe('1')
  expect(allDates.text()).toContain(i18n.global.t('journal.calendar.allDates'))
  expect(clearDay.text()).toBe(i18n.global.t('journal.calendar.allDates'))
  await clearDay.trigger('click')
  expect(wrapper.emitted('change')).toEqual([['day', 'all']])
  await wrapper.setProps({ selectedDay: 'all' })
  expect(wrapper.findAll('[data-event]').map((item) => item.attributes('data-event'))).toEqual([
    event.id,
  ])
  expect(allDates.get('span').text()).toBe('1')
  await wrapper.setProps({ reminders: new Set<string>() })
  expect(allDates.get('span').text()).toBe('0')
  expect(wrapper.find('[data-event]').exists()).toBe(false)
  await wrapper.setProps({ loading: true })
  expect(allDates.find('span').exists()).toBe(false)
  await wrapper.setProps({ loading: false, error: 'Offline' })
  expect(allDates.find('span').exists()).toBe(false)
  await wrapper.setProps({ error: '', savedOnly: false })
  expect(allDates.text()).toContain(i18n.global.t('journal.calendar.allEvents'))
  expect(allDates.get('span').text()).toBe('2')
  expect(wrapper.findAll('[data-event]')).toHaveLength(2)
})

it('translates an existing event card without replacing its reminder control or author metadata', async () => {
  const i18n = createJournalTestI18n('en')
  const wrapper = mount(JournalEventCard, {
    attachTo: document.body,
    props: { event, saved: false },
    global: { plugins: [i18n], stubs: { JournalIcon: true } },
  })
  wrappers.push(wrapper)
  const reminder = wrapper.get<HTMLButtonElement>('[data-remind]')
  reminder.element.focus()
  i18n.global.locale.value = 'ja'
  await nextTick()
  expect(wrapper.get('[data-remind]').element).toBe(reminder.element)
  expect(document.activeElement).toBe(reminder.element)
  expect(reminder.attributes('aria-label')).toBe(
    i18n.global.t('journal.actions.remindNamed', { title: event.title })
  )
  expect(wrapper.get('.event-date small').text()).toBe(journalDateLabel(event.date, 'ja', true))
  expect(wrapper.text()).toContain(event.title)
  expect(wrapper.text()).toContain(event.type)
  expect(wrapper.text()).toContain(event.venue)
  expect(wrapper.text()).toContain(i18n.global.t('schedule.allDay'))
  await wrapper.setProps({ saved: true })
  expect(reminder.text()).toBe(i18n.global.t('journal.actions.reminded'))
  expect(reminder.attributes('aria-label')).toBe(
    i18n.global.t('journal.actions.removeReminderNamed', { title: event.title })
  )
})
