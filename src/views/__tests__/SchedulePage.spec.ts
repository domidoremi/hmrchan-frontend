import { enableAutoUnmount, flushPromises, shallowMount, type VueWrapper } from '@vue/test-utils'
import { ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import { ApiError } from '@/api'
import type { ScheduleCalendarItem, ScheduleResponse } from '@/api/scheduleService'
import { isServiceUnavailableError } from '@/fallbacks/publicPageFallback'
import { getFallbackScheduleById, getFallbackScheduleCalendar } from '@/fallbacks/scheduleFallback'
import { getPublicSnapshot, setPublicSnapshot } from '@/utils/cache'
import { applyPageMeta } from '@/utils/pageMeta'

import SchedulePage from '../SchedulePage.vue'

enableAutoUnmount(afterEach)

const scheduleApi = vi.hoisted(() => ({
  calendar: vi.fn(),
  getById: vi.fn(),
}))

const toastStore = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}))

const i18nLocale = ref('en')
let i18nMessages: Record<string, Record<string, string>> = {}

function translate(key: string) {
  return i18nMessages[i18nLocale.value]?.[key] ?? key
}

vi.mock('vue-i18n', async () => {
  const actual = await vi.importActual<typeof import('vue-i18n')>('vue-i18n')
  return {
    ...actual,
    useI18n: () => ({
      t: (key: string) => translate(key),
      locale: i18nLocale,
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
  getPublicSnapshot: vi.fn(() => Promise.resolve(undefined)),
  setPublicSnapshot: vi.fn(() => Promise.resolve()),
}))

vi.mock('@/utils/pageMeta', () => ({
  applyPageMeta: vi.fn(),
}))

vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: {
    name: 'StateIndicator',
    props: ['description', 'variant'],
    emits: ['action'],
    template: `<div data-testid="state-indicator" :variant="variant" :description="description"><button v-if="variant === 'error' || variant === 'not-found'" type="button" @click="$emit('action')">Retry</button></div>`,
  },
}))

async function mountSchedule(
  path = '/schedule/event-1',
  stubs: Record<string, unknown> = {},
  attachTo?: Element
) {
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
    ...(attachTo ? { attachTo } : {}),
    global: {
      plugins: [router],
      stubs: { ControlButton: false, StateIndicator: false, ...stubs },
      mocks: {
        $t: translate,
      },
    },
  })

  await flushPromises()
  return { wrapper, router }
}

function findCalendarError(wrapper: VueWrapper) {
  return wrapper
    .findAllComponents({ name: 'StateIndicator' })
    .find((state) => state.props('variant') === 'error')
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

    i18nLocale.value = 'en'
    i18nMessages = {}
    scheduleApi.calendar.mockReset()
    scheduleApi.getById.mockReset()
    toastStore.success.mockReset()
    toastStore.error.mockReset()
    vi.mocked(isServiceUnavailableError).mockReset()
    vi.mocked(getFallbackScheduleById).mockReset()
    vi.mocked(getFallbackScheduleCalendar).mockReset().mockReturnValue([])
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

  describe('detail scrolling motion preferences', () => {
    const scrollIntoView = vi.fn()
    let reducedMotion = false
    let restoreEnvironment: (() => void)[] = []

    function replaceProperty(target: object, key: string, value: unknown) {
      const original = Object.getOwnPropertyDescriptor(target, key)
      Object.defineProperty(target, key, { configurable: true, writable: true, value })
      restoreEnvironment.push(() => {
        if (original) Object.defineProperty(target, key, original)
        else Reflect.deleteProperty(target, key)
      })
    }

    beforeEach(() => {
      scrollIntoView.mockClear()
      reducedMotion = false
      for (const [element, attribute] of [
        [document.documentElement, 'data-motion'],
        [document.documentElement, 'data-smooth-scroll'],
        [document.body, 'data-motion'],
      ] as const) {
        const original = element.getAttribute(attribute)
        element.removeAttribute(attribute)
        restoreEnvironment.push(() => {
          if (original === null) element.removeAttribute(attribute)
          else element.setAttribute(attribute, original)
        })
      }
      replaceProperty(Element.prototype, 'scrollIntoView', scrollIntoView)
      replaceProperty(window, 'innerWidth', 390)
      replaceProperty(window, 'requestAnimationFrame', (callback: FrameRequestCallback) => {
        callback(0)
        return 0
      })
      replaceProperty(window, 'matchMedia', (query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)' && reducedMotion,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(() => true),
      }))
    })

    afterEach(() => {
      for (const restore of restoreEnvironment.reverse()) restore()
      restoreEnvironment = []
    })

    it('uses the current system motion preference when opening an event on mobile', async () => {
      const { wrapper } = await mountSchedule('/schedule')
      await wrapper.get('.agenda-events-list .event-card').trigger('click')
      await flushPromises()

      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'start', behavior: 'smooth' })
      expect(scrollIntoView.mock.contexts.at(-1)).toBe(
        wrapper.get('.schedule-detail-shell').element
      )

      await wrapper.get('.schedule-detail-shell__close').trigger('click')
      await flushPromises()
      reducedMotion = true
      await wrapper.get('.agenda-events-list .event-card').trigger('click')
      await flushPromises()

      expect(scrollIntoView).toHaveBeenCalledTimes(2)
      expect(scrollIntoView).toHaveBeenLastCalledWith({ block: 'start', behavior: 'instant' })
      expect(scrollIntoView.mock.contexts.at(-1)).toBe(
        wrapper.get('.schedule-detail-shell').element
      )
    })

    it.each(['none', 'reduced'])(
      'uses an updated page motion preference of %s when opening an event on mobile',
      async (motion) => {
        const { wrapper } = await mountSchedule('/schedule')
        document.documentElement.dataset['motion'] = motion
        await wrapper.get('.agenda-events-list .event-card').trigger('click')
        await flushPromises()

        expect(scrollIntoView).toHaveBeenCalledTimes(1)
        expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start', behavior: 'instant' })
        expect(scrollIntoView.mock.contexts[0]).toBe(wrapper.get('.schedule-detail-shell').element)
      }
    )
  })

  describe('planner dates', () => {
    const plannerStubs = {
      PageHeroShell: { template: '<header><slot name="actions" /></header>' },
      ControlGroup: { template: '<div><slot /></div>' },
      PageToolbar: { template: '<div><slot /></div>' },
    }
    const octoberEvent: ScheduleCalendarItem = {
      id: 'october-event',
      title: 'October live',
      start: new Date(2026, 9, 1, 12).toISOString(),
      allDay: false,
      category: 'live',
    }

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date(2026, 6, 15, 12))
      scheduleApi.calendar.mockResolvedValue([octoberEvent])
    })

    afterEach(() => {
      vi.unstubAllEnvs()
      vi.useRealTimers()
    })

    function expectPlannerDate(
      { wrapper, router }: Awaited<ReturnType<typeof mountSchedule>>,
      date: string
    ) {
      const view = router.currentRoute.value.query['view']
      expect(router.currentRoute.value.query).toMatchObject({ month: date.slice(0, 7), date })
      expect(wrapper.get<HTMLInputElement>('.schedule-hero__date-input').element.value).toBe(
        view === 'month' ? `${date.slice(0, 7)}-01` : date
      )
      expect(wrapper.get('.day-events-header h2').text()).toBe(
        new Date(`${date}T12:00:00`).toLocaleDateString('en', {
          month: 'long',
          day: 'numeric',
          weekday: 'long',
        })
      )
      if (view === 'month') {
        expect(wrapper.get('.calendar-cell--selected .day-number').text()).toBe(
          String(Number(date.slice(-2)))
        )
      } else if (view === 'week') {
        expect(wrapper.get('.planner-week-day.is-selected .planner-week-day__date').text()).toBe(
          String(Number(date.slice(-2)))
        )
      } else {
        expect(wrapper.get('.planner-day-focus__title').text()).toBe(
          wrapper.get('.day-events-header h2').text()
        )
      }
    }

    it.each(['two fingers', 'pinch', 'cancel', 'different finger', 'finger still down'])(
      'ignores an interrupted calendar swipe (%s) and accepts the next single swipe',
      async (interruption) => {
        const { wrapper, router } = await mountSchedule(
          '/schedule?view=month&month=2026-10',
          plannerStubs
        )
        const calendar = wrapper.get('.calendar-wrapper').element
        const start = { identifier: 0, clientX: 240, clientY: 100 }
        const end = { ...start, clientX: 120 }
        const second = { ...end, identifier: 1 }
        function touch(
          type: 'touchstart' | 'touchend' | 'touchcancel',
          touches: (typeof start)[],
          changed: typeof start
        ) {
          const event = new Event(type, { bubbles: true })
          Object.assign(event, { touches, changedTouches: [changed] })
          calendar.dispatchEvent(event)
        }

        touch('touchstart', [start], start)
        if (interruption === 'two fingers' || interruption === 'pinch') {
          touch('touchstart', [start, second], second)
          touch('touchend', [start], second)
          touch('touchend', [], interruption === 'pinch' ? end : start)
        } else {
          if (interruption === 'cancel') touch('touchcancel', [], start)
          touch(
            'touchend',
            interruption === 'finger still down' ? [second] : [],
            interruption === 'different finger' ? second : end
          )
        }
        await flushPromises()
        expect(router.currentRoute.value.query['month']).toBe('2026-10')
        expect(wrapper.get('.month-nav-title').text()).toBe('October 2026')

        touch('touchstart', [start], start)
        touch('touchend', [], end)
        await flushPromises()
        expect(router.currentRoute.value.query['month']).toBe('2026-11')
        expect(wrapper.get('.month-nav-title').text()).toBe('November 2026')
      }
    )

    it.each([
      ['1970-01-02', '1970-01-01', '1969-12-31'],
      ['2100-12-30', '2100-12-31', '2101-01-01'],
    ])(
      'accepts boundary date %s to %s and restores the input after rejecting %s',
      async (initialDate, boundaryDate, outsideDate) => {
        const mounted = await mountSchedule(
          `/schedule?view=day&month=${initialDate.slice(0, 7)}&date=${initialDate}&category=live`,
          plannerStubs
        )
        try {
          const input = mounted.wrapper.get<HTMLInputElement>('.schedule-hero__date-input')
          expect(input.attributes('min')).toBe('1970-01-01')
          expect(input.attributes('max')).toBe('2100-12-31')
          await input.setValue(boundaryDate)
          await flushPromises()
          expectPlannerDate(mounted, boundaryDate)

          input.element.value = outsideDate
          await input.trigger('input')
          expect(mounted.router.currentRoute.value.query['date']).toBe(boundaryDate)
          expect(input.element.value).toBe(outsideDate)
          await input.trigger('change')
          await flushPromises()
          expectPlannerDate(mounted, boundaryDate)
          expect(mounted.router.currentRoute.value.query['category']).toBe('live')
        } finally {
          mounted.wrapper.unmount()
        }
      }
    )

    it.each([
      ['1970-01-01', 'prevMonth', 'nextMonth'],
      ['2100-12-01', 'nextMonth', 'prevMonth'],
    ])('disables outward month navigation at %s', async (date, outward, inward) => {
      const mounted = await mountSchedule(
        `/schedule?view=month&month=${date.slice(0, 7)}&date=${date}`,
        plannerStubs
      )
      try {
        const outwardButton = mounted.wrapper.get<HTMLButtonElement>(
          `.month-nav-btn[aria-label="schedule.${outward}"]`
        )
        expect(outwardButton.element.disabled).toBe(true)
        expect(
          mounted.wrapper.get<HTMLButtonElement>(`.month-nav-btn[aria-label="schedule.${inward}"]`)
            .element.disabled
        ).toBe(false)
        await outwardButton.trigger('click')
        await flushPromises()
        expectPlannerDate(mounted, date)
      } finally {
        mounted.wrapper.unmount()
      }
    })

    it.each([
      ['week', '1970-01-05', '1970-01-01', 'prevMonth'],
      ['week', '2100-12-27', '2100-12-31', 'nextMonth'],
      ['day', '1970-01-02', '1970-01-01', 'prevMonth'],
      ['day', '2100-12-30', '2100-12-31', 'nextMonth'],
    ])(
      'lets the %s planner step from %s to boundary %s before disabling %s',
      async (view, initialDate, boundaryDate, outward) => {
        const mounted = await mountSchedule(
          `/schedule?view=${view}&month=${initialDate.slice(0, 7)}&date=${initialDate}`,
          plannerStubs
        )
        try {
          const outwardButton = mounted.wrapper.get<HTMLButtonElement>(
            `.month-nav-btn[aria-label="schedule.${outward}"]`
          )
          expect(outwardButton.element.disabled).toBe(false)
          await outwardButton.trigger('click')
          await flushPromises()
          expectPlannerDate(mounted, boundaryDate)
          expect(outwardButton.element.disabled).toBe(true)

          await outwardButton.trigger('click')
          await flushPromises()
          expectPlannerDate(mounted, boundaryDate)
        } finally {
          mounted.wrapper.unmount()
        }
      }
    )

    it.each([
      ['month', '1970-01-01', 'first'],
      ['month', '2100-12-01', 'last'],
      ['week', '1970-01-01', 'first'],
      ['week', '2100-12-31', 'last'],
    ])(
      'keeps the %s selection at %s when its %s date cell is outside the supported range',
      async (view, date, side) => {
        const mounted = await mountSchedule(
          `/schedule?view=${view}&month=${date.slice(0, 7)}&date=${date}`,
          plannerStubs
        )
        try {
          const cells = mounted.wrapper.findAll<HTMLButtonElement>(
            view === 'month' ? '.calendar-cell' : '.planner-week-day'
          )
          const outsideCell = side === 'first' ? cells[0]! : cells.at(-1)!
          expect(outsideCell.element.disabled).toBe(true)
          outsideCell.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
          await flushPromises()
          expectPlannerDate(mounted, date)
        } finally {
          mounted.wrapper.unmount()
        }
      }
    )

    it.each([
      ['1970-01', '3', 'ArrowUp', '1'],
      ['1970-01', '1', 'ArrowLeft', '1'],
      ['1970-01', '1', 'ArrowDown', '8'],
      ['2100-12', '29', 'ArrowDown', '31'],
      ['2100-12', '31', 'ArrowRight', '31'],
      ['2100-12', '31', 'ArrowUp', '24'],
    ])(
      'moves calendar keyboard focus in %s from day %s with %s to day %s',
      async (month, fromDay, key, toDay) => {
        const target = document.createElement('div')
        document.body.append(target)
        const { wrapper } = await mountSchedule(
          `/schedule?view=month&month=${month}`,
          plannerStubs,
          target
        )
        try {
          const cells = wrapper.findAll<HTMLButtonElement>(
            '.calendar-cell:not(.calendar-cell--other)'
          )
          const fromCell = cells.find((cell) => cell.get('.day-number').text() === fromDay)!
          const toCell = cells.find((cell) => cell.get('.day-number').text() === toDay)!
          fromCell.element.focus()
          expect(document.activeElement).toBe(fromCell.element)

          await fromCell.trigger('keydown', { key })

          expect(document.activeElement).toBe(toCell.element)
          expect(toCell.element.disabled).toBe(false)
        } finally {
          wrapper.unmount()
          target.remove()
        }
      }
    )

    it.each(
      (['altKey', 'ctrlKey', 'metaKey'] as const).flatMap((modifier) =>
        ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].map((key) => ({ modifier, key }))
      )
    )('does not intercept $modifier + $key in the calendar', async ({ modifier, key }) => {
      const target = document.createElement('div')
      document.body.append(target)
      const { wrapper } = await mountSchedule(
        '/schedule?view=month&month=2026-07',
        plannerStubs,
        target
      )
      try {
        const cell = wrapper.get<HTMLButtonElement>('.calendar-cell--today')
        cell.element.focus()
        expect(document.activeElement).toBe(cell.element)
        const event = new KeyboardEvent('keydown', {
          key,
          [modifier]: true,
          bubbles: true,
          cancelable: true,
        })

        cell.element.dispatchEvent(event)

        expect(event.defaultPrevented).toBe(false)
        expect(document.activeElement).toBe(cell.element)
      } finally {
        wrapper.unmount()
        target.remove()
      }
    })

    it.each(['1969-12-31', '2101-01-01'])(
      'shows a detail dated %s without writing its date into the browse address',
      async (date) => {
        const title = `Outside detail ${date}`
        scheduleApi.getById.mockResolvedValue({
          ...raceDetail('outside-detail', title, 20),
          start_date: new Date(`${date}T12:00:00`).toISOString(),
        })
        const mounted = await mountSchedule(
          '/schedule/outside-detail?view=month&month=2026-07&date=2026-07-20&category=live',
          plannerStubs
        )
        try {
          expect(mounted.wrapper.get('.schedule-detail-article__title').text()).toBe(title)
          expect(mounted.router.currentRoute.value.query).toEqual({
            view: 'month',
            month: '2026-07',
            date: '2026-07-20',
            category: 'live',
          })

          await mounted.wrapper.get('.schedule-detail-breadcrumb button').trigger('click')
          await flushPromises()
          expect(mounted.router.currentRoute.value.name).toBe('schedule')
          expect(mounted.router.currentRoute.value.query).toEqual({
            calendar: 'month',
            month: '2026-07',
            category: 'live',
          })
          expect(
            mounted.wrapper.get<HTMLInputElement>('.schedule-hero__date-input').element.value
          ).toMatch(/^2026-07-\d{2}$/)
          expect(mounted.wrapper.find('.schedule-detail-shell').exists()).toBe(false)
        } finally {
          mounted.wrapper.unmount()
        }
      }
    )

    it.each([
      ['week', ''],
      ['day', ''],
      ['week', '&date=2026-07-20'],
      ['day', '&date=2026-07-20'],
    ] as const)(
      'keeps the browsed month when switching to %s after month navigation with %s',
      async (view, dateQuery) => {
        const mounted = await mountSchedule(
          `/schedule?view=month&month=2026-07${dateQuery}`,
          plannerStubs
        )
        const { wrapper } = mounted
        try {
          for (let index = 0; index < 3; index++) {
            await wrapper.get('.month-nav-btn[aria-label="schedule.nextMonth"]').trigger('click')
            await flushPromises()
          }
          const viewButton = wrapper
            .findAll('.planner-view-switch button')
            .find((button) => button.text() === `schedule.view.${view}`)!
          await viewButton.trigger('click')
          await flushPromises()

          expectPlannerDate(mounted, '2026-10-01')
          expect(wrapper.get('.day-events .event-title').text()).toBe('October live')
          expect(scheduleApi.calendar).toHaveBeenCalledTimes(4)
          expect(scheduleApi.calendar.mock.calls.at(-1)?.[0]).toEqual({
            start: new Date(2026, 8, 1).toISOString(),
            end: new Date(2026, 10, 30).toISOString(),
          })
        } finally {
          wrapper.unmount()
        }
      }
    )

    it.each([
      ['week', '&date=2026-07-20', '2026-07-20'],
      ['day', '', '2026-07-15'],
    ] as const)(
      'uses an existing date or today within the browsed month when switching to %s',
      async (view, dateQuery, expectedDate) => {
        const mounted = await mountSchedule(
          `/schedule?view=month&month=2026-07${dateQuery}`,
          plannerStubs
        )
        try {
          const viewButton = mounted.wrapper
            .findAll('.planner-view-switch button')
            .find((button) => button.text() === `schedule.view.${view}`)!
          await viewButton.trigger('click')
          await flushPromises()
          expectPlannerDate(mounted, expectedDate)
          expect(scheduleApi.calendar).toHaveBeenCalledOnce()
        } finally {
          mounted.wrapper.unmount()
        }
      }
    )

    it.each([
      ['week', '2026-10', '', 'live'],
      ['day', '2026-07', '&date=2026-10-01', 'live'],
      ['week', '2026-10', '', 'disabled'],
      ['day', '2026-10', '', 'fallback'],
    ] as const)(
      'initializes a direct %s address for %s with %s and %s data',
      async (view, month, dateQuery, source) => {
        if (source === 'disabled') vi.stubEnv('VITE_ENABLE_SCHEDULE_API', 'false')
        if (source === 'fallback') {
          vi.mocked(isServiceUnavailableError).mockReturnValue(true)
          scheduleApi.calendar.mockRejectedValue(new ApiError('unavailable', 503))
        }
        vi.mocked(getFallbackScheduleCalendar).mockReturnValue([octoberEvent])
        const mounted = await mountSchedule(
          `/schedule?view=${view}&month=${month}${dateQuery}`,
          plannerStubs
        )
        try {
          expectPlannerDate(mounted, '2026-10-01')
          expect(mounted.wrapper.get('.day-events .event-title').text()).toBe('October live')
          expect(scheduleApi.calendar).toHaveBeenCalledTimes(source === 'disabled' ? 0 : 1)
        } finally {
          mounted.wrapper.unmount()
        }
      }
    )

    it('offers a retry for the new month after a previous calendar used fallback data', async () => {
      vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true).mockReturnValue(false)
      scheduleApi.calendar
        .mockRejectedValueOnce(new ApiError('Unavailable', 503))
        .mockRejectedValueOnce(new ApiError('October failed', 400))
      const { wrapper } = await mountSchedule('/schedule?view=month&month=2026-09', plannerStubs)
      expect(getFallbackScheduleCalendar).toHaveBeenCalledOnce()
      expect(findCalendarError(wrapper)).toBeUndefined()

      await wrapper.get('.month-nav-btn[aria-label="schedule.nextMonth"]').trigger('click')
      await flushPromises()
      const failure = findCalendarError(wrapper)
      expect(failure?.props('description')).toBe('October failed')
      failure?.vm.$emit('action')
      await flushPromises()

      expect(scheduleApi.calendar).toHaveBeenCalledTimes(3)
      expect(scheduleApi.calendar.mock.calls[2]?.[0]).toEqual({
        start: new Date(2026, 8, 1).toISOString(),
        end: new Date(2026, 10, 30).toISOString(),
      })
      expect(wrapper.text()).toContain(octoberEvent.title)
      expect(findCalendarError(wrapper)).toBeUndefined()
    })

    it('does not show another month’s agenda when a date jump fails', async () => {
      const pending = Promise.withResolvers<ScheduleCalendarItem[]>()
      scheduleApi.calendar
        .mockResolvedValueOnce([octoberEvent])
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValueOnce([])
      const { wrapper, router } = await mountSchedule(
        '/schedule?view=month&month=2026-10',
        plannerStubs
      )
      const agenda = () =>
        wrapper.findAll('.agenda-events-list .event-title').map((el) => el.text())

      try {
        expect(agenda()).toContain(octoberEvent.title)
        await wrapper.get('.schedule-hero__date-input').setValue('2027-03-01')
        await flushPromises()
        expect(router.currentRoute.value.query['month']).toBe('2027-03')
        expect(scheduleApi.calendar).toHaveBeenCalledTimes(2)
        expect(agenda()).not.toContain(octoberEvent.title)

        pending.reject(new ApiError('March calendar failed', 400))
        await flushPromises()
        expect(agenda()).not.toContain(octoberEvent.title)
        const failure = findCalendarError(wrapper)
        expect(failure?.props('description')).toBe('March calendar failed')
        failure?.vm.$emit('action')
        await flushPromises()

        expect(scheduleApi.calendar).toHaveBeenCalledTimes(3)
        expect(scheduleApi.calendar.mock.calls[2]?.[0]).toEqual(
          scheduleApi.calendar.mock.calls[1]?.[0]
        )
        expect(findCalendarError(wrapper)).toBeUndefined()
      } finally {
        pending.resolve([])
        wrapper.unmount()
      }
    })

    it('cancels a manual calendar retry before a late response can update the snapshot', async () => {
      const pending = Promise.withResolvers<ScheduleCalendarItem[]>()
      scheduleApi.calendar
        .mockRejectedValueOnce(new ApiError('Failed', 400))
        .mockReturnValueOnce(pending.promise)
      const { wrapper } = await mountSchedule('/schedule?view=month&month=2026-10', plannerStubs)
      findCalendarError(wrapper)?.vm.$emit('action')
      await flushPromises()
      expect(scheduleApi.calendar).toHaveBeenCalledTimes(2)
      const signal = scheduleApi.calendar.mock.calls[1]?.[1]?.signal
      wrapper.unmount()
      pending.resolve([octoberEvent])
      await flushPromises()

      expect(setPublicSnapshot).not.toHaveBeenCalled()
      expect(signal?.aborted).toBe(true)
    })

    it('keeps an explicitly selected adjacent-month week day when switching to day view', async () => {
      const mounted = await mountSchedule(
        '/schedule?view=week&month=2026-10&date=2026-10-01',
        plannerStubs
      )
      try {
        await mounted.wrapper.get('.planner-week-day').trigger('click')
        await flushPromises()
        const dayButton = mounted.wrapper
          .findAll('.planner-view-switch button')
          .find((button) => button.text() === 'schedule.view.day')!
        await dayButton.trigger('click')
        await flushPromises()

        expectPlannerDate(mounted, '2026-09-27')
        expect(scheduleApi.calendar).toHaveBeenCalledTimes(2)
        expect(scheduleApi.calendar.mock.calls.at(-1)?.[0]).toEqual({
          start: new Date(2026, 7, 1).toISOString(),
          end: new Date(2026, 9, 31).toISOString(),
        })
      } finally {
        mounted.wrapper.unmount()
      }
    })

    it('uses an explicit date when restoring a conflicting address in the same planner view', async () => {
      const mounted = await mountSchedule(
        '/schedule?view=day&month=2026-07&date=2026-07-20',
        plannerStubs
      )
      try {
        await mounted.router.replace('/schedule?view=day&month=2026-07&date=2026-10-01')
        await flushPromises()

        expectPlannerDate(mounted, '2026-10-01')
        expect(mounted.wrapper.get('.day-events .event-title').text()).toBe('October live')
        expect(scheduleApi.calendar).toHaveBeenCalledTimes(2)
        expect(scheduleApi.calendar.mock.calls.at(-1)?.[0]).toEqual({
          start: new Date(2026, 8, 1).toISOString(),
          end: new Date(2026, 10, 30).toISOString(),
        })
      } finally {
        mounted.wrapper.unmount()
      }
    })

    it('keeps a date-free planner in its browsed month when its calendar request fails', async () => {
      const mounted = await mountSchedule(
        '/schedule?view=day&month=2026-07&date=2026-07-20',
        plannerStubs
      )
      try {
        scheduleApi.calendar.mockRejectedValueOnce(new ApiError('not found', 404))
        await mounted.router.replace('/schedule?view=day&month=2026-10')
        await flushPromises()

        expect(mounted.router.currentRoute.value.query).toEqual({
          view: 'day',
          month: '2026-10',
        })
        expect(mounted.wrapper.find('.day-events').exists()).toBe(false)
        expect(
          mounted.wrapper.get<HTMLInputElement>('.schedule-hero__date-input').element.value
        ).toBe('2026-10-01')
        expect(mounted.wrapper.get('.month-nav-title').text()).toBe('Thursday, October 1')
        expect(scheduleApi.calendar).toHaveBeenCalledTimes(2)
      } finally {
        mounted.wrapper.unmount()
      }
    })

    it.each([
      ['week', 'Sep 27 - Oct 3'],
      ['day', 'Thursday, October 1'],
    ])(
      'keeps the browsed month without reopening a closed selection in the %s view',
      async (view, expectedPeriod) => {
        const mounted = await mountSchedule(
          `/schedule?view=${view}&month=2026-10&date=2026-10-20`,
          plannerStubs
        )
        try {
          await mounted.wrapper.get('.day-events-header .close-btn').trigger('click')
          await flushPromises()
          expect(mounted.wrapper.find('.day-events').exists()).toBe(false)
          expect(mounted.wrapper.get('.month-nav-title').text()).toBe(expectedPeriod)

          await mounted.wrapper
            .get<HTMLInputElement>('.schedule-hero__date-input')
            .setValue('2026-10-20')
          await flushPromises()
          expectPlannerDate(mounted, '2026-10-20')

          await mounted.router.push(`/schedule?view=${view}&month=2026-10`)
          await flushPromises()

          expect(mounted.router.currentRoute.value.query).toEqual({ view, month: '2026-10' })
          expect(mounted.wrapper.find('.day-events').exists()).toBe(false)
          expect(mounted.wrapper.find('.planner-week-day.is-selected').exists()).toBe(false)
          expect(
            mounted.wrapper.get<HTMLInputElement>('.schedule-hero__date-input').element.value
          ).toBe('2026-10-01')
          expect(mounted.wrapper.get('.month-nav-title').text()).toBe(expectedPeriod)
          expect(scheduleApi.calendar).toHaveBeenCalledOnce()
        } finally {
          mounted.wrapper.unmount()
        }
      }
    )

    it.each(['week', 'day'] as const)(
      'does not reopen a closed %s selection after an older month cache write completes',
      async (view) => {
        const pendingCache = Promise.withResolvers<void>()
        const septemberEvent: ScheduleCalendarItem = {
          ...octoberEvent,
          id: 'september-event',
          title: 'September live',
          start: new Date(2026, 8, 1, 12).toISOString(),
        }
        scheduleApi.calendar
          .mockResolvedValueOnce([septemberEvent])
          .mockResolvedValueOnce([octoberEvent])
        vi.mocked(setPublicSnapshot).mockReturnValueOnce(pendingCache.promise)
        const mounted = await mountSchedule(
          `/schedule?view=${view}&month=2026-09&date=2026-09-01`,
          plannerStubs
        )
        try {
          expect(setPublicSnapshot).toHaveBeenCalledWith(
            'schedule/calendar',
            expect.objectContaining({ start: expect.any(String), end: expect.any(String) }),
            [septemberEvent]
          )
          await mounted.router.push(`/schedule?view=${view}&month=2026-10&date=2026-10-01`)
          await flushPromises()
          expect(scheduleApi.calendar).toHaveBeenCalledTimes(2)
          expect(mounted.wrapper.get('.day-events .event-title').text()).toBe(octoberEvent.title)

          await mounted.wrapper.get('.day-events-header .close-btn').trigger('click')
          await flushPromises()
          expect(mounted.wrapper.find('.day-events').exists()).toBe(false)

          pendingCache.resolve()
          await flushPromises()

          expect(mounted.wrapper.find('.day-events').exists()).toBe(false)
          expect(mounted.router.currentRoute.value.query).toEqual({ view, month: '2026-10' })
          expect(mounted.wrapper.text()).toContain(octoberEvent.title)
          expect(mounted.wrapper.text()).not.toContain(septemberEvent.title)
        } finally {
          pendingCache.resolve()
          mounted.wrapper.unmount()
        }
      }
    )

    it.each(['live', 'cached', 'fallback'] as const)(
      'restores a cleared planner date in the browsed month after %s data loads',
      async (source) => {
        const pending = Promise.withResolvers<ScheduleCalendarItem[]>()
        scheduleApi.calendar.mockReturnValueOnce(pending.promise)
        vi.mocked(isServiceUnavailableError).mockReturnValue(true)
        vi.mocked(getFallbackScheduleCalendar).mockReturnValue([octoberEvent])
        if (source === 'cached') {
          vi.mocked(getPublicSnapshot).mockResolvedValueOnce([octoberEvent])
        }
        const mounted = await mountSchedule(
          '/schedule?view=week&month=2026-10&date=2026-10-20',
          plannerStubs
        )
        try {
          await mounted.wrapper.get('.day-events-header .close-btn').trigger('click')
          await flushPromises()
          if (source === 'live') pending.resolve([octoberEvent])
          else pending.reject(new ApiError('unavailable', 503))
          await flushPromises()

          expectPlannerDate(mounted, '2026-10-01')
          expect(mounted.wrapper.get('.day-events .event-title').text()).toBe('October live')
          expect(scheduleApi.calendar).toHaveBeenCalledOnce()
        } finally {
          mounted.wrapper.unmount()
        }
      }
    )
  })

  it.each(['month', 'week'])(
    'refreshes today and upcoming events across midnight in the %s view',
    async (view) => {
      vi.useFakeTimers({
        toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
      })
      vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 30))
      scheduleApi.calendar.mockResolvedValue([
        {
          id: 'year-end',
          title: 'Year end live',
          start: new Date(2026, 11, 31, 23, 59, 45).toISOString(),
          allDay: false,
          category: 'live',
        },
        {
          id: 'new-year',
          title: 'New year live',
          start: new Date(2027, 0, 1, 0, 10).toISOString(),
          allDay: false,
          category: 'live',
        },
      ])
      let wrapper: VueWrapper | undefined

      try {
        const mounted = await mountSchedule(
          `/schedule?view=${view}&month=2026-12&date=2026-12-31`,
          { PageToolbar: false }
        )
        wrapper = mounted.wrapper
        const todaySelector =
          view === 'month'
            ? '.calendar-cell--today .day-number'
            : '.planner-week-day.is-today .planner-week-day__date'
        const todayTitle = '.agenda-spotlight--primary .agenda-spotlight__value'
        expect(wrapper.get(todaySelector).text()).toBe('31')
        expect(wrapper.get(todayTitle).text()).toBe('Year end live')
        expect(wrapper.findAll('.agenda-events-list .event-card')).toHaveLength(2)
        expect(wrapper.find('.today-btn').exists()).toBe(false)

        await vi.advanceTimersByTimeAsync(60_000)
        await flushPromises()

        expect(wrapper.get(todaySelector).text()).toBe('1')
        expect(wrapper.get(todayTitle).text()).toBe('New year live')
        expect(
          wrapper.findAll('.agenda-events-list .event-title').map((title) => title.text())
        ).toEqual(['New year live'])
        expect(wrapper.find('.today-btn').exists()).toBe(true)
        expect(mounted.router.currentRoute.value.query['month']).toBe('2026-12')
        expect(mounted.router.currentRoute.value.query['date']).toBe('2026-12-31')
        expect(scheduleApi.calendar).toHaveBeenCalledTimes(1)
        wrapper.unmount()
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        wrapper?.unmount()
        vi.useRealTimers()
      }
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

  it.each([
    {
      boundary: 'month',
      start: new Date(2026, 5, 30, 22, 30),
      end: new Date(2026, 6, 1, 0, 30),
      labels: ['Tue, June 30 at 10:30 PM', 'Wed, July 1 at 12:30 AM'],
    },
    {
      boundary: 'year',
      start: new Date(2026, 11, 31, 23, 30),
      end: new Date(2027, 0, 1, 1, 30),
      labels: ['Thu, December 31 at 11:30 PM', 'Fri, January 1 at 01:30 AM'],
    },
    {
      boundary: 'same day',
      start: new Date(2026, 6, 1, 10, 30),
      end: new Date(2026, 6, 1, 12, 30),
      labels: ['Wed, July 1 at 10:30 AM', '12:30 PM'],
    },
  ])(
    'shows local timed-event dates across the $boundary boundary',
    async ({ start, end, labels }) => {
      scheduleApi.getById.mockResolvedValueOnce({
        ...raceDetail('event-1', 'Local time live', 1),
        start_date: start.toISOString(),
        end_date: end.toISOString(),
      })

      const { wrapper } = await mountSchedule()
      const when = wrapper.get('.schedule-detail-fact .detail-row-content')
      expect(when.findAll('span:not(.detail-separator)').map((label) => label.text())).toEqual(
        labels
      )
    }
  )

  it('returns to /schedule without reloading the same calendar month', async () => {
    // A relative date can be in different months in the browser and the Taipei calendar.
    scheduleApi.getById.mockResolvedValueOnce({
      ...raceDetail('event-1', 'July live', 20),
      start_date: '2026-07-20T04:00:00Z',
    })
    const { wrapper, router } = await mountSchedule()

    expect(scheduleApi.calendar).toHaveBeenCalledOnce()
    await wrapper.find('.schedule-detail-shell__close').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('schedule')
    expect(router.currentRoute.value.query).toMatchObject({ month: '2026-07', day: '20' })
    expect(scheduleApi.calendar).toHaveBeenCalledOnce()
    wrapper.unmount()
  })

  it('returns to the Taipei calendar day when a timed event crosses New Year in Tokyo', async () => {
    scheduleApi.getById.mockResolvedValueOnce({
      ...raceDetail('event-1', 'New Year live', 1),
      start_date: '2027-01-01T00:30:00+09:00',
    })
    const { wrapper, router } = await mountSchedule('/schedule/event-1?category=live')

    await wrapper.get('.schedule-detail-shell__close').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('schedule')
    expect(router.currentRoute.value.query).toMatchObject({
      month: '2026-12',
      day: '31',
      category: 'live',
    })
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

  it.each(['cache read', 'cache write', '404 write'] as const)(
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
      const { wrapper, router } = await mountSchedule()

      try {
        const cacheOperation = operation === 'cache read' ? getPublicSnapshot : setPublicSnapshot
        const expectedData =
          operation === 'cache read' ? [] : [operation === '404 write' ? null : older]
        expect(cacheOperation).toHaveBeenCalledWith(
          'schedule/detail',
          { id: older.id },
          ...expectedData
        )
        await router.push('/schedule/event-2')
        await flushPromises()
        expect(wrapper.get('.schedule-detail-article__title').text()).toBe(newer.title)

        pendingCache.resolve(older)
        await flushPromises()
        expect(wrapper.get('.schedule-detail-article__title').text()).toBe(newer.title)
        expect(router.currentRoute.value.query['date']).toBe('2026-07-20')
      } finally {
        pendingCache.resolve(older)
        wrapper.unmount()
      }
    }
  )

  it('does not apply an older calendar snapshot after a newer month loads', async () => {
    const pendingSnapshot = Promise.withResolvers<ScheduleCalendarItem[]>()
    const staleEvent: ScheduleCalendarItem = {
      id: 'stale-event',
      title: 'Stale month event',
      start: new Date(2099, 0, 15, 12).toISOString(),
      end: new Date(2099, 0, 15, 13).toISOString(),
      allDay: false,
      category: 'live',
    }
    const freshEvent: ScheduleCalendarItem = {
      id: 'fresh-event',
      title: 'Fresh month event',
      start: new Date(2099, 1, 15, 12).toISOString(),
      end: new Date(2099, 1, 15, 13).toISOString(),
      allDay: false,
      category: 'live',
    }
    scheduleApi.calendar
      .mockRejectedValueOnce(new ApiError('unavailable', 503))
      .mockResolvedValueOnce([freshEvent])
    vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true).mockReturnValue(false)
    vi.mocked(getPublicSnapshot).mockReturnValueOnce(pendingSnapshot.promise)

    const { wrapper } = await mountSchedule('/schedule?view=month&month=2099-01', {
      PageToolbar: { template: '<div><slot /></div>' },
    })
    try {
      await wrapper.get('.month-nav-btn[aria-label="schedule.nextMonth"]').trigger('click')
      await flushPromises()

      expect(wrapper.findAll('.event-title').map((title) => title.text())).toContain(
        'Fresh month event'
      )

      pendingSnapshot.resolve([staleEvent])
      await flushPromises()

      expect(wrapper.findAll('.event-title').map((title) => title.text())).toContain(
        'Fresh month event'
      )
      expect(wrapper.findAll('.event-title').map((title) => title.text())).not.toContain(
        'Stale month event'
      )
    } finally {
      wrapper.unmount()
    }
  })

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

  it.each(['cached', 'missing'] as const)(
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

        pending.resolve(snapshot === 'cached' ? [older] : undefined)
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

  it('does not select today for a new month when an older snapshot write finishes', async () => {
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

      pendingWrite.resolve()
      await flushPromises()
      expect(router.currentRoute.value.query['date']).toBeUndefined()

      current.resolve([])
      await flushPromises()
      expect(router.currentRoute.value.query['date']).toBeDefined()
    } finally {
      pendingWrite.resolve()
      current.resolve([])
      wrapper.unmount()
    }
  })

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

  it.each([
    {
      operation: 'live write',
      titles: ['Current event'],
      stateVariants: [],
      snapshotReads: 0,
      fallbackReads: 0,
    },
    {
      operation: 'cache read',
      titles: ['Current event'],
      stateVariants: [],
      snapshotReads: 1,
      fallbackReads: 1,
    },
    {
      operation: 'removal write',
      titles: [],
      stateVariants: ['not-found'],
      snapshotReads: 0,
      fallbackReads: 0,
    },
  ] as const)(
    'keeps the authoritative detail state when optional $operation fails',
    async ({ operation, titles, stateVariants, snapshotReads, fallbackReads }) => {
      const current = raceDetail('event-1', 'Current event', 20)
      if (operation === 'cache read') {
        scheduleApi.getById.mockRejectedValueOnce(new ApiError('unavailable', 503))
        vi.mocked(isServiceUnavailableError).mockReturnValueOnce(true)
        vi.mocked(getPublicSnapshot).mockRejectedValueOnce(new Error('Snapshot read failed'))
        vi.mocked(getFallbackScheduleById).mockReturnValueOnce(current)
      } else {
        vi.mocked(setPublicSnapshot).mockRejectedValueOnce(new Error('Snapshot write failed'))
        if (operation === 'removal write')
          scheduleApi.getById.mockRejectedValueOnce(new ApiError('gone', 410))
        else scheduleApi.getById.mockResolvedValueOnce(current)
      }

      const { wrapper } = await mountSchedule()
      expect(wrapper.find('.schedule-detail-article').exists()).toBe(titles.length > 0)
      expect(
        wrapper.findAll('.schedule-detail-article__title').map((title) => title.text())
      ).toEqual(titles)
      expect(
        wrapper.findAllComponents({ name: 'StateIndicator' }).map((state) => state.props('variant'))
      ).toEqual(stateVariants)
      expect(getPublicSnapshot).toHaveBeenCalledTimes(snapshotReads)
      expect(getFallbackScheduleById).toHaveBeenCalledTimes(fallbackReads)
    }
  )

  it('does not revive a missing event on an outage, then recovers after a successful retry', async () => {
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
      .mockRejectedValueOnce(new ApiError('not found', 404))
      .mockRejectedValueOnce(new ApiError('unavailable', 503))
      .mockResolvedValueOnce(replacement)
      .mockRejectedValueOnce(new ApiError('unavailable', 503))

    const missing = await mountSchedule()
    try {
      expect(missing.wrapper.get('.schedule-detail-state').attributes('variant')).toBe('not-found')
      expect(saved).toBeNull()
    } finally {
      missing.wrapper.unmount()
    }

    const reopened = await mountSchedule()
    try {
      expect(reopened.wrapper.find('.schedule-detail-article').exists()).toBe(false)
      expect(reopened.wrapper.find('.schedule-detail-action').exists()).toBe(false)
      expect(reopened.wrapper.get('.schedule-detail-state').attributes('variant')).toBe('not-found')
      expect(getFallbackScheduleById).not.toHaveBeenCalled()
      await reopened.wrapper.get('.schedule-detail-state button').trigger('click')
      await flushPromises()
      expect(reopened.wrapper.get('.schedule-detail-article__title').text()).toBe(replacement.title)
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
      expect(scheduleApi.calendar).toHaveBeenCalledOnce()
    } finally {
      wrapper.unmount()
    }
  })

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
      expect(scheduleApi.calendar).not.toHaveBeenCalled()
      expect(wrapper.find('.schedule-detail-shell').exists()).toBe(true)
      expect(wrapper.find('.schedule-detail-state').exists()).toBe(true)
      expect(wrapper.findComponent({ name: 'StateIndicator' }).exists()).toBe(true)
      expect(wrapper.find('.schedule-detail-article').exists()).toBe(false)
      expect(toastStore.error).not.toHaveBeenCalled()
      expect(getPublicSnapshot).not.toHaveBeenCalledWith('schedule/detail', {
        id: 'missing-event',
      })
      expect(getFallbackScheduleById).not.toHaveBeenCalled()

      await wrapper.get('.schedule-detail-breadcrumb button').trigger('click')
      await flushPromises()
      expect(scheduleApi.calendar).toHaveBeenCalledOnce()
      expect(scheduleApi.calendar.mock.calls[0]?.[0]).toEqual({
        start: new Date(2026, 4, 1).toISOString(),
        end: new Date(2026, 7, 0).toISOString(),
      })
    } finally {
      wrapper.unmount()
    }
  })

  it.each([
    {
      name: 'generic errors',
      error: new Error('Calendar request failed'),
      initialMessage: 'Unable to load calendar',
      localizedMessage: 'カレンダーを読み込めませんでした',
    },
    {
      name: 'API errors',
      error: new ApiError('Calendar backend message', 500),
      initialMessage: 'Calendar backend message',
      localizedMessage: 'Calendar backend message',
    },
  ])(
    'handles calendar error locale changes for $name without refetching',
    async ({ error, initialMessage, localizedMessage }) => {
      i18nMessages = {
        en: { 'common.error': 'Unable to load calendar' },
        ja: { 'common.error': 'カレンダーを読み込めませんでした' },
      }
      scheduleApi.calendar.mockRejectedValueOnce(error)

      const { wrapper } = await mountSchedule('/schedule')
      const calendarState = findCalendarError(wrapper)

      expect(calendarState?.props('variant')).toBe('error')
      expect(calendarState?.props('description')).toBe(initialMessage)
      expect(scheduleApi.calendar).toHaveBeenCalledTimes(1)
      expect(scheduleApi.getById).not.toHaveBeenCalled()

      i18nLocale.value = 'ja'
      await flushPromises()

      const localizedCalendarState = findCalendarError(wrapper)
      expect(localizedCalendarState?.props('variant')).toBe('error')
      expect(scheduleApi.calendar).toHaveBeenCalledTimes(1)
      expect(scheduleApi.getById).not.toHaveBeenCalled()
      expect(localizedCalendarState?.props('description')).toBe(localizedMessage)
    }
  )

  it.each([
    {
      name: 'generic errors',
      error: new Error('Network unavailable'),
      initialMessage: 'Unable to load schedule',
      localizedMessage: '日程を読み込めませんでした',
    },
    {
      name: 'API errors',
      error: new ApiError('Schedule backend message', 500),
      initialMessage: 'Schedule backend message',
      localizedMessage: 'Schedule backend message',
    },
  ])(
    'handles detail error locale changes for $name without refetching',
    async ({ error, initialMessage, localizedMessage }) => {
      i18nMessages = {
        en: { 'common.error': 'Unable to load schedule' },
        ja: { 'common.error': '日程を読み込めませんでした' },
      }
      scheduleApi.getById.mockRejectedValueOnce(error)

      const { wrapper } = await mountSchedule()
      const detailState = wrapper.getComponent({ name: 'StateIndicator' })

      expect(detailState.props('variant')).toBe('error')
      expect(detailState.props('description')).toBe(initialMessage)
      expect(scheduleApi.getById).toHaveBeenCalledTimes(1)
      expect(scheduleApi.calendar).not.toHaveBeenCalled()

      i18nLocale.value = 'ja'
      await flushPromises()

      expect(detailState.props('variant')).toBe('error')
      expect(detailState.props('description')).toBe(localizedMessage)
      expect(scheduleApi.getById).toHaveBeenCalledTimes(1)
      expect(scheduleApi.calendar).not.toHaveBeenCalled()
    }
  )

  it('does not load an additional calendar after leaving a cached detail for another page', async () => {
    const { wrapper, router } = await mountSchedule()
    router.addRoute({
      path: '/post/:id',
      name: 'post-detail',
      component: { template: '<div>Post detail</div>' },
    })

    try {
      expect(scheduleApi.calendar).toHaveBeenCalledOnce()
      await router.push('/post/post-one')
      await flushPromises()

      expect(scheduleApi.calendar).toHaveBeenCalledOnce()
      expect(scheduleApi.getById).toHaveBeenCalledTimes(1)

      await router.push('/schedule/event-1')
      await flushPromises()
      expect(scheduleApi.getById).toHaveBeenCalledTimes(2)
      expect(wrapper.get('.schedule-detail-article__title').text()).toBe('Morning live')
      expect(scheduleApi.calendar).toHaveBeenCalledTimes(2)
    } finally {
      wrapper.unmount()
    }
  })

  describe('calendar download', () => {
    const create = vi.fn<(file: Blob) => string>()
    const revoke = vi.fn()

    beforeEach(() => {
      create.mockReset().mockReturnValueOnce('blob:first').mockReturnValueOnce('blob:second')
      revoke.mockReset()
      vi.stubGlobal(
        'URL',
        class extends URL {
          static override createObjectURL = create
          static override revokeObjectURL = revoke
        }
      )
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('downloads only the open detail and releases each file on navigation and unmount', async () => {
      const { wrapper, router } = await mountSchedule('/schedule/event-1?category=live#notes')
      try {
        const link = wrapper.get('a.schedule-detail-action[download]')
        expect(link.text()).toBe('schedule.detail.downloadCalendar')
        expect(link.attributes('download')).toMatch(/^momichan-\d{8}\.ics$/)
        expect(link.attributes('href')).toBe('blob:first')
        const file = create.mock.calls[0]![0]
        expect(file.type).toBe('text/calendar;charset=utf-8')
        const contents = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result))
          reader.onerror = () => reject(reader.error)
          reader.readAsText(file)
        })
        expect(contents).toContain('SUMMARY:Morning live\r\n')
        expect(contents).toContain('URL:' + window.location.origin + '/schedule/event-1\r\n')

        const next = Promise.withResolvers<ScheduleResponse>()
        scheduleApi.getById.mockReturnValueOnce(next.promise)
        await router.push('/schedule/event-2')
        await flushPromises()
        expect(wrapper.find('a[download]').exists()).toBe(false)
        expect(revoke).toHaveBeenCalledWith('blob:first')
        next.resolve(raceDetail('event-2', 'Second event', 19))
        await flushPromises()
        expect(wrapper.get('a[download]').attributes('href')).toBe('blob:second')
      } finally {
        wrapper.unmount()
      }
      expect(revoke.mock.calls).toEqual([['blob:first'], ['blob:second']])
    })

    it.each(['cached', 'fallback'] as const)(
      'never exports a %s event after a live one',
      async (source) => {
        const { wrapper, router } = await mountSchedule()
        try {
          expect(wrapper.find('a[download]').exists()).toBe(true)
          const recovered = raceDetail('event-2', 'Offline copy', 22)
          scheduleApi.getById.mockRejectedValueOnce(new ApiError('unavailable', 503))
          vi.mocked(isServiceUnavailableError).mockReturnValue(true)
          if (source === 'cached') vi.mocked(getPublicSnapshot).mockResolvedValueOnce(recovered)
          else vi.mocked(getFallbackScheduleById).mockReturnValueOnce(recovered)
          await router.push('/schedule/event-2')
          await flushPromises()
          expect(wrapper.get('.schedule-detail-article__title').text()).toBe(recovered.title)
          expect(wrapper.find('a[download]').exists()).toBe(false)
          expect(create).toHaveBeenCalledOnce()
        } finally {
          wrapper.unmount()
        }
      }
    )
  })

  describe('detail action feedback', () => {
    const writeText = vi.fn<(text: string) => Promise<void>>()
    const share = vi.fn<(data?: ShareData) => Promise<void>>()
    let clipboardDescriptor: PropertyDescriptor | undefined
    let shareDescriptor: PropertyDescriptor | undefined

    beforeEach(() => {
      clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
      shareDescriptor = Object.getOwnPropertyDescriptor(navigator, 'share')
      writeText.mockReset()
      share.mockReset()
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      })
      Object.defineProperty(navigator, 'share', { configurable: true, value: share })
    })

    afterEach(() => {
      if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor)
      else Reflect.deleteProperty(navigator, 'clipboard')
      if (shareDescriptor) Object.defineProperty(navigator, 'share', shareDescriptor)
      else Reflect.deleteProperty(navigator, 'share')
    })

    describe.each([
      { name: 'copy success', action: 'copy', fails: false, message: 'copySuccess' },
      { name: 'copy failure', action: 'copy', fails: true, message: 'copyFailed' },
      { name: 'share failure', action: 'share', fails: true, message: 'shareFailed' },
    ] as const)('$name', ({ action, fails, message }) => {
      async function startPendingAction() {
        const pending = Promise.withResolvers<void>()
        const operation = action === 'copy' ? writeText : share
        operation.mockReturnValueOnce(pending.promise)
        const mounted = await mountSchedule()
        const buttons = mounted.wrapper.findAll('button.schedule-detail-action')
        await buttons[action === 'copy' ? 0 : 1]!.trigger('click')
        expect(operation).toHaveBeenCalledOnce()
        return { ...mounted, pending }
      }

      function settle(pending: ReturnType<typeof Promise.withResolvers<void>>) {
        if (fails) pending.reject(new Error('Action failed'))
        else pending.resolve()
      }

      it('keeps feedback for the current detail', async () => {
        const { pending } = await startPendingAction()
        settle(pending)
        await flushPromises()

        expect(fails ? toastStore.error : toastStore.success).toHaveBeenCalledExactlyOnceWith(
          `schedule.detail.${message}`
        )
        expect(fails ? toastStore.success : toastStore.error).not.toHaveBeenCalled()
      })

      it.each(['another event', 'the reopened event', 'the calendar', 'unmount'])(
        'ignores a completion after leaving for %s',
        async (destination) => {
          const { wrapper, router, pending } = await startPendingAction()
          if (destination === 'unmount') wrapper.unmount()
          else if (destination === 'the calendar') {
            await router.push('/schedule')
            await flushPromises()
          } else {
            scheduleApi.getById.mockResolvedValueOnce(raceDetail('event-2', 'Next event', 20))
            await router.push('/schedule/event-2')
            await flushPromises()
            if (destination === 'the reopened event') {
              await router.push('/schedule/event-1')
              await flushPromises()
            }
          }
          settle(pending)
          await flushPromises()

          expect(toastStore.success).not.toHaveBeenCalled()
          expect(toastStore.error).not.toHaveBeenCalled()
        }
      )
    })

    it('keeps native share cancellation silent', async () => {
      const pending = Promise.withResolvers<void>()
      share.mockReturnValueOnce(pending.promise)
      const { wrapper } = await mountSchedule()
      await wrapper.findAll('button.schedule-detail-action')[1]!.trigger('click')
      pending.reject(new DOMException('Cancelled', 'AbortError'))
      await flushPromises()

      expect(share).toHaveBeenCalledOnce()
      expect(toastStore.success).not.toHaveBeenCalled()
      expect(toastStore.error).not.toHaveBeenCalled()
    })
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
