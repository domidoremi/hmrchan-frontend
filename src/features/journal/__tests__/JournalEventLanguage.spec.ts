import { defineComponent, h, nextTick, reactive, shallowRef } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import type { ScheduleResponse } from '@/api/scheduleService'
import { ApiError } from '@/api/client'
import { createJournalRuntime, type JournalRuntime } from '../runtime'
import { useJournalEvents } from '../useJournalEvents'
import { eventModel, type JournalEvent } from '../models'
import { createJournalTestI18n } from './journalTestI18n'
import { prepareJournalDialogHost } from './journalDialogHost'
import { mockCalendarDownloads } from './journalCalendarDownloads'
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
const reminderKey = 'momichan-journal:reminders:owner'
function storageChanged(
  key: string | null = reminderKey,
  storageArea: Storage | null = localStorage
) {
  window.dispatchEvent(new StorageEvent('storage', { key, storageArea }))
}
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
  vi.unstubAllGlobals()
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

describe('saved schedule download', () => {
  const { create, revoke, download, readCalendar } = mockCalendarDownloads()
  const second = { ...detailItem(), id: 'second', title: 'Evening show' }

  it('combines monthly rows and details once, preserving the saved URL and real times', async () => {
    const original = id.toUpperCase()
    values = JSON.stringify([original, second.id, id])
    events.remember([eventModel({ ...detailItem(), end_date: '2026-11-11T14:00:00Z' })])
    mocks.getById.mockResolvedValueOnce(second)
    document.dispatchEvent(new Event('journalnotifications'))
    expect(download()).toBeNull()
    expect(create).not.toHaveBeenCalled()
    await flushPromises()

    const link = download()!
    expect(link.download).toBe('momichan-saved.ics')
    expect(link.getAttribute('href')).toBe('blob:calendar-1')
    expect(link.textContent).toContain(i18n.global.t('schedule.detail.downloadCalendar'))
    const contents = await readCalendar(0)
    expect(contents.match(/^BEGIN:VEVENT/gm)).toHaveLength(2)
    expect(contents).toContain('DTEND:20261111T140000Z')
    expect(contents).toContain('URL:' + window.location.origin + '/schedule/' + original + '\r\n')
    expect(contents).toContain('URL:' + window.location.origin + '/schedule/second\r\n')
    expect(contents).not.toContain('month=')
    expect(contents).not.toContain(item().url)
    expect(mocks.getById.mock.calls.map(([key]) => key)).toEqual([second.id])
    expect(localStorage.setItem).not.toHaveBeenCalled()

    link.focus()
    const pressEnter = (repeat: boolean) =>
      link.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          repeat,
          bubbles: true,
          cancelable: true,
        })
      )
    expect(pressEnter(false)).toBe(true)
    expect(pressEnter(true)).toBe(false)
    for (const locale of ['ja', 'zh-TW', 'zh-CN', 'en'] as const) {
      i18n.global.locale.value = locale
      await nextTick()
      expect(download()).toBe(link)
      expect(document.activeElement).toBe(link)
      expect(link.textContent).toContain(i18n.global.t('schedule.detail.downloadCalendar'))
    }
    expect(create).toHaveBeenCalledOnce()
    expect(revoke).not.toHaveBeenCalled()
    runtime.UI.closeDialog(true)
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:calendar-1')
  })

  it('keeps the saved date and exported date aligned for a legacy all-day month entry', async () => {
    values = JSON.stringify([id])
    const start = '2026-06-30T15:00:00Z'
    const legacy = eventModel({
      ...detailItem(),
      start_date: start,
      is_all_day: true,
      metadata: {
        schedule_time: {
          version: 1,
          zone: 'Asia/Tokyo',
          start,
          all_day: true,
          start_day: '2026-07-01',
        },
      },
    })
    events.remember([legacy])
    document.dispatchEvent(new Event('journalnotifications'))
    const row = document.querySelector<HTMLButtonElement>('.search-result')!
    expect(row.querySelector('.notification-date')?.getAttribute('data-date')).toBe('2026-07-01')
    expect(await readCalendar(0)).toContain('DTSTART;VALUE=DATE:20260701')
    row.click()
    expect(document.querySelector('.event-date')?.getAttribute('data-date')).toBe('2026-07-01')
    expect(legacy.date).toBe('2026-06-30')
    expect(mocks.getById).not.toHaveBeenCalled()
  })

  it.each(['gone', 'moved'])(
    'rechecks a cold detail missing from a newer month while a sibling is pending (%s)',
    async (result) => {
      const pending = Promise.withResolvers<ScheduleResponse>()
      values = JSON.stringify([id, second.id])
      mocks.getById.mockResolvedValueOnce(detailItem()).mockReturnValueOnce(pending.promise)
      if (result === 'gone') mocks.getById.mockRejectedValueOnce(new ApiError('Gone', 410))
      else
        mocks.getById.mockResolvedValueOnce({ ...detailItem(), start_date: '2026-12-20T08:00:00Z' })
      document.dispatchEvent(new Event('journalnotifications'))
      await flushPromises()
      events.remember([], undefined, '2026-11')
      expect(download()).toBeNull()
      pending.resolve({ ...second, start_date: '2026-12-12T08:00:00Z' })
      await flushPromises()
      expect(mocks.getById.mock.calls.map(([key]) => key)).toEqual([id, second.id, id])
      const contents = await readCalendar(download()!)
      expect(contents).not.toContain('DTSTART:20261111T120000Z')
      expect(contents).toContain('DTSTART:20261212T080000Z')
      expect(contents.includes(id)).toBe(result === 'moved')
      expect(contents.includes('DTSTART:20261220T080000Z')).toBe(result === 'moved')
      expect(Boolean(document.querySelector('[data-remove-unavailable]'))).toBe(result === 'gone')
      expect(download()?.textContent?.includes('1/2')).toBe(result === 'gone')
      expect(create).toHaveBeenCalledOnce()
      expect(localStorage.setItem).not.toHaveBeenCalled()
    }
  )

  it('queues a recheck after the pending details, never exporting the old time', async () => {
    const pending = Promise.withResolvers<ScheduleResponse>()
    values = JSON.stringify([id, second.id])
    events.remember([eventModel(detailItem())])
    mocks.getById.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({
      ...detailItem(),
      start_date: '2026-12-10T08:00:00Z',
    })
    document.dispatchEvent(new Event('journalnotifications'))
    events.remember([], undefined, '2026-11')
    expect(document.querySelector('.search-result')).toBeNull()
    expect(download()).toBeNull()
    expect(mocks.getById.mock.calls[0]![1].signal.aborted).toBe(false)
    pending.resolve({ ...second, start_date: '2026-12-11T12:00:00Z' })
    await flushPromises()
    expect(mocks.getById.mock.calls.map(([key]) => key)).toEqual([second.id, id])
    expect(create).toHaveBeenCalledOnce()
    const contents = await readCalendar(0)
    expect(contents.match(/^DTSTART:.*$/gm)).toEqual([
      'DTSTART:20261210T080000Z',
      'DTSTART:20261211T120000Z',
    ])
  })

  it('discards a pending detail that predates a monthly addition and removal', async () => {
    const initial = Promise.withResolvers<ScheduleResponse>()
    values = JSON.stringify([id, second.id])
    mocks.getById
      .mockReturnValueOnce(initial.promise)
      .mockResolvedValueOnce({ ...second, start_date: '2026-12-11T12:00:00Z' })
      .mockRejectedValueOnce(new ApiError('Gone', 410))
    document.dispatchEvent(new Event('journalnotifications'))
    events.remember([eventModel(detailItem())], undefined, '2026-11')
    expect(document.querySelector('.search-result')?.textContent).toContain(item().title)
    events.remember([], undefined, '2026-11')
    expect(document.querySelector('.search-result')).toBeNull()
    initial.resolve(detailItem())
    await flushPromises()
    expect(mocks.getById.mock.calls.map(([key]) => key)).toEqual([id, second.id, id])
    expect(document.querySelector('[data-remove-unavailable]')).not.toBeNull()
    expect(download()?.textContent).toContain('1/2')
    const contents = await readCalendar(0)
    expect(contents).not.toContain(id)
    expect(contents).toContain('SUMMARY:Evening show')
    expect(create).toHaveBeenCalledOnce()
  })

  it('returns from a vanished preview and checks the saved row before offering a new file', async () => {
    values = JSON.stringify([id])
    events.remember([eventModel(detailItem())])
    document.dispatchEvent(new Event('journalnotifications'))
    document.querySelector<HTMLButtonElement>('.search-result')!.click()
    expect(document.querySelector('.event-dialog-remind')).not.toBeNull()
    mocks.getById.mockResolvedValueOnce({ ...detailItem(), start_date: '2026-12-10T08:00:00Z' })
    events.remember([], undefined, '2026-11')
    expect(document.querySelector('.event-dialog-remind')).toBeNull()
    expect(download()).toBeNull()
    await flushPromises()
    expect(mocks.getById).toHaveBeenCalledExactlyOnceWith(id, expect.any(Object))
    expect(document.querySelector('.notification-date')?.getAttribute('data-date')).toBe(
      '2026-12-10'
    )
    expect(document.querySelector<HTMLButtonElement>('[data-dialog-back]')!.hidden).toBe(true)
    expect(await readCalendar(1)).toContain('DTSTART:20261210T080000Z')
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })

  it('closes a vanished standalone preview only when the matching month finishes', () => {
    openEvent(eventModel(detailItem()))
    events.remember([])
    events.remember([], undefined, '2026-12')
    expect(document.querySelector('#app-dialog.event-dialog[open]')).not.toBeNull()
    events.remember([], undefined, '2026-11')
    expect(document.querySelector('#app-dialog[open]')).toBeNull()
    expect(mocks.getById).not.toHaveBeenCalled()
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })

  it('rechecks a row missing from a finished month only on demand if the dialog is closed', async () => {
    values = JSON.stringify([id])
    events.remember([eventModel(detailItem())])
    events.remember([], undefined, '2026-11')
    expect(mocks.getById).not.toHaveBeenCalled()
    mocks.getById.mockRejectedValueOnce(new ApiError('Gone', 410))
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()
    expect(mocks.getById).toHaveBeenCalledExactlyOnceWith(id, expect.any(Object))
    expect(document.querySelector('[data-remove-unavailable]')).not.toBeNull()
    expect(create).not.toHaveBeenCalled()
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })

  it('refreshes an existing link after a calendar change and discards it if the row becomes invalid', async () => {
    values = JSON.stringify([id])
    events.remember([eventModel(detailItem())])
    document.dispatchEvent(new Event('journalnotifications'))
    const link = download()!
    link.focus()
    events.remember([eventModel({ ...detailItem(), start_date: '2026-11-11T10:00:00Z' })])
    expect(download()).toBe(link)
    expect(document.activeElement).toBe(link)
    expect(link.getAttribute('href')).toBe('blob:calendar-2')
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:calendar-1')
    expect(await readCalendar(1)).toContain('DTSTART:20261111T100000Z')
    events.remember([eventModel({ ...detailItem(), is_published: false })])
    expect(download()).toBeNull()
    expect(revoke.mock.calls).toEqual([['blob:calendar-1'], ['blob:calendar-2']])
    expect(document.activeElement).toBe(document.querySelector('#dialog-title'))
    expect(runtime.UI.openDialog).toHaveBeenCalledOnce()
    expect(mocks.getById).not.toHaveBeenCalled()
  })

  it('shows the included share on partial failure, then refreshes it after a retry', async () => {
    values = JSON.stringify([id, second.id, 'removed'])
    events.remember([eventModel(detailItem())])
    mocks.getById
      .mockRejectedValueOnce(new ApiError('Unavailable', 503))
      .mockRejectedValueOnce(new ApiError('Removed', 410))
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()
    expect(download()?.textContent).toContain('1/3')
    expect((await readCalendar(0)).match(/^BEGIN:VEVENT/gm)).toHaveLength(1)
    mocks.getById.mockResolvedValueOnce(second).mockRejectedValueOnce(new ApiError('Removed', 410))
    document.querySelector<HTMLButtonElement>('[data-action="notifications"]')!.click()
    expect(download()).toBeNull()
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:calendar-1')
    await flushPromises()
    expect(download()?.textContent).toContain('2/3')
    expect(await readCalendar(1)).toContain('SUMMARY:Evening show')
    document.querySelector<HTMLButtonElement>('[data-remove-unavailable]')!.click()
    expect(download()?.textContent).not.toContain('2/3')
    expect(download()?.getAttribute('href')).toBe('blob:calendar-3')
    expect(JSON.parse(values)).toEqual([id, second.id])
  })

  it('skips display-only entries, unconfirmed sources and unreadable saved lists', () => {
    values = JSON.stringify([id])
    events.remember([item()])
    document.dispatchEvent(new Event('journalnotifications'))
    expect(download()).toBeNull()
    events.remember([{ ...eventModel(second), id }])
    expect(download()).toBeNull()
    events.remember([eventModel({ ...detailItem(), is_all_day: true })])
    expect(download()).toBeNull()
    expect(create).not.toHaveBeenCalled()
    events.remember([eventModel(detailItem())])
    expect(download()).not.toBeNull()
    download()!.focus()
    values = JSON.stringify([id, 4])
    storageChanged()
    expect(download()).toBeNull()
    expect(document.activeElement).toBe(document.querySelector('#dialog-title'))
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:calendar-1')
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })

  it('releases the download on dialog replacement, storage changes, account switch and unmount', async () => {
    values = JSON.stringify([id])
    events.remember([eventModel(detailItem()), eventModel(second)])
    document.dispatchEvent(new Event('journalnotifications'))
    document.querySelector<HTMLButtonElement>('.search-result')!.click()
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:calendar-1')
    document.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    expect(download()?.getAttribute('href')).toBe('blob:calendar-2')
    download()!.focus()
    values = JSON.stringify([second.id])
    storageChanged()
    expect(document.activeElement).toBe(download())
    expect(await readCalendar(2)).not.toContain(id)
    expect(revoke).toHaveBeenLastCalledWith('blob:calendar-2')
    mocks.auth.user.id = 'another-owner'
    expect(revoke).toHaveBeenLastCalledWith('blob:calendar-3')
    document.dispatchEvent(new Event('journalnotifications'))
    expect(download()?.getAttribute('href')).toBe('blob:calendar-4')
    wrapper.unmount()
    expect(revoke.mock.calls).toEqual([
      ['blob:calendar-1'],
      ['blob:calendar-2'],
      ['blob:calendar-3'],
      ['blob:calendar-4'],
    ])
  })
})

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

  it('keeps all saved events accessible across months beyond the recent-event limit', async () => {
    const earlier = monthEvents('July', 300)
    events.remember(earlier)
    events.remember([])
    const ids = [...earlier.map((event) => event.id), id]
    values = JSON.stringify(ids)
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()

    const rows = document.querySelectorAll<HTMLButtonElement>('.search-result')
    expect(rows).toHaveLength(ids.length)
    expect(Array.from(rows, (row) => row.dataset['event'])).toEqual(ids)
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.eventCount', { count: ids.length })
    )
    rows[0]!.click()
    expect(document.querySelector('#dialog-title')?.textContent).toBe(earlier[0]!.title)
    const reminder = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    reminder.click()
    expect(reminder.getAttribute('aria-pressed')).toBe('false')
    reminder.click()
    expect(reminder.getAttribute('aria-pressed')).toBe('true')
    document.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    await flushPromises()
    expect(document.querySelectorAll('.search-result')).toHaveLength(ids.length)
    expect(mocks.getById).toHaveBeenCalledExactlyOnceWith(id, expect.any(Object))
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

  it('changes the reminder only once while Enter is held in the event dialog', () => {
    openEvent()
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    button.focus()
    function enter(repeat: boolean) {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter',
        repeat,
        bubbles: true,
        cancelable: true,
      })
      if (button.dispatchEvent(event)) button.click()
    }

    enter(false)
    enter(true)
    expect(localStorage.setItem).toHaveBeenCalledExactlyOnceWith(reminderKey, JSON.stringify([id]))
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(button)

    enter(false)
    expect(JSON.parse(values)).toEqual([])
    expect(button.getAttribute('aria-pressed')).toBe('false')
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

  it('removes all spellings of a saved UUID from a calendar action without merging other IDs', () => {
    const calendarId = id.toUpperCase()
    values = JSON.stringify(['first', id, 'FIRST', calendarId])
    storageChanged()
    events.remember([{ ...item(), id: calendarId }])
    const button = document.createElement('button')
    button.dataset['remind'] = calendarId
    button.setAttribute('aria-pressed', 'true')
    document.body.append(button)
    button.click()

    expect(JSON.parse(values)).toEqual(['first', 'FIRST'])
    expect([...events.reminders.value]).toEqual(['first', 'FIRST'])
  })

  it('uses a matching calendar event for the saved list and dialog regardless of UUID case', async () => {
    const storedId = id.toUpperCase()
    values = JSON.stringify([storedId])
    events.remember([item()])
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()
    expect(mocks.getById).not.toHaveBeenCalled()
    const row = document.querySelector<HTMLButtonElement>('.notifications-dialog .search-result')!
    expect(row.dataset['event']).toBe(storedId)
    row.click()
    const reminder = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    expect(reminder.dataset['remind']).toBe(storedId)
    expect(reminder.getAttribute('aria-pressed')).toBe('true')
    expect(localStorage.setItem).not.toHaveBeenCalled()
    reminder.click()
    expect(JSON.parse(values)).toEqual([])
    expect(reminder.getAttribute('aria-pressed')).toBe('false')
  })

  it('keeps the original reminder key when a detail response normalizes its UUID', async () => {
    const storedId = id.toUpperCase()
    values = JSON.stringify([storedId, id])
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

  it('syncs the current account reminder in place on storage updates and clear', async () => {
    openEvent()
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    const bell = button.querySelector('svg')!.innerHTML
    button.focus()
    values = JSON.stringify([id])
    storageChanged('momichan-journal:reminders:other')
    storageChanged(reminderKey, sessionStorage)
    storageChanged(reminderKey, null)
    expect(button.getAttribute('aria-pressed')).toBe('false')
    storageChanged()
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.querySelector('svg')!.innerHTML).not.toBe(bell)
    expect(button.getAttribute('aria-label')).toBe(
      i18n.global.t('journal.actions.removeReminderNamed', { title: item().title })
    )
    expect(button.textContent).toBe(i18n.global.t('journal.actions.reminded'))
    expect(events.reminders.value.has(id)).toBe(true)
    i18n.global.locale.value = 'ja'
    await nextTick()
    values = '[]'
    storageChanged(null)
    expect(button.getAttribute('aria-pressed')).toBe('false')
    expect(button.textContent).toBe(i18n.global.t('journal.actions.remind'))
    expect(button.querySelector('svg')!.innerHTML).toBe(bell)
    expect(events.reminders.value.has(id)).toBe(false)
    expect(document.activeElement).toBe(button)
    expect(runtime.UI.openDialog).toHaveBeenCalledOnce()
    expect(runtime.UI.toast).not.toHaveBeenCalled()
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'honors the visible action before a storage event arrives (saved %s)',
    (saved) => {
      values = JSON.stringify(saved ? [id] : [])
      openEvent()
      const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
      const updated = saved ? ['other'] : ['other', id]
      values = JSON.stringify(updated)
      button.click()
      expect(JSON.parse(values)).toEqual(updated)
      expect(localStorage.setItem).not.toHaveBeenCalled()
      expect(button.getAttribute('aria-pressed')).toBe(String(!saved))
      expect(events.reminders.value).toEqual(new Set(updated))
    }
  )

  it('cancels an outdated saved-events load when another tab changes the list', async () => {
    const first = Promise.withResolvers<ScheduleResponse>()
    values = JSON.stringify([id])
    mocks.getById.mockReturnValueOnce(first.promise)
    document.dispatchEvent(new Event('journalnotifications'))
    const signal = mocks.getById.mock.calls[0]![1].signal as AbortSignal
    const second = { ...item(), id: 'second', title: 'Other event' }
    events.remember([second])
    values = JSON.stringify([second.id])
    storageChanged()
    expect(signal.aborted).toBe(true)
    first.resolve(detailItem())
    await flushPromises()
    expect(document.querySelector('.search-result')!.textContent).toContain(second.title)
    expect(document.querySelector('.notification-summary')!.textContent).toBe(
      i18n.global.t('journal.calendar.eventCount', { count: 1 })
    )
    expect(mocks.getById).toHaveBeenCalledOnce()
  })

  it('refreshes a rescheduled row in place, including all-day and timed transitions', async () => {
    values = JSON.stringify([id])
    events.remember([item()])
    document.dispatchEvent(new Event('journalnotifications'))
    const row = document.querySelector<HTMLButtonElement>('.search-result')!
    row.focus()
    const moved = {
      ...item(),
      title: 'Autumn <Day> & Show',
      day: 12,
      date: '2026-11-12',
      allDay: true,
    }
    events.remember([moved])
    expect(row.textContent).toContain(moved.title)
    expect(row.querySelector('.notification-date')?.getAttribute('data-date')).toBe(moved.date)
    expect(row.querySelector('.notification-timezone')).toBeNull()
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(row.querySelector('.notification-date')?.textContent).toBe(
      journalDateLabel(moved.date, 'ja', true)
    )
    expect(row.querySelector('.notification-time')?.textContent).toBe(
      i18n.global.t('schedule.allDay')
    )

    events.remember([item()])
    expect(row.querySelector('.notification-time')?.textContent).toBe(item().time)
    expect(row.querySelector('.notification-timezone')?.textContent).toBe(
      i18n.global.t('journal.calendar.taipeiTime')
    )
    expect(document.activeElement).toBe(row)
    expect(runtime.UI.openDialog).toHaveBeenCalledOnce()
    expect(mocks.getById).not.toHaveBeenCalled()
  })

  it('updates the open event and returns to its revised saved row without extra history', () => {
    values = JSON.stringify([id])
    const original = { ...item(), allDay: true, time: '全天' }
    events.remember([original])
    document.dispatchEvent(new Event('journalnotifications'))
    const row = document.querySelector<HTMLButtonElement>('.search-result')!
    row.focus()
    row.click()
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    button.focus()
    events.remember([])
    events.remember([{ ...original }])
    expect(document.activeElement).toBe(button)
    expect(runtime.UI.openDialog).toHaveBeenCalledTimes(2)

    const moved = {
      ...item(),
      id: id.toUpperCase(),
      title: 'New <time>',
      day: 12,
      date: '2026-11-12',
      venue: 'Hall B',
      url: null,
    }
    events.remember([moved])
    expect(document.querySelector('#dialog-title')?.textContent).toBe(moved.title)
    expect(document.querySelector('.event-date')?.getAttribute('data-date')).toBe(moved.date)
    expect(document.querySelector('.event-time')?.textContent).toBe(moved.time)
    expect(document.querySelector('.event-timezone')?.textContent).toBe(
      i18n.global.t('journal.calendar.taipeiTime')
    )
    expect(document.querySelector('#dialog-content')?.textContent).toContain(moved.venue)
    expect(document.querySelector('.event-page-label')).toBeNull()
    expect(document.querySelector('[data-event-detail]')?.getAttribute('data-event-detail')).toBe(
      id
    )
    expect(document.activeElement).toBe(document.querySelector('.event-dialog-remind'))
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      i18n.global.t('journal.actions.removeReminderNamed', { title: moved.title })
    )
    document.querySelector<HTMLButtonElement>('[data-dialog-back]')!.click()
    expect(document.activeElement).toBe(document.querySelector('.search-result'))
    expect(document.activeElement?.textContent).toContain(moved.title)
    expect(mocks.getById).not.toHaveBeenCalled()
  })

  it.each(['.dialog-actions [data-close]', '.event-page-link'])(
    'keeps focus on %s when an event link changes',
    (selector) => {
      openEvent()
      document.querySelector<HTMLElement>(selector)!.focus()
      const url = 'https://example.com/revised'
      events.remember([{ ...item(), url }])
      expect(document.querySelector('.event-page-link')?.getAttribute('href')).toBe(url)
      expect(document.activeElement).toBe(document.querySelector(selector))
    }
  )

  it('shows calendar-supplied saved rows while other details are still loading', async () => {
    const second = { ...item(), id: 'second' }
    const third = { ...item(), id: 'third', title: 'Calendar-supplied event' }
    const pending = Promise.withResolvers<ScheduleResponse>()
    const savedOrder = [second.id, third.id, id]
    const visibleIds = () =>
      Array.from(document.querySelectorAll('.search-result'), (row) =>
        row.getAttribute('data-event')
      )
    values = JSON.stringify(savedOrder)
    events.remember([item()])
    mocks.getById.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(detailItem(third))
    document.dispatchEvent(new Event('journalnotifications'))
    const row = document.querySelector<HTMLButtonElement>('.search-result')!
    row.focus()
    events.remember([{ ...item(), time: '21:30' }, third])
    expect(visibleIds()).toEqual([third.id, id])
    expect(document.querySelector('.search-result')?.textContent).toContain(third.title)
    expect(document.activeElement).toBe(row)
    expect(row.querySelector('.notification-time')?.textContent).toBe('21:30')
    expect(mocks.getById.mock.calls[0]![1].signal.aborted).toBe(false)
    pending.resolve(detailItem(second))
    await flushPromises()
    expect(visibleIds()).toEqual(savedOrder)
    expect(document.activeElement?.querySelector('.notification-time')?.textContent).toBe('21:30')
    expect(mocks.getById).toHaveBeenCalledTimes(2)
  })

  it('shows a saved event immediately when the calendar covers its pending detail', async () => {
    const detail = Promise.withResolvers<ScheduleResponse>()
    values = JSON.stringify([id])
    mocks.getById.mockReturnValueOnce(detail.promise)
    document.dispatchEvent(new Event('journalnotifications'))
    events.remember([item()])
    expect(document.querySelector('.search-result')?.textContent).toContain(item().title)
    expect(mocks.getById.mock.calls[0]![1].signal.aborted).toBe(true)
    detail.reject(new Error('unavailable'))
    await flushPromises()
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.eventCount', { count: 1 })
    )
    expect(document.querySelector('[data-action="notifications"]')).toBeNull()
    expect(mocks.getById).toHaveBeenCalledOnce()
  })

  it('clears a detail failure when the calendar later supplies the saved event', async () => {
    values = JSON.stringify([id])
    mocks.getById.mockRejectedValueOnce(new Error('unavailable'))
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.partialLoad')
    )
    events.remember([item()])
    expect(document.querySelector('.search-result')?.textContent).toContain(item().title)
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.eventCount', { count: 1 })
    )
    expect(document.querySelector('[data-action="notifications"]')).toBeNull()
    expect(mocks.getById).toHaveBeenCalledOnce()
  })

  it.each([
    ['empty', undefined],
    ['invalid date', { ...detailItem(), start_date: 'not-a-date' }],
    ['wrong event', { ...detailItem(), id: 'second', title: 'Mismatched detail' }],
  ] as const)('retries only the invalid saved detail (%s)', async (_, invalid) => {
    const second = { ...item(), id: 'second', title: 'Other event' }
    values = JSON.stringify([id, second.id])
    mocks.getById.mockResolvedValueOnce(invalid).mockResolvedValueOnce(detailItem(second))
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()

    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.partialLoad')
    )
    expect(document.querySelectorAll('.search-result')).toHaveLength(1)
    expect(document.querySelector('.search-result')?.textContent).toContain(second.title)
    mocks.getById.mockResolvedValueOnce(detailItem())
    document.querySelector<HTMLButtonElement>('[data-action="notifications"]')!.click()
    await flushPromises()

    expect(mocks.getById.mock.calls.map(([requested]) => requested)).toEqual([id, second.id, id])
    expect(
      Array.from(document.querySelectorAll('.search-result'), (row) =>
        row.getAttribute('data-event')
      )
    ).toEqual([id, second.id])
    expect(document.querySelector('[data-action="notifications"]')).toBeNull()
  })

  it('keeps temporarily unavailable events retryable, not removable', async () => {
    values = JSON.stringify([id])
    mocks.getById.mockRejectedValueOnce(new ApiError('Unavailable', 503))
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()
    expect(document.querySelector('[data-remove-unavailable]')).toBeNull()
    document.querySelector<HTMLButtonElement>('[data-action="notifications"]')!.click()
    await flushPromises()
    expect(document.querySelector('.search-result')?.textContent).toContain(item().title)
    expect(localStorage.setItem).not.toHaveBeenCalled()
  })

  it.each([404, 410])('removes only missing saved events (%i) on request', async (status) => {
    const missing = 'removed'
    const stored = JSON.stringify([missing, id])
    values = stored
    mocks.getById.mockRejectedValueOnce(new ApiError('Not found', status))
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()

    expect(document.querySelector('.search-result')?.textContent).toContain(item().title)
    expect(values).toBe(stored)
    expect(document.querySelector('[data-action="notifications"]')).toBeNull()
    const remove = document.querySelector<HTMLButtonElement>('[data-remove-unavailable]')!
    expect(remove.textContent).toBe(
      i18n.global.t('journal.calendar.removeUnavailable', { count: 1 })
    )
    i18n.global.locale.value = 'ja'
    await nextTick()
    expect(remove.textContent).toBe(
      i18n.global.t('journal.calendar.removeUnavailable', { count: 1 })
    )

    vi.mocked(localStorage.setItem).mockImplementationOnce(() => {
      throw new Error('denied')
    })
    remove.click()
    expect(runtime.UI.toast).toHaveBeenCalledWith(i18n.global.t('journal.toast.saveFailed'))
    expect(values).toBe(stored)
    expect(remove.isConnected).toBe(true)

    remove.click()
    expect(JSON.parse(values)).toEqual([id])
    expect([...events.reminders.value]).toEqual([id])
    expect(document.querySelector('[data-remove-unavailable]')).toBeNull()
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()
    expect(mocks.getById.mock.calls.map(([requested]) => requested)).toEqual([missing, id])
    expect(document.querySelector('.search-result')?.textContent).toContain(item().title)
  })

  it('keeps retry available only for entries still missing after a calendar update', async () => {
    const second = { ...item(), id: 'second', title: 'Other event' }
    values = JSON.stringify([second.id, id])
    mocks.getById
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
    document.dispatchEvent(new Event('journalnotifications'))
    await flushPromises()

    events.remember([item()])
    expect(document.querySelector('.search-result')?.textContent).toContain(item().title)
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.partialLoad')
    )
    expect(document.querySelector('[data-remove-unavailable]')).toBeNull()
    expect(mocks.getById).toHaveBeenCalledTimes(2)
    mocks.getById.mockResolvedValueOnce(detailItem(second))
    document.querySelector<HTMLButtonElement>('[data-action="notifications"]')!.click()
    await flushPromises()
    expect(mocks.getById).toHaveBeenCalledTimes(3)
    expect(mocks.getById).toHaveBeenLastCalledWith(second.id, expect.any(Object))
    expect(
      Array.from(document.querySelectorAll('.search-result'), (row) =>
        row.getAttribute('data-event')
      )
    ).toEqual([second.id, id])
    expect(document.querySelector('[data-action="notifications"]')).toBeNull()
  })

  it('keeps pending details for other events and skips a later batch covered by the calendar', async () => {
    const entries = monthEvents('July', 4)
    const pending = Promise.withResolvers<ScheduleResponse>()
    values = JSON.stringify(entries.map((entry) => entry.id))
    mocks.getById
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValueOnce(detailItem(entries[2]))
    document.dispatchEvent(new Event('journalnotifications'))
    events.remember([entries[1]!, entries[3]!])
    expect(mocks.getById.mock.calls[0]![1].signal.aborted).toBe(false)
    pending.resolve(detailItem(entries[0]))
    await flushPromises()
    expect(mocks.getById).toHaveBeenCalledTimes(3)
    expect(document.querySelectorAll('.search-result')).toHaveLength(4)
    expect(document.querySelector('.notification-summary')?.textContent).toBe(
      i18n.global.t('journal.calendar.eventCount', { count: 4 })
    )
    expect(document.querySelector('[data-action="notifications"]')).toBeNull()
  })

  it('switches reminder storage on account change and stops listening on unmount', () => {
    openEvent()
    const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    expect(button.getAttribute('aria-pressed')).toBe('false')
    values = JSON.stringify([id])
    mocks.auth.user.id = 'another-owner'
    expect(localStorage.getItem).toHaveBeenLastCalledWith(
      'momichan-journal:reminders:another-owner'
    )
    expect(events.reminders.value.has(id)).toBe(true)
    expect(document.querySelector('#app-dialog[open]')).toBeNull()
    values = '[]'
    storageChanged()
    expect(events.reminders.value.has(id)).toBe(true)
    wrapper.unmount()
    storageChanged('momichan-journal:reminders:another-owner')
    expect(events.reminders.value.has(id)).toBe(true)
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

  it('cancels a pending saved-events request when another dialog replaces it', async () => {
    values = JSON.stringify([id])
    let finish!: (value: unknown) => void
    mocks.getById.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )

    document.dispatchEvent(new Event('journalnotifications'))
    const signal = mocks.getById.mock.calls[0]![1].signal as AbortSignal
    const otherEvent = { ...item(), id: 'different-event', title: 'Other event' }
    openEvent(otherEvent)

    expect(signal.aborted).toBe(true)
    finish(detailItem())
    await flushPromises()

    expect(document.querySelector('#dialog-title')?.textContent).toBe(otherEvent.title)
    expect(document.querySelector('.search-result')).toBeNull()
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

  it.each([2, '', '   '])(
    'keeps valid entries visible without rewriting a schedule with an invalid ID (%j)',
    (invalidId) => {
      const original = JSON.stringify([id, invalidId])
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
      expect(mocks.getById).not.toHaveBeenCalled()
    }
  )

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
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'momichan-journal:reminders:other',
        storageArea: localStorage,
      })
    )
    expect(button.getAttribute('aria-pressed')).toBe('false')
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'momichan-journal:reminders:owner',
        storageArea: localStorage,
      })
    )
    expect(button.getAttribute('aria-pressed')).toBe('true')
    expect(button.getAttribute('aria-label')).toBe(
      i18n.global.t('journal.actions.removeReminderNamed', { title: item().title })
    )
    expect(button.textContent).toContain(i18n.global.t('journal.actions.reminded'))
    values = '[]'
    window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: localStorage }))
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
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'momichan-journal:reminders:owner',
        storageArea: localStorage,
      })
    )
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
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'momichan-journal:reminders:owner',
        storageArea: localStorage,
      })
    )
    expect(document.querySelector('.search-result')?.textContent).toContain(replacement.title)
    expect(signal.aborted).toBe(true)
    pending.resolve(detailItem())
    await flushPromises()
    expect(document.querySelectorAll('.search-result')).toHaveLength(1)
    expect(document.querySelector('.search-result')?.textContent).toContain(replacement.title)
    expect(mocks.getById).toHaveBeenCalledOnce()

    runtime.UI.closeDialog(true)
    values = JSON.stringify([id])
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'momichan-journal:reminders:owner',
        storageArea: localStorage,
      })
    )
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

  it.each([
    ['adding', false],
    ['removing', true],
  ] as const)(
    'keeps existing reminders when reading storage fails before %s a reminder',
    (_, saved) => {
      values = JSON.stringify(saved ? [id, 'other'] : ['other'])
      openEvent()
      const stored = values
      const selected = events.reminders.value
      const button = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
      vi.mocked(localStorage.getItem).mockImplementationOnce(() => {
        throw new Error('denied')
      })

      button.click()

      expect.soft(button.getAttribute('aria-pressed')).toBe(String(saved))
      expect.soft(events.reminders.value).toBe(selected)
      expect.soft(values).toBe(stored)
      expect.soft(localStorage.setItem).not.toHaveBeenCalled()
      expect(runtime.UI.toast).toHaveBeenCalledExactlyOnceWith(
        i18n.global.t('journal.toast.saveFailed')
      )

      button.click()
      expect(button.getAttribute('aria-pressed')).toBe(String(!saved))
      expect(JSON.parse(values)).toEqual(saved ? ['other'] : ['other', id])
    }
  )

  it.each(['event dialog', 'saved events', 'storage event'])(
    'keeps loaded reminders when storage cannot be read during %s',
    async (action) => {
      const stored = JSON.stringify([id])
      values = stored
      events.remember([item()])
      storageChanged()
      const selected = events.reminders.value
      vi.mocked(localStorage.getItem).mockImplementationOnce(() => {
        throw new Error('read unavailable')
      })

      if (action === 'event dialog') pressEventButton(id)
      else if (action === 'saved events') document.dispatchEvent(new Event('journalnotifications'))
      else storageChanged()
      await flushPromises()

      expect(events.reminders.value).toBe(selected)
      expect(document.querySelector('.event-dialog-remind')?.getAttribute('aria-pressed')).toBe(
        action === 'event dialog' ? 'true' : undefined
      )
      expect(document.querySelector('.search-result')?.textContent?.includes(item().title)).toBe(
        action === 'saved events' ? true : undefined
      )
      expect(values).toBe(stored)
      expect(localStorage.setItem).not.toHaveBeenCalled()

      values = '[]'
      storageChanged()
      expect(events.reminders.value.size).toBe(0)
    }
  )

  it('does not carry loaded reminders into another account when its storage is unavailable', () => {
    values = JSON.stringify([id])
    openEvent()
    vi.mocked(localStorage.getItem).mockImplementationOnce(() => {
      throw new Error('read unavailable')
    })

    mocks.auth.user.id = 'another-owner'

    expect(events.reminders.value.size).toBe(0)
    expect(document.querySelector('#app-dialog[open]')).toBeNull()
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
