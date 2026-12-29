import { defineComponent, h, nextTick, reactive, shallowRef } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import type { ScheduleResponse } from '@/api/scheduleService'
import { createJournalRuntime, type JournalRuntime } from '../runtime'
import { useJournalEvents } from '../useJournalEvents'
import type { JournalEvent } from '../models'
import { createJournalTestI18n } from './journalTestI18n'
import { prepareJournalDialogHost } from './journalDialogHost'
import { journalDateLabel } from '../localizedDate'

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'owner' }, isAuthenticated: true },
  getById: vi.fn(),
}))
vi.mock('@/stores', () => ({ useAuthStore: () => mocks.auth }))
vi.mock('@/api/scheduleService', () => ({ scheduleService: { getById: mocks.getById } }))
vi.mock('@/utils/modernAPIs', () => ({
  createVisibilityObserver: () => ({ observe: vi.fn(), unobserve: vi.fn(), disconnect: vi.fn() }),
}))
vi.mock('../runtime/viewport-motion.js', () => ({
  installViewportMotion: () => ({ refresh: vi.fn(), dispose: vi.fn() }),
}))
vi.mock('../runtime/layout-motion.js', () => ({
  createLayoutMotion: () => ({ layout: vi.fn(), cancel: vi.fn() }),
}))
vi.mock('../runtime/motion.js', () => ({
  createMotionPreference: ({ changed }: { changed(value: string): void }) => {
    changed('reduced')
    return { set: vi.fn() }
  },
  motionTiming: {},
}))

const id = '019ab001-0000-7000-8000-000000000001'
const item = (): JournalEvent => ({
  id,
  title: '作者原活動「夏」',
  day: 11,
  month: 11,
  date: '2026-11-11',
  week: '三',
  time: '20:00',
  venue: '作者原会場 <&>',
  type: '作者自訂類別',
  tone: 'purple',
  description: '作者原説明 <&>',
  url: 'https://example.com/event',
})
const detailItem = (event = item()): ScheduleResponse => ({
  id: event.id,
  title: event.title,
  description: event.description,
  category: 'live',
  start_date: '2026-11-11T12:00:00Z',
  is_all_day: false,
  is_published: true,
  venue: event.venue,
  event_url: event.url,
  created_at: '2026-11-01T00:00:00Z',
})
let runtime: JournalRuntime
let wrapper: VueWrapper
let events: ReturnType<typeof useJournalEvents>
let i18n: ReturnType<typeof createJournalTestI18n>
let values: string
let router: Router
beforeEach(async () => {
  vi.resetAllMocks()
  mocks.auth = reactive({ user: { id: 'owner' }, isAuthenticated: true })
  mocks.getById.mockResolvedValue(detailItem())
  values = '[]'
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => values)
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation((_key, value) => {
    values = value
  })
  prepareJournalDialogHost()
  i18n = createJournalTestI18n('en')
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/schedule', name: 'schedule', component: { render: () => null } },
      { path: '/schedule/:id', name: 'schedule-detail', component: { render: () => null } },
    ],
  })
  await router.push('/schedule?month=2026-11&day=11&calendar=month&saved=1')
  runtime = createJournalRuntime(vi.fn(), {
    translate: (key, named) => i18n.global.t(key, named ?? {}),
  })
  vi.spyOn(runtime.UI, 'toast').mockImplementation(() => undefined)
  vi.spyOn(runtime.UI, 'openDialog')
  wrapper = mount(
    defineComponent({
      setup() {
        events = useJournalEvents(shallowRef(runtime))
        return () => h('div')
      },
    }),
    { global: { plugins: [i18n, router] } }
  )
})
afterEach(() => {
  wrapper.unmount()
  runtime.dispose()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})
function pressEventButton(eventId: string, action: 'event' | 'remind' = 'event') {
  const button = document.createElement('button')
  button.dataset[action] = eventId
  document.body.append(button)
  button.click()
}

function openEvent(value: JournalEvent = item()) {
  events.remember([value])
  pressEventButton(value.id)
}

function monthEvents(month: string, count: number): JournalEvent[] {
  return Array.from({ length: count }, (_, index) => ({
    ...item(),
    id: `${month}-${index + 1}`,
    title: `${month} event ${index + 1}`,
  }))
}

describe('event dialog language', () => {
  it.each([null, 'https://example.com/event'])(
    'offers the internal detail link when the event URL is %s',
    (url) => {
      openEvent({ ...item(), url })

      const detail = document.querySelector<HTMLAnchorElement>('[data-event-detail]')!
      expect(detail).not.toBeNull()
      expect(detail.getAttribute('href')).toBe(
        `/schedule/${id}?month=2026-11&day=11&calendar=month&saved=1`
      )
      expect(detail.textContent).toContain(i18n.global.t('schedule.viewDetail'))
      expect(detail.hasAttribute('target')).toBe(false)
      const external = document.querySelector<HTMLAnchorElement>('.event-page-link')
      expect(
        external && {
          href: external.getAttribute('href'),
          target: external.target,
          rel: external.rel,
          label: external.querySelector('.event-page-label')?.textContent,
        }
      ).toEqual(
        url
          ? {
              href: url,
              target: '_blank',
              rel: 'noopener noreferrer',
              label: i18n.global.t('schedule.detail.eventPage'),
            }
          : null
      )
    }
  )

  it('navigates within the app from the detail label while retaining calendar filters', async () => {
    openEvent()
    const link = document.querySelector<HTMLAnchorElement>('[data-event-detail]')!
    expect(link).not.toBeNull()
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    link.querySelector('span')!.dispatchEvent(click)
    await flushPromises()

    expect(click.defaultPrevented).toBe(true)
    expect(router.currentRoute.value.name).toBe('schedule-detail')
    expect(router.currentRoute.value.params).toEqual({ id })
    expect(router.currentRoute.value.query).toEqual({
      month: '2026-11',
      day: '11',
      calendar: 'month',
      saved: '1',
    })
    expect(mocks.getById).not.toHaveBeenCalled()
  })

  it.each<MouseEventInit & { prevented?: boolean }>([
    { ctrlKey: true },
    { metaKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
    { prevented: true },
  ])('leaves native detail navigation intact for %j', async ({ prevented, ...options }) => {
    openEvent()
    const link = document.querySelector<HTMLAnchorElement>('[data-event-detail]')!
    expect(link).not.toBeNull()
    const click = new MouseEvent('click', { ...options, bubbles: true, cancelable: true })
    if (prevented) click.preventDefault()
    let intercepted = false
    window.addEventListener(
      'click',
      (event) => {
        intercepted = event.defaultPrevented
        event.preventDefault()
      },
      { once: true }
    )
    link.dispatchEvent(click)
    await flushPromises()

    expect(intercepted).toBe(Boolean(prevented))
    expect(router.currentRoute.value.name).toBe('schedule')
    expect(document.querySelector<HTMLDialogElement>('#app-dialog')!.open).toBe(true)
  })

  it('translates both detail actions without rebuilding their links or losing focus', async () => {
    openEvent()
    const detail = document.querySelector<HTMLAnchorElement>('[data-event-detail]')!
    const external = document.querySelector<HTMLAnchorElement>('.event-page-link')!
    expect(detail).not.toBeNull()
    expect(external).not.toBeNull()
    detail.focus()
    const href = detail.href
    const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length

    i18n.global.locale.value = 'ja'
    await nextTick()

    expect(document.querySelector('[data-event-detail]')).toBe(detail)
    expect(document.querySelector('.event-page-link')).toBe(external)
    expect(detail.textContent).toContain(i18n.global.t('schedule.viewDetail'))
    expect(external.textContent).toContain(i18n.global.t('schedule.detail.eventPage'))
    expect(detail.href).toBe(href)
    expect(document.activeElement).toBe(detail)
    expect(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
  })

  it.each(['a densely booked month', 'returning to an earlier month'] as const)(
    'opens and saves current events after %s',
    (scenario) => {
      const current = monthEvents('July', scenario === 'a densely booked month' ? 301 : 250)
      events.remember(current)
      if (scenario === 'returning to an earlier month') {
        events.remember(monthEvents('August', 250))
        events.remember(current)
      }
      const chosen = current[scenario === 'a densely booked month' ? 0 : 249]!

      pressEventButton(chosen.id)
      expect.soft(document.querySelector('#dialog-title')?.textContent).toBe(chosen.title)
      pressEventButton(chosen.id, 'remind')
      expect.soft(JSON.parse(values)).toEqual([chosen.id])
      expect(mocks.getById).not.toHaveBeenCalled()
    }
  )

  it('releases the page lookup on leave and can reload an older saved event', async () => {
    const cleanup = vi.fn<(release: () => void) => void>()
    const August = monthEvents('August', 301)
    const chosen = August[0]!
    events.remember(monthEvents('July', 1), cleanup)
    events.remember(August, cleanup)
    cleanup.mock.calls[0]![0]()

    pressEventButton(chosen.id, 'remind')
    expect(JSON.parse(values)).toEqual([chosen.id])
    cleanup.mock.calls[1]![0]()
    mocks.getById.mockResolvedValueOnce(detailItem(chosen))

    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()

    expect(mocks.getById).toHaveBeenCalledExactlyOnceWith(chosen.id, {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    const saved = document.querySelector<HTMLButtonElement>('.search-result')!
    expect(saved.textContent).toContain(chosen.title)
    saved.click()
    expect(document.querySelector('#dialog-title')?.textContent).toBe(chosen.title)
  })

  it('loads all 301 saved events without a page snapshot and opens the earliest reminder', async () => {
    const saved = Array.from({ length: 301 }, (_, index) => ({
      ...item(),
      id: `019ab001-0000-7000-8000-${(index + 1).toString(16).padStart(12, '0')}`,
      title: `Saved event ${index + 1}`,
    }))
    const details = new Map(saved.map((event) => [event.id, detailItem(event)]))
    values = JSON.stringify(saved.map((event) => event.id))
    mocks.getById.mockImplementation(async (eventId: string) => details.get(eventId))

    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()

    expect(mocks.getById).toHaveBeenCalledTimes(301)
    expect.soft(document.querySelectorAll('.notifications-dialog .search-result')).toHaveLength(301)
    expect
      .soft(document.querySelector('.notification-summary')!.textContent)
      .toBe(i18n.global.t('journal.calendar.eventCount', { count: 301 }))
    expect(document.querySelector('.notifications-dialog [data-action="notifications"]')).toBeNull()
    expect(runtime.UI.toast).not.toHaveBeenCalled()

    const earliest = saved[0]!
    const button = document.querySelector<HTMLButtonElement>(`[data-event="${earliest.id}"]`)
    expect(button).not.toBeNull()
    button!.click()
    expect(document.querySelector('#dialog-title')!.textContent).toBe(earliest.title)
    const reminder = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    expect(reminder.dataset['remind']).toBe(earliest.id)
    expect(reminder.getAttribute('aria-pressed')).toBe('true')
    expect(reminder.getAttribute('aria-label')).toBe(
      i18n.global.t('journal.actions.removeReminderNamed', { title: earliest.title })
    )
    expect(mocks.getById).toHaveBeenCalledTimes(301)
  })

  it.each([
    ['current', '2026-06-30T15:00:00Z', '2026-07-01'],
    ['stale', '2026-06-30T14:00:00Z', '2026-06-30'],
  ])(
    'uses the calendar date when reopening a saved all-day event with a %s marker',
    async (_, markerStart, day) => {
      values = JSON.stringify([id])
      mocks.getById.mockResolvedValueOnce({
        ...detailItem(),
        start_date: '2026-06-30T15:00:00Z',
        is_all_day: true,
        metadata: {
          schedule_time: {
            version: 1,
            zone: 'Asia/Tokyo',
            start: markerStart,
            all_day: true,
            start_day: '2026-07-01',
          },
        },
      } satisfies ScheduleResponse)

      document.dispatchEvent(new Event('journalnotifications'))
      await flushPromises()

      const saved = document.querySelector<HTMLButtonElement>('.search-result')!
      expect(saved.querySelector('.notification-date')?.getAttribute('data-date')).toBe(day)
      expect(saved.querySelector('.notification-timezone')).toBeNull()
      saved.click()
      expect(document.querySelector('.event-date')?.getAttribute('data-date')).toBe(day)
      expect(document.querySelector('.event-timezone')).toBeNull()
    }
  )

  it('refreshes the all-day time without replacing the dialog or losing reminder focus', async () => {
    openEvent({ ...item(), allDay: true, time: '全天' })
    const time = document.querySelector('.event-time')!
    const reminder = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    reminder.focus()
    const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length
    expect(time.textContent).toBe(i18n.global.t('schedule.allDay'))
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(document.querySelector('.event-time')).toBe(time)
    expect(time.textContent).toBe(i18n.global.t('schedule.allDay'))
    expect(document.activeElement).toBe(reminder)
    expect(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
    expect(document.querySelector('.event-date')!.textContent).toBe(
      journalDateLabel(item().date, 'ja')
    )
  })

  it('keeps author data, reminder values and focus while translating actions', async () => {
    openEvent()
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    const heading = document.querySelector('#dialog-title')!
    button.focus()
    const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(document.querySelector('.event-dialog-remind')).toBe(button)
    expect(document.activeElement).toBe(button)
    expect(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
    expect(heading.textContent).toBe(item().title)
    expect(document.querySelector('#dialog-content')!.textContent).toContain(item().venue)
    expect(document.querySelector('#dialog-content')!.textContent).toContain(item().description)
    expect(document.querySelector('.badge')!.textContent).toBe(item().type)
    expect(document.querySelector('.event-date')!.textContent).toBe(
      journalDateLabel(item().date, 'ja')
    )
    expect(button.getAttribute('aria-label')).toBe(
      i18n.global.t('journal.actions.remindNamed', { title: item().title })
    )
    button.click()
    expect(JSON.parse(values)).toEqual([id])
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.getAttribute('aria-label')).toBe(
      i18n.global.t('journal.actions.removeReminderNamed', { title: item().title })
    )
    expect(runtime.UI.toast).toHaveBeenCalledWith(i18n.global.t('journal.actions.reminded'))
    const announcements = vi.mocked(runtime.UI.toast).mock.calls.length
    i18n.global.locale.value = 'zh-TW'
    await nextTick()
    expect(vi.mocked(runtime.UI.toast).mock.calls).toHaveLength(announcements)
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.querySelector('.event-remind-label')!.textContent).toBe(
      i18n.global.t('journal.actions.reminded')
    )
    expect(mocks.getById).not.toHaveBeenCalled()
  })

  it.each([
    ['a different event', { id, title: 'Wrong response' }],
    ['an invalid date', { start_date: 'not a date' }],
  ])('keeps valid saved events and retries only the entry that returned %s', async (_, invalid) => {
    const other = { ...item(), id: 'second', title: 'Second event' }
    values = JSON.stringify([id, other.id])
    mocks.getById
      .mockResolvedValueOnce(detailItem())
      .mockResolvedValueOnce({ ...detailItem(other), ...invalid })
      .mockResolvedValueOnce(detailItem(other))

    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()

    const titles = () =>
      Array.from(
        document.querySelectorAll('.notifications-dialog .search-result > span'),
        (node) => node.firstChild?.textContent
      )
    expect(titles()).toEqual([item().title])
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.partialLoad')
    )
    document.querySelector<HTMLButtonElement>('[data-action="notifications"]')!.click()
    await flushPromises()

    expect(titles()).toEqual([item().title, other.title])
    expect(mocks.getById.mock.calls.map(([eventId]) => eventId)).toEqual([id, other.id, other.id])
    expect(document.querySelector('[data-action="notifications"]')).toBeNull()
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })

  it('keeps visible reminders when the storage recheck fails after loading event details', async () => {
    const saved = { ...item(), id: 'visible', title: 'Already visible' }
    events.remember([saved])
    values = JSON.stringify([saved.id, id])
    document.dispatchEvent(new Event('journalnotifications'))
    expect(document.querySelector('.search-result')?.textContent).toContain(saved.title)
    vi.mocked(localStorage.getItem).mockImplementationOnce(() => {
      throw new Error('temporarily unavailable')
    })
    await flushPromises()

    expect(document.querySelectorAll('.notifications-dialog .search-result')).toHaveLength(2)
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.partialLoad')
    )
    values = JSON.stringify([id])
    document.querySelector<HTMLButtonElement>('[data-action="notifications"]')!.click()
    await flushPromises()

    expect(document.querySelectorAll('.notifications-dialog .search-result')).toHaveLength(1)
    expect(document.querySelector('.search-result')?.textContent).toContain(item().title)
    expect(document.querySelector('[data-action="notifications"]')).toBeNull()
    expect(mocks.getById).toHaveBeenCalledOnce()
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })

  it('keeps the original reminder key when a detail response normalizes its UUID', async () => {
    const storedId = id.toUpperCase()
    values = JSON.stringify([storedId])
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()

    const saved = document.querySelector<HTMLButtonElement>('.notifications-dialog .search-result')!
    expect(saved.dataset['event']).toBe(storedId)
    saved.click()
    const reminder = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    expect(reminder.getAttribute('aria-pressed')).toBe('true')
    reminder.click()
    expect(JSON.parse(values)).toEqual([])
    expect(mocks.getById).toHaveBeenCalledOnce()
  })

  it('reconciles failed requests with removals and additions made during loading', async () => {
    const added = { ...item(), id: 'added', title: 'Just saved' }
    values = JSON.stringify([id])
    mocks.getById.mockRejectedValueOnce(new Error('offline'))
    document.dispatchEvent(new Event('journalnotifications'))
    events.remember([added])
    values = JSON.stringify([added.id])
    await flushPromises()

    expect(document.querySelector('.search-result')?.textContent).toContain(added.title)
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.eventCount', { count: 1 })
    )
    expect(document.querySelector('[data-action="notifications"]')).toBeNull()
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })

  it('keeps a pending saved-events request alive without rebuilding its dialog on locale change', async () => {
    values = JSON.stringify([id])
    let finish!: (value: unknown) => void
    mocks.getById.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    document.dispatchEvent(new Event('journalnotifications'))
    const summary = document.querySelector('.notification-summary')!
    const signal = mocks.getById.mock.calls[0]![1].signal as AbortSignal
    const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(document.querySelector('.notification-summary')).toBe(summary)
    expect(summary.textContent).toBe(i18n.global.t('common.loading'))
    expect(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
    expect(mocks.getById).toHaveBeenCalledOnce()
    expect(signal.aborted).toBe(false)
    finish(detailItem())
    await flushPromises()
    expect(document.querySelector('.notification-summary')!.textContent).toBe(
      i18n.global.t('journal.calendar.eventCount', { count: 1 })
    )
    expect(document.querySelector('.search-result')!.textContent).toContain(item().title)
    expect(document.querySelector('.notification-timezone')!.textContent).toBe(
      i18n.global.t('journal.calendar.taipeiTime')
    )
    expect(document.querySelector('.notification-date')!.textContent).toBe(
      journalDateLabel(item().date, 'ja', true)
    )
  })

  it('retains the owner guard when language changes during a saved-events load', async () => {
    values = JSON.stringify([id])
    let finish!: (value: unknown) => void
    mocks.getById.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    document.dispatchEvent(new Event('journalnotifications'))
    mocks.auth.user.id = 'another-owner'
    i18n.global.locale.value = 'ja'
    await nextTick()
    finish(detailItem())
    await flushPromises()
    expect(document.querySelector('.search-result')).toBeNull()
    expect(mocks.getById).toHaveBeenCalledOnce()
  })

  it('preserves other reminders on a read failure and retries against the real list', () => {
    values = JSON.stringify(['earlier'])
    openEvent()
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    vi.mocked(localStorage.getItem).mockImplementationOnce(() => {
      throw new Error('unavailable')
    })
    button.click()

    expect(values).toBe(JSON.stringify(['earlier']))
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(runtime.UI.toast).toHaveBeenCalledWith(i18n.global.t('journal.toast.saveFailed'))
    button.click()
    expect(JSON.parse(values)).toEqual(['earlier', id])
    expect(button.getAttribute('aria-pressed')).toBe('true')
  })

  it.each(['', '{', 'null', '{}', '["earlier",2]'])(
    'does not replace unreadable or incompatible reminder data: %s',
    (raw) => {
      values = raw
      events.remember([item()])
      pressEventButton(id, 'remind')
      expect(values).toBe(raw)
      expect(runtime.UI.toast).toHaveBeenCalledWith(i18n.global.t('journal.toast.saveFailed'))
    }
  )

  it('allows the first reminder when no saved data exists', () => {
    events.remember([item()])
    vi.mocked(localStorage.getItem).mockReturnValueOnce(null)
    pressEventButton(id, 'remind')
    expect(JSON.parse(values)).toEqual([id])
  })

  it('keeps valid entries visible in a partially readable schedule without rewriting it', () => {
    const original = JSON.stringify([id, 2])
    values = original
    events.remember([item()])
    document.dispatchEvent(new Event('journalnotifications'))
    expect(document.querySelector('.search-result')?.textContent).toContain(item().title)
    expect(document.querySelector('.notification-summary')!.textContent).toBe(
      i18n.global.t('journal.calendar.partialLoad')
    )
    document.querySelector<HTMLButtonElement>('.search-result')!.click()
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    expect(button.getAttribute('aria-pressed')).toBe('true')
    button.click()
    expect(values).toBe(original)
    expect(button.getAttribute('aria-pressed')).toBe('true')
  })

  it('offers retry instead of an empty schedule when the reminder list cannot be read', async () => {
    values = JSON.stringify([id])
    vi.mocked(localStorage.getItem).mockImplementationOnce(() => {
      throw new Error('unavailable')
    })
    document.dispatchEvent(new Event('journalnotifications'))
    expect(document.querySelector('.notification-summary')!.textContent).toBe(
      i18n.global.t('journal.calendar.partialLoad')
    )
    expect(mocks.getById).not.toHaveBeenCalled()
    document.querySelector<HTMLButtonElement>('[data-action="notifications"]')!.click()
    await flushPromises()
    expect(document.querySelector('.notifications-dialog .search-result')?.textContent).toContain(
      item().title
    )
    expect(values).toBe(JSON.stringify([id]))
  })

  it('updates an open reminder in place on cross-tab saves and clears without persisting again', () => {
    openEvent()
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    button.focus()
    values = JSON.stringify([id])
    window.dispatchEvent(new StorageEvent('storage', { key: 'momichan-journal:reminders:other' }))
    expect(button.getAttribute('aria-pressed')).toBe('false')
    window.dispatchEvent(new StorageEvent('storage', { key: 'momichan-journal:reminders:owner' }))
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.getAttribute('aria-label')).toBe(
      i18n.global.t('journal.actions.removeReminderNamed', { title: item().title })
    )
    expect(button.textContent).toContain(i18n.global.t('journal.actions.reminded'))
    values = '[]'
    window.dispatchEvent(new StorageEvent('storage', { key: null }))
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(button.getAttribute('aria-label')).toBe(
      i18n.global.t('journal.actions.remindNamed', { title: item().title })
    )
    expect(document.activeElement).toBe(button)
    expect(localStorage.setItem).not.toHaveBeenCalled()
    expect(runtime.UI.toast).not.toHaveBeenCalled()
  })

  it('preserves visible reminders if a storage change cannot be read and offers a retry', () => {
    values = JSON.stringify([id])
    events.remember([item()])
    document.dispatchEvent(new Event('journalnotifications'))
    vi.mocked(localStorage.getItem).mockImplementationOnce(() => {
      throw new Error('temporarily unavailable')
    })
    window.dispatchEvent(new StorageEvent('storage', { key: 'momichan-journal:reminders:owner' }))
    expect(document.querySelector('.search-result')?.textContent).toContain(item().title)
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.partialLoad')
    )
    values = '[]'
    document.querySelector<HTMLButtonElement>('[data-action="notifications"]')!.click()
    expect(document.querySelector('.search-result')).toBeNull()
    expect(document.querySelector('[data-action="notifications"]')).toBeNull()
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })

  it('updates the saved schedule when another tab replaces an event while it loads', async () => {
    const replacement = { ...item(), id: 'later', title: 'Later event' }
    events.remember([replacement])
    values = JSON.stringify([id])
    const pending = Promise.withResolvers<ScheduleResponse>()
    mocks.getById.mockReturnValueOnce(pending.promise)
    document.dispatchEvent(new Event('journalnotifications'))
    const signal: AbortSignal = mocks.getById.mock.calls[0]![1].signal
    values = JSON.stringify([replacement.id])
    window.dispatchEvent(new StorageEvent('storage', { key: 'momichan-journal:reminders:owner' }))
    expect(document.querySelector('.search-result')?.textContent).toContain(replacement.title)
    expect(signal.aborted).toBe(true)
    pending.resolve(detailItem())
    await flushPromises()
    expect(document.querySelectorAll('.search-result')).toHaveLength(1)
    expect(document.querySelector('.search-result')?.textContent).toContain(replacement.title)
    expect(mocks.getById).toHaveBeenCalledOnce()

    runtime.UI.closeDialog(true)
    values = JSON.stringify([id])
    window.dispatchEvent(new StorageEvent('storage', { key: 'momichan-journal:reminders:owner' }))
    expect(document.querySelector('#app-dialog[open]')).toBeNull()
    expect(mocks.getById).toHaveBeenCalledOnce()
  })

  it('applies the displayed action if another tab already made the same change', () => {
    openEvent()
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    values = JSON.stringify(['earlier', id])
    button.click()
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(JSON.parse(values)).toEqual(['earlier', id])
    values = JSON.stringify(['earlier'])
    button.click()
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(JSON.parse(values)).toEqual(['earlier'])
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })

  it('uses current failure copy and leaves reminder state intact when persistence fails', async () => {
    openEvent()
    i18n.global.locale.value = 'ja'
    await nextTick()
    vi.mocked(localStorage.setItem).mockImplementationOnce(() => {
      throw new Error('denied')
    })
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    button.click()
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(values).toBe('[]')
    expect(runtime.UI.toast).toHaveBeenCalledWith(i18n.global.t('journal.toast.saveFailed'))
  })
})
