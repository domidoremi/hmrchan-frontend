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
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { ApiError } from '@/api/client/error-mapping'
import type { ScheduleResponse } from '@/api/scheduleService'
import { createJournalRuntime, type JournalRuntime } from '../runtime'
import { useJournalEvents } from '../useJournalEvents'
import type { JournalEvent } from '../models'
import { createJournalTestI18n } from './journalTestI18n'
import { prepareJournalDialogHost } from './journalDialogHost'
import { journalDateLabel } from '../localizedDate'
import JournalEventCard from '../JournalEventCard.vue'

const mocks = vi.hoisted(() => ({
  auth: { user: { id: 'owner' } as { id: string } | undefined, isAuthenticated: true },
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
  vi.clearAllMocks()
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

  it('requests a saved reminder UUID once and accepts an equivalent detail ID', async () => {
    const requested = id.toUpperCase()
    values = JSON.stringify([requested, id])
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()

    expect(mocks.getById.mock.calls.map(([eventId]) => eventId)).toEqual([requested])
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.eventCount', { count: 1 })
    )
    expect(document.querySelectorAll('.search-result')).toHaveLength(1)
    expect(localStorage.setItem).not.toHaveBeenCalled()
    document.querySelector<HTMLButtonElement>('.search-result')!.click()
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    expect(button.getAttribute('aria-pressed')).toBe('true')
    button.click()
    expect(JSON.parse(values)).toEqual([])
  })

  it('uses the calendar UUID for a saved reminder and preserves other original IDs on removal', async () => {
    const other = '019AB001-0000-7000-8000-000000000002'
    values = JSON.stringify([id.toUpperCase()])
    events.remember([item()])
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()
    expect(mocks.getById).not.toHaveBeenCalled()
    document.querySelector<HTMLButtonElement>('.search-result')!.click()
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    expect(button.dataset['remind']).toBe(id)
    expect(button.getAttribute('aria-pressed')).toBe('true')
    values = JSON.stringify([other, id.toUpperCase()])
    button.click()
    expect(JSON.parse(values)).toEqual([other])
    expect(button.getAttribute('aria-pressed')).toBe('false')
  })

  it.each([0, 301])(
    'keeps a saved event updated after switching to a month with %i other events',
    async (count) => {
      values = JSON.stringify([id])
      document.dispatchEvent(new Event('journalnotifications'))
      await flushPromises()
      expect(document.querySelector('.search-result')?.textContent).toContain(item().title)
      runtime.UI.closeDialog(true)

      const updated = { ...item(), title: 'Rescheduled event', time: '21:30' }
      events.remember([updated])
      events.remember(monthEvents('December', count))
      document.dispatchEvent(new Event('journalnotifications'))
      await flushPromises()

      expect(mocks.getById).toHaveBeenCalledTimes(1)
      const saved = document.querySelector<HTMLButtonElement>('.search-result')!
      expect(saved.textContent).toContain(updated.title)
      expect(saved.querySelector('.notification-time')?.textContent).toBe(updated.time)
      saved.click()
      expect(document.querySelector('#dialog-title')?.textContent).toBe(updated.title)
      expect(document.querySelector('.event-time')?.textContent).toBe(updated.time)
    }
  )

  it.each(['succeeds', 'fails'])(
    'keeps the calendar result when a pending saved event request %s',
    async (outcome) => {
      values = JSON.stringify([id])
      const pending = Promise.withResolvers<ScheduleResponse>()
      mocks.getById.mockReturnValueOnce(pending.promise)
      document.dispatchEvent(new Event('journalnotifications'))
      expect(mocks.getById).toHaveBeenCalledOnce()

      const current = { ...item(), title: 'New calendar title', time: '21:30' }
      events.remember([current])
      if (outcome === 'succeeds') pending.resolve(detailItem())
      else pending.reject(new Error('Offline'))
      await flushPromises()

      expect(document.querySelector('.notification-summary')?.textContent).toBe(
        i18n.global.t('journal.calendar.eventCount', { count: 1 })
      )
      expect(
        document.querySelector('.notifications-dialog [data-action="notifications"]')
      ).toBeNull()
      const saved = document.querySelector<HTMLButtonElement>('.search-result')!
      expect(saved.textContent).toContain(current.title)
      expect(saved.querySelector('.notification-time')?.textContent).toBe(current.time)
      events.remember(monthEvents('December', 301))
      saved.click()
      expect(document.querySelector('#dialog-title')?.textContent).toBe(current.title)
      expect(document.querySelector('.event-time')?.textContent).toBe(current.time)
    }
  )

  it('removes only missing saved events on request and keeps temporary failures retryable', async () => {
    const ids = ['missing', 'gone', 'offline', id]
    values = JSON.stringify(ids)
    mocks.getById
      .mockRejectedValueOnce(new ApiError('Not found', 404))
      .mockRejectedValueOnce(new ApiError('Gone', 410))
      .mockRejectedValueOnce(new ApiError('Unavailable', 503))
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()
    expect(values).toBe(JSON.stringify(ids))
    const remove = document.querySelector<HTMLButtonElement>('[data-remove-missing]')
    expect(remove?.textContent).toBe(i18n.global.t('journal.calendar.removeMissing', { count: 2 }))
    remove?.focus()
    i18n.global.locale.value = 'zh-CN'
    await nextTick()
    expect(document.activeElement).toBe(remove)
    expect(remove?.textContent).toBe(i18n.global.t('journal.calendar.removeMissing', { count: 2 }))

    remove?.click()
    await flushPromises()
    expect(values).toBe(JSON.stringify(['offline', id]))
    expect(document.querySelector('[data-remove-missing]')).toBeNull()
    expect(mocks.getById).toHaveBeenCalledTimes(4)
    mocks.getById.mockResolvedValueOnce({ ...detailItem(), id: 'offline' })
    document
      .querySelector<HTMLButtonElement>('.notifications-dialog [data-action="notifications"]')
      ?.click()
    await flushPromises()
    expect(mocks.getById.mock.calls.map(([requested]) => requested)).toEqual([...ids, 'offline'])
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.eventCount', { count: 2 })
    )
    document.querySelector<HTMLButtonElement>('[data-event="' + id + '"]')?.click()
    expect(document.querySelector('#dialog-title')?.textContent).toBe(item().title)
  })

  it('shows the empty state after removing the last missing reminder and ignores the old action', async () => {
    values = JSON.stringify([id])
    mocks.getById.mockRejectedValueOnce(new ApiError('Not found', 404))
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()
    const remove = document.querySelector<HTMLButtonElement>('[data-remove-missing]')
    remove?.click()
    expect(values).toBe('[]')
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.states.noEvents')
    )
    expect(document.querySelector('.notifications-dialog [data-action="notifications"]')).toBeNull()
    values = JSON.stringify([id])
    remove?.click()
    expect(values).toBe(JSON.stringify([id]))
    expect(Storage.prototype.setItem).toHaveBeenCalledOnce()
  })

  it('preserves missing reminders on storage failure or when the calendar finds them', async () => {
    values = JSON.stringify([id])
    mocks.getById.mockRejectedValueOnce(new ApiError('Not found', 404))
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()
    const remove = document.querySelector<HTMLButtonElement>('[data-remove-missing]')
    expect(remove).not.toBeNull()
    vi.mocked(Storage.prototype.setItem).mockImplementationOnce(() => {
      throw new Error('Storage unavailable')
    })
    remove?.click()
    expect(runtime.UI.toast).toHaveBeenCalledWith(i18n.global.t('journal.toast.saveFailed'))
    expect(values).toBe(JSON.stringify([id]))
    expect(remove?.isConnected).toBe(true)

    events.remember([item()])
    remove?.click()
    expect(values).toBe(JSON.stringify([id]))
    expect(Storage.prototype.setItem).toHaveBeenCalledOnce()
    expect(document.querySelector('.notifications-dialog [data-event]')?.textContent).toContain(
      item().title
    )
  })

  it.each(['offline', 'wrong ID'])(
    'skips calendar results in later batches and retries only the missing event after %s',
    async (failure) => {
      const saved = monthEvents('November', 4)
      const ids = saved.map((event) => event.id)
      values = JSON.stringify(ids)
      const details = new Map(saved.map((event) => [event.id, detailItem(event)]))
      mocks.getById.mockImplementation(async (eventId: string) => details.get(eventId))
      if (failure === 'offline') mocks.getById.mockRejectedValueOnce(new Error('Offline'))
      else mocks.getById.mockResolvedValueOnce(detailItem())
      document.dispatchEvent(new Event('journalnotifications'))
      events.remember(saved.slice(3))
      await flushPromises()

      expect(mocks.getById).toHaveBeenCalledTimes(3)
      expect(document.querySelectorAll('.notifications-dialog .search-result')).toHaveLength(3)
      expect(document.querySelector('[data-remove-missing]')).toBeNull()
      expect(document.querySelector('.notification-summary')?.textContent).toBe(
        i18n.global.t('journal.calendar.partialLoad')
      )
      document
        .querySelector<HTMLButtonElement>('.notifications-dialog [data-action="notifications"]')!
        .click()
      await flushPromises()
      expect(mocks.getById.mock.calls.map(([eventId]) => eventId)).toEqual([
        ...ids.slice(0, 3),
        ids[0],
      ])
      expect(
        [...document.querySelectorAll<HTMLElement>('.notifications-dialog [data-event]')].map(
          (button) => button.dataset['event']
        )
      ).toEqual(ids)
      expect(
        document.querySelector('.notifications-dialog [data-action="notifications"]')
      ).toBeNull()
    }
  )

  it.each([
    ['empty response', null],
    ['invalid instant', { start_date: 'not a date' }],
    ['impossible day', { start_date: '2026-02-30T12:00:00Z' }],
    ['invalid end', { end_date: 'not a date' }],
    ['blank title', { title: '  ' }],
    ['invalid description', { description: {} }],
  ] as const)(
    'keeps later reminders available when a saved detail is malformed (%s)',
    async (_, change) => {
      const saved = monthEvents('November', 4)
      const ids = saved.map((event) => event.id)
      values = JSON.stringify(ids)
      const details = new Map(saved.map((event) => [event.id, detailItem(event)]))
      mocks.getById.mockImplementation(async (eventId: string) => details.get(eventId))
      mocks.getById.mockResolvedValueOnce(change && { ...detailItem(saved[0]), ...change })

      document.dispatchEvent(new Event('journalnotifications'))
      await flushPromises()
      const visible = () =>
        [...document.querySelectorAll<HTMLElement>('.notifications-dialog [data-event]')].map(
          (button) => button.dataset['event']
        )
      expect(visible()).toEqual(ids.slice(1))
      expect(document.querySelector('.notification-summary')?.textContent).toBe(
        i18n.global.t('journal.calendar.partialLoad')
      )
      document
        .querySelector<HTMLButtonElement>('.notifications-dialog [data-action="notifications"]')!
        .click()
      await flushPromises()
      expect(mocks.getById.mock.calls.map(([eventId]) => eventId)).toEqual([...ids, ids[0]])
      expect(visible()).toEqual(ids)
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

  it('keeps an evicted event reminder usable for the restored account only while open', async () => {
    const guestKey = 'momichan-journal:reminders:guest'
    const accountKey = 'momichan-journal:reminders:restored-owner'
    const storage = new Map([[guestKey, JSON.stringify([id])]])
    vi.mocked(localStorage.getItem).mockImplementation((key) => storage.get(key) ?? null)
    vi.mocked(localStorage.setItem).mockImplementation((key, value) => {
      storage.set(key, value)
    })
    mocks.auth.user = undefined
    mocks.auth.isAuthenticated = false
    await nextTick()
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()
    document.querySelector<HTMLButtonElement>('.search-result')!.click()
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    expect(button.getAttribute('aria-pressed')).toBe('true')
    events.remember(monthEvents('December', 301))

    mocks.auth.user = { id: 'restored-owner' }
    mocks.auth.isAuthenticated = true
    await nextTick()
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect
      .soft(button.getAttribute('aria-label'))
      .toBe(i18n.global.t('journal.actions.remindNamed', { title: item().title }))
    button.click()
    expect(localStorage.setItem).toHaveBeenCalledExactlyOnceWith(accountKey, JSON.stringify([id]))
    expect(storage.get(guestKey)).toBe(JSON.stringify([id]))
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(mocks.getById).toHaveBeenCalledOnce()

    runtime.UI.closeDialog(true)
    pressEventButton(id, 'remind')
    expect(localStorage.setItem).toHaveBeenCalledOnce()
  })

  it('reopens evicted event details from dialog history and uses the current reminder state', () => {
    openEvent()
    const current = monthEvents('December', 301)
    events.remember(current)
    pressEventButton(current[0]!.id)
    expect(document.querySelector('#dialog-title')?.textContent).toBe(current[0]!.title)
    values = JSON.stringify([id])

    document.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    expect(document.querySelector('#dialog-title')?.textContent).toBe(item().title)
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    expect(button.getAttribute('aria-pressed')).toBe('true')
    button.click()
    expect(JSON.parse(values)).toEqual([])
    expect(mocks.getById).not.toHaveBeenCalled()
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

  it.each(['close', 'native close', 'replace', 'owner', 'unmount'] as const)(
    'cancels a saved-events load when its dialog context changes through %s',
    async (change) => {
      values = JSON.stringify([id, `${id}-2`, `${id}-3`, `${id}-4`])
      let finish!: (value: ScheduleResponse) => void
      mocks.getById.mockReturnValueOnce(
        new Promise<ScheduleResponse>((resolve) => {
          finish = resolve
        })
      )
      document.dispatchEvent(new Event('journalnotifications'))
      const signals = mocks.getById.mock.calls.map(([, config]) => config.signal as AbortSignal)
      expect(signals).toHaveLength(3)
      expect(signals.every((signal) => !signal.aborted)).toBe(true)

      const dialog = document.querySelector<HTMLDialogElement>('#app-dialog')!
      if (change === 'close') runtime.UI.closeDialog(true)
      else if (change === 'native close') dialog.close()
      else if (change === 'replace') openEvent({ ...item(), id: `${id}-other` })
      else if (change === 'owner') {
        values = '[]'
        mocks.auth.user = { id: 'another-owner' }
        await nextTick()
      } else wrapper.unmount()

      expect.soft(signals.every((signal) => signal.aborted)).toBe(true)
      const wasOpen = dialog.open
      const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length
      const content = document.querySelector('#dialog-content')!.innerHTML
      finish(detailItem())
      await flushPromises()
      expect(dialog.open).toBe(wasOpen)
      expect(mocks.getById).toHaveBeenCalledTimes(3)
      expect(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
      expect(document.querySelector('#dialog-content')!.innerHTML).toBe(content)
      expect(runtime.UI.toast).not.toHaveBeenCalled()
    }
  )

  it('does not reopen notifications when a read settles before the native close event is delivered', async () => {
    values = JSON.stringify([id, id + '-2', id + '-3', id + '-4'])
    let finish!: (value: ScheduleResponse) => void
    mocks.getById.mockReturnValueOnce(
      new Promise<ScheduleResponse>((resolve) => {
        finish = resolve
      })
    )
    document.dispatchEvent(new Event('journalnotifications'))
    const dialog = document.querySelector<HTMLDialogElement>('#app-dialog')!
    const signal = mocks.getById.mock.calls[0]![1].signal as AbortSignal
    const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length
    // Native close() clears open before its queued close event reaches the controller.
    dialog.close = () => {
      dialog.open = false
    }
    dialog.close()
    finish(detailItem())
    await flushPromises()

    expect.soft(dialog.open).toBe(false)
    expect.soft(mocks.getById).toHaveBeenCalledTimes(3)
    expect.soft(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
    expect.soft(document.querySelector('.search-result')).toBeNull()
    expect(localStorage.setItem).not.toHaveBeenCalled()
    dialog.dispatchEvent(new Event('close'))
    expect(signal.aborted).toBe(true)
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
    values = '[]'
    mocks.auth.user = { id: 'another-owner' }
    i18n.global.locale.value = 'ja'
    await nextTick()
    finish(detailItem())
    await flushPromises()
    expect(document.querySelector('.search-result')).toBeNull()
    expect(mocks.getById).toHaveBeenCalledOnce()
  })

  it('refreshes cached saved events when the reminder owner changes', async () => {
    events.remember([item()])
    values = JSON.stringify([id])
    document.dispatchEvent(new Event('journalnotifications'))

    expect(document.querySelector('.search-result')?.textContent).toContain(item().title)

    values = '[]'
    mocks.auth.user = { id: 'another-owner' }
    await nextTick()

    expect(document.querySelector('.search-result')).toBeNull()
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.states.noEvents')
    )
    expect(mocks.getById).not.toHaveBeenCalled()
  })

  it('refreshes saved events and their count when reminders change in another tab', () => {
    const saved = [item(), { ...item(), id: `${id}-second`, title: 'Second saved event' }]
    events.remember(saved)
    values = JSON.stringify(saved.map((event) => event.id))
    document.dispatchEvent(new Event('journalnotifications'))
    expect(document.querySelectorAll('.search-result')).toHaveLength(2)

    const oldValue = values
    values = JSON.stringify([saved[1]!.id])
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'momichan-journal:reminders:owner',
        storageArea: localStorage,
        oldValue,
        newValue: values,
      })
    )

    expect(document.querySelectorAll('.search-result')).toHaveLength(1)
    expect(document.querySelector('.search-result')?.textContent).toContain(saved[1]!.title)
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.eventCount', { count: 1 })
    )
    expect(mocks.getById).not.toHaveBeenCalled()
  })

  it.each(['momichan-journal:reminders:owner', null])(
    'clears saved events when another tab removes storage key %s',
    (key) => {
      events.remember([item()])
      values = JSON.stringify([id])
      document.dispatchEvent(new Event('journalnotifications'))

      const oldValue = values
      values = '[]'
      window.dispatchEvent(
        new StorageEvent('storage', { key, storageArea: localStorage, oldValue, newValue: null })
      )

      expect(document.querySelector('.search-result')).toBeNull()
      expect(document.querySelector('.notification-summary')?.textContent).toBe(
        i18n.global.t('journal.states.noEvents')
      )
      expect(mocks.getById).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['unrelated local storage', 'unrelated-key', 'localStorage'],
    ['another reminder owner', 'momichan-journal:reminders:another-owner', 'localStorage'],
    ['session reminders', 'momichan-journal:reminders:owner', 'sessionStorage'],
    ['cleared session storage', null, 'sessionStorage'],
  ] as const)('keeps saved events unchanged after %s changes', (_label, key, area) => {
    events.remember([item()])
    values = JSON.stringify([id])
    document.dispatchEvent(new Event('journalnotifications'))
    const result = document.querySelector('.search-result')!
    const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length

    values = '[]'
    window.dispatchEvent(new StorageEvent('storage', { key, storageArea: window[area] }))

    expect(document.querySelector('.search-result')).toBe(result)
    expect(result.textContent).toContain(item().title)
    expect(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
    expect(mocks.getById).not.toHaveBeenCalled()
  })

  it.each([
    ['cancels a reminder', true, false, 'momichan-journal:reminders:owner'],
    ['saves a reminder', false, true, 'momichan-journal:reminders:owner'],
    ['clears reminders', true, false, null],
  ] as const)(
    'updates the focused event reminder in place when another tab %s',
    async (_change, wasSaved, saved, key) => {
      values = JSON.stringify(wasSaved ? [id] : [])
      openEvent()
      const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
      const label = button.querySelector('.event-remind-label')!
      const heading = document.querySelector('#dialog-title')!
      const originalIcon = button.querySelector('svg')!.innerHTML
      const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length
      button.focus()

      const oldValue = values
      values = JSON.stringify(saved ? [id] : [])
      window.dispatchEvent(
        new StorageEvent('storage', { key, storageArea: localStorage, oldValue, newValue: values })
      )

      expect(button.getAttribute('aria-pressed')).toBe(String(saved))
      expect(button.getAttribute('aria-label')).toBe(
        i18n.global.t(
          saved ? 'journal.actions.removeReminderNamed' : 'journal.actions.remindNamed',
          {
            title: item().title,
          }
        )
      )
      expect(label.textContent).toBe(
        i18n.global.t(saved ? 'journal.actions.reminded' : 'journal.actions.remind')
      )
      expect(button.querySelector('svg')!.innerHTML).not.toBe(originalIcon)
      expect(document.querySelector('.event-dialog-remind')).toBe(button)
      expect(button.querySelector('.event-remind-label')).toBe(label)
      expect(document.querySelector('#dialog-title')).toBe(heading)
      expect(document.activeElement).toBe(button)
      expect(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
      expect(localStorage.setItem).not.toHaveBeenCalled()
      expect(runtime.UI.toast).not.toHaveBeenCalled()
      expect(mocks.getById).not.toHaveBeenCalled()

      i18n.global.locale.value = 'ja'
      await nextTick()
      expect(button.getAttribute('aria-pressed')).toBe(String(saved))
      expect(button.getAttribute('aria-label')).toBe(
        i18n.global.t(
          saved ? 'journal.actions.removeReminderNamed' : 'journal.actions.remindNamed',
          {
            title: item().title,
          }
        )
      )
      expect(label.textContent).toBe(
        i18n.global.t(saved ? 'journal.actions.reminded' : 'journal.actions.remind')
      )
      expect(document.activeElement).toBe(button)
      expect(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)

      button.click()
      expect(JSON.parse(values)).toEqual(saved ? [] : [id])
      expect(button.getAttribute('aria-pressed')).toBe(String(!saved))
      expect(button.querySelector('svg')!.innerHTML).toBe(originalIcon)
    }
  )

  it.each([
    ['saved guest event to an unsaved account event', true, false],
    ['unsaved guest event to a saved account event', false, true],
  ] as const)(
    'refreshes the focused reminder in place when restoring a %s',
    async (_change, guestSaved, accountSaved) => {
      const guestKey = 'momichan-journal:reminders:guest'
      const accountKey = 'momichan-journal:reminders:restored-owner'
      const guestValues = JSON.stringify(guestSaved ? [id] : [])
      const accountValues = JSON.stringify(accountSaved ? [id] : [])
      const storage = new Map([
        [guestKey, guestValues],
        [accountKey, accountValues],
      ])
      vi.mocked(localStorage.getItem).mockImplementation((key) => storage.get(key) ?? null)
      vi.mocked(localStorage.setItem).mockImplementation((key, value) => {
        storage.set(key, value)
      })
      mocks.auth.user = undefined
      mocks.auth.isAuthenticated = false
      await nextTick()

      openEvent()
      const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
      const label = button.querySelector('.event-remind-label')!
      const heading = document.querySelector('#dialog-title')!
      const originalIcon = button.querySelector('svg')!.innerHTML
      const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length
      button.focus()
      expect(button.getAttribute('aria-pressed')).toBe(String(guestSaved))

      mocks.auth.user = { id: 'restored-owner' }
      mocks.auth.isAuthenticated = true
      await nextTick()

      expect.soft(button.getAttribute('aria-pressed')).toBe(String(accountSaved))
      expect
        .soft(button.getAttribute('aria-label'))
        .toBe(
          i18n.global.t(
            accountSaved ? 'journal.actions.removeReminderNamed' : 'journal.actions.remindNamed',
            { title: item().title }
          )
        )
      expect
        .soft(label.textContent)
        .toBe(i18n.global.t(accountSaved ? 'journal.actions.reminded' : 'journal.actions.remind'))
      expect.soft(button.querySelector('svg')!.innerHTML).not.toBe(originalIcon)
      expect(document.querySelector('.event-dialog-remind')).toBe(button)
      expect(button.querySelector('.event-remind-label')).toBe(label)
      expect(document.querySelector('#dialog-title')).toBe(heading)
      expect(heading.textContent).toBe(item().title)
      expect(document.activeElement).toBe(button)
      expect(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
      expect(localStorage.setItem).not.toHaveBeenCalled()
      expect(runtime.UI.toast).not.toHaveBeenCalled()
      expect(mocks.getById).not.toHaveBeenCalled()

      button.click()

      const toggledValues = JSON.stringify(accountSaved ? [] : [id])
      expect(localStorage.setItem).toHaveBeenCalledExactlyOnceWith(accountKey, toggledValues)
      expect(storage).toEqual(
        new Map([
          [guestKey, guestValues],
          [accountKey, toggledValues],
        ])
      )
      expect(button.getAttribute('aria-pressed')).toBe(String(!accountSaved))
      expect(button.querySelector('svg')!.innerHTML).toBe(originalIcon)
    }
  )

  it.each([
    ['unrelated local storage', 'unrelated-key', 'localStorage'],
    ['another reminder owner', 'momichan-journal:reminders:another-owner', 'localStorage'],
    ['session reminders', 'momichan-journal:reminders:owner', 'sessionStorage'],
    ['cleared session storage', null, 'sessionStorage'],
  ] as const)(
    'keeps the focused event reminder unchanged after %s changes',
    (_label, key, area) => {
      values = JSON.stringify([id])
      openEvent()
      const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
      const content = document.querySelector('#dialog-content')!.innerHTML
      const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length
      button.focus()

      values = '[]'
      window.dispatchEvent(new StorageEvent('storage', { key, storageArea: window[area] }))

      expect(document.querySelector('#dialog-content')!.innerHTML).toBe(content)
      expect(document.querySelector('.event-dialog-remind')).toBe(button)
      expect(document.activeElement).toBe(button)
      expect(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
      expect(localStorage.setItem).not.toHaveBeenCalled()
      expect(runtime.UI.toast).not.toHaveBeenCalled()
      expect(mocks.getById).not.toHaveBeenCalled()
    }
  )

  it('leaves closed notifications intact when reminders change in another tab', () => {
    events.remember([item()])
    values = JSON.stringify([id])
    document.dispatchEvent(new Event('journalnotifications'))
    runtime.UI.closeDialog(true)
    const dialog = document.querySelector<HTMLDialogElement>('#app-dialog')!
    const content = document.querySelector('#dialog-content')!.innerHTML
    const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length

    values = '[]'
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'momichan-journal:reminders:owner',
        storageArea: localStorage,
      })
    )

    expect(document.querySelector('#dialog-content')!.innerHTML).toBe(content)
    expect(dialog.open).toBe(false)
    expect(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
    expect(mocks.getById).not.toHaveBeenCalled()
  })

  it('ignores storage changes after the event controller unmounts', () => {
    events.remember([item()])
    values = JSON.stringify([id])
    document.dispatchEvent(new Event('journalnotifications'))
    wrapper.unmount()
    const result = document.querySelector('.search-result')!
    const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length

    values = JSON.stringify([`${id}-uncached`])
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'momichan-journal:reminders:owner',
        storageArea: localStorage,
      })
    )

    expect(document.querySelector('.search-result')).toBe(result)
    expect(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
    expect(mocks.getById).not.toHaveBeenCalled()
  })

  it('discards an older saved-events load after another tab clears reminders', async () => {
    values = JSON.stringify([id])
    let finish!: (value: unknown) => void
    mocks.getById.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    document.dispatchEvent(new Event('journalnotifications'))

    values = '[]'
    window.dispatchEvent(
      new StorageEvent('storage', { key: null, storageArea: localStorage, newValue: null })
    )
    expect(mocks.getById.mock.calls[0]![1].signal.aborted).toBe(true)
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.states.noEvents')
    )
    const renders = vi.mocked(runtime.UI.openDialog).mock.calls.length
    finish(detailItem())
    await flushPromises()

    expect(document.querySelector('.search-result')).toBeNull()
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.states.noEvents')
    )
    expect(vi.mocked(runtime.UI.openDialog).mock.calls).toHaveLength(renders)
    expect(mocks.getById).toHaveBeenCalledOnce()
  })

  it('keeps an existing reminder when the reminder read recovers after opening the dialog', () => {
    values = JSON.stringify(['other', id])
    vi.mocked(localStorage.getItem).mockImplementationOnce(() => {
      throw new Error('storage unavailable')
    })
    openEvent()
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    expect(button.getAttribute('aria-pressed')).toBe('false')
    button.focus()
    button.click()

    expect(JSON.parse(values)).toEqual(['other', id])
    expect(localStorage.setItem).not.toHaveBeenCalled()
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.getAttribute('aria-label')).toBe(
      i18n.global.t('journal.actions.removeReminderNamed', { title: item().title })
    )
    expect(document.activeElement).toBe(button)
    expect(runtime.UI.toast).toHaveBeenCalledWith(i18n.global.t('journal.actions.reminded'))

    button.click()
    expect(JSON.parse(values)).toEqual(['other'])
    expect(button.getAttribute('aria-pressed')).toBe('false')
  })

  it.each(['read error', 'broken JSON', 'non-array'] as const)(
    'does not overwrite existing reminders after a %s',
    (failure) => {
      values = JSON.stringify(['other', id])
      openEvent()
      const reminder = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
      if (failure === 'read error') {
        vi.mocked(localStorage.getItem).mockImplementationOnce(() => {
          throw new Error('storage unavailable')
        })
      } else {
        values = failure === 'broken JSON' ? '[' : '{}'
      }
      const original = values
      reminder.click()
      expect(localStorage.setItem).not.toHaveBeenCalled()
      expect(values).toBe(original)
      expect(reminder.getAttribute('aria-pressed')).toBe('true')
      expect(runtime.UI.toast).toHaveBeenCalledWith(i18n.global.t('journal.toast.saveFailed'))

      values = JSON.stringify(['other', id])
      reminder.click()
      expect(JSON.parse(values)).toEqual(['other'])
      expect(reminder.getAttribute('aria-pressed')).toBe('false')
    }
  )

  it('accepts the first reminder when the storage key does not exist', () => {
    openEvent()
    vi.mocked(localStorage.getItem).mockReturnValueOnce(null)
    document.querySelector<HTMLButtonElement>('.event-dialog-remind')!.click()
    expect(JSON.parse(values)).toEqual([id])
  })

  it('retries an unreadable reminder list without fetching blank IDs', async () => {
    values = JSON.stringify(['', '  ', null, id, id])
    vi.mocked(localStorage.getItem).mockImplementationOnce(() => {
      throw new Error('storage unavailable')
    })
    document.dispatchEvent(new Event('journalnotifications'))
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.partialLoad')
    )
    expect(mocks.getById).not.toHaveBeenCalled()
    document
      .querySelector<HTMLButtonElement>('.notifications-dialog [data-action="notifications"]')!
      .click()
    await flushPromises()
    expect(mocks.getById.mock.calls.map(([eventId]) => eventId)).toEqual([id])
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.eventCount', { count: 1 })
    )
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

  it('keeps a page reminder translated after saving, changing language and cancelling', async () => {
    const page = mount(
      defineComponent({
        setup() {
          const saved = ref(false)
          const readReminders = () => {
            saved.value = JSON.parse(values).includes(id)
          }
          onMounted(() => document.addEventListener('journalreminderschange', readReminders))
          onBeforeUnmount(() =>
            document.removeEventListener('journalreminderschange', readReminders)
          )
          return () => h(JournalEventCard, { event: item(), saved: saved.value })
        },
      }),
      {
        attachTo: document.body,
        global: { plugins: [i18n], stubs: { JournalIcon: true } },
      }
    )

    try {
      openEvent()
      const pageReminder = page.get<HTMLButtonElement>('[data-remind]')
      const dialogReminder = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!

      dialogReminder.click()
      await nextTick()

      expect(JSON.parse(values)).toEqual([id])
      expect(pageReminder.attributes('aria-pressed')).toBe('true')
      expect(pageReminder.text()).toBe(i18n.global.t('journal.actions.reminded'))

      i18n.global.locale.value = 'ja'
      await nextTick()

      expect(page.get('[data-remind]').element).toBe(pageReminder.element)
      expect(pageReminder.text()).toBe(i18n.global.t('journal.actions.reminded'))
      expect(pageReminder.attributes('aria-label')).toBe(
        i18n.global.t('journal.actions.removeReminderNamed', { title: item().title })
      )

      dialogReminder.click()
      await nextTick()

      expect(JSON.parse(values)).toEqual([])
      expect(pageReminder.attributes('aria-pressed')).toBe('false')
      expect(pageReminder.text()).toBe(i18n.global.t('journal.actions.remind'))
      expect(pageReminder.attributes('aria-label')).toBe(
        i18n.global.t('journal.actions.remindNamed', { title: item().title })
      )
    } finally {
      page.unmount()
    }
  })
})
