import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, h, nextTick, reactive } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { scheduleService, type ScheduleResponse } from '@/api/scheduleService'
import { ApiError } from '@/api/client'
import { getPublicSnapshot } from '@/utils/cache'
import SchedulePage from '@/views/SchedulePage.vue'
import JournalPage from '../JournalPage.vue'
import JournalShell from '../JournalShell.vue'
import { journalLegacyView } from '../legacyView'
import { prepareJournalDialogHost } from './journalDialogHost'
import { mockCalendarDownloads } from './journalCalendarDownloads'
import { createJournalTestI18n } from './journalTestI18n'

vi.mock('@/api/scheduleService', () => ({
  scheduleService: { calendar: vi.fn(), getById: vi.fn(), list: vi.fn() },
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => auth,
  useFavoritesStore: () => ({ items: [] }),
  useToastStore: () => ({
    toasts: [],
    addToast,
    removeToast: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  }),
}))
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({
    settings: { appearancePreset: 'fluent-workspace' },
    setAnimationIntensity: vi.fn(),
  }),
}))
vi.mock('@/stores/schedule', () => ({ useScheduleStore: () => ({ markVisited: vi.fn() }) }))
vi.mock('@/utils/cache', () => ({
  getPublicSnapshot: vi.fn().mockResolvedValue(undefined),
  setPublicSnapshot: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/utils/pageMeta', () => ({ applyPageMeta: vi.fn() }))
vi.mock('@/utils/modernAPIs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/modernAPIs')>()),
  createResizeObserver: () => null,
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

const eventId = '019ab001-0000-7000-8005-000000000001'
const start = '2026-06-30T15:00:00Z'
const end = '2026-07-01T15:00:00Z'
const calendarEvent: ScheduleResponse = {
  id: eventId,
  title: 'Calendar all-day activity',
  description: 'The quick view keeps its separate calendar entry.',
  category: 'live',
  is_all_day: true,
  is_published: true,
  start_date: start,
  end_date: end,
  event_url: 'https://example.com/event',
  created_at: '2026-06-01T00:00:00Z',
  metadata: {
    schedule_time: {
      version: 1,
      zone: 'Asia/Tokyo',
      all_day: true,
      start,
      end,
      start_day: '2026-07-01',
      end_day: '2026-07-02',
    },
  },
}
const loadedEvent = { ...calendarEvent, title: 'Loaded Tokyo all-day detail' }
const calendarQuery = {
  month: '2026-07',
  day: '1',
  calendar: 'month',
  saved: '1',
  from: 'calendar',
}
const auth = reactive<{ isAuthenticated: boolean; user?: { id: string } }>({
  isAuthenticated: false,
})
const addToast = vi.fn(() => 'reminder-notice')
let wrapper: VueWrapper | undefined

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  )
  vi.mocked(scheduleService.calendar).mockReset().mockResolvedValue([])
  vi.mocked(scheduleService.getById).mockReset().mockResolvedValue(loadedEvent)
  vi.mocked(scheduleService.list)
    .mockReset()
    .mockResolvedValue({
      calendar_month: '2026-07',
      items: [{ ...calendarEvent, display_day: '2026-07-01' }],
      has_more: false,
      next_cursor: null,
    })
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation((key) =>
    key === 'momichan-journal:reminders:guest' ? JSON.stringify([eventId]) : null
  )
  prepareJournalDialogHost()
  document.querySelector('#main-content')!.remove()
})

afterEach(() => {
  wrapper?.unmount()
  delete auth.user
  auth.isAuthenticated = false
  wrapper = undefined
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('Journal calendar event navigation', () => {
  async function openCalendar() {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/schedule', name: 'schedule', component: JournalPage },
        {
          path: '/schedule/:id',
          name: 'schedule-detail',
          component: journalLegacyView(async () => SchedulePage),
        },
      ],
    })
    await router.push({ name: 'schedule', query: calendarQuery })
    const i18n = createJournalTestI18n('en')
    wrapper = mount(
      defineComponent({
        render: () => h(JournalShell, null, { default: () => h(RouterView) }),
      }),
      { attachTo: document.body, global: { plugins: [router, i18n] } }
    )
    await vi.waitFor(() => {
      expect(wrapper!.find(`button[data-event="${eventId}"]`).exists()).toBe(true)
    })

    return { router, i18n, page: wrapper }
  }

  async function reopenJulyDuringRefresh() {
    const { router } = await openCalendar()
    vi.mocked(scheduleService.list).mockResolvedValueOnce({
      calendar_month: '2026-08',
      items: [],
      has_more: false,
      next_cursor: null,
    })
    await router.push('/schedule?month=2026-08')
    await flushPromises()
    document.dispatchEvent(new Event('journalnotifications'))
    expect(document.querySelector('.search-result')?.textContent).toContain(calendarEvent.title)
    expect(scheduleService.getById).not.toHaveBeenCalled()
    document.querySelector<HTMLButtonElement>('#app-dialog [data-close]')!.click()

    const july = Promise.withResolvers<Awaited<ReturnType<typeof scheduleService.list>>>()
    vi.mocked(scheduleService.list).mockReturnValueOnce(july.promise)
    await router.push('/schedule?month=2026-07')
    await flushPromises()
    document.dispatchEvent(new Event('journalnotifications'))
    expect(document.querySelector('.search-result')?.textContent).toContain(calendarEvent.title)
    expect(scheduleService.getById).not.toHaveBeenCalled()
    return july
  }

  it('keeps the saved event if reloading the month fails', async () => {
    const july = await reopenJulyDuringRefresh()
    july.reject(new Error('Try again'))
    await flushPromises()
    expect(scheduleService.getById).not.toHaveBeenCalled()
    expect(document.querySelector('.search-result')?.textContent).toContain(calendarEvent.title)
  })

  it('offers removal only after confirming a missing event is gone', async () => {
    const july = await reopenJulyDuringRefresh()
    const detail = Promise.withResolvers<ScheduleResponse>()
    vi.mocked(scheduleService.getById).mockReturnValueOnce(detail.promise)
    july.resolve({ calendar_month: '2026-07', items: [], has_more: false, next_cursor: null })
    await flushPromises()
    expect(scheduleService.getById).toHaveBeenCalledExactlyOnceWith(eventId, expect.any(Object))
    expect(document.querySelector('[data-remove-unavailable]')).toBeNull()
    expect(document.querySelector('.notifications-dialog a[download]')).toBeNull()
    detail.reject(new ApiError('Gone', 410))
    await flushPromises()
    expect(document.querySelector('.search-result')).toBeNull()
    expect(document.querySelector('[data-remove-unavailable]')).not.toBeNull()
    expect(document.querySelector('.notifications-dialog a[download]')).toBeNull()
  })

  it('shows the new date if a missing saved event has moved to another month', async () => {
    const july = await reopenJulyDuringRefresh()
    vi.mocked(scheduleService.getById).mockResolvedValueOnce({
      ...loadedEvent,
      title: 'Rescheduled event',
      is_all_day: false,
      start_date: '2026-08-24T12:00:00Z',
      end_date: null,
    })
    july.resolve({ calendar_month: '2026-07', items: [], has_more: false, next_cursor: null })
    await flushPromises()
    expect(scheduleService.getById).toHaveBeenCalledExactlyOnceWith(eventId, expect.any(Object))
    const row = document.querySelector('.search-result')
    expect(row?.textContent).toContain('Rescheduled event')
    expect(row?.querySelector('.notification-date')?.getAttribute('data-date')).toBe('2026-08-24')
  })

  it('removes cleared reminders from the saved filter and the open quick view', async () => {
    const { page } = await openCalendar()
    const eventButton = `button[data-event="${eventId}"]`
    await page.get(eventButton).trigger('click')
    const reminder = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
    expect(reminder.getAttribute('aria-pressed')).toBe('true')
    vi.mocked(localStorage.getItem).mockReturnValue(null)
    window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: localStorage }))
    await nextTick()
    expect(page.find(eventButton).exists()).toBe(false)
    expect(reminder.getAttribute('aria-pressed')).toBe('false')
  })

  it('reflects a local reminder removal in the saved filter without rereading stale data', async () => {
    vi.mocked(localStorage.getItem).mockImplementation((key) =>
      key === 'momichan-journal:reminders:guest' ? JSON.stringify([eventId.toUpperCase()]) : null
    )
    const { page, i18n } = await openCalendar()
    const save = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => undefined)
    await page.get(`button[data-remind="${eventId}"]`).trigger('click')
    expect(save).toHaveBeenCalledWith('momichan-journal:reminders:guest', '[]')
    expect(addToast).toHaveBeenCalledWith(
      'info',
      i18n.global.t('journal.toast.reminderRemoved'),
      undefined,
      {}
    )
    expect(page.find(`button[data-event="${eventId}"]`).exists()).toBe(false)
  })

  it.each(['next event', 'empty state', 'restored event'] as const)(
    'returns focus to the %s when closing a quick view that removed its saved row',
    async (destination) => {
      const otherId = '019ab001-0000-7000-8005-000000000002'
      const ids = destination === 'next event' ? [eventId, otherId] : [eventId]
      const visible = destination === 'restored event' ? [otherId, eventId] : ids
      vi.mocked(scheduleService.list).mockResolvedValue({
        calendar_month: '2026-07',
        items: visible.map((id) => ({ ...calendarEvent, id, display_day: '2026-07-01' })),
        has_more: false,
        next_cursor: null,
      })
      vi.mocked(localStorage.getItem).mockImplementation((key) =>
        key === 'momichan-journal:reminders:guest' ? JSON.stringify(ids) : null
      )
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => undefined)
      const { page } = await openCalendar()
      const opener = page.get<HTMLButtonElement>(`button[data-event="${eventId}"]`)
      opener.element.focus()
      await opener.trigger('click')
      const reminder = document.querySelector<HTMLButtonElement>('.event-dialog-remind')!
      reminder.focus()
      reminder.click()
      await nextTick()
      expect(opener.element.isConnected).toBe(false)
      expect(document.activeElement).toBe(reminder)
      if (destination === 'restored event') {
        vi.mocked(localStorage.getItem).mockReturnValue(
          JSON.stringify([otherId, eventId.toUpperCase()])
        )
        window.dispatchEvent(new StorageEvent('storage', { key: null, storageArea: localStorage }))
        await nextTick()
      }
      expect(page.findAll('button[data-event]').map((row) => row.attributes('data-event'))).toEqual(
        destination === 'restored event' ? visible : ids.slice(1)
      )
      const targetId = destination === 'restored event' ? eventId : otherId
      const target = page.get(
        destination === 'empty state' ? '.empty-state h3' : `button[data-event="${targetId}"]`
      )
      document.querySelector<HTMLButtonElement>('#event-dialog-close')!.click()
      await vi.waitFor(() => expect(document.activeElement).toBe(target.element))
    }
  )

  it('closes a guest reminder when session initialization signs the visitor in', async () => {
    const { page } = await openCalendar()
    await page.get(`button[data-event="${eventId}"]`).trigger('click')
    const dialog = document.querySelector<HTMLDialogElement>('#app-dialog')!
    expect(dialog.open).toBe(true)
    expect(dialog.querySelector('.event-dialog-remind')?.getAttribute('aria-pressed')).toBe('true')
    auth.user = { id: 'signed-in' }
    auth.isAuthenticated = true
    expect(dialog.open).toBe(false)
  })

  describe('saved calendar on the full detail route', () => {
    const { download, readCalendar, revoke } = mockCalendarDownloads()
    const moved = {
      ...loadedEvent,
      is_all_day: false,
      start_date: '2026-08-02T12:00:00Z',
      end_date: '2026-08-02T14:00:00Z',
    }

    async function enterDetail() {
      const { router, page } = await openCalendar()
      await router.push({ name: 'schedule-detail', params: { id: eventId.toUpperCase() } })
      await vi.waitFor(() => expect(scheduleService.getById).toHaveBeenCalledOnce())
      await flushPromises()
      return page
    }

    it('prefers a live reschedule over the previous calendar without another read', async () => {
      vi.mocked(scheduleService.getById).mockResolvedValueOnce(moved)
      const page = await enterDetail()
      expect(page.get('.schedule-detail-article__title').text()).toBe(moved.title)
      document.dispatchEvent(new Event('journalnotifications'))
      expect(document.querySelector('.notification-date')?.getAttribute('data-date')).toBe(
        '2026-08-02'
      )
      const contents = await readCalendar(download()!)
      expect(contents).toContain('DTSTART:20260802T120000Z')
      expect(contents).toContain('URL:' + window.location.origin + '/schedule/' + eventId)
      expect(contents).not.toContain('DTSTART;VALUE=DATE:20260701')
      expect(scheduleService.getById).toHaveBeenCalledOnce()
    })

    it('updates an already open saved list and the focused link when the full detail arrives', async () => {
      const detail = Promise.withResolvers<ScheduleResponse>()
      vi.mocked(scheduleService.getById).mockReturnValueOnce(detail.promise)
      await enterDetail()
      document.dispatchEvent(new Event('journalnotifications'))
      const link = download()!
      link.focus()
      const oldUrl = link.getAttribute('href')
      expect(await readCalendar(link)).toContain('DTSTART;VALUE=DATE:20260701')
      detail.resolve(moved)
      await flushPromises()
      expect(document.querySelector('.search-result')?.textContent).toContain(moved.title)
      expect(download()).toBe(link)
      expect(document.activeElement).toBe(link)
      expect(revoke).toHaveBeenCalledWith(oldUrl)
      expect(await readCalendar(link)).toContain('DTSTART:20260802T120000Z')
      expect(scheduleService.getById).toHaveBeenCalledOnce()
    })

    it.each([404, 410])(
      'discards a stale month entry on a live %i but keeps its reminder',
      async (status) => {
        const save = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => undefined)
        vi.mocked(scheduleService.getById).mockRejectedValue(new ApiError('Gone', status))
        await enterDetail()
        document.dispatchEvent(new Event('journalnotifications'))
        await flushPromises()
        expect(document.querySelector('.search-result')).toBeNull()
        expect(download()).toBeNull()
        expect(document.querySelector('[data-remove-unavailable]')).not.toBeNull()
        expect(scheduleService.getById).toHaveBeenCalledOnce()
        expect(save).not.toHaveBeenCalledWith('momichan-journal:reminders:guest', expect.anything())
      }
    )

    it('excludes a removed detail even if an older saved-list response arrives later', async () => {
      const routeRead = Promise.withResolvers<ScheduleResponse>()
      const listRead = Promise.withResolvers<ScheduleResponse>()
      const otherId = '019ab001-0000-7000-8005-000000000002'
      const thirdId = '019ab001-0000-7000-8005-000000000003'
      const { router } = await openCalendar()
      vi.mocked(localStorage.getItem).mockReturnValue(JSON.stringify([eventId, otherId, thirdId]))
      vi.mocked(scheduleService.getById)
        .mockReturnValueOnce(routeRead.promise)
        .mockReturnValueOnce(listRead.promise)
        .mockResolvedValueOnce({ ...loadedEvent, id: thirdId, title: 'Third show' })
      await router.push({ name: 'schedule-detail', params: { id: otherId } })
      await vi.waitFor(() => expect(scheduleService.getById).toHaveBeenCalledOnce())
      document.dispatchEvent(new Event('journalnotifications'))
      await flushPromises()
      routeRead.reject(new ApiError('Gone', 410))
      await flushPromises()
      expect(download()).toBeNull()
      listRead.resolve({ ...loadedEvent, id: otherId, title: 'Cancelled show' })
      await flushPromises()
      expect(download()?.textContent).toContain('2/3')
      const contents = await readCalendar(download()!)
      expect(contents).not.toContain(otherId)
      expect(contents).toContain('SUMMARY:Third show')
      expect(contents).toContain('SUMMARY:' + calendarEvent.title)
      expect(document.querySelector('[data-remove-unavailable]')).not.toBeNull()
      expect(scheduleService.getById).toHaveBeenCalledTimes(3)
    })

    it('does not replace the month entry with an offline detail snapshot', async () => {
      vi.mocked(scheduleService.getById).mockRejectedValueOnce(new ApiError('Unavailable', 503))
      vi.mocked(getPublicSnapshot).mockResolvedValueOnce(moved)
      const page = await enterDetail()
      expect(page.get('.schedule-detail-article__title').text()).toBe(moved.title)
      document.dispatchEvent(new Event('journalnotifications'))
      expect(document.querySelector('.search-result')?.textContent).toContain(calendarEvent.title)
      expect(await readCalendar(download()!)).toContain('DTSTART;VALUE=DATE:20260701')
    })
  })

  it('opens the quick view, loads the internal detail, and returns to the source calendar day', async () => {
    const { router, i18n, page } = await openCalendar()
    await page.get(`button[data-event="${eventId}"]`).trigger('click')
    const dialog = document.querySelector<HTMLDialogElement>('#app-dialog')!
    expect(dialog.open).toBe(true)
    expect(dialog.querySelector('#dialog-title')?.textContent).toBe(calendarEvent.title)
    expect(router.currentRoute.value.name).toBe('schedule')
    expect(scheduleService.getById).not.toHaveBeenCalled()

    const internal = dialog.querySelector<HTMLAnchorElement>('a[data-event-detail]')!
    expect(internal).not.toBeNull()
    expect(internal.textContent).toContain(i18n.global.t('schedule.viewDetail'))
    expect(internal.getAttribute('href')).toBe(
      router.resolve({
        name: 'schedule-detail',
        params: { id: eventId },
        query: calendarQuery,
      }).href
    )
    const external = dialog.querySelector<HTMLAnchorElement>('a[target="_blank"]')!
    expect(external.getAttribute('href')).toBe(calendarEvent.event_url)
    expect(external.textContent).toContain(i18n.global.t('schedule.detail.eventPage'))

    const blockDetail = vi.fn(() => false)
    const removeGuard = router.beforeEach((to) =>
      to.name === 'schedule-detail' ? blockDetail() : undefined
    )
    internal.focus()
    try {
      const blockedClick = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
      internal.dispatchEvent(blockedClick)
      expect(blockedClick.defaultPrevented).toBe(true)
      await vi.waitFor(() => expect(blockDetail).toHaveBeenCalledOnce())
      await flushPromises()

      expect(router.currentRoute.value.name).toBe('schedule')
      expect(router.currentRoute.value.query).toEqual(calendarQuery)
      expect(dialog.open).toBe(true)
      expect(dialog.querySelector('#dialog-title')?.textContent).toBe(calendarEvent.title)
      expect(document.activeElement).toBe(internal)
      expect(scheduleService.getById).not.toHaveBeenCalled()
    } finally {
      removeGuard()
    }

    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    internal.dispatchEvent(click)
    expect(click.defaultPrevented).toBe(true)
    await vi.waitFor(() => {
      expect(page.find('.schedule-detail-article__title').text()).toBe(loadedEvent.title)
    })
    expect(scheduleService.getById).toHaveBeenCalledExactlyOnceWith(
      eventId,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    )
    expect(router.currentRoute.value.name).toBe('schedule-detail')
    expect(router.currentRoute.value.params['id']).toBe(eventId)
    expect(router.currentRoute.value.query).toMatchObject(calendarQuery)
    expect(page.get('.schedule-date-stamp').attributes('datetime')).toBe('2026-07-01')
    expect(dialog.open).toBe(false)

    await page.get('.schedule-detail-breadcrumb button').trigger('click')
    await flushPromises()
    await vi.waitFor(() => {
      expect(page.find('[data-journal-page="schedule"] [data-day="1"]').exists()).toBe(true)
    })
    expect(router.currentRoute.value.name).toBe('schedule')
    expect(router.currentRoute.value.query).toEqual(calendarQuery)
    expect(page.get('[data-day][aria-pressed="true"]').attributes('data-day')).toBe('1')
    expect(page.get(`button[data-event="${eventId}"]`).text()).toBe(calendarEvent.title)
  })
})
