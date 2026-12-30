import { flushPromises, shallowMount } from '@vue/test-utils'
import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError } from '@/api'
import type { ScheduleCalendarItem, ScheduleResponse } from '@/api/scheduleService'
import { isServiceUnavailableError } from '@/fallbacks/publicPageFallback'
import { getFallbackScheduleById, getFallbackScheduleCalendar } from '@/fallbacks/scheduleFallback'
import { deletePublicSnapshot, getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
import { applyPageMeta } from '@/utils/pageMeta'

import SchedulePage from '../SchedulePage.vue'

const scheduleApi = vi.hoisted(() => ({
  calendar: vi.fn(),
  getById: vi.fn(),
}))

const toastStore = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => key,
      locale: ref('en'),
      getLocaleMessage: () => ({}),
    }),
  }
})

vi.mock('@/api/scheduleService', () => ({
  scheduleService: scheduleApi,
}))

vi.mock('@/stores/schedule', () => ({
  useScheduleStore: () => ({
    markVisited: vi.fn(),
  }),
}))

vi.mock('@/stores', () => ({
  useToastStore: () => toastStore,
}))

vi.mock('@/fallbacks/scheduleFallback', () => ({
  getFallbackScheduleById: vi.fn(() => null),
  getFallbackScheduleCalendar: vi.fn(() => []),
}))

vi.mock('@/fallbacks/publicPageFallback', () => ({
  isServiceUnavailableError: vi.fn(() => false),
  resolvePublicFallbackReason: vi.fn(() => null),
}))

vi.mock('@/utils/cache', () => ({
  deletePublicSnapshot: vi.fn(() => Promise.resolve()),
  getPublicSnapshot: vi.fn(() => Promise.resolve(undefined)),
  setPublicSnapshot: vi.fn(() => Promise.resolve()),
}))

vi.mock('@/utils/pageMeta', () => ({
  applyPageMeta: vi.fn(),
}))

vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: {
    name: 'StateIndicator',
    emits: ['action'],
    template:
      '<div data-testid="state-indicator"><button v-if="$attrs.variant === \'error\' || $attrs.variant === \'not-found\'" type="button" @click="$emit(\'action\')">Retry</button></div>',
  },
}))

async function mountSchedule(path = '/schedule/event-1', renderDateControls = false) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/schedule',
        name: 'schedule',
        component: SchedulePage,
      },
      {
        path: '/schedule/:id',
        name: 'schedule-detail',
        component: SchedulePage,
      },
    ],
  })

  await router.push(path)
  await router.isReady()

  const wrapper = shallowMount(SchedulePage, {
    global: {
      plugins: [router],
      stubs: {
        ControlButton: false,
        StateIndicator: false,
        ...(renderDateControls
          ? { PageHeroShell: false, PageToolbar: false, ControlGroup: false }
          : {}),
      },
      mocks: {
        $t: (key: string) => key,
      },
    },
  })

  await flushPromises()
  return { wrapper, router }
}

function raceDetail(id: string, title: string, day: number): ScheduleResponse {
  return {
    id,
    title,
    category: 'live',
    start_date: new Date(2026, 6, day, 12).toISOString(),
    is_all_day: false,
    is_published: true,
    created_at: '2026-06-01T00:00:00Z',
  }
}

describe('SchedulePage', () => {
  beforeEach(() => {
    const futureStart = new Date(Date.now() + 24 * 60 * 60 * 1000)
    const futureEnd = new Date(futureStart.getTime() + 90 * 60 * 1000)

    scheduleApi.calendar.mockReset()
    scheduleApi.getById.mockReset()
    toastStore.success.mockReset()
    toastStore.error.mockReset()
    vi.mocked(isServiceUnavailableError).mockReset()
    vi.mocked(deletePublicSnapshot).mockReset()
    vi.mocked(getPublicSnapshot).mockReset()
    vi.mocked(setPublicSnapshot).mockReset()
    vi.mocked(getFallbackScheduleById).mockReset().mockReturnValue(null)
    vi.mocked(getFallbackScheduleCalendar).mockClear()
    vi.mocked(applyPageMeta).mockClear()

    scheduleApi.calendar.mockResolvedValue([
      {
        id: 'event-1',
        title: 'Morning live',
        start: futureStart.toISOString(),
        end: futureEnd.toISOString(),
        allDay: false,
        category: 'live',
        venue: 'Tokyo Dome City Hall',
        description: 'Live recording session',
      },
    ])

    scheduleApi.getById.mockResolvedValue({
      id: 'event-1',
      title: 'Morning live',
      description: 'Line one\nLine two',
      category: 'live',
      start_date: futureStart.toISOString(),
      end_date: futureEnd.toISOString(),
      is_all_day: false,
      venue: 'Tokyo Dome City Hall',
      venue_address: '1-3-61 Koraku, Tokyo',
      event_url: 'https://example.com/event',
      ticket_url: 'https://example.com/ticket',
      source_url: 'https://example.com/source',
      source_platform: 'Official',
      is_published: true,
      created_at: '2026-03-01T00:00:00Z',
      updated_at: '2026-03-02T00:00:00Z',
      author: {
        id: 'author-1',
        display_name: 'Michi Team',
      },
    })
  })

  it('renders a route-driven detail rail on the schedule detail route', async () => {
    const { wrapper } = await mountSchedule()

    expect(wrapper.find('.schedule-detail-shell').exists()).toBe(true)
    expect(wrapper.find('.schedule-detail-article__title').text()).toContain('Morning live')
    expect(wrapper.text()).toContain('schedule.detail.aboutTitle')
    expect(wrapper.find('.detail-links').exists()).toBe(true)
    expect(wrapper.find('[data-testid=\"state-indicator\"]').exists()).toBe(false)
  })

  it.each([
    { width: 768, reducedMotion: false, behavior: 'smooth' },
    { width: 768, reducedMotion: true, behavior: 'instant' },
    { width: 769, reducedMotion: true, behavior: null },
  ])(
    'respects the motion preference on detail entry at width $width (reduced: $reducedMotion)',
    async ({ width, reducedMotion, behavior }) => {
      const requestFrame = vi.fn<typeof requestAnimationFrame>().mockReturnValue(1)
      vi.stubGlobal('innerWidth', width)
      vi.stubGlobal('requestAnimationFrame', requestFrame)
      vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)' && reducedMotion,
      }))
      let mounted: Awaited<ReturnType<typeof mountSchedule>> | undefined

      try {
        mounted = await mountSchedule()
        const scrollIntoView = vi.fn()
        mounted.wrapper.get<HTMLElement>('.schedule-detail-shell').element.scrollIntoView =
          scrollIntoView
        for (const [callback] of requestFrame.mock.calls) callback(0)

        expect(requestFrame).toHaveBeenCalledTimes(behavior ? 1 : 0)
        expect(scrollIntoView.mock.calls).toEqual(behavior ? [[{ block: 'start', behavior }]] : [])
      } finally {
        mounted?.wrapper.unmount()
        vi.unstubAllGlobals()
      }
    }
  )

  it.each([
    new DOMException('Snapshot cannot be cloned', 'DataCloneError'),
    new ApiError('snapshot unavailable', 503),
  ])('keeps a successful detail when snapshot persistence rejects with %s', async (writeError) => {
    const current = raceDetail('event-1', 'Current live detail', 20)
    scheduleApi.getById.mockResolvedValueOnce(current)
    vi.mocked(setPublicSnapshot).mockRejectedValueOnce(writeError)
    vi.mocked(isServiceUnavailableError).mockImplementation(
      (error) => error instanceof ApiError && error.status === 503
    )
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce(
      raceDetail('event-1', 'Old cached detail', 19)
    )
    const { wrapper, router } = await mountSchedule('/schedule/event-1?month=2026-07')

    try {
      expect(wrapper.get('.schedule-detail-article__title').text()).toBe(current.title)
      expect(wrapper.find('.schedule-detail-state').exists()).toBe(false)
      expect(wrapper.find('.detail-loading').exists()).toBe(false)
      expect(router.currentRoute.value.query['date']).toBe('2026-07-20')
      expect(getPublicSnapshot).not.toHaveBeenCalled()
      expect(getFallbackScheduleById).not.toHaveBeenCalled()
      expect(scheduleApi.getById).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
    }
  })

  it.each([false, true])(
    'keeps a successful calendar and default selection when snapshot persistence rejects (empty: %s)',
    async (empty) => {
      const liveEvents: ScheduleCalendarItem[] = empty
        ? []
        : [
            {
              id: 'live-event',
              title: 'Live calendar event',
              start: new Date(2026, 6, 1, 12).toISOString(),
              allDay: false,
              category: 'live',
            },
          ]
      scheduleApi.calendar.mockResolvedValueOnce(liveEvents)
      vi.mocked(setPublicSnapshot).mockRejectedValueOnce(
        new DOMException('Snapshot cannot be cloned', 'DataCloneError')
      )
      const { wrapper, router } = await mountSchedule('/schedule?view=week&month=2026-07')

      try {
        expect(wrapper.find('[variant="error"]').exists()).toBe(false)
        expect(wrapper.find('.calendar-cell--skeleton').exists()).toBe(false)
        expect(router.currentRoute.value.query['date']).toBe('2026-07-01')
        expect(wrapper.find('.day-events').exists()).toBe(true)
        expect(wrapper.findAll('.day-events .event-title').map((event) => event.text())).toEqual(
          empty ? [] : ['Live calendar event']
        )
        expect(getPublicSnapshot).not.toHaveBeenCalled()
        expect(getFallbackScheduleCalendar).not.toHaveBeenCalled()
        expect(scheduleApi.calendar).toHaveBeenCalledOnce()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('selects the default day from local events when the calendar snapshot read fails', async () => {
    scheduleApi.calendar.mockRejectedValueOnce(new ApiError('unavailable', 503))
    vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
    vi.mocked(getPublicSnapshot).mockRejectedValueOnce(new Error('Calendar cache unavailable'))
    vi.mocked(getFallbackScheduleCalendar).mockReturnValueOnce([
      { id: 'show', title: 'Local show', start: '2026-07-01', allDay: true, category: 'live' },
    ])
    const { wrapper, router } = await mountSchedule('/schedule?view=week&month=2026-07')
    try {
      expect(getFallbackScheduleCalendar).toHaveBeenCalledExactlyOnceWith(
        scheduleApi.calendar.mock.calls[0]?.[0]
      )
      expect(router.currentRoute.value.query['date']).toBe('2026-07-01')
      expect(wrapper.get('.day-events .event-title').text()).toBe('Local show')
      expect(setPublicSnapshot).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('shows the default day and its events before the calendar snapshot finishes writing', async () => {
    const write = Promise.withResolvers<void>()
    vi.mocked(setPublicSnapshot).mockReturnValueOnce(write.promise)
    scheduleApi.calendar.mockResolvedValueOnce([
      { id: 'show', title: 'Live show', start: '2027-02-01', allDay: true, category: 'live' },
    ])
    vi.setSystemTime(new Date(2026, 11, 17, 12))
    let mounted: Awaited<ReturnType<typeof mountSchedule>> | undefined
    try {
      mounted = await mountSchedule('/schedule?view=week&month=2027-02')
      const { wrapper, router } = mounted
      expect(setPublicSnapshot).toHaveBeenCalledOnce()
      expect(router.currentRoute.value.query['date']).toBe('2027-02-01')
      expect(wrapper.get('.day-events .event-title').text()).toBe('Live show')
    } finally {
      write.resolve()
      mounted?.wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it('does not render unsafe backend-provided schedule links', async () => {
    scheduleApi.getById.mockResolvedValueOnce({
      ...(await scheduleApi.getById()),
      event_url: 'javascript:alert(1)',
      ticket_url: '//evil.example/ticket',
      source_url: 'https://user:password@example.com/source',
    })

    const { wrapper } = await mountSchedule()

    expect(wrapper.find('.detail-links').exists()).toBe(false)
  })

  it('shows the agenda and planner shells together on the main schedule route', async () => {
    const { wrapper } = await mountSchedule('/schedule')

    expect(wrapper.find('.schedule-overview').exists()).toBe(true)
    expect(wrapper.find('.agenda-shell').exists()).toBe(true)
    expect(wrapper.find('.planner-shell').exists()).toBe(true)
    expect(wrapper.findAll('.agenda-spotlight')).toHaveLength(3)
    expect(wrapper.find('.agenda-events-list').exists()).toBe(true)
  })

  it('waits for the selected day before showing an event or an empty calendar', async () => {
    const pending = Promise.withResolvers<ScheduleCalendarItem[]>()
    const write = Promise.withResolvers<void>()
    scheduleApi.calendar.mockReturnValueOnce(pending.promise)
    vi.mocked(setPublicSnapshot).mockReturnValueOnce(write.promise)
    const { wrapper } = await mountSchedule('/schedule?month=2027-02&date=2027-02-14&view=day')

    try {
      expect(wrapper.text()).not.toContain('schedule.noEvents')
      expect(wrapper.text()).not.toContain('schedule.noUpcoming')
      expect(wrapper.find('[variant="empty"]').exists()).toBe(false)
      expect(wrapper.get('.agenda-shell [role="status"]').text()).toBe('common.loading')
      expect(wrapper.get('.day-events').attributes('aria-busy')).toBe('true')
      expect(wrapper.get('.day-events-header .page-section-title').text()).toBe(
        'Sunday, February 14'
      )
      expect(wrapper.find('.day-events .close-btn').exists()).toBe(true)

      pending.resolve([
        { id: 'show', title: 'Live show', start: '2027-02-14', allDay: true, category: 'live' },
      ])
      await flushPromises()
      expect(setPublicSnapshot).toHaveBeenCalledOnce()
      expect(wrapper.find('.day-events [variant="empty"]').exists()).toBe(false)
      expect(wrapper.get('.day-events').attributes('aria-busy')).toBe('false')
      expect(wrapper.get('.day-events .event-title').text()).toBe('Live show')
      expect(wrapper.get('.planner-day-focus__summary').text()).toBe('1 schedule.eventsCount')
    } finally {
      write.resolve()
      pending.resolve([])
      wrapper.unmount()
    }
  })

  it('keeps week dates usable without stale event labels while changing months', async () => {
    const pending = Promise.withResolvers<ScheduleCalendarItem[]>()
    scheduleApi.calendar
      .mockResolvedValueOnce([
        { id: 'old', title: 'Old event', start: '2026-08-01', allDay: true, category: 'live' },
      ])
      .mockReturnValueOnce(pending.promise)
    const { wrapper, router } = await mountSchedule(
      '/schedule?month=2026-07&date=2026-07-31&view=week'
    )

    try {
      expect(wrapper.get('.planner-week-day__event').text()).toBe('Old event')
      await router.replace('/schedule?month=2026-08&date=2026-08-01&view=week')
      await flushPromises()
      expect(wrapper.findAll('.planner-week-day')).toHaveLength(7)
      expect(wrapper.find('.planner-week-day__count, .planner-week-day__event').exists()).toBe(
        false
      )
      expect(wrapper.find('.day-events .event-card').exists()).toBe(false)
      pending.resolve([])
      await flushPromises()
      expect(wrapper.get('.planner-week-day__count').text()).toBe('0 schedule.eventsCount')
    } finally {
      pending.resolve([])
      wrapper.unmount()
    }
  })

  it.each([
    { id: ' ' },
    { title: null },
    { title: '  ' },
    { start: '2027-02-29' },
    { end: '2027-02-14T30:00:00Z' },
    { allDay: 'false' },
    { category: null },
    { venue: {} },
  ])('retries without displaying or caching a malformed calendar row %j', async (invalid) => {
    const show = {
      id: 'show',
      title: 'Live show',
      start: '2027-02-14',
      allDay: true,
      category: 'live',
    }
    scheduleApi.calendar
      .mockResolvedValueOnce([show, { ...show, id: 'broken', ...invalid }])
      .mockResolvedValueOnce([show])
    const { wrapper } = await mountSchedule('/schedule?month=2027-02&date=2027-02-14&view=day')
    try {
      expect(setPublicSnapshot).not.toHaveBeenCalled()
      expect(wrapper.find('.event-card, [variant="empty"]').exists()).toBe(false)
      await wrapper.get('[variant="error"] button').trigger('click')
      await flushPromises()
      expect(wrapper.get('.day-events .event-title').text()).toBe(show.title)
      expect(setPublicSnapshot).toHaveBeenCalledExactlyOnceWith(
        'schedule/calendar',
        scheduleApi.calendar.mock.calls[1]?.[0],
        [show]
      )
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    { snapshot: { items: [] }, fallback: true },
    { snapshot: [null], fallback: true },
    { snapshot: [], fallback: false },
  ])(
    'uses local events only for an invalid calendar snapshot ($snapshot)',
    async ({ snapshot, fallback }) => {
      scheduleApi.calendar.mockRejectedValueOnce(new ApiError('unavailable', 503))
      vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
      vi.mocked(getPublicSnapshot).mockResolvedValueOnce(snapshot)
      if (fallback) {
        vi.mocked(getFallbackScheduleCalendar).mockReturnValueOnce([
          { id: 'show', title: 'Local show', start: '2027-02-14', allDay: true, category: 'live' },
        ])
      }
      const { wrapper } = await mountSchedule('/schedule?month=2027-02&date=2027-02-14&view=day')
      try {
        expect(getFallbackScheduleCalendar).toHaveBeenCalledTimes(fallback ? 1 : 0)
        expect(wrapper.findAll('.day-events .event-title').map((event) => event.text())).toEqual(
          fallback ? ['Local show'] : []
        )
        expect(setPublicSnapshot).not.toHaveBeenCalled()
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('does not report an empty day on calendar failure or during retry', async () => {
    const retry = Promise.withResolvers<ScheduleCalendarItem[]>()
    scheduleApi.calendar
      .mockRejectedValueOnce(new ApiError('calendar access denied', 400))
      .mockReturnValueOnce(retry.promise)
    const { wrapper } = await mountSchedule('/schedule?month=2027-02&date=2027-02-14&view=day')

    try {
      expect(wrapper.find('[variant="empty"]').exists()).toBe(false)
      expect(wrapper.text()).not.toContain('schedule.noEvents')
      await wrapper.get('[variant="error"] button').trigger('click')
      await flushPromises()
      expect(wrapper.find('[variant="empty"], [variant="error"]').exists()).toBe(false)
      expect(wrapper.get('.day-events').attributes('aria-busy')).toBe('true')

      retry.resolve([])
      await flushPromises()
      expect(wrapper.get('.day-events').attributes('aria-busy')).toBe('false')
      expect(wrapper.get('.planner-day-focus__summary').text()).toBe('schedule.noEvents')
      expect(wrapper.get('.day-events [variant="empty"]').attributes('description')).toBe(
        'schedule.noEvents'
      )
      expect(wrapper.get('.agenda-shell [variant="empty"]').attributes('description')).toBe(
        'schedule.noUpcoming'
      )
    } finally {
      retry.resolve([])
      wrapper.unmount()
    }
  })

  it('retries a failed calendar request without registering watcher cleanup from the action handler', async () => {
    scheduleApi.calendar.mockRejectedValueOnce(new ApiError('calendar access denied', 400))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { wrapper } = await mountSchedule('/schedule')

    try {
      expect(wrapper.find('[variant="error"] button').exists()).toBe(true)
      await wrapper.get('[variant="error"] button').trigger('click')
      await flushPromises()

      expect(scheduleApi.calendar).toHaveBeenCalledTimes(2)
      expect(wrapper.find('[variant="error"]').exists()).toBe(false)
      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('onWatcherCleanup'))
    } finally {
      warn.mockRestore()
      wrapper.unmount()
    }
  })

  it('clears the previous month on failure and shows only the retried month', async () => {
    scheduleApi.calendar
      .mockResolvedValueOnce([
        { id: 'july', title: 'July live', start: '2026-07-02', allDay: true, category: 'live' },
      ])
      .mockRejectedValueOnce(new ApiError('November calendar failed', 400))
      .mockResolvedValueOnce([
        { id: 'nov', title: 'November show', start: '2026-11-05', allDay: true, category: 'media' },
      ])
    const { wrapper, router } = await mountSchedule(
      '/schedule?view=week&month=2026-07&date=2026-07-02'
    )
    const categories = () => wrapper.get('.planner-insight__chips').text()

    try {
      expect(categories()).toBe('schedule.categories.live · 1')
      await router.replace('/schedule?view=week&month=2026-11&date=2026-11-05')
      await flushPromises()
      const error = wrapper.get('[variant="error"]')
      expect(categories()).toBe('')

      await error.get('button').trigger('click')
      await flushPromises()
      expect(wrapper.find('[variant="error"]').exists()).toBe(false)
      expect(categories()).toBe('schedule.categories.media · 1')
      expect(wrapper.get('.planner-week-day__event').text()).toBe('November show')
    } finally {
      wrapper.unmount()
    }
  })

  it('lets the user retry a failed month after the previous month used fallback events', async () => {
    scheduleApi.calendar
      .mockRejectedValueOnce(new ApiError('unavailable', 503))
      .mockRejectedValueOnce(new ApiError('August calendar failed', 400))
      .mockResolvedValueOnce([])
    vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
    const { wrapper, router } = await mountSchedule('/schedule?view=month&month=2026-07')

    try {
      expect(getFallbackScheduleCalendar).toHaveBeenCalledOnce()
      expect(wrapper.find('[variant="error"]').exists()).toBe(false)

      await router.replace('/schedule?view=month&month=2026-08')
      await flushPromises()
      const error = wrapper.get('[variant="error"]')
      expect(error.attributes('description')).toBe('August calendar failed')
      await error.get('button').trigger('click')
      await flushPromises()

      expect(scheduleApi.calendar).toHaveBeenCalledTimes(3)
      expect(scheduleApi.calendar.mock.calls[2]?.[0]).toEqual({
        start: new Date(2026, 6, 1).toISOString(),
        end: new Date(2026, 9, 0).toISOString(),
      })
      expect(wrapper.find('[variant="error"]').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it.each([200, 404])(
    'cancels a pending calendar retry on unmount and ignores its late %i result',
    async (status) => {
      const retry = Promise.withResolvers<ScheduleCalendarItem[]>()
      scheduleApi.calendar
        .mockRejectedValueOnce(new ApiError('calendar failed', 400))
        .mockReturnValueOnce(retry.promise)
      const { wrapper } = await mountSchedule('/schedule?view=month&month=2026-07')

      await wrapper.get('[variant="error"] button').trigger('click')
      await flushPromises()
      expect(scheduleApi.calendar).toHaveBeenCalledTimes(2)
      wrapper.unmount()
      if (status === 404) retry.reject(new ApiError('not found', 404))
      else retry.resolve([])
      await flushPromises()

      expect(setPublicSnapshot).not.toHaveBeenCalled()
      expect(scheduleApi.calendar.mock.calls[1]?.[1]?.signal.aborted).toBe(true)
    }
  )

  it('shows the same all-day date in the next action and the month grid', async () => {
    vi.setSystemTime(new Date(2026, 5, 30, 20))
    scheduleApi.calendar.mockResolvedValue([
      { id: 'all-day', title: 'Civil date', start: '2026-07-01', allDay: true, category: 'live' },
    ])
    try {
      const { wrapper } = await mountSchedule('/schedule?view=month&month=2026-07&date=2026-07-01')
      expect(
        wrapper
          .findAll('.agenda-shell__actions .agenda-shell__action')
          .map((action) => action.text())
      ).toEqual(['schedule.today', 'Jul 1'])
      const cell = wrapper.get('.calendar-cell--has-events')
      expect(cell.text()).toBe('1')
      expect(cell.classes()).toContain('calendar-cell--selected')
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  describe('live clock updates', () => {
    it('refreshes the today marker, today agenda, and upcoming list after midnight', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
      vi.setSystemTime(new Date(2026, 6, 14, 23, 59, 30))
      scheduleApi.calendar.mockResolvedValue([
        {
          id: 'before-midnight',
          title: 'Before midnight',
          start: new Date(2026, 6, 14, 23, 59, 45).toISOString(),
          allDay: false,
          category: 'live',
        },
        {
          id: 'after-midnight',
          title: 'After midnight',
          start: new Date(2026, 6, 15, 0, 10).toISOString(),
          allDay: false,
          category: 'live',
        },
      ])
      let mounted: Awaited<ReturnType<typeof mountSchedule>> | undefined

      try {
        mounted = await mountSchedule(
          '/schedule?view=month&month=2026-07&date=2026-07-14&category=live'
        )
        const { wrapper, router } = mounted
        const originalAddress = router.currentRoute.value.fullPath
        const todayTitle = () =>
          wrapper.get('.agenda-spotlight--primary .agenda-spotlight__value').text()
        const upcomingTitles = () =>
          wrapper.findAll('.agenda-events-list .event-title').map((title) => title.text())
        expect(wrapper.get('.calendar-cell--today .day-number').text()).toBe('14')
        expect(todayTitle()).toBe('Before midnight')
        expect(upcomingTitles()).toEqual(['Before midnight', 'After midnight'])

        await vi.advanceTimersByTimeAsync(60_000)
        await flushPromises()

        expect.soft(wrapper.get('.calendar-cell--today .day-number').text()).toBe('15')
        expect.soft(todayTitle()).toBe('After midnight')
        expect.soft(upcomingTitles()).toEqual(['After midnight'])
        expect.soft(wrapper.get('.calendar-cell--selected .day-number').text()).toBe('14')
        expect.soft(router.currentRoute.value.fullPath).toBe(originalAddress)
      } finally {
        mounted?.wrapper.unmount()
        const remainingIntervals = vi.getTimerCount()
        vi.useRealTimers()
        expect(remainingIntervals).toBe(0)
      }
    })

    it('updates the today action across a year boundary without changing the chosen date or address', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
      vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 30))
      scheduleApi.calendar.mockResolvedValue([])
      let mounted: Awaited<ReturnType<typeof mountSchedule>> | undefined

      try {
        mounted = await mountSchedule(
          '/schedule?view=month&month=2026-12&date=2026-12-25&category=live',
          true
        )
        const { wrapper, router } = mounted
        const originalAddress = router.currentRoute.value.fullPath
        expect(wrapper.find('.today-btn').exists()).toBe(false)
        expect(wrapper.get('.month-nav-title').text()).toBe('December 2026')
        expect(wrapper.get('.calendar-cell--selected .day-number').text()).toBe('25')

        await vi.advanceTimersByTimeAsync(60_000)
        await flushPromises()

        expect.soft(wrapper.find('.today-btn').exists()).toBe(true)
        expect.soft(wrapper.get('.month-nav-title').text()).toBe('December 2026')
        expect.soft(wrapper.get('.calendar-cell--selected .day-number').text()).toBe('25')
        expect.soft(router.currentRoute.value.fullPath).toBe(originalAddress)
        expect.soft(router.currentRoute.value.query).toEqual({
          view: 'month',
          month: '2026-12',
          date: '2026-12-25',
          category: 'live',
        })
      } finally {
        mounted?.wrapper.unmount()
        const remainingIntervals = vi.getTimerCount()
        vi.useRealTimers()
        expect(remainingIntervals).toBe(0)
      }
    })

    it('removes a started event from upcoming on the next minute without user input', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
      vi.setSystemTime(new Date(2026, 6, 14, 12))
      scheduleApi.calendar.mockResolvedValue([
        {
          id: 'starting-soon',
          title: 'Starting soon',
          start: new Date(2026, 6, 14, 12, 0, 30).toISOString(),
          allDay: false,
          category: 'live',
        },
        {
          id: 'later-event',
          title: 'Later event',
          start: new Date(2026, 6, 14, 12, 2).toISOString(),
          allDay: false,
          category: 'live',
        },
      ])
      let mounted: Awaited<ReturnType<typeof mountSchedule>> | undefined

      try {
        mounted = await mountSchedule('/schedule?view=month&month=2026-07&date=2026-07-14')
        const { wrapper, router } = mounted
        const originalAddress = router.currentRoute.value.fullPath
        const upcomingTitles = () =>
          wrapper.findAll('.agenda-events-list .event-title').map((title) => title.text())
        expect(upcomingTitles()).toEqual(['Starting soon', 'Later event'])

        await vi.advanceTimersByTimeAsync(60_000)
        await flushPromises()

        expect.soft(upcomingTitles()).toEqual(['Later event'])
        expect.soft(wrapper.get('.calendar-cell--selected .day-number').text()).toBe('14')
        expect.soft(router.currentRoute.value.fullPath).toBe(originalAddress)
      } finally {
        mounted?.wrapper.unmount()
        const remainingIntervals = vi.getTimerCount()
        vi.useRealTimers()
        expect(remainingIntervals).toBe(0)
      }
    })
  })

  it.each(['direct detail', 'calendar click', 'direct detail with stale metadata'] as const)(
    'shows the correct date for a Japan all-day event opened by %s',
    async (entry) => {
      const id = 'tokyo-all-day'
      const title = 'Tokyo all-day event'
      const start = '2026-06-30T15:00:00Z'
      const end = '2026-07-01T15:00:00Z'
      const startDay = '2026-07-01'
      const endDay = '2026-07-02'
      const stale = entry === 'direct detail with stale metadata'
      scheduleApi.calendar.mockResolvedValue([
        { id, title, start: startDay, end: endDay, allDay: true, category: 'live' },
      ])
      scheduleApi.getById.mockResolvedValue({
        id,
        title,
        category: 'live',
        start_date: start,
        end_date: end,
        is_all_day: true,
        is_published: true,
        created_at: '2026-06-01T00:00:00Z',
        metadata: {
          schedule_time: {
            version: 1,
            zone: 'Asia/Tokyo',
            start: stale ? '2026-06-29T15:00:00+00:00' : '2026-06-30T15:00:00+00:00',
            end: '2026-07-01T15:00:00+00:00',
            all_day: true,
            start_day: stale ? '2026-06-30' : startDay,
            end_day: endDay,
          },
        },
      })

      const path = entry === 'calendar click' ? '/schedule' : `/schedule/${id}`
      const { wrapper, router } = await mountSchedule(
        `${path}?view=month&month=2026-07&date=2026-07-02`
      )
      try {
        let selectedCard: { day: string; title: string } | null = null
        if (entry === 'calendar click') {
          const eventDay = wrapper.get('.calendar-cell--has-events')
          const day = eventDay.get('.day-number').text()
          await eventDay.trigger('click')
          const card = wrapper.get('.day-events .event-card')
          selectedCard = { day, title: card.get('.event-title').text() }
          await card.trigger('click')
          await flushPromises()
        }

        expect(selectedCard).toEqual(entry === 'calendar click' ? { day: '1', title } : null)
        expect(router.currentRoute.value.params['id']).toBe(id)
        expect(scheduleApi.getById).toHaveBeenCalledWith(id, {
          skipErrorToast: true,
          signal: expect.any(AbortSignal),
        })
        expect(wrapper.get('.schedule-detail-article__title').text()).toBe(title)
        const localDate = new Intl.DateTimeFormat('en', {
          month: 'long',
          day: 'numeric',
          weekday: 'short',
        })
        const dateLabel = stale ? localDate.format(new Date(start)) : 'Wed, July 1'
        const dateKey = stale ? new Intl.DateTimeFormat('sv-SE').format(new Date(start)) : startDay
        const whenLabels = stale
          ? [dateLabel, localDate.format(new Date(end)), 'schedule.allDay']
          : [dateLabel, 'schedule.allDay']
        const stamp = wrapper.get('.schedule-date-stamp')
        const when = wrapper.get('.schedule-detail-fact .detail-row-content')
        expect(stamp.text()).toBe(dateLabel)
        expect(stamp.attributes('datetime')).toBe(stale ? start : startDay)
        expect(when.findAll('span:not(.detail-separator)').map((label) => label.text())).toEqual(
          whenLabels
        )
        expect(router.currentRoute.value.query).toMatchObject({
          date: dateKey,
          month: dateKey.slice(0, 7),
        })
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each([1969, 2101])(
    'renders a detail in unsupported year %s without changing the calendar address',
    async (year) => {
      scheduleApi.calendar.mockResolvedValue([])
      scheduleApi.getById.mockResolvedValue({
        ...raceDetail('outside-range', 'Outside calendar range', 1),
        start_date: new Date(year, 0, 1, 12).toISOString(),
      })
      const { wrapper, router } = await mountSchedule(
        '/schedule/outside-range?month=2026-12&date=2026-12-17&view=month&category=live'
      )

      try {
        expect(wrapper.get('.schedule-detail-article__title').text()).toBe('Outside calendar range')
        expect(router.currentRoute.value.query).toEqual({
          month: '2026-12',
          date: '2026-12-17',
          view: 'month',
          category: 'live',
        })
        expect(scheduleApi.calendar).toHaveBeenCalledOnce()
        expect(scheduleApi.calendar.mock.calls[0]?.[0]).toEqual({
          start: new Date(2026, 10, 1).toISOString(),
          end: new Date(2027, 1, 0).toISOString(),
        })
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('keeps the current view when the next agenda event is outside the calendar range', async () => {
    scheduleApi.calendar.mockResolvedValue([
      { id: 'future', title: 'Future event', start: '2101-01-01', allDay: true, category: 'live' },
    ])
    const { wrapper, router } = await mountSchedule(
      '/schedule?month=2026-12&date=2026-12-17&view=month&category=live'
    )

    try {
      const initialPath = router.currentRoute.value.fullPath
      const next = wrapper.findAll('.agenda-shell__actions .agenda-shell__action')[1]!
      await next.trigger('click')
      await flushPromises()
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(initialPath)
      expect(wrapper.get('.schedule-page').attributes('data-view')).toBe('month')
      expect(scheduleApi.calendar).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
    }
  })

  it('returns to /schedule when the detail rail is closed', async () => {
    const { wrapper, router } = await mountSchedule()

    await wrapper.find('.schedule-detail-shell__close').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('schedule')
  })

  it('ignores a pending detail while breadcrumb return is waiting for navigation', async () => {
    const pending = Promise.withResolvers<ScheduleResponse>()
    scheduleApi.getById.mockReturnValueOnce(pending.promise)
    const { wrapper, router } = await mountSchedule(
      '/schedule/event-1?view=month&month=2026-07&date=2026-07-02&category=live'
    )
    const originalQuery = { view: 'month', month: '2026-07', date: '2026-07-02', category: 'live' }
    const allowReturn = Promise.withResolvers<void>()
    const onListReturn = vi.fn(() => allowReturn.promise)
    router.beforeEach((to) => (to.name === 'schedule' ? onListReturn() : undefined))
    const replace = vi.spyOn(router, 'replace')

    try {
      await wrapper.get('.schedule-detail-breadcrumb button').trigger('click')
      await flushPromises()
      expect(onListReturn).toHaveBeenCalledOnce()
      expect(router.currentRoute.value.name).toBe('schedule-detail')
      expect.soft(scheduleApi.getById).toHaveBeenNthCalledWith(1, 'event-1', {
        skipErrorToast: true,
        signal: expect.objectContaining({ aborted: true }),
      })

      pending.resolve(raceDetail('event-1', 'Closed live', 19))
      await flushPromises()
      expect.soft(applyPageMeta).not.toHaveBeenCalled()
      expect.soft(router.currentRoute.value.query).toEqual(originalQuery)
      expect.soft(replace).toHaveBeenCalledOnce()

      allowReturn.resolve()
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('schedule')
      expect(router.currentRoute.value.query).toEqual({
        calendar: 'month',
        month: originalQuery.month,
        category: originalQuery.category,
      })
      expect(wrapper.find('.schedule-detail-shell').exists()).toBe(false)
    } finally {
      allowReturn.resolve()
      await flushPromises()
      replace.mockRestore()
      wrapper.unmount()
    }
  })

  it.each(['loaded', 'loading'] as const)(
    'keeps a usable detail if returning to the list is blocked while %s',
    async (state) => {
      const pending = Promise.withResolvers<ScheduleResponse>()
      const current = raceDetail('event-1', 'Current live', 20)
      scheduleApi.getById.mockResolvedValue(current)
      if (state === 'loading') scheduleApi.getById.mockReturnValueOnce(pending.promise)
      const { wrapper, router } = await mountSchedule()
      const blockReturn = Promise.withResolvers<boolean>()
      router.beforeEach((to) => (to.name === 'schedule' ? blockReturn.promise : undefined))

      try {
        await wrapper.get('.schedule-detail-breadcrumb button').trigger('click')
        await flushPromises()
        expect
          .soft(
            wrapper
              .find(state === 'loading' ? '.detail-loading' : '.schedule-detail-article')
              .exists()
          )
          .toBe(true)

        blockReturn.resolve(false)
        await flushPromises()
        pending.resolve(raceDetail('event-1', 'Old live', 19))
        await flushPromises()

        expect.soft(scheduleApi.getById).toHaveBeenCalledTimes(state === 'loading' ? 2 : 1)
        expect.soft(router.currentRoute.value).toMatchObject({
          name: 'schedule-detail',
          params: { id: current.id },
          query: { date: '2026-07-20' },
        })
        expect(wrapper.get('.schedule-detail-article__title').text()).toBe(current.title)
      } finally {
        blockReturn.resolve(false)
        pending.resolve(current)
        await flushPromises()
        wrapper.unmount()
      }
    }
  )

  it('keeps the newer detail and its route date when an older response arrives last', async () => {
    const older = Promise.withResolvers<ScheduleResponse>()
    const newer = raceDetail('event-2', 'Evening live', 20)
    scheduleApi.getById.mockReturnValueOnce(older.promise).mockResolvedValueOnce(newer)
    const { wrapper, router } = await mountSchedule()

    try {
      await router.push('/schedule/event-2')
      await flushPromises()
      expect(wrapper.get('.schedule-detail-article__title').text()).toBe(newer.title)
      expect(scheduleApi.getById).toHaveBeenNthCalledWith(1, 'event-1', {
        skipErrorToast: true,
        signal: expect.objectContaining({ aborted: true }),
      })

      older.resolve(raceDetail('event-1', 'Old live', 19))
      await flushPromises()

      expect(wrapper.get('.schedule-detail-article__title').text()).toBe(newer.title)
      expect(wrapper.get('.schedule-date-stamp').attributes('datetime')).toBe(newer.start_date)
      expect(router.currentRoute.value).toMatchObject({
        path: '/schedule/event-2',
        query: { date: '2026-07-20', month: '2026-07' },
      })
      expect(applyPageMeta).toHaveBeenLastCalledWith(
        expect.objectContaining({ title: newer.title, canonicalPath: '/schedule/event-2' })
      )
      expect(setPublicSnapshot).toHaveBeenCalledWith('schedule/detail', { id: newer.id }, newer)
      expect(setPublicSnapshot).not.toHaveBeenCalledWith(
        'schedule/detail',
        { id: 'event-1' },
        expect.anything()
      )
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps the current request loading when the previous event fails', async () => {
    const older = Promise.withResolvers<ScheduleResponse>()
    const newer = Promise.withResolvers<ScheduleResponse>()
    scheduleApi.getById.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
    const { wrapper, router } = await mountSchedule()

    try {
      await router.push('/schedule/event-2')
      await flushPromises()
      expect(wrapper.find('.detail-loading').exists()).toBe(true)

      older.reject(new ApiError('not found', 404, 'NOT_FOUND'))
      await flushPromises()
      expect(setPublicSnapshot).not.toHaveBeenCalledWith('schedule/detail', { id: 'event-1' }, null)
      expect(wrapper.find('.detail-loading').exists()).toBe(true)
      expect(wrapper.find('.schedule-detail-state').exists()).toBe(false)

      newer.resolve(raceDetail('event-2', 'Evening live', 20))
      await flushPromises()
      expect(wrapper.get('.schedule-detail-article__title').text()).toBe('Evening live')
      expect(wrapper.find('.detail-loading').exists()).toBe(false)
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    ['success', 'loading'],
    ['failure', 'loading'],
    ['success', 'ready'],
    ['failure', 'ready'],
  ] as const)(
    'ignores an older same-event retry %s while the latest retry is %s',
    async (outcome, latestState) => {
      const older = Promise.withResolvers<ScheduleResponse>()
      const latest = Promise.withResolvers<ScheduleResponse>()
      const current = raceDetail('event-1', 'Latest retry live', 20)
      const stale = raceDetail('event-1', 'Older retry live', 19)
      scheduleApi.getById
        .mockRejectedValueOnce(new ApiError('try again', 400))
        .mockReturnValueOnce(older.promise)
        .mockReturnValueOnce(latest.promise)
      const { wrapper, router } = await mountSchedule(
        '/schedule/event-1?view=month&month=2026-07&date=2026-07-02'
      )

      try {
        const retry = wrapper.get('.schedule-detail-state button')
        await Promise.all([retry.trigger('click'), retry.trigger('click')])
        await flushPromises()
        expect(scheduleApi.getById).toHaveBeenCalledTimes(3)
        expect(scheduleApi.getById.mock.calls[1]?.[1]?.signal.aborted).toBe(true)
        expect(scheduleApi.getById.mock.calls[2]?.[1]?.signal.aborted).toBe(false)

        if (latestState === 'ready') {
          latest.resolve(current)
          await flushPromises()
        }
        const previousMetaCalls = vi.mocked(applyPageMeta).mock.calls.length
        const previousQuery = { ...router.currentRoute.value.query }

        if (outcome === 'success') older.resolve(stale)
        else older.reject(new ApiError('older retry failed', 404))
        await flushPromises()

        expect(router.currentRoute.value.query).toEqual(previousQuery)
        expect(applyPageMeta).toHaveBeenCalledTimes(previousMetaCalls)
        expect(deletePublicSnapshot).not.toHaveBeenCalled()
        expect(setPublicSnapshot).not.toHaveBeenCalledWith(
          'schedule/detail',
          { id: stale.id },
          stale
        )
        expect(setPublicSnapshot).not.toHaveBeenCalledWith(
          'schedule/detail',
          { id: stale.id },
          null
        )
        expect(wrapper.find('.schedule-detail-state').exists()).toBe(false)
        expect(wrapper.find('.detail-loading').exists()).toBe(latestState === 'loading')
        expect(wrapper.find('.schedule-detail-article').exists()).toBe(latestState === 'ready')
        expect(previousQuery['date']).toBe(latestState === 'loading' ? '2026-07-02' : '2026-07-20')
        expect(previousMetaCalls > 0).toBe(latestState === 'ready')
        if (latestState === 'loading') {
          latest.resolve(current)
          await flushPromises()
        }

        expect(wrapper.find('.detail-loading').exists()).toBe(false)
        expect(wrapper.get('.schedule-detail-article__title').text()).toBe(current.title)
        expect(wrapper.get('.schedule-date-stamp').attributes('datetime')).toBe(current.start_date)
        expect(router.currentRoute.value.query).toMatchObject({
          month: '2026-07',
          date: '2026-07-20',
        })
        expect(applyPageMeta).toHaveBeenLastCalledWith(
          expect.objectContaining({ title: current.title, canonicalPath: '/schedule/event-1' })
        )
      } finally {
        older.resolve(stale)
        latest.resolve(current)
        await flushPromises()
        wrapper.unmount()
      }
    }
  )

  it.each(['live', 'cached'] as const)(
    'keeps the requested link and return date for an equivalent schedule UUID (%s)',
    async (source) => {
      const id = '019ab001-0000-7000-8000-000000000001'
      const requested = id.toUpperCase()
      const current = { ...raceDetail(id, 'July live', 20), start_date: '2026-07-20T09:00:00Z' }
      if (source === 'cached') {
        scheduleApi.getById.mockRejectedValueOnce(new ApiError('unavailable', 503))
        vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
        vi.mocked(getPublicSnapshot).mockResolvedValueOnce(current)
      } else scheduleApi.getById.mockResolvedValueOnce(current)
      const path = `/schedule/${requested}`
      const { wrapper, router } = await mountSchedule(path)
      try {
        expect(scheduleApi.getById).toHaveBeenCalledWith(requested, expect.anything())
        expect(wrapper.get('.schedule-detail-article__title').text()).toBe(current.title)
        expect(applyPageMeta).toHaveBeenLastCalledWith(
          expect.objectContaining({ title: current.title, canonicalPath: path })
        )
        const snapshots = source === 'cached' ? getPublicSnapshot : setPublicSnapshot
        expect(
          vi.mocked(snapshots).mock.calls.map(([scope, params]) => [scope, params])
        ).toContainEqual(['schedule/detail', { id }])
        await wrapper.get('.schedule-detail-breadcrumb button').trigger('click')
        await flushPromises()
        expect(router.currentRoute.value.query).toMatchObject({ month: '2026-07', day: '20' })
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each([
    ['empty', null],
    ['wrong ID', { id: 'event-2' }],
    ['case-sensitive schedule slug', { id: 'EVENT-1' }],
    ['missing start', { start_date: undefined }],
    ['impossible day', { start_date: '2026-02-30T12:00:00Z' }],
    ['invalid end', { end_date: 'not a date' }],
    ['blank title', { title: '  ' }],
    ['invalid title', { title: 123 }],
    ['invalid description', { description: {} }],
  ] as const)(
    'rejects a live detail with %s and only stores the requested event on retry',
    async (_, change) => {
      const current = raceDetail('event-1', 'Requested event', 20)
      scheduleApi.getById.mockResolvedValueOnce(change && { ...current, ...change })
      scheduleApi.getById.mockResolvedValueOnce(current)
      const { wrapper } = await mountSchedule()
      try {
        expect(wrapper.find('.schedule-detail-article').exists()).toBe(false)
        expect(wrapper.get('.schedule-detail-state').attributes('variant')).toBe('error')
        expect(vi.mocked(setPublicSnapshot).mock.calls.map(([scope]) => scope)).not.toContain(
          'schedule/detail'
        )
        await wrapper.get('.schedule-detail-state button').trigger('click')
        await flushPromises()
        expect(wrapper.get('.schedule-detail-article__title').text()).toBe(current.title)
        expect(setPublicSnapshot).toHaveBeenCalledWith(
          'schedule/detail',
          { id: current.id },
          current
        )
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each([
    ['wrong event', { id: 'event-2' }, true],
    ['wrong event', { id: 'event-2' }, false],
    ['invalid start', { start_date: 'invalid' }, true],
    ['missing title', { title: null }, false],
  ] as const)(
    'ignores a %s snapshot after a 503 (%j, fallback: %s)',
    async (_, change, hasFallback) => {
      const current = raceDetail('event-1', 'Local event', 20)
      scheduleApi.getById.mockRejectedValueOnce(new ApiError('unavailable', 503))
      vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
      vi.mocked(getPublicSnapshot).mockResolvedValueOnce({
        ...raceDetail('event-1', 'Cached event', 19),
        ...change,
      })
      vi.mocked(getFallbackScheduleById).mockReturnValue(hasFallback ? current : null)
      const { wrapper } = await mountSchedule()
      try {
        expect(wrapper.find('.schedule-detail-article').exists()).toBe(hasFallback)
        expect(
          wrapper.findAll('.schedule-detail-article__title').map((node) => node.text())
        ).toEqual(hasFallback ? [current.title] : [])
        expect(
          wrapper.findAll('.schedule-detail-state').map((node) => node.attributes('variant'))
        ).toEqual(hasFallback ? [] : ['error'])
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('retains the detail error and retry when the detail snapshot read fails', async () => {
    scheduleApi.getById.mockRejectedValueOnce(new ApiError('unavailable', 503))
    vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
    vi.mocked(getPublicSnapshot).mockRejectedValueOnce(new Error('Detail cache unavailable'))
    const { wrapper } = await mountSchedule()
    try {
      expect(wrapper.get('.schedule-detail-state').attributes('variant')).toBe('error')
      await wrapper.get('.schedule-detail-state button').trigger('click')
      await flushPromises()
      expect(wrapper.get('.schedule-detail-article__title').text()).toBe('Morning live')
      expect(scheduleApi.getById).toHaveBeenCalledTimes(2)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['cached', 'fallback'] as const)(
    'renders the current %s detail after a 503 and preserves its source behavior on return',
    async (source) => {
      const cached = raceDetail('event-1', 'Cached July live', 20)
      const fallback = raceDetail('event-1', 'Fallback July live', 19)
      const recovered = source === 'cached' ? cached : fallback
      scheduleApi.calendar.mockRejectedValueOnce(new ApiError('calendar access denied', 400))
      scheduleApi.getById.mockRejectedValueOnce(new ApiError('unavailable', 503))
      vi.mocked(isServiceUnavailableError).mockImplementation(
        (error) => error instanceof ApiError && error.status === 503
      )
      vi.mocked(getPublicSnapshot).mockResolvedValueOnce(source === 'cached' ? cached : undefined)
      vi.mocked(getFallbackScheduleById).mockReturnValue(fallback)
      const { wrapper, router } = await mountSchedule(
        '/schedule/event-1?view=month&month=2026-07&date=2026-07-02'
      )

      try {
        expect(getPublicSnapshot).toHaveBeenCalledWith('schedule/detail', { id: recovered.id })
        expect(wrapper.get('.schedule-detail-article__title').text()).toBe(recovered.title)
        expect(wrapper.get('.schedule-date-stamp').attributes('datetime')).toBe(
          recovered.start_date
        )
        expect(wrapper.find('.detail-loading').exists()).toBe(false)
        expect(wrapper.find('.schedule-detail-state').exists()).toBe(false)
        expect(router.currentRoute.value.query).toMatchObject({
          month: '2026-07',
          date: source === 'cached' ? '2026-07-20' : '2026-07-19',
        })
        expect(applyPageMeta).toHaveBeenLastCalledWith(
          expect.objectContaining({ title: recovered.title, canonicalPath: '/schedule/event-1' })
        )

        await wrapper.get('.schedule-detail-breadcrumb button').trigger('click')
        await flushPromises()

        expect(router.currentRoute.value.name).toBe('schedule')
        expect(scheduleApi.calendar).toHaveBeenCalledOnce()
        expect(scheduleApi.getById).toHaveBeenCalledOnce()
        expect(
          wrapper
            .findAll('[variant="error"]')
            .map((indicator) => indicator.attributes('description'))
        ).toEqual(source === 'cached' ? ['calendar access denied'] : [])
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('avoids the query-month calendar request on detail entry and ignores late calendar results', async () => {
    const detailMonthCalendar = Promise.withResolvers<ScheduleCalendarItem[]>()
    const changedMonthCalendar = Promise.withResolvers<ScheduleCalendarItem[]>()
    const current = raceDetail('event-1', 'July detail live', 20)
    scheduleApi.calendar
      .mockReturnValueOnce(detailMonthCalendar.promise)
      .mockReturnValueOnce(changedMonthCalendar.promise)
    scheduleApi.getById.mockResolvedValueOnce(current)
    const { wrapper, router } = await mountSchedule(
      '/schedule/event-1?view=month&month=2026-06&date=2026-06-02&category=live'
    )

    try {
      expect(scheduleApi.calendar).toHaveBeenCalledOnce()
      expect(scheduleApi.calendar.mock.calls[0]?.[0]).toEqual({
        start: new Date(2026, 5, 1).toISOString(),
        end: new Date(2026, 8, 0).toISOString(),
      })
      expect(scheduleApi.calendar.mock.calls[0]?.[1]?.signal.aborted).toBe(false)
      expect(router.currentRoute.value.query).toMatchObject({
        month: '2026-07',
        date: '2026-07-20',
        category: 'live',
      })

      await router.replace(
        '/schedule/event-1?view=month&month=2026-08&date=2026-08-02&category=live'
      )
      await flushPromises()
      expect(scheduleApi.calendar).toHaveBeenCalledTimes(2)
      expect(scheduleApi.calendar.mock.calls[0]?.[1]?.signal.aborted).toBe(true)
      expect(scheduleApi.calendar.mock.calls[1]?.[1]?.signal.aborted).toBe(false)
      const detailQuery = { ...router.currentRoute.value.query }
      const metadataCalls = vi.mocked(applyPageMeta).mock.calls.length

      changedMonthCalendar.resolve([
        {
          id: 'other-august-event',
          title: 'Another August day',
          start: '2026-08-03',
          allDay: true,
          category: 'live',
        },
      ])
      detailMonthCalendar.resolve([])
      await flushPromises()

      expect(scheduleApi.getById).toHaveBeenCalledOnce()
      expect(scheduleApi.calendar).toHaveBeenCalledTimes(2)
      expect(router.currentRoute.value.query).toEqual(detailQuery)
      expect(wrapper.get('.schedule-detail-article__title').text()).toBe(current.title)
      expect(wrapper.get('.schedule-date-stamp').attributes('datetime')).toBe(current.start_date)
      expect(applyPageMeta).toHaveBeenCalledTimes(metadataCalls)
    } finally {
      detailMonthCalendar.resolve([])
      changedMonthCalendar.resolve([])
      await flushPromises()
      wrapper.unmount()
    }
  })

  it.each(['cache read', 'cache write', 'rejected cache write', '404 write'] as const)(
    'does not apply a detail after navigation while its %s was pending',
    async (operation) => {
      const pendingCache = Promise.withResolvers<ScheduleResponse>()
      const older = raceDetail('event-1', 'Old live', 19)
      const newer = raceDetail('event-2', 'Evening live', 20)
      if (operation === 'cache read') {
        vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
        vi.mocked(getPublicSnapshot).mockReturnValueOnce(pendingCache.promise)
        scheduleApi.getById.mockRejectedValueOnce(new ApiError('unavailable', 503))
      } else {
        vi.mocked(setPublicSnapshot).mockImplementation(async (scope, params = {}) => {
          if (scope === 'schedule/detail' && 'id' in params && params.id === older.id) {
            await pendingCache.promise
          }
        })
        if (operation === '404 write')
          scheduleApi.getById.mockRejectedValueOnce(new ApiError('not found', 404))
        else scheduleApi.getById.mockResolvedValueOnce(older)
      }
      scheduleApi.getById.mockResolvedValueOnce(newer)
      const { wrapper, router } = await mountSchedule(
        operation === '404 write'
          ? '/schedule/event-1?month=2026-07&date=2026-07-02'
          : '/schedule/event-1'
      )

      try {
        const reading = operation === 'cache read'
        const missing = operation === '404 write'
        const cacheOperation = reading ? getPublicSnapshot : setPublicSnapshot
        const expectedData = reading ? [] : [missing ? null : older]
        expect(cacheOperation).toHaveBeenCalledWith(
          'schedule/detail',
          { id: older.id },
          ...expectedData
        )
        expect(wrapper.find('.detail-loading').exists()).toBe(reading)
        expect(
          wrapper.findAll('.schedule-detail-article__title').map((title) => title.text())
        ).toEqual(reading || missing ? [] : [older.title])
        expect(router.currentRoute.value.query['date']).toBe(
          reading ? undefined : missing ? '2026-07-02' : '2026-07-19'
        )
        expect(scheduleApi.calendar).toHaveBeenCalledTimes(reading ? 0 : 1)
        await router.push('/schedule/event-2')
        await flushPromises()
        expect(wrapper.get('.schedule-detail-article__title').text()).toBe(newer.title)

        if (operation === 'rejected cache write') {
          pendingCache.reject(new DOMException('Snapshot cannot be cloned', 'DataCloneError'))
        } else pendingCache.resolve(older)
        await flushPromises()
        expect(wrapper.get('.schedule-detail-article__title').text()).toBe(newer.title)
        expect(router.currentRoute.value.query['date']).toBe('2026-07-20')
      } finally {
        pendingCache.resolve(older)
        wrapper.unmount()
      }
    }
  )

  it('does not apply the original response after leaving and reopening the same event', async () => {
    const original = Promise.withResolvers<ScheduleResponse>()
    scheduleApi.getById
      .mockReturnValueOnce(original.promise)
      .mockResolvedValueOnce(raceDetail('event-1', 'Reopened live', 20))
    const { wrapper, router } = await mountSchedule()

    try {
      await router.push('/schedule')
      await flushPromises()
      expect(wrapper.find('.schedule-detail-shell').exists()).toBe(false)
      await router.push('/schedule/event-1')
      await flushPromises()
      expect(wrapper.get('.schedule-detail-article__title').text()).toBe('Reopened live')

      original.resolve(raceDetail('event-1', 'Original live', 19))
      await flushPromises()
      expect(wrapper.get('.schedule-detail-article__title').text()).toBe('Reopened live')
      expect(router.currentRoute.value.query['date']).toBe('2026-07-20')
    } finally {
      wrapper.unmount()
    }
  })

  it('does not update page metadata after the detail component unmounts', async () => {
    const pending = Promise.withResolvers<ScheduleResponse>()
    scheduleApi.getById.mockReturnValueOnce(pending.promise)
    const { wrapper } = await mountSchedule()
    wrapper.unmount()

    pending.resolve(raceDetail('event-1', 'Closed live', 19))
    await flushPromises()

    expect(applyPageMeta).not.toHaveBeenCalled()
  })

  it.each(['cached', 'missing', 'rejected'] as const)(
    'keeps the new month when an older %s calendar snapshot finishes',
    async (snapshot) => {
      const pending = Promise.withResolvers<ScheduleCalendarItem[] | undefined>()
      const current: ScheduleCalendarItem = {
        id: 'august-event',
        title: 'Current August event',
        start: '2026-08-05',
        allDay: true,
        category: 'live',
      }
      const older: ScheduleCalendarItem = {
        ...current,
        id: 'july-event',
        title: 'Old July event',
        start: '2026-07-02',
      }
      scheduleApi.calendar
        .mockRejectedValueOnce(new ApiError('unavailable', 503))
        .mockResolvedValueOnce([current])
      vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
      vi.mocked(getPublicSnapshot).mockReturnValueOnce(pending.promise)
      const { wrapper, router } = await mountSchedule(
        '/schedule?view=month&month=2026-07&date=2026-07-02'
      )

      try {
        expect(getPublicSnapshot).toHaveBeenCalledWith('schedule/calendar', {
          start: new Date(2026, 5, 1).toISOString(),
          end: new Date(2026, 8, 0).toISOString(),
        })
        await router.replace('/schedule?view=month&month=2026-08&date=2026-08-05')
        await flushPromises()
        expect(wrapper.text()).toContain(current.title)
        expect(scheduleApi.calendar.mock.calls[0]?.[1]?.signal.aborted).toBe(true)

        if (snapshot === 'rejected') pending.reject(new Error('Old calendar cache unavailable'))
        else pending.resolve(snapshot === 'cached' ? [older] : undefined)
        await flushPromises()
        expect(wrapper.text()).toContain(current.title)
        expect(wrapper.text()).not.toContain(older.title)
        expect(getFallbackScheduleCalendar).not.toHaveBeenCalled()
        expect(router.currentRoute.value.query).toMatchObject({
          month: '2026-08',
          date: '2026-08-05',
        })
      } finally {
        pending.resolve(undefined)
        wrapper.unmount()
      }
    }
  )

  it('preserves the current calendar error when an older snapshot finishes', async () => {
    const pending = Promise.withResolvers<ScheduleCalendarItem[] | undefined>()
    scheduleApi.calendar
      .mockRejectedValueOnce(new ApiError('unavailable', 503))
      .mockRejectedValueOnce(new ApiError('August access denied', 403))
    vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
    vi.mocked(getPublicSnapshot).mockReturnValueOnce(pending.promise)
    const { wrapper, router } = await mountSchedule('/schedule?view=month&month=2026-07')

    try {
      await router.replace('/schedule?view=month&month=2026-08')
      await flushPromises()
      expect(wrapper.get('[variant="error"]').attributes('description')).toBe(
        'August access denied'
      )

      pending.resolve([])
      await flushPromises()
      expect(wrapper.get('[variant="error"]').attributes('description')).toBe(
        'August access denied'
      )
    } finally {
      pending.resolve(undefined)
      wrapper.unmount()
    }
  })

  it('keeps the new calendar loading while the older snapshot finishes', async () => {
    const pending = Promise.withResolvers<ScheduleCalendarItem[] | undefined>()
    const current = Promise.withResolvers<ScheduleCalendarItem[]>()
    scheduleApi.calendar
      .mockRejectedValueOnce(new ApiError('unavailable', 503))
      .mockReturnValueOnce(current.promise)
    vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
    vi.mocked(getPublicSnapshot).mockReturnValueOnce(pending.promise)
    const { wrapper, router } = await mountSchedule('/schedule?view=month&month=2026-07')

    try {
      await router.replace('/schedule?view=month&month=2026-08')
      await flushPromises()
      expect(wrapper.findAll('.calendar-cell--skeleton')).toHaveLength(42)

      pending.resolve([
        { id: 'old', title: 'Old event', start: '2026-07-02', allDay: true, category: 'live' },
      ])
      await flushPromises()
      expect(wrapper.findAll('.calendar-cell--skeleton')).toHaveLength(42)

      current.resolve([])
      await flushPromises()
      expect(wrapper.find('.calendar-cell--skeleton').exists()).toBe(false)
    } finally {
      pending.resolve(undefined)
      current.resolve([])
      wrapper.unmount()
    }
  })

  it.each([
    ['month', 'schedule.prevMonth', 'schedule.nextMonth', '2027-03-01'],
    ['week', 'schedule.prevWeek', 'schedule.nextWeek', '2027-02-22'],
    ['day', 'schedule.prevDay', 'schedule.nextDay', '2027-02-28'],
  ] as const)(
    'uses matching period navigation labels and steps in the initial %s view',
    async (view, previousLabel, nextLabel, previousDate) => {
      scheduleApi.calendar.mockResolvedValue([])
      const { wrapper, router } = await mountSchedule(
        `/schedule?month=2027-03&date=2027-03-01&view=${view}&category=live`,
        true
      )

      try {
        const buttons = wrapper.findAll('.month-nav-btn')
        expect(buttons).toHaveLength(2)
        const [previous, next] = buttons
        if (!previous || !next) throw new Error('Expected both period navigation buttons')
        expect
          .soft(buttons.map((button) => button.attributes('aria-label')))
          .toEqual([previousLabel, nextLabel])

        await previous.trigger('click')
        await flushPromises()
        await flushPromises()
        expect(router.currentRoute.value.query).toEqual({
          month: '2027-02',
          date: previousDate,
          view,
          category: 'live',
        })
        expect(wrapper.get<HTMLInputElement>('.schedule-hero__date-input').element.value).toBe(
          view === 'month' ? '2027-02-01' : previousDate
        )

        await next.trigger('click')
        await flushPromises()
        await flushPromises()
        expect(router.currentRoute.value.query).toEqual({
          month: '2027-03',
          date: '2027-03-01',
          view,
          category: 'live',
        })
        expect(wrapper.get<HTMLInputElement>('.schedule-hero__date-input').element.value).toBe(
          '2027-03-01'
        )
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('commits date changes after editing without resetting a partial year', async () => {
    scheduleApi.calendar.mockResolvedValue([])
    const { wrapper, router } = await mountSchedule(
      '/schedule?month=2026-12&date=2026-12-17&view=day&category=live',
      true
    )

    try {
      const input = wrapper.get<HTMLInputElement>('.schedule-hero__date-input')
      const initialPath = router.currentRoute.value.fullPath
      input.element.value = '0002-12-17'
      await input.trigger('input')
      await flushPromises()
      expect(input.element.value).toBe('0002-12-17')
      expect(router.currentRoute.value.fullPath).toBe(initialPath)
      expect(scheduleApi.calendar).toHaveBeenCalledOnce()

      input.element.value = '2027-03-08'
      await input.trigger('input')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe(initialPath)
      await input.trigger('change')
      await flushPromises()
      await flushPromises()
      expect(router.currentRoute.value.query).toEqual({
        month: '2027-03',
        date: '2027-03-08',
        view: 'day',
        category: 'live',
      })
      expect(input.element.value).toBe('2027-03-08')
      expect(scheduleApi.calendar).toHaveBeenCalledTimes(2)
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['', '1969-12-31', '2101-01-01'])(
    'keeps the current date and address when the date input receives %s',
    async (value) => {
      scheduleApi.calendar.mockResolvedValue([])
      const { wrapper, router } = await mountSchedule(
        '/schedule?month=2026-12&date=2026-12-17&view=day&category=live',
        true
      )

      try {
        const initialPath = router.currentRoute.value.fullPath
        const input = wrapper.get<HTMLInputElement>('.schedule-hero__date-input')
        const requests = scheduleApi.calendar.mock.calls.length
        await input.setValue(value)
        await flushPromises()
        await flushPromises()

        expect(router.currentRoute.value.fullPath).toBe(initialPath)
        expect(input.element.value).toBe('2026-12-17')
        expect(scheduleApi.calendar).toHaveBeenCalledTimes(requests)
        expect(wrapper.find('.day-events').exists()).toBe(true)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each(['1970-01-01', '2100-12-31'])(
    'keeps and restores the accepted boundary date %s',
    async (value) => {
      scheduleApi.calendar.mockResolvedValue([])
      const { wrapper, router } = await mountSchedule(
        '/schedule?month=2026-12&date=2026-12-17&view=day&category=live',
        true
      )

      try {
        const input = wrapper.get<HTMLInputElement>('.schedule-hero__date-input')
        expect(input.attributes('min')).toBe('1970-01-01')
        expect(input.attributes('max')).toBe('2100-12-31')
        await input.setValue(value)
        await flushPromises()
        await flushPromises()
        expect(router.currentRoute.value.query).toEqual({
          month: value.slice(0, 7),
          date: value,
          view: 'day',
          category: 'live',
        })
        expect(input.element.value).toBe(value)
        const boundaryPath = router.currentRoute.value.fullPath
        await router.replace('/schedule?month=2026-12&date=2026-12-17&view=day')
        await flushPromises()
        await router.replace(boundaryPath)
        await flushPromises()
        expect(input.element.value).toBe(value)
        expect(wrapper.find('.day-events').exists()).toBe(true)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('ignores multi-touch and interrupted swipes, then consumes a single swipe once', async () => {
    scheduleApi.calendar.mockResolvedValue([])
    const { wrapper, router } = await mountSchedule('/schedule?month=2026-07&view=month')
    try {
      const calendar = wrapper.get('.calendar-wrapper')
      const first = { identifier: 0, clientX: 100, clientY: 100 }
      const second = { identifier: 1, clientX: 220, clientY: 100 }
      const swiped = { ...first, clientX: 0 }
      const start = () => calendar.trigger('touchstart', { touches: [first] })
      const end = () => calendar.trigger('touchend', { touches: [], changedTouches: [swiped] })
      const initialPath = router.currentRoute.value.fullPath
      const requests = scheduleApi.calendar.mock.calls.length
      const expectUnchanged = async () => {
        await flushPromises()
        expect(router.currentRoute.value.fullPath).toBe(initialPath)
        expect(scheduleApi.calendar).toHaveBeenCalledTimes(requests)
      }

      await start()
      await calendar.trigger('touchstart', { touches: [first, second] })
      await calendar.trigger('touchend', { touches: [first], changedTouches: [second] })
      await calendar.trigger('touchend', { touches: [], changedTouches: [first] })
      await expectUnchanged()

      await start()
      await calendar.trigger('touchcancel', { touches: [], changedTouches: [first] })
      await end()
      await expectUnchanged()

      await start()
      await calendar.trigger('touchmove', { touches: [first, second] })
      await end()
      await expectUnchanged()

      await start()
      await calendar.trigger('touchend', { touches: [], changedTouches: [second] })
      await expectUnchanged()

      await start()
      await end()
      await end()
      await flushPromises()
      expect(router.currentRoute.value.query['month']).toBe('2026-08')
      expect(scheduleApi.calendar).toHaveBeenCalledTimes(requests + 1)
    } finally {
      wrapper.unmount()
    }
  })

  describe.each([
    { date: '1970-01-01', buttonIndex: 0, swipeEnd: 200, cellIndex: 0 },
    { date: '2100-12-31', buttonIndex: 1, swipeEnd: 0, cellIndex: -1 },
  ])('date range edge $date', ({ date, buttonIndex, swipeEnd, cellIndex }) => {
    it.each(['month', 'week', 'day'])(
      'stops %s period navigation before leaving the supported range',
      async (view) => {
        scheduleApi.calendar.mockResolvedValue([])
        const { wrapper, router } = await mountSchedule(
          `/schedule?month=${date.slice(0, 7)}&date=${date}&view=${view}&category=live`,
          true
        )

        try {
          const initialPath = router.currentRoute.value.fullPath
          const requests = scheduleApi.calendar.mock.calls.length
          const button = wrapper.findAll<HTMLButtonElement>('.month-nav-btn')[buttonIndex]!
          expect(button.element.disabled).toBe(true)
          await button.trigger('click')
          if (view === 'month') {
            const calendar = wrapper.get('.calendar-wrapper')
            const touch = { identifier: 0, clientX: 100, clientY: 100 }
            await calendar.trigger('touchstart', { touches: [touch] })
            await calendar.trigger('touchend', {
              touches: [],
              changedTouches: [{ ...touch, clientX: swipeEnd }],
            })
          }
          await flushPromises()
          await flushPromises()

          expect(router.currentRoute.value.fullPath).toBe(initialPath)
          expect(scheduleApi.calendar).toHaveBeenCalledTimes(requests)
          expect(wrapper.get<HTMLInputElement>('.schedule-hero__date-input').element.value).toBe(
            view === 'month' ? `${date.slice(0, 7)}-01` : date
          )
        } finally {
          wrapper.unmount()
        }
      }
    )

    it.each(['month', 'week'])('disables out-of-range date cells in the %s view', async (view) => {
      scheduleApi.calendar.mockResolvedValue([])
      const { wrapper, router } = await mountSchedule(
        `/schedule?month=${date.slice(0, 7)}&date=${date}&view=${view}`,
        true
      )

      try {
        const initialPath = router.currentRoute.value.fullPath
        const selector = view === 'month' ? '.calendar-cell' : '.planner-week-day'
        const outside = wrapper.findAll<HTMLButtonElement>(selector).at(cellIndex)!
        expect(outside.element.disabled).toBe(true)
        await outside.trigger('click')
        await flushPromises()
        await flushPromises()

        expect(router.currentRoute.value.fullPath).toBe(initialPath)
        expect(wrapper.find('.day-events').exists()).toBe(true)
      } finally {
        wrapper.unmount()
      }
    })
  })

  it.each([
    ['1970-01-05', '1970-01-01', 0],
    ['2100-12-25', '2100-12-31', 1],
  ] as const)(
    'reaches the last supported week from %s without skipping valid days',
    async (date, boundary, buttonIndex) => {
      scheduleApi.calendar.mockResolvedValue([])
      const { wrapper, router } = await mountSchedule(
        '/schedule?month=' + date.slice(0, 7) + '&date=' + date + '&view=week&category=live',
        true
      )

      try {
        const button = wrapper.findAll<HTMLButtonElement>('.month-nav-btn')[buttonIndex]!
        expect(button.element.disabled).toBe(false)
        await button.trigger('click')
        await flushPromises()
        await flushPromises()
        expect(router.currentRoute.value.query).toEqual({
          month: boundary.slice(0, 7),
          date: boundary,
          view: 'week',
          category: 'live',
        })
        expect(wrapper.get<HTMLInputElement>('.schedule-hero__date-input').element.value).toBe(
          boundary
        )
        expect(wrapper.get('.planner-week-day.is-selected .planner-week-day__date').text()).toBe(
          String(Number(boundary.slice(8)))
        )
        expect(wrapper.findAll('.planner-week-day:not(:disabled)')).toHaveLength(
          buttonIndex === 0 ? 3 : 6
        )
        expect(button.element.disabled).toBe(true)
        const finalPath = router.currentRoute.value.fullPath
        const requests = scheduleApi.calendar.mock.calls.length
        await button.trigger('click')
        await flushPromises()
        expect(router.currentRoute.value.fullPath).toBe(finalPath)
        expect(scheduleApi.calendar).toHaveBeenCalledTimes(requests)
        const reverse = wrapper.findAll<HTMLButtonElement>('.month-nav-btn')[1 - buttonIndex]!
        expect(reverse.element.disabled).toBe(false)
        await reverse.trigger('click')
        await flushPromises()
        await flushPromises()
        expect(router.currentRoute.value.query['date']).toBe(
          buttonIndex === 0 ? '1970-01-08' : '2100-12-24'
        )
      } finally {
        wrapper.unmount()
      }
    }
  )

  it.each(['1970-01', '2100-12'])(
    'keeps an enabled calendar Tab entry in boundary month %s without a selected date',
    async (month) => {
      scheduleApi.calendar.mockResolvedValue([])
      const { wrapper } = await mountSchedule('/schedule?month=' + month + '&view=month')

      try {
        expect(wrapper.find('.calendar-cell--selected').exists()).toBe(false)
        expect(wrapper.findAll('.calendar-cell[tabindex="0"]:not(:disabled)')).toHaveLength(1)
        expect(wrapper.find('.calendar-cell[tabindex="0"]:disabled').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('leaves modified, composing and already handled calendar arrows alone', async () => {
    scheduleApi.calendar.mockResolvedValue([])
    const { wrapper } = await mountSchedule('/schedule?month=2026-07&date=2026-07-14&view=month')
    document.body.appendChild(wrapper.element)

    try {
      const cell = wrapper.get<HTMLButtonElement>('.calendar-cell--selected').element
      cell.focus()
      const arrow = { key: 'ArrowLeft', bubbles: true, cancelable: true }
      for (const modifier of [
        { altKey: true },
        { metaKey: true },
        { ctrlKey: true },
        { shiftKey: true },
        { isComposing: true },
        { keyCode: 229 },
      ]) {
        const event = new KeyboardEvent('keydown', { ...arrow, ...modifier })
        cell.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(false)
        expect(document.activeElement).toBe(cell)
      }

      const handled = new KeyboardEvent('keydown', arrow)
      handled.preventDefault()
      cell.dispatchEvent(handled)
      expect(document.activeElement).toBe(cell)

      const plain = new KeyboardEvent('keydown', arrow)
      cell.dispatchEvent(plain)
      expect(plain.defaultPrevented).toBe(true)
      expect(document.activeElement).toBe(cell.previousElementSibling)
    } finally {
      wrapper.unmount()
      wrapper.element.remove()
    }
  })

  it.each([
    ['1970-01-01', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 0, 7],
    ['2100-12-31', 'ArrowRight', 'ArrowUp', 'ArrowDown', -1, -8],
  ] as const)(
    'keeps calendar keyboard focus on supported dates at %s',
    async (date, edgeKey, inwardKey, returnKey, edgeIndex, inwardIndex) => {
      scheduleApi.calendar.mockResolvedValue([])
      const { wrapper } = await mountSchedule(
        '/schedule?month=' + date.slice(0, 7) + '&date=' + date + '&view=month',
        true
      )
      document.body.appendChild(wrapper.element)

      try {
        const enabled = wrapper.findAll<HTMLButtonElement>('.calendar-cell:not(:disabled)')
        const edge = enabled.at(edgeIndex)!
        const inward = enabled.at(inwardIndex)!
        expect(wrapper.findAll('.calendar-cell[tabindex="0"]:not(:disabled)')).toHaveLength(1)
        expect(wrapper.find('.calendar-cell[tabindex="0"]:disabled').exists()).toBe(false)
        edge.element.focus()
        expect(document.activeElement).toBe(edge.element)
        await edge.trigger('keydown', { key: edgeKey })
        expect(document.activeElement).toBe(edge.element)
        await edge.trigger('keydown', { key: inwardKey })
        expect(document.activeElement).toBe(inward.element)
        await inward.trigger('keydown', { key: returnKey })
        expect(document.activeElement).toBe(edge.element)
      } finally {
        wrapper.unmount()
        wrapper.element.remove()
      }
    }
  )

  it('updates period navigation labels when switching views on the same instance', async () => {
    scheduleApi.calendar.mockResolvedValue([])
    const { wrapper, router } = await mountSchedule(
      '/schedule?month=2027-03&date=2027-03-01&view=month&category=live',
      true
    )

    try {
      expect(
        wrapper.findAll('.month-nav-btn').map((button) => button.attributes('aria-label'))
      ).toEqual(['schedule.prevMonth', 'schedule.nextMonth'])

      for (const [view, buttonIndex, previousLabel, nextLabel] of [
        ['week', 1, 'schedule.prevWeek', 'schedule.nextWeek'],
        ['day', 2, 'schedule.prevDay', 'schedule.nextDay'],
        ['month', 3, 'schedule.prevMonth', 'schedule.nextMonth'],
      ] as const) {
        const button = wrapper.get(`.planner-view-switch button:nth-child(${buttonIndex})`)
        expect(button.text()).toBe(`schedule.view.${view}`)
        await button.trigger('click')
        await flushPromises()
        await flushPromises()

        expect(wrapper.attributes('data-view')).toBe(view)
        expect(router.currentRoute.value.query).toEqual({
          month: '2027-03',
          date: '2027-03-01',
          view,
          category: 'live',
        })
        expect
          .soft(wrapper.findAll('.month-nav-btn').map((arrow) => arrow.attributes('aria-label')))
          .toEqual([previousLabel, nextLabel])
      }
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    ['week', '2027-02', '2027-02-01'],
    ['day', '2027-02', '2027-02-01'],
    ['week', '2026-12', '2026-12-17'],
    ['day', '2026-12', '2026-12-17'],
  ] as const)(
    'defaults the %s view of %s to %s when no date is given',
    async (view, month, date) => {
      vi.setSystemTime(new Date(2026, 11, 17, 12))
      const selectedDate = new Date(`${date}T12:00:00`)
      const title = 'Default month event'
      scheduleApi.calendar.mockResolvedValue([
        { id: 'default-day', title, start: date, allDay: true, category: 'live' },
      ])
      let mounted: Awaited<ReturnType<typeof mountSchedule>> | undefined

      try {
        mounted = await mountSchedule(`/schedule?view=${view}&month=${month}`)
        const { wrapper, router } = mounted
        expect(scheduleApi.calendar).toHaveBeenCalledExactlyOnceWith(
          {
            start: new Date(
              selectedDate.getFullYear(),
              selectedDate.getMonth() - 1,
              1
            ).toISOString(),
            end: new Date(selectedDate.getFullYear(), selectedDate.getMonth() + 2, 0).toISOString(),
          },
          { signal: expect.any(AbortSignal) }
        )
        expect.soft(router.currentRoute.value.query).toMatchObject({ month, date, view })
        const label = selectedDate.toLocaleDateString('en', {
          month: 'long',
          day: 'numeric',
          weekday: 'long',
        })
        expect.soft(wrapper.get('.day-events-header .page-section-title').text()).toBe(label)
        expect.soft(wrapper.findAll('.day-events .event-card')).toHaveLength(1)
        expect.soft(wrapper.get('.day-events').text()).toContain(title)

        const viewDateLabels =
          view === 'week'
            ? wrapper
                .findAll('.planner-week-day.is-selected .planner-week-day__date')
                .map((day) => day.text())
            : [wrapper.get('.planner-day-focus__title').text()]
        const viewEventLabels =
          view === 'week'
            ? wrapper
                .findAll('.planner-week-day.is-selected .planner-week-day__event')
                .map((event) => event.text())
            : [wrapper.get('.planner-day-focus__summary').text()]
        expect
          .soft(viewDateLabels)
          .toEqual([view === 'week' ? String(selectedDate.getDate()) : label])
        expect.soft(viewEventLabels).toEqual([view === 'week' ? title : '1 schedule.eventsCount'])
      } finally {
        mounted?.wrapper.unmount()
        vi.useRealTimers()
      }
    }
  )

  it.each([
    ['week', 'week'],
    ['day', 'day'],
    ['month', 'month'],
    ['week', 'month'],
    ['day', 'month'],
  ] as const)(
    'restores the %s view to %s when a same-month route removes the date',
    async (initialView, view) => {
      vi.setSystemTime(new Date(2026, 11, 17, 12))
      const title = 'First day live'
      scheduleApi.calendar.mockResolvedValue([
        { id: 'month-start', title, start: '2027-02-01', allDay: true, category: 'live' },
      ])
      let mounted: Awaited<ReturnType<typeof mountSchedule>> | undefined

      try {
        mounted = await mountSchedule(
          `/schedule?month=2027-02&date=2027-02-14&view=${initialView}&category=live`
        )
        const { wrapper, router } = mounted
        expect(wrapper.get('.day-events-header .page-section-title').text()).toBe(
          'Sunday, February 14'
        )

        await router.replace(`/schedule?month=2027-02&view=${view}&category=live`)
        await flushPromises()
        await flushPromises()

        expect
          .soft(
            wrapper.findAll('.day-events-header .page-section-title').map((title) => title.text())
          )
          .toEqual(view === 'month' ? [] : ['Monday, February 1'])
        expect
          .soft(
            wrapper.findAll('.day-events .event-card .event-title').map((event) => event.text())
          )
          .toEqual(view === 'month' ? [] : [title])
        expect.soft(wrapper.find('.calendar-cell--selected').exists()).toBe(false)
        expect.soft(scheduleApi.calendar).toHaveBeenCalledOnce()
        expect.soft(router.currentRoute.value.query).toEqual({
          month: '2027-02',
          view,
          category: 'live',
        })
      } finally {
        mounted?.wrapper.unmount()
        vi.useRealTimers()
      }
    }
  )

  it.each([
    ['week', '.day-events .close-btn'],
    ['day', '.day-events .close-btn'],
    ['month', '.calendar-cell--selected'],
  ] as const)(
    'keeps the %s view deselected after the selected day is dismissed',
    async (view, dismissSelector) => {
      vi.setSystemTime(new Date(2026, 11, 17, 12))
      let mounted: Awaited<ReturnType<typeof mountSchedule>> | undefined

      try {
        mounted = await mountSchedule(
          `/schedule?month=2027-02&date=2027-02-14&view=${view}&category=live`
        )
        const { wrapper, router } = mounted
        expect(wrapper.find('.day-events').exists()).toBe(true)
        await wrapper.get(dismissSelector).trigger('click')
        await flushPromises()
        await flushPromises()

        expect.soft(wrapper.find('.day-events').exists()).toBe(false)
        expect
          .soft(wrapper.find('.calendar-cell--selected, .planner-week-day.is-selected').exists())
          .toBe(false)
        expect.soft(scheduleApi.calendar).toHaveBeenCalledOnce()
        expect.soft(router.currentRoute.value.query).toEqual({
          month: '2027-02',
          view,
          category: 'live',
        })
      } finally {
        mounted?.wrapper.unmount()
        vi.useRealTimers()
      }
    }
  )

  it.each([
    ['2027-02', '2027-02-01', 'Feb 1', '2027-02-02'],
    ['2026-12', '2026-12-17', 'Dec 17', '2026-12-18'],
    ['2026-11', '2026-11-01', 'Nov 1', '2026-11-02'],
  ] as const)(
    'uses the day anchor label after dismissing a selection in %s',
    async (month, anchor, anchorLabel, nextDate) => {
      vi.setSystemTime(new Date(2026, 11, 17, 12))
      const selectedDate = `${month}-14`
      const fullDateFormat = { month: 'long', day: 'numeric', weekday: 'long' } as const
      const selectedLabel = new Date(`${selectedDate}T12:00:00`).toLocaleDateString(
        'en',
        fullDateFormat
      )
      const nextLabel = new Date(`${nextDate}T12:00:00`).toLocaleDateString('en', fullDateFormat)
      const title = 'Anchor next-day live'
      scheduleApi.calendar.mockResolvedValueOnce([
        { id: 'anchor-next', title, start: nextDate, allDay: true, category: 'live' },
      ])
      let mounted: Awaited<ReturnType<typeof mountSchedule>> | undefined

      try {
        mounted = await mountSchedule(
          `/schedule?month=${month}&date=${selectedDate}&view=day&category=live`,
          true
        )
        const { wrapper, router } = mounted
        expect(wrapper.get('.month-nav-title').text()).toBe(selectedLabel)
        expect(wrapper.get('.planner-day-focus__title').text()).toBe(selectedLabel)
        expect(wrapper.get('.planner-shell__summary').text()).toBe(
          `${selectedLabel} · schedule.noEvents`
        )

        await wrapper.get('.day-events .close-btn').trigger('click')
        await flushPromises()
        await flushPromises()

        expect.soft(wrapper.find('.day-events').exists()).toBe(false)
        for (const selector of [
          '.month-nav-title',
          '.planner-day-focus__title',
          '.planner-shell__summary',
        ]) {
          expect.soft(wrapper.get(selector).text()).toBe(anchorLabel)
        }
        expect
          .soft(wrapper.get<HTMLInputElement>('.schedule-hero__date-input').element.value)
          .toBe(anchor)
        expect.soft(router.currentRoute.value.query).toEqual({
          month,
          view: 'day',
          category: 'live',
        })

        await wrapper.get('[aria-label="schedule.nextDay"]').trigger('click')
        await flushPromises()
        await flushPromises()

        expect.soft(wrapper.get('.month-nav-title').text()).toBe(nextLabel)
        expect.soft(wrapper.get('.planner-day-focus__title').text()).toBe(nextLabel)
        expect.soft(wrapper.get('.day-events-header .page-section-title').text()).toBe(nextLabel)
        expect
          .soft(wrapper.get('.planner-shell__summary').text())
          .toBe(`${nextLabel} · 1 schedule.eventsCount`)
        expect
          .soft(wrapper.findAll('.day-events .event-title').map((event) => event.text()))
          .toEqual([title])
        expect
          .soft(wrapper.get<HTMLInputElement>('.schedule-hero__date-input').element.value)
          .toBe(nextDate)
        expect.soft(router.currentRoute.value.query).toEqual({
          month,
          date: nextDate,
          view: 'day',
          category: 'live',
        })
        expect.soft(scheduleApi.calendar).toHaveBeenCalledOnce()
      } finally {
        mounted?.wrapper.unmount()
        vi.useRealTimers()
      }
    }
  )

  it.each(['day', 'week'] as const)(
    'reloads the selected date when switching from a distant month to %s view',
    async (view) => {
      vi.setSystemTime(new Date(2026, 11, 17, 12))
      const title = 'Selected February live'
      const event: ScheduleCalendarItem = {
        id: 'selected-february',
        title,
        start: '2027-02-14',
        allDay: true,
        category: 'live',
      }
      const eventTime = new Date(2027, 1, 14, 12).getTime()
      scheduleApi.calendar.mockImplementation(({ start, end }: { start: string; end: string }) =>
        Promise.resolve(
          new Date(start).getTime() <= eventTime && eventTime <= new Date(end).getTime()
            ? [event]
            : []
        )
      )
      let mounted: Awaited<ReturnType<typeof mountSchedule>> | undefined

      try {
        mounted = await mountSchedule(
          '/schedule?month=2027-02&date=2027-02-14&view=month&category=live',
          true
        )
        const { wrapper, router } = mounted
        expect(wrapper.get('.day-events .event-title').text()).toBe(title)

        for (const month of ['2027-03', '2027-04']) {
          await wrapper.get('[aria-label="schedule.nextMonth"]').trigger('click')
          await flushPromises()
          await flushPromises()
          expect(router.currentRoute.value.query).toEqual({
            month,
            date: '2027-02-14',
            view: 'month',
            category: 'live',
          })
          expect(wrapper.attributes('data-view')).toBe('month')
        }
        expect(wrapper.get('.month-nav-title').text()).toBe('April 2027')
        expect(wrapper.get('.day-events-header .page-section-title').text()).toBe(
          'Sunday, February 14'
        )
        expect(wrapper.findAll('.day-events .event-title')).toHaveLength(0)
        expect(scheduleApi.calendar).toHaveBeenCalledTimes(3)
        expect(scheduleApi.calendar).toHaveBeenLastCalledWith(
          {
            start: new Date(2027, 2, 1).toISOString(),
            end: new Date(2027, 5, 0).toISOString(),
          },
          { signal: expect.any(AbortSignal) }
        )

        const viewButton = wrapper.get(
          `.planner-view-switch button:nth-child(${view === 'day' ? 2 : 1})`
        )
        expect(viewButton.text()).toBe(`schedule.view.${view}`)
        await viewButton.trigger('click')
        await flushPromises()
        await flushPromises()

        expect.soft(router.currentRoute.value.query).toEqual({
          month: '2027-02',
          date: '2027-02-14',
          view,
          category: 'live',
        })
        expect.soft(wrapper.attributes('data-view')).toBe(view)
        expect.soft(scheduleApi.calendar).toHaveBeenCalledTimes(4)
        expect.soft(scheduleApi.calendar).toHaveBeenLastCalledWith(
          {
            start: new Date(2027, 0, 1).toISOString(),
            end: new Date(2027, 3, 0).toISOString(),
          },
          { signal: expect.any(AbortSignal) }
        )
        expect
          .soft(wrapper.findAll('.day-events .event-title').map((event) => event.text()))
          .toEqual([title])

        await router.replace(`/schedule?month=2027-04&date=2027-02-14&view=${view}&category=live`)
        await flushPromises()
        await flushPromises()
        expect.soft(router.currentRoute.value.query).toEqual({
          month: '2027-04',
          date: '2027-02-14',
          view,
          category: 'live',
        })
        expect.soft(wrapper.get('.agenda-shell .page-section-kicker').text()).toBe('April 2027')
        expect
          .soft(wrapper.get('.day-events-header .page-section-title').text())
          .toBe('Sunday, February 14')
      } finally {
        mounted?.wrapper.unmount()
        vi.useRealTimers()
      }
    }
  )

  it('keeps the same range empty offline after a calendar 404', async () => {
    const path = '/schedule?month=2027-02&date=2027-02-14&view=day'
    const old = {
      id: 'old',
      title: 'Cancelled show',
      start: '2027-02-14',
      allDay: true,
      category: 'live',
    }
    vi.mocked(getPublicSnapshot).mockResolvedValue([old])
    vi.mocked(setPublicSnapshot).mockImplementation(async (_scope, _params, data) => {
      vi.mocked(getPublicSnapshot).mockResolvedValue(data)
    })
    scheduleApi.calendar
      .mockRejectedValueOnce(new ApiError('not found', 404))
      .mockRejectedValueOnce(new ApiError('offline', 503))
    vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)

    const first = await mountSchedule(path)
    try {
      expect(first.wrapper.find('.day-events [variant="empty"]').exists()).toBe(true)
      expect(getPublicSnapshot).not.toHaveBeenCalled()
    } finally {
      first.wrapper.unmount()
    }

    const { wrapper } = await mountSchedule(path)
    try {
      expect(wrapper.findAll('.day-events .event-title').map((event) => event.text())).toEqual([])
      expect(wrapper.find('.day-events [variant="empty"]').exists()).toBe(true)
      const range = scheduleApi.calendar.mock.calls[0]?.[0]
      expect(setPublicSnapshot).toHaveBeenCalledExactlyOnceWith('schedule/calendar', range, [])
      expect(getPublicSnapshot).toHaveBeenCalledExactlyOnceWith('schedule/calendar', range)
      expect(getFallbackScheduleCalendar).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['week', 'day', 'month'] as const)(
    'restores the default %s selection after a calendar 404 without a date',
    async (view) => {
      vi.setSystemTime(new Date(2026, 11, 17, 12))
      scheduleApi.calendar.mockRejectedValueOnce(new ApiError('not found', 404))
      vi.mocked(setPublicSnapshot).mockRejectedValueOnce(new Error('Cache unavailable'))
      let mounted: Awaited<ReturnType<typeof mountSchedule>> | undefined

      try {
        mounted = await mountSchedule(`/schedule?month=2027-02&view=${view}&category=live`)
        const { wrapper, router } = mounted

        expect
          .soft(
            wrapper.findAll('.day-events-header .page-section-title').map((title) => title.text())
          )
          .toEqual(view === 'month' ? [] : ['Monday, February 1'])
        expect
          .soft(
            wrapper
              .findAll('.day-events [variant="empty"]')
              .map((indicator) => indicator.attributes('description'))
          )
          .toEqual(view === 'month' ? [] : ['schedule.noEvents'])
        expect
          .soft(
            wrapper
              .findAll('.planner-week-day.is-selected .planner-week-day__date')
              .map((day) => day.text())
          )
          .toEqual(view === 'week' ? ['1'] : [])
        expect
          .soft(wrapper.findAll('.planner-day-focus__title').map((title) => title.text()))
          .toEqual(view === 'day' ? ['Monday, February 1'] : [])
        expect
          .soft(wrapper.find('.calendar-cell--selected, [variant="error"]').exists())
          .toBe(false)
        expect.soft(scheduleApi.calendar).toHaveBeenCalledOnce()
        expect.soft(getPublicSnapshot).not.toHaveBeenCalled()
        expect.soft(getFallbackScheduleCalendar).not.toHaveBeenCalled()
        expect.soft(router.currentRoute.value.query).toEqual({
          month: '2027-02',
          view,
          category: 'live',
          ...(view === 'month' ? {} : { date: '2027-02-01' }),
        })
      } finally {
        mounted?.wrapper.unmount()
        vi.useRealTimers()
      }
    }
  )

  it.each([
    ['calendar success', 'week'],
    ['calendar 404', 'day'],
    ['snapshot write', 'week'],
    ['snapshot read', 'day'],
  ] as const)(
    'keeps the selected day closed after a pending %s completes in %s view',
    async (waitingFor, view) => {
      vi.setSystemTime(new Date(2026, 11, 17, 12))
      const pending = Promise.withResolvers<ScheduleCalendarItem[]>()
      if (waitingFor === 'snapshot write') {
        scheduleApi.calendar.mockResolvedValueOnce([])
        vi.mocked(setPublicSnapshot).mockReturnValueOnce(pending.promise.then(() => undefined))
      } else if (waitingFor === 'snapshot read') {
        scheduleApi.calendar.mockRejectedValueOnce(new ApiError('unavailable', 503))
        vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
        vi.mocked(getPublicSnapshot).mockReturnValueOnce(pending.promise)
      } else {
        scheduleApi.calendar.mockReturnValueOnce(pending.promise)
      }
      let mounted: Awaited<ReturnType<typeof mountSchedule>> | undefined

      try {
        mounted = await mountSchedule(
          `/schedule?month=2027-02&date=2027-02-14&view=${view}&category=live`
        )
        const { wrapper, router } = mounted
        expect(wrapper.get('.day-events-header .page-section-title').text()).toBe(
          'Sunday, February 14'
        )
        expect(setPublicSnapshot).toHaveBeenCalledTimes(waitingFor === 'snapshot write' ? 1 : 0)
        expect(getPublicSnapshot).toHaveBeenCalledTimes(waitingFor === 'snapshot read' ? 1 : 0)

        await wrapper.get('.day-events .close-btn').trigger('click')
        await flushPromises()
        expect(wrapper.find('.day-events').exists()).toBe(false)
        expect(router.currentRoute.value.query['date']).toBeUndefined()

        if (waitingFor === 'calendar 404') pending.reject(new ApiError('not found', 404))
        else pending.resolve([])
        await flushPromises()
        await flushPromises()

        expect.soft(wrapper.find('.day-events').exists()).toBe(false)
        expect
          .soft(wrapper.find('.calendar-cell--selected, .planner-week-day.is-selected').exists())
          .toBe(false)
        expect.soft(scheduleApi.calendar).toHaveBeenCalledOnce()
        expect.soft(router.currentRoute.value.query).toEqual({
          month: '2027-02',
          view,
          category: 'live',
        })
      } finally {
        pending.resolve([])
        mounted?.wrapper.unmount()
        vi.useRealTimers()
      }
    }
  )

  it('keeps an initially unselected week closed after selecting and dismissing a day during loading', async () => {
    vi.setSystemTime(new Date(2026, 11, 17, 12))
    const pending = Promise.withResolvers<ScheduleCalendarItem[]>()
    scheduleApi.calendar.mockReturnValueOnce(pending.promise)
    let mounted: Awaited<ReturnType<typeof mountSchedule>> | undefined

    try {
      mounted = await mountSchedule('/schedule?month=2027-02&view=week&category=live')
      const { wrapper, router } = mounted
      expect(wrapper.find('.day-events').exists()).toBe(false)
      expect(router.currentRoute.value.query['date']).toBeUndefined()

      const firstDay = wrapper.get('.planner-week-day:nth-child(2)')
      expect(firstDay.get('.planner-week-day__date').text()).toBe('1')
      await firstDay.trigger('click')
      expect(wrapper.get('.day-events-header .page-section-title').text()).toBe(
        'Monday, February 1'
      )
      await wrapper.get('.day-events .close-btn').trigger('click')
      await flushPromises()
      expect(wrapper.find('.day-events').exists()).toBe(false)
      expect(router.currentRoute.value.query['date']).toBeUndefined()

      pending.resolve([])
      await flushPromises()
      await flushPromises()

      expect.soft(wrapper.find('.day-events').exists()).toBe(false)
      expect.soft(wrapper.find('.planner-week-day.is-selected').exists()).toBe(false)
      expect.soft(scheduleApi.calendar).toHaveBeenCalledOnce()
      expect.soft(router.currentRoute.value.query).toEqual({
        month: '2027-02',
        view: 'week',
        category: 'live',
      })
    } finally {
      pending.resolve([])
      mounted?.wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it.each(['resolve', 'reject'] as const)(
    'does not select today for a new month when an older snapshot write finishes with %s',
    async (outcome) => {
      vi.setSystemTime(new Date(2026, 11, 17, 12))
      const pendingWrite = Promise.withResolvers<void>()
      const current = Promise.withResolvers<ScheduleCalendarItem[]>()
      scheduleApi.calendar.mockResolvedValueOnce([]).mockReturnValueOnce(current.promise)
      vi.mocked(setPublicSnapshot).mockReturnValueOnce(pendingWrite.promise)
      const { wrapper, router } = await mountSchedule(
        '/schedule?view=week&month=2026-07&date=2026-07-02'
      )

      try {
        expect(setPublicSnapshot).toHaveBeenCalledOnce()
        await router.replace('/schedule?view=week&month=2026-08')
        await flushPromises()
        expect(router.currentRoute.value.query['date']).toBeUndefined()

        if (outcome === 'reject') {
          pendingWrite.reject(new DOMException('Snapshot cannot be cloned', 'DataCloneError'))
        } else pendingWrite.resolve()
        await flushPromises()
        expect(router.currentRoute.value.query['date']).toBeUndefined()
        expect(wrapper.find('[variant="error"]').exists()).toBe(false)
        expect(wrapper.find('.agenda-shell [variant="empty"]').exists()).toBe(false)

        current.resolve([])
        await flushPromises()
        expect(router.currentRoute.value.query['date']).toBe('2026-08-01')
      } finally {
        pendingWrite.resolve()
        current.resolve([])
        wrapper.unmount()
        vi.useRealTimers()
      }
    }
  )

  it('restores a month address and updates the selected date without losing filters', async () => {
    const { wrapper, router } = await mountSchedule(
      '/schedule?view=month&month=2026-11&date=2026-11-19&category=live'
    )
    expect(wrapper.findAll('.calendar-cell[tabindex="0"]')).toHaveLength(1)
    expect(wrapper.find('.calendar-cell--selected').attributes('tabindex')).toBe('0')
    const cells = wrapper.findAll('.calendar-cell')
    const selectedIndex = cells.findIndex((cell) =>
      cell.classes().includes('calendar-cell--selected')
    )
    await cells[selectedIndex + 1]!.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({
      date: '2026-11-20',
      month: '2026-11',
      view: 'month',
      category: 'live',
    })
    await router.replace('/schedule?view=month&month=2027-02&date=2027-02-03')
    await flushPromises()
    expect(wrapper.find('.calendar-cell--selected').text()).toContain('3')
    expect(wrapper.findAll('.calendar-cell[tabindex="0"]')).toHaveLength(1)
    wrapper.unmount()
  })

  it.each([404, 410])(
    'does not restore a removed detail on offline retry after %i',
    async (status) => {
      const detail = raceDetail('019ab001-0000-7000-8005-000000000001', 'Removed event', 19)
      const path = '/schedule/' + detail.id.toUpperCase()
      const tombstone = Promise.withResolvers<void>()
      scheduleApi.getById
        .mockResolvedValueOnce(detail)
        .mockRejectedValueOnce(new ApiError('removed', status))
        .mockRejectedValueOnce(new ApiError('offline', 503))
      vi.mocked(isServiceUnavailableError).mockImplementation(
        (error) => error instanceof ApiError && error.status === 503
      )
      vi.mocked(setPublicSnapshot).mockImplementation(async (scope, params = {}, value) => {
        if (
          scope === 'schedule/detail' &&
          'id' in params &&
          params.id === detail.id &&
          value === null
        ) {
          vi.mocked(getPublicSnapshot).mockResolvedValue(null)
          await tombstone.promise
        }
      })
      vi.mocked(getFallbackScheduleById).mockReturnValue(detail)
      const { wrapper, router } = await mountSchedule(path)
      try {
        expect(wrapper.get('.schedule-detail-article__title').text()).toBe(detail.title)
        expect(setPublicSnapshot).toHaveBeenCalledWith('schedule/detail', { id: detail.id }, detail)
        vi.mocked(getPublicSnapshot).mockResolvedValue(detail)
        await router.push({ name: 'schedule', query: router.currentRoute.value.query })
        await flushPromises()
        await router.push(path)
        await flushPromises()
        expect.soft(wrapper.get('.schedule-detail-state').attributes('variant')).toBe('not-found')

        await wrapper.get('.schedule-detail-state button').trigger('click')
        await flushPromises()
        expect(getPublicSnapshot).toHaveBeenCalledWith('schedule/detail', { id: detail.id })
        expect(wrapper.find('.schedule-detail-article').exists()).toBe(false)
        expect(wrapper.get('.schedule-detail-state').attributes('variant')).toBe('not-found')
        expect(getFallbackScheduleById).not.toHaveBeenCalled()
        expect(setPublicSnapshot).toHaveBeenCalledWith('schedule/detail', { id: detail.id }, null)
        expect(deletePublicSnapshot).not.toHaveBeenCalled()
      } finally {
        tombstone.resolve()
        wrapper.unmount()
      }
    }
  )

  it.each([404, 410])(
    'does not revive a missing event after %i on an outage, then recovers after a successful retry',
    async (status) => {
      const original = raceDetail('event-1', 'Retired event', 18)
      const replacement = raceDetail('event-1', 'Restored event', 20)
      let saved: ScheduleResponse | null | undefined = original
      vi.mocked(setPublicSnapshot).mockImplementation(async (scope, params = {}, value) => {
        if (scope === 'schedule/detail' && 'id' in params && params.id === original.id)
          saved = value as ScheduleResponse | null
      })
      vi.mocked(getPublicSnapshot).mockImplementation(async <T>(scope: string, params = {}) =>
        scope === 'schedule/detail' && 'id' in params && params.id === original.id
          ? (saved as T)
          : undefined
      )
      vi.mocked(getFallbackScheduleById).mockReturnValue(original)
      vi.mocked(isServiceUnavailableError).mockImplementation(
        (err) => err instanceof ApiError && err.status === 503
      )
      scheduleApi.getById
        .mockRejectedValueOnce(new ApiError('not found', status))
        .mockRejectedValueOnce(new ApiError('unavailable', 503))
        .mockResolvedValueOnce(replacement)
        .mockRejectedValueOnce(new ApiError('unavailable', 503))

      const missing = await mountSchedule()
      try {
        expect(missing.wrapper.get('.schedule-detail-state').attributes('variant')).toBe(
          'not-found'
        )
        expect(saved).toBeNull()
      } finally {
        missing.wrapper.unmount()
      }

      const reopened = await mountSchedule()
      try {
        expect(reopened.wrapper.find('.schedule-detail-article').exists()).toBe(false)
        expect(reopened.wrapper.find('.schedule-detail-action').exists()).toBe(false)
        expect(reopened.wrapper.get('.schedule-detail-state').attributes('variant')).toBe(
          'not-found'
        )
        expect(getFallbackScheduleById).not.toHaveBeenCalled()
        await reopened.wrapper.get('.schedule-detail-state button').trigger('click')
        await flushPromises()
        expect(reopened.wrapper.get('.schedule-detail-article__title').text()).toBe(
          replacement.title
        )
        expect(saved).toEqual(replacement)
      } finally {
        reopened.wrapper.unmount()
      }

      const recovered = await mountSchedule()
      try {
        expect(recovered.wrapper.get('.schedule-detail-article__title').text()).toBe(
          replacement.title
        )
        expect(scheduleApi.getById).toHaveBeenCalledTimes(4)
      } finally {
        recovered.wrapper.unmount()
      }
    }
  )

  it('can use the matching fallback if the cached event belongs to a different route', async () => {
    const fallback = raceDetail('event-1', 'Right event', 19)
    vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce(raceDetail('event-2', 'Wrong event', 20))
    vi.mocked(getFallbackScheduleById).mockReturnValueOnce(fallback)
    scheduleApi.getById.mockRejectedValueOnce(new ApiError('unavailable', 503))
    const { wrapper } = await mountSchedule()

    try {
      expect(wrapper.get('.schedule-detail-article__title').text()).toBe(fallback.title)
      expect(
        vi.mocked(setPublicSnapshot).mock.calls.filter(([scope]) => scope === 'schedule/detail')
      ).toEqual([])
    } finally {
      wrapper.unmount()
    }
  })

  it.each(['live', 'cached'] as const)(
    'rejects a %s detail for another event without changing the date or link',
    async (source) => {
      const other = raceDetail('event-2', 'Another event', 20)
      if (source === 'live') scheduleApi.getById.mockResolvedValueOnce(other)
      else {
        scheduleApi.getById.mockRejectedValueOnce(new ApiError('unavailable', 503))
        vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
        vi.mocked(getPublicSnapshot).mockResolvedValueOnce(other)
      }
      const { wrapper, router } = await mountSchedule(
        '/schedule/event-1?month=2026-07&date=2026-07-15'
      )

      try {
        expect(wrapper.find('.schedule-detail-article').exists()).toBe(false)
        expect(wrapper.find('.schedule-detail-action').exists()).toBe(false)
        expect(router.currentRoute.value.query['date']).toBe('2026-07-15')
        expect(
          vi.mocked(setPublicSnapshot).mock.calls.filter(([scope]) => scope === 'schedule/detail')
        ).toEqual([])
        expect(wrapper.get('.schedule-detail-state').attributes('variant')).toBe('error')
        await wrapper.get('.schedule-detail-state button').trigger('click')
        await flushPromises()
        expect(wrapper.get('.schedule-detail-article__title').text()).toBe('Morning live')
      } finally {
        wrapper.unmount()
      }
    }
  )

  it('keeps a stable detail shell and avoids toast noise for missing detail routes', async () => {
    scheduleApi.getById.mockRejectedValueOnce(new ApiError('not found', 404, 'NOT_FOUND'))
    vi.mocked(getPublicSnapshot).mockResolvedValueOnce(
      raceDetail('missing-event', 'Cached missing live', 20)
    )
    vi.mocked(getFallbackScheduleById).mockReturnValue(
      raceDetail('missing-event', 'Fallback missing live', 19)
    )

    const { wrapper } = await mountSchedule(
      '/schedule/missing-event?view=month&month=2026-06&date=2026-06-02&category=live'
    )

    try {
      expect(scheduleApi.calendar).toHaveBeenCalledOnce()
      expect(scheduleApi.calendar.mock.calls[0]?.[0]).toEqual({
        start: new Date(2026, 4, 1).toISOString(),
        end: new Date(2026, 7, 0).toISOString(),
      })
      expect(wrapper.find('.schedule-detail-shell').exists()).toBe(true)
      expect(wrapper.find('.schedule-detail-state').exists()).toBe(true)
      expect(wrapper.findComponent({ name: 'StateIndicator' }).exists()).toBe(true)
      expect(wrapper.find('.schedule-detail-article').exists()).toBe(false)
      expect(toastStore.error).not.toHaveBeenCalled()
      expect(getPublicSnapshot).not.toHaveBeenCalledWith('schedule/detail', {
        id: 'missing-event',
      })
      expect(getFallbackScheduleById).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('ignores foreign route params outside the schedule detail route', async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/post/:id',
          name: 'post-detail',
          component: SchedulePage,
        },
      ],
    })

    await router.push('/post/event-1')
    await router.isReady()

    shallowMount(SchedulePage, {
      global: {
        plugins: [router],
        mocks: {
          $t: (key: string) => key,
        },
      },
    })

    await flushPromises()

    expect(scheduleApi.getById).not.toHaveBeenCalled()
  })
})
