import { mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  defineComponent,
  h,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  shallowRef,
} from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import EditorialSchedule from '../editions/EditorialSchedule.vue'
import ArchiveSchedule from '../editions/ArchiveSchedule.vue'
import JournalEventCard from '../JournalEventCard.vue'
import { journalDateLabel } from '../localizedDate'
import type { JournalEvent } from '../models'
import type { JournalRuntime } from '../runtime'
import { useJournalEvents } from '../useJournalEvents'
import { createJournalTestI18n, type JournalTestLocale } from './journalTestI18n'

vi.mock('@/stores', () => ({ useAuthStore: () => ({ user: { id: 'calendar-focus-owner' } }) }))
vi.mock('@/api/scheduleService', () => ({ scheduleService: { getById: vi.fn() } }))

const wrappers: VueWrapper[] = []
const reminderKey = 'momichan-journal:reminders:calendar-focus-owner'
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
  ready: true,
  loading: false,
  error: '',
  view: 'month',
}
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  document.body.innerHTML = ''
  localStorage.removeItem(reminderKey)
  vi.restoreAllMocks()
})

function calendarDaySummary(wrapper: VueWrapper, day: number) {
  const button = wrapper.get('[data-day="' + day + '"]')
  const contextId = button.attributes('aria-labelledby')?.split(' ').at(-1)
  return contextId
    ? wrapper.get('[id="' + contextId + '"]').text()
    : button.attributes('aria-label')
}

describe.each([
  ['Journal', EditorialSchedule],
  ['Archive', ArchiveSchedule],
] as const)('%s calendar language', (_, component) => {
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
      expect(calendarDaySummary(wrapper, 14)).toBe(
        i18n.global.t('journal.calendar.dayLabel', {
          date: journalDateLabel(event.date, language),
          count: 1,
        })
      )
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

  it('keeps day counts and list order in sync with date and saved filters', async () => {
    const i18n = createJournalTestI18n('en')
    const reminders = reactive(new Set([event.id]))
    const earlier = { ...event, id: 'earlier', day: 3, date: '2026-11-03' }
    const later = { ...event, id: 'later' }
    const wrapper = mount(component, {
      props: { ...props, events: [event, earlier, later], selectedDay: 'all', reminders },
      global: { plugins: [i18n], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    const rows = () => wrapper.findAll('[data-event]').map((row) => row.attributes('data-event'))
    const expectCount = (item: JournalEvent, count: number) => {
      expect(calendarDaySummary(wrapper, item.day)).toBe(
        i18n.global.t('journal.calendar.dayLabel', {
          date: journalDateLabel(item.date, 'en'),
          count,
        })
      )
    }

    expect(rows()).toEqual(
      component === ArchiveSchedule
        ? [event.id, earlier.id, later.id]
        : [earlier.id, event.id, later.id]
    )
    expectCount(event, 2)
    await wrapper.setProps({ selectedDay: '14' })
    expect(rows()).toEqual([event.id, later.id])
    expectCount(earlier, 1)
    await wrapper.setProps({ savedOnly: true })
    expect(rows()).toEqual([event.id])
    expectCount(event, 1)
    expectCount(earlier, 0)
    reminders.delete(event.id)
    reminders.add(earlier.id)
    await nextTick()
    expect(rows()).toEqual([])
    expect(wrapper.find('.schedule-day-group').exists()).toBe(false)
    expectCount(event, 0)
    expectCount(earlier, 1)
    await wrapper.setProps({ selectedDay: 'all' })
    expect(rows()).toEqual([earlier.id])
    await wrapper.setProps({ events: [later], savedOnly: false })
    expect(rows()).toEqual([later.id])
    expectCount(earlier, 0)
    expectCount(event, 1)
  })

  it('keeps leap-month days and month navigation independent of interface language', async () => {
    const i18n = createJournalTestI18n('ja')
    const wrapper = mount(component, {
      props: { ...props, month: '2024-02', events: [], selectedDay: 'all' },
      global: { plugins: [i18n], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    expect(wrapper.findAll('[data-day]')).toHaveLength(29)
    expect(calendarDaySummary(wrapper, 29)).toContain(journalDateLabel('2024-02-29', 'ja'))
    await wrapper.get('.journal-month-prev').trigger('click')
    await wrapper.get('.journal-month-next').trigger('click')
    expect(wrapper.emitted('change')).toEqual([
      ['month', '2024-01'],
      ['month', '2024-03'],
    ])
    const weekdays = component === ArchiveSchedule ? ['月', '火', '水', '木', '金', '土', '日'] : []
    expect(wrapper.findAll('.calendar-weekdays span').map((node) => node.text())).toEqual(weekdays)
  })

  it.each([
    ['0000-02', 29, 1, 'Tue'],
    ['0099-01', 31, 3, 'Thu'],
    ['0100-02', 28, 0, 'Mon'],
  ] as const)(
    'renders the days and weekdays of four-digit month %s',
    (month, count, offset, weekday) => {
      const wrapper = mount(component, {
        props: { ...props, month, events: [], selectedDay: 'all' },
        global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
      })
      wrappers.push(wrapper)
      expect(wrapper.findAll('[data-day]')).toHaveLength(count)
      const calendar =
        component === ArchiveSchedule
          ? {
              offset: wrapper.findAll('.month-blank').length,
              weekdays: wrapper.findAll('.calendar-weekdays span').map((node) => node.text()),
            }
          : { weekday: wrapper.get('[data-day="1"] small').text() }
      const expected =
        component === ArchiveSchedule
          ? { offset, weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] }
          : { weekday }
      expect(calendar).toEqual(expected)
    }
  )

  it.each([
    ['0099-01', '0098-12', '0099-02'],
    ['0099-12', '0099-11', '0100-01'],
    ['0100-01', '0099-12', '0100-02'],
  ])('preserves four-digit years when navigating from %s', async (month, previous, next) => {
    const wrapper = mount(component, {
      props: { ...props, month, events: [], selectedDay: 'all' },
      global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
    })
    wrappers.push(wrapper)
    await wrapper.get('.journal-month-prev').trigger('click')
    await wrapper.get('.journal-month-next').trigger('click')
    expect(wrapper.emitted('change')).toEqual([
      ['month', previous],
      ['month', next],
    ])
  })

  it.each([
    ['0000-01', '.journal-month-prev', '.journal-month-next', '0000-02'],
    ['9999-12', '.journal-month-next', '.journal-month-prev', '9999-11'],
  ])(
    'keeps month navigation within four-digit years at %s',
    async (month, blocked, allowed, adjacent) => {
      const wrapper = mount(component, {
        props: { ...props, month, events: [], selectedDay: 'all' },
        global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
      })
      wrappers.push(wrapper)
      const blockedButton = wrapper.get<HTMLButtonElement>(blocked)
      expect(blockedButton.element.disabled).toBe(true)
      expect(wrapper.get<HTMLButtonElement>(allowed).element.disabled).toBe(false)
      blockedButton.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      expect(wrapper.emitted('change')).toBeUndefined()
      await wrapper.get(allowed).trigger('click')
      expect(wrapper.emitted('change')).toEqual([['month', adjacent]])

      await wrapper.setProps({ month: adjacent })
      expect(wrapper.get<HTMLButtonElement>(blocked).element.disabled).toBe(false)
      expect(wrapper.get<HTMLButtonElement>(allowed).element.disabled).toBe(false)
      await wrapper.get(blocked).trigger('click')
      expect(wrapper.emitted('change')).toEqual([
        ['month', adjacent],
        ['month', month],
      ])
    }
  )

  it('updates today at Taipei midnight without changing the selected date or month', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-14T15:59:59.000Z'))
    let wrapper: VueWrapper | undefined
    try {
      wrapper = mount(component, {
        props: { ...props, events: [], month: '2026-11', selectedDay: '14' },
        global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
      })
      expect(wrapper.get('.today').attributes('data-day')).toBe('14')
      await vi.advanceTimersByTimeAsync(1000)
      await nextTick()
      expect(wrapper.get('[data-day="14"]').classes()).not.toContain('today')
      expect(wrapper.get('[data-day="15"]').classes()).toContain('today')
      expect(wrapper.get('[data-day="14"]').attributes('aria-pressed')).toBe('true')
      expect(wrapper.emitted('change')).toBeUndefined()
    } finally {
      wrapper?.unmount()
      vi.useRealTimers()
    }
  })

  it('updates today across the Taipei month boundary without changing the calendar month', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T15:59:59.000Z'))
    let wrapper: VueWrapper | undefined
    try {
      wrapper = mount(component, {
        props: { ...props, events: [], month: '2026-12', selectedDay: '9' },
        global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
      })
      expect(wrapper.find('.today').exists()).toBe(false)
      await vi.advanceTimersByTimeAsync(1000)
      await nextTick()
      expect(wrapper.get('[data-day="1"]').classes()).toContain('today')
      expect(wrapper.find('[data-day="31"]').exists()).toBe(true)
      expect(wrapper.get('[data-day="9"]').attributes('aria-pressed')).toBe('true')
      expect(wrapper.emitted('change')).toBeUndefined()
    } finally {
      wrapper?.unmount()
      vi.useRealTimers()
    }
  })

  it('refreshes after hidden days and pageshow without navigating the calendar', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T15:59:59.000Z'))
    const visibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')
    const hiddenDescriptor = Object.getOwnPropertyDescriptor(document, 'hidden')
    let wrapper: VueWrapper | undefined
    try {
      wrapper = mount(component, {
        props: { ...props, events: [], month: '2026-12', selectedDay: '9' },
        global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
      })
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(0)
      expect(vi.getTimerCount()).toBe(0)

      vi.setSystemTime(new Date('2026-12-01T16:00:00.000Z'))
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
      Object.defineProperty(document, 'hidden', { configurable: true, value: false })
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      expect(wrapper.get('[data-day="2"]').classes()).toContain('today')
      expect(vi.getTimerCount()).toBe(1)

      vi.setSystemTime(new Date('2026-12-02T16:00:00.000Z'))
      window.dispatchEvent(new Event('pageshow'))
      await nextTick()
      expect(wrapper.get('[data-day="3"]').classes()).toContain('today')
      expect(wrapper.get('[data-day="9"]').attributes('aria-pressed')).toBe('true')
      expect(wrapper.emitted('change')).toBeUndefined()
    } finally {
      wrapper?.unmount()
      if (visibilityDescriptor) {
        Object.defineProperty(document, 'visibilityState', visibilityDescriptor)
      } else {
        Reflect.deleteProperty(document, 'visibilityState')
      }
      if (hiddenDescriptor) {
        Object.defineProperty(document, 'hidden', hiddenDescriptor)
      } else {
        Reflect.deleteProperty(document, 'hidden')
      }
      vi.useRealTimers()
    }
  })

  it('clears the midnight timer and stays stopped after lifecycle events on unmount', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-30T15:59:59.000Z'))
    let wrapper: VueWrapper | undefined
    try {
      wrapper = mount(component, {
        props: { ...props, events: [], month: '2026-12', selectedDay: '9' },
        global: { plugins: [createJournalTestI18n('en')], stubs: { JournalIcon: true } },
      })
      expect(vi.getTimerCount()).toBe(1)
      wrapper.unmount()
      wrapper = undefined
      expect(vi.getTimerCount()).toBe(0)
      document.dispatchEvent(new Event('visibilitychange'))
      window.dispatchEvent(new Event('pageshow'))
      await vi.advanceTimersByTimeAsync(1000)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      wrapper?.unmount()
      vi.useRealTimers()
    }
  })
})

describe.each([
  ['Journal', EditorialSchedule, '.schedule-page-tools > button:nth-child(2)'],
  ['Archive', ArchiveSchedule, '.archive-calendar-toolbar > button[aria-pressed]'],
] as const)('%s saved-reminder removal focus', (_, component, savedFilterSelector) => {
  async function calendar(options: { last?: boolean; savedOnly?: boolean } = {}) {
    const other = { ...event, id: 'other-calendar-event', title: 'Another saved event' }
    const items = options.last ? [event] : [event, other]
    localStorage.setItem(reminderKey, JSON.stringify(items.map((item) => item.id)))
    const reminders = ref(new Set(items.map((item) => item.id)))
    const changed = vi.fn(() => {
      reminders.value = new Set<string>(JSON.parse(localStorage.getItem(reminderKey) || '[]'))
    })
    const toast = vi.fn()
    const runtime = shallowRef<JournalRuntime>({
      UI: {
        openDialog: vi.fn(),
        icon: () => '',
        hydrate: vi.fn(),
        escape: String,
        focusSelector: () => '',
        refreshBackLabel: vi.fn(),
        closeDialog: vi.fn(),
        toast,
        dispose: vi.fn(),
      },
      Experience: { savedFeedback: vi.fn() },
      SpatialMotion: {
        layout: async (_root, update) => {
          await update()
        },
        preview: vi.fn(),
        stopPreview: vi.fn(),
      },
      getMotion: () => 'reduced',
      setMotion: vi.fn(),
      mount: vi.fn(),
      refreshLocalizedControls: vi.fn(),
      transition: vi.fn(),
      dispose: vi.fn(),
    })
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/schedule', component: { render: () => null } }],
    })
    await router.push('/schedule')
    const host = defineComponent({
      setup() {
        useJournalEvents(runtime).remember(items)
        onMounted(() => document.addEventListener('journalreminderschange', changed))
        onBeforeUnmount(() => document.removeEventListener('journalreminderschange', changed))
        return () =>
          h(component, {
            ...props,
            events: items,
            selectedDay: 'all',
            savedOnly: options.savedOnly ?? true,
            reminders: reminders.value,
          })
      },
    })
    const wrapper = mount(host, {
      attachTo: document.body,
      global: {
        plugins: [createJournalTestI18n('en'), router],
        stubs: { JournalIcon: true },
      },
    })
    wrappers.push(wrapper)
    return { wrapper, changed, toast, other }
  }

  it.each([
    { state: 'another row remains', last: false },
    { state: 'the last row is removed', last: true },
  ])('returns focus to the saved filter after $state', async ({ last }) => {
    const { wrapper, changed, other } = await calendar({ last })
    const button = wrapper.get<HTMLButtonElement>('[data-remind="calendar-event"]').element
    const savedFilter = wrapper.get<HTMLButtonElement>(savedFilterSelector).element
    button.focus()
    button.click()

    expect(changed).toHaveBeenCalledOnce()
    expect(JSON.parse(localStorage.getItem(reminderKey) || '[]')).toEqual(last ? [] : [other.id])
    expect(document.activeElement).toBe(button)
    await nextTick()

    expect(button.isConnected).toBe(false)
    expect(wrapper.findAll('[data-event]').map((row) => row.attributes('data-event'))).toEqual(
      last ? [] : [other.id]
    )
    expect(wrapper.find('.empty-state').exists()).toBe(last)
    expect(document.activeElement).toBe(savedFilter)
  })

  it('syncs the saved list without re-adding the reminder when removal already happened', async () => {
    const { wrapper, changed, other } = await calendar()
    const button = wrapper.get<HTMLButtonElement>('[data-remind="calendar-event"]').element
    const savedFilter = wrapper.get<HTMLButtonElement>(savedFilterSelector).element
    localStorage.setItem(reminderKey, JSON.stringify([other.id]))
    const write = vi.spyOn(Storage.prototype, 'setItem')
    button.focus()
    button.click()
    await nextTick()

    expect(JSON.parse(localStorage.getItem(reminderKey) || '[]')).toEqual([other.id])
    expect(write).not.toHaveBeenCalled()
    expect(changed).toHaveBeenCalledOnce()
    expect(button.isConnected).toBe(false)
    expect(document.activeElement).toBe(savedFilter)
  })

  it('keeps the reminder control focused when the calendar is not saved-only', async () => {
    const { wrapper, changed } = await calendar({ savedOnly: false })
    const reminder = wrapper.get<HTMLButtonElement>('[data-remind="calendar-event"]')
    reminder.element.focus()
    reminder.element.click()
    await nextTick()

    expect(changed).toHaveBeenCalledOnce()
    expect(wrapper.get('[data-remind="calendar-event"]').element).toBe(reminder.element)
    expect(reminder.attributes('aria-pressed')).toBe('false')
    expect(reminder.element.isConnected).toBe(true)
    expect(document.activeElement).toBe(reminder.element)
  })

  it('keeps the saved row and its focus when reminder persistence fails', async () => {
    const { wrapper, changed, toast, other } = await calendar()
    const button = wrapper.get<HTMLButtonElement>('[data-remind="calendar-event"]').element
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
      throw new Error('storage unavailable')
    })
    button.focus()
    button.click()
    await nextTick()

    expect(changed).not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem(reminderKey) || '[]')).toEqual([event.id, other.id])
    expect(toast).toHaveBeenCalledExactlyOnceWith(
      createJournalTestI18n('en').global.t('journal.toast.saveFailed')
    )
    expect(wrapper.get('[data-remind="calendar-event"]').element).toBe(button)
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.isConnected).toBe(true)
    expect(document.activeElement).toBe(button)
  })

  it.each(['another control', 'intentional blur', 'unfocused activation'])(
    'preserves user focus after %s while a saved reminder is removed',
    async (choice) => {
      const { wrapper, changed } = await calendar()
      const button = wrapper.get<HTMLButtonElement>('[data-remind="calendar-event"]').element
      const previous = wrapper.get<HTMLButtonElement>('.journal-month-prev').element
      if (choice !== 'unfocused activation') button.focus()
      button.click()
      if (choice === 'another control') previous.focus()
      else if (choice === 'intentional blur') button.blur()
      await nextTick()

      expect(changed).toHaveBeenCalledOnce()
      expect(button.isConnected).toBe(false)
      expect(document.activeElement).toBe(choice === 'another control' ? previous : document.body)
    }
  )
})

describe('editorial empty-date reset focus', () => {
  function calendar() {
    const wrapper = mount(EditorialSchedule, {
      attachTo: document.body,
      props: { ...props, selectedDay: '8' },
      global: {
        plugins: [createJournalTestI18n('en')],
        stubs: { JournalIcon: true },
      },
    })
    wrappers.push(wrapper)
    return wrapper
  }

  it('returns focus to all events only after the selected-day reset is applied', async () => {
    const wrapper = calendar()
    const button = wrapper.get<HTMLButtonElement>('.empty-state button').element
    const allEvents = wrapper.get('.schedule-page-tools > button').element
    button.focus()
    button.click()
    await nextTick()

    expect(wrapper.emitted('change')).toEqual([['day', 'all']])
    expect(document.activeElement).toBe(button)
    expect(button.isConnected).toBe(true)
    await wrapper.setProps({ selectedDay: 'all' })

    expect(button.isConnected).toBe(false)
    expect(document.activeElement).toBe(allEvents)
    expect(wrapper.get('[data-event]').attributes('data-event')).toBe(event.id)
  })

  it.each(['another control', 'removed control', 'intentional blur', 'unfocused activation'])(
    'preserves user focus after %s while the selected-day reset is pending',
    async (choice) => {
      const wrapper = calendar()
      const button = wrapper.get<HTMLButtonElement>('.empty-state button').element
      const previous = wrapper.get<HTMLButtonElement>('.journal-month-prev').element
      if (choice !== 'unfocused activation') button.focus()
      button.click()
      if (choice === 'another control') previous.focus()
      else if (choice === 'removed control') {
        const outside = document.createElement('button')
        document.body.append(outside)
        outside.focus()
        outside.remove()
      } else if (choice === 'intentional blur') button.blur()

      await wrapper.setProps({ selectedDay: 'all' })

      expect(wrapper.emitted('change')).toEqual([['day', 'all']])
      expect(button.isConnected).toBe(false)
      expect(document.activeElement).toBe(choice === 'another control' ? previous : document.body)
    }
  )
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
