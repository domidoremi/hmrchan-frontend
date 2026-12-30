import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { defineComponent, provide, shallowRef } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/api'
import { scheduleService, type ScheduleResponse } from '@/api/scheduleService'
import SchedulePage from '@/views/SchedulePage.vue'
import { journalKey, journalSavesKey, useJournalSaveScope } from '../context'
import { journalLegacyView } from '../legacyView'
import JournalPage from '../JournalPage.vue'
import { journalDialogsKey } from '../useJournalDialogs'
import { journalEventsKey } from '../useJournalEvents'
import { createJournalTestI18n } from './journalTestI18n'

vi.mock('@/api/scheduleService', () => ({
  scheduleService: { calendar: vi.fn(), getById: vi.fn(), list: vi.fn() },
}))
vi.mock('@/stores', () => ({
  useAuthStore: () => ({ isAuthenticated: false }),
  useFavoritesStore: () => ({ items: [] }),
  useToastStore: () => ({ error: vi.fn(), success: vi.fn() }),
}))
vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ settings: { appearancePreset: 'fluent-workspace' } }),
}))
vi.mock('@/stores/schedule', () => ({ useScheduleStore: () => ({ markVisited: vi.fn() }) }))
vi.mock('@/utils/cache', () => ({
  deletePublicSnapshot: vi.fn().mockResolvedValue(undefined),
  getPublicSnapshot: vi.fn().mockResolvedValue(undefined),
  setPublicSnapshot: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/utils/pageMeta', () => ({ applyPageMeta: vi.fn() }))

const eventId = '019ab001-0000-7000-8005-000000000001'
const start = '2026-06-30T15:00:00Z'
const end = '2026-07-01T15:00:00Z'
const tokyoEvent: ScheduleResponse = {
  id: eventId,
  title: 'Tokyo all-day boundary',
  category: 'live',
  is_all_day: true,
  is_published: true,
  start_date: start,
  end_date: end,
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
const preferences = { calendar: 'month', saved: '1', from: 'calendar' }
let wrapper: VueWrapper | undefined

beforeEach(() => {
  vi.mocked(scheduleService.calendar).mockReset().mockResolvedValue([])
  vi.mocked(scheduleService.getById).mockReset().mockResolvedValue(tokyoEvent)
  vi.mocked(scheduleService.list).mockReset().mockResolvedValue({
    items: [],
    has_more: false,
    next_cursor: null,
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.unstubAllEnvs()
})

async function openSchedule(day = '30') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: '/schedule',
        name: 'schedule',
        component: JournalPage,
        meta: { viewKey: 'schedule' },
      },
      {
        path: '/schedule/:id',
        name: 'schedule-detail',
        component: journalLegacyView(async () => SchedulePage),
        meta: { viewKey: 'schedule' },
      },
    ],
  })
  await router.push({
    name: 'schedule-detail',
    params: { id: eventId },
    query: { ...preferences, month: '2026-06', day, date: '2026-06-12', view: 'week' },
  })

  const view = mount(
    defineComponent({
      components: { RouterView },
      setup() {
        provide(
          journalSavesKey,
          useJournalSaveScope(() => undefined)
        )
      },
      template: `
      <RouterView v-slot="{ Component }">
        <KeepAlive :max="10" :exclude="['JournalPage']">
          <component :is="Component" key="view:schedule" />
        </KeepAlive>
      </RouterView>
    `,
    }),
    {
      global: {
        plugins: [router, createJournalTestI18n('en')],
        provide: {
          [journalKey as symbol]: shallowRef(null),
          [journalDialogsKey as symbol]: { remember: vi.fn() },
          [journalEventsKey as symbol]: {
            remember: vi.fn(),
            reminders: shallowRef(new Set<string>()),
          },
        },
      },
    }
  )
  wrapper = view
  await flushPromises()
  return { router, view }
}

async function returnToJournal(view: VueWrapper) {
  const legacyCalendarReads = vi.mocked(scheduleService.calendar).mock.calls.length
  await view.get('.schedule-detail-breadcrumb button').trigger('click')
  await vi.waitFor(() => {
    expect(view.find('[data-journal-page="schedule"] [data-day="1"]').exists()).toBe(true)
  })
  expect(scheduleService.calendar).toHaveBeenCalledTimes(legacyCalendarReads)
  return view.get('[data-journal-page="schedule"] [data-day][aria-pressed="true"]')
}

describe('legacy schedule detail return to Journal', () => {
  it('selects the loaded Tokyo all-day event’s source day in the Journal calendar', async () => {
    const { router, view } = await openSchedule()
    expect(view.get('.schedule-date-stamp').attributes('datetime')).toBe('2026-07-01')
    expect(router.currentRoute.value.query).toMatchObject({ month: '2026-07', date: '2026-07-01' })

    const selectedDay = await returnToJournal(view)

    expect(selectedDay.attributes('data-day')).toBe('1')
    expect(router.currentRoute.value.name).toBe('schedule')
    expect(router.currentRoute.value.query).toEqual({
      ...preferences,
      month: '2026-07',
      day: '1',
    })

    await view
      .get(
        '.schedule-page-tools .text-button:first-child, .archive-calendar-toolbar .text-button:last-child'
      )
      .trigger('click')
    await flushPromises()
    expect(
      view.find('[data-journal-page="schedule"] [data-day][aria-pressed="true"]').exists()
    ).toBe(false)
    expect(router.currentRoute.value.query).toEqual({ ...preferences, month: '2026-07' })

    await view.get('.journal-month-next').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toEqual({ ...preferences, month: '2026-08' })
    expect(scheduleService.calendar).toHaveBeenCalledOnce()
    expect(scheduleService.getById).toHaveBeenCalledOnce()

    await router.push({ name: 'schedule-detail', params: { id: eventId } })
    await flushPromises()
    expect(view.get('.schedule-date-stamp').attributes('datetime')).toBe('2026-07-01')
    expect(scheduleService.getById).toHaveBeenCalledTimes(2)
    expect(scheduleService.getById).toHaveBeenLastCalledWith(eventId, expect.any(Object))
    expect(scheduleService.calendar).toHaveBeenCalledTimes(2)
  })

  it('opens the Taipei month for a timed event that is still in July in Los Angeles', async () => {
    vi.stubEnv('TZ', 'America/Los_Angeles')
    const startDate = '2026-07-31T16:30:00Z'
    vi.mocked(scheduleService.getById).mockResolvedValueOnce({
      ...tokyoEvent,
      title: 'Taipei timed boundary',
      is_all_day: false,
      start_date: startDate,
      end_date: null,
      metadata: null,
    })
    const { router, view } = await openSchedule()
    expect(view.get('.schedule-date-stamp').attributes('datetime')).toBe(startDate)
    expect(router.currentRoute.value.query).toMatchObject({ month: '2026-07', date: '2026-07-31' })

    expect((await returnToJournal(view)).attributes('data-day')).toBe('1')
    expect(router.currentRoute.value.query).toEqual({
      ...preferences,
      month: '2026-08',
      day: '1',
    })
  })

  it.each([
    ['loading', '30', '30'],
    ['failed', '30', '30'],
    ['loading', '08', '8'],
    ['failed', '08', '8'],
  ] as const)(
    'when detail is %s, keeps explicit Journal day %s instead of an old detail date',
    async (state, day, expectedDay) => {
      const pending = Promise.withResolvers<ScheduleResponse>()
      if (state === 'loading') vi.mocked(scheduleService.getById).mockReturnValue(pending.promise)
      else vi.mocked(scheduleService.getById).mockRejectedValue(new ApiError('not found', 404))
      const { router, view } = await openSchedule(day)
      const status = state === 'loading' ? '.detail-loading' : '.schedule-detail-state'
      expect(view.find(status).exists()).toBe(true)

      const selectedDay = await returnToJournal(view)
      pending.resolve(tokyoEvent)
      await flushPromises()

      expect(selectedDay.attributes('data-day')).toBe(expectedDay)
      expect(router.currentRoute.value.name).toBe('schedule')
      expect(router.currentRoute.value.query).toEqual({
        ...preferences,
        month: '2026-06',
        day,
      })
    }
  )
})
