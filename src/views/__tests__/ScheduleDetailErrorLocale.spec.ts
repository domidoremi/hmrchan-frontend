import { enableAutoUnmount, flushPromises, shallowMount } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'
import { ApiError } from '@/api/client/error-mapping'
import type { ScheduleCalendarItem, ScheduleResponse } from '@/api/scheduleService'
import { getFallbackScheduleById, getFallbackScheduleCalendar } from '@/fallbacks/scheduleFallback'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import zhCN from '@/i18n/locales/zh-CN.json'
import zhTW from '@/i18n/locales/zh-TW.json'
import SchedulePage from '@/views/SchedulePage.vue'

const mocks = vi.hoisted(() => ({
  route: {
    name: 'schedule-detail',
    params: { id: 'locale-regression-schedule' } as { id?: string },
    query: { month: '2026-07', date: '2026-07-19', view: 'month' },
    path: '/schedule/locale-regression-schedule',
    fullPath: '/schedule/locale-regression-schedule?month=2026-07&date=2026-07-19&view=month',
  },
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), resolve: vi.fn() },
  service: {
    getById: vi.fn<(id: string, config?: RequestConfig) => Promise<ScheduleResponse>>(),
    calendar:
      vi.fn<
        (
          params: { start?: string; end?: string },
          config?: RequestConfig
        ) => Promise<ScheduleCalendarItem[]>
      >(),
  },
  cacheRead: vi.fn(),
  cacheWrite: vi.fn(),
  cacheDelete: vi.fn(),
  markVisited: vi.fn(),
  toastStore: { success: vi.fn(), error: vi.fn() },
}))

vi.mock('vue-router', () => ({
  useRoute: () => mocks.route,
  useRouter: () => mocks.router,
}))
vi.mock('@/api', async () => ({
  ApiError: (await import('@/api/client/error-mapping')).ApiError,
}))
vi.mock('@/api/client', async () => ({
  ApiError: (await import('@/api/client/error-mapping')).ApiError,
}))
vi.mock('@/api/scheduleService', () => ({ scheduleService: mocks.service }))
vi.mock('@/stores', () => ({ useToastStore: () => mocks.toastStore }))
vi.mock('@/stores/schedule', () => ({
  useScheduleStore: () => ({ markVisited: mocks.markVisited }),
}))
vi.mock('@/utils/cache', () => ({
  deletePublicSnapshot: mocks.cacheDelete,
  getPublicSnapshot: mocks.cacheRead,
  setPublicSnapshot: mocks.cacheWrite,
}))
vi.mock('@/utils/pageMeta', () => ({ applyPageMeta: vi.fn() }))
vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: { template: '<span aria-hidden="true" />' },
}))

const translations = { en, ja, 'zh-CN': zhCN, 'zh-TW': zhTW }
const languageChanges = ['en', 'zh-CN', 'zh-TW', 'ja', 'zh-TW', 'en', 'ja'] as const
const eventId = 'locale-regression-schedule'
const detailSnapshotScope = 'schedule/detail'
const calendarSnapshotScope = 'schedule/calendar'
const rawMessage = '  Synthetic schedule explanation — 保留原文  '
const keyLikeMessage = 'common.error'
const recoveredEvent: ScheduleResponse = {
  id: eventId,
  title: 'Recovered schedule title',
  description: 'Synthetic schedule description',
  category: 'live',
  start_date: new Date(2026, 6, 19, 12).toISOString(),
  is_all_day: false,
  is_published: true,
  created_at: '2026-06-01T00:00:00Z',
}
const recoveredCalendar: ScheduleCalendarItem[] = [
  {
    id: recoveredEvent.id,
    title: recoveredEvent.title,
    start: recoveredEvent.start_date,
    allDay: recoveredEvent.is_all_day,
    category: recoveredEvent.category,
  },
]
const failureCases = [
  { kind: 'ordinary Error', failure: new Error('Synthetic schedule read failure'), raw: null },
  { kind: 'raw ApiError with whitespace', failure: new ApiError(rawMessage, 400), raw: rawMessage },
  {
    kind: 'unmarked key-like ApiError',
    failure: new ApiError(keyLikeMessage, 400),
    raw: keyLikeMessage,
  },
  {
    kind: 'client-marked ApiError',
    failure: new ApiError(ja.error.networkError, 0, undefined, undefined, 'error.networkError'),
    raw: ja.error.networkError,
  },
] as const

enableAutoUnmount(afterEach)
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('VITE_ENABLE_SCHEDULE_API', 'true')
  vi.stubGlobal('innerWidth', 1280)
  mocks.service.calendar.mockResolvedValue([])
  mocks.service.getById.mockResolvedValue(recoveredEvent)
  mocks.cacheRead.mockResolvedValue(undefined)
  mocks.cacheWrite.mockResolvedValue(undefined)
  mocks.cacheDelete.mockResolvedValue(undefined)
  mocks.router.push.mockResolvedValue(undefined)
  mocks.router.replace.mockResolvedValue(undefined)
  mocks.router.resolve.mockImplementation(({ params }: { params: { id: string } }) => ({
    href: '/schedule/' + params.id,
  }))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

function mountPage(
  event: ScheduleResponse = recoveredEvent,
  routeName: 'schedule-detail' | 'schedule' = 'schedule-detail'
) {
  const date = new Date(event.start_date)
  const month = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0')
  const day = month + '-' + String(date.getDate()).padStart(2, '0')
  const path = routeName === 'schedule-detail' ? '/schedule/' + event.id : '/schedule'
  mocks.route = reactive({
    name: routeName,
    params: routeName === 'schedule-detail' ? { id: event.id } : {},
    query: { month, date: day, view: 'month' },
    path,
    fullPath: path + '?month=' + month + '&date=' + day + '&view=month',
  })
  const i18n = createI18n({
    legacy: false,
    locale: 'ja',
    fallbackLocale: 'en',
    messages: translations,
  })
  const wrapper = shallowMount(SchedulePage, {
    attachTo: document.body,
    global: {
      plugins: [i18n],
      renderStubDefaultSlot: true,
      stubs: { StateIndicator: false, Button: false },
    },
  })
  return { wrapper, i18n }
}

function expectRequestCounts(
  detailCount: number,
  id = eventId,
  cacheReads = 0,
  detailWrites = 0,
  calendarCount = 0
) {
  expect(mocks.service.getById).toHaveBeenCalledTimes(detailCount)
  for (const call of mocks.service.getById.mock.calls) {
    expect(call).toEqual([id, { signal: expect.any(AbortSignal), skipErrorToast: true }])
  }
  expect(mocks.service.calendar).toHaveBeenCalledTimes(calendarCount)
  if (calendarCount > 0) {
    expect(mocks.service.calendar).toHaveBeenCalledExactlyOnceWith(
      { start: expect.any(String), end: expect.any(String) },
      { signal: expect.any(AbortSignal) }
    )
    expect(mocks.cacheWrite).toHaveBeenCalledWith(
      calendarSnapshotScope,
      mocks.service.calendar.mock.calls[0]?.[0],
      []
    )
  }
  expect(mocks.cacheRead).toHaveBeenCalledTimes(cacheReads)
  if (cacheReads > 0) {
    expect(mocks.cacheRead).toHaveBeenCalledExactlyOnceWith(detailSnapshotScope, { id })
  }
  expect(mocks.cacheWrite).toHaveBeenCalledTimes(calendarCount + detailWrites)
  expect(mocks.markVisited).toHaveBeenCalledOnce()
}

function expectNoSideEffects() {
  expect(mocks.toastStore.success).not.toHaveBeenCalled()
  expect(mocks.toastStore.error).not.toHaveBeenCalled()
  expect(mocks.router.push).not.toHaveBeenCalled()
  expect(mocks.router.replace).not.toHaveBeenCalled()
  expect(mocks.router.back).not.toHaveBeenCalled()
}

function expectCalendarRequestCounts(calendarCount: number, cacheWrites = 0) {
  expect(mocks.service.calendar).toHaveBeenCalledTimes(calendarCount)
  const params = mocks.service.calendar.mock.calls[0]?.[0]
  for (const call of mocks.service.calendar.mock.calls) {
    expect(call).toEqual([params, { signal: expect.any(AbortSignal) }])
  }
  expect(mocks.service.getById).not.toHaveBeenCalled()
  expect(mocks.cacheRead).not.toHaveBeenCalled()
  expect(mocks.cacheWrite).toHaveBeenCalledTimes(cacheWrites)
  expect(mocks.markVisited).toHaveBeenCalledOnce()
  expectNoSideEffects()
}

describe('Schedule calendar persistent error language', () => {
  it('does not replace an empty ApiError message with a generic explanation', async () => {
    mocks.service.calendar.mockRejectedValueOnce(new ApiError('', 400))
    const { wrapper, i18n } = mountPage(recoveredEvent, 'schedule')
    await flushPromises()

    for (const locale of languageChanges) {
      i18n.global.locale.value = locale
      await nextTick()

      const indicator = wrapper.get('.state-indicator--error')
      expect(indicator.find('.state-indicator__description').exists()).toBe(false)
      expect(indicator.find('.state-indicator__actions button').exists()).toBe(true)
      expectCalendarRequestCounts(1)
    }
  })

  it.each(failureCases)(
    'retains $kind across language changes and recovers only on explicit retry',
    async ({ failure, raw }) => {
      mocks.service.calendar.mockRejectedValueOnce(failure)
      const { wrapper, i18n } = mountPage(recoveredEvent, 'schedule')
      await flushPromises()

      const indicator = wrapper.get('.state-indicator--error')
      const description = indicator.get('.state-indicator__description')
      const retry = indicator.get<HTMLButtonElement>('.state-indicator__actions button')
      expect(description.element.textContent).toBe(raw ?? ja.common.error)
      expectCalendarRequestCounts(1)
      const firstSignal = mocks.service.calendar.mock.calls[0]?.[1]?.signal
      expect(firstSignal?.aborted).toBe(false)
      retry.element.focus()
      expect(document.activeElement).toBe(retry.element)

      for (const locale of languageChanges) {
        i18n.global.locale.value = locale
        await nextTick()

        expect(wrapper.get('.state-indicator--error').element).toBe(indicator.element)
        expect(indicator.get('.state-indicator__description').element).toBe(description.element)
        expect(indicator.get('.state-indicator__actions button').element).toBe(retry.element)
        expect(indicator.get('.state-indicator__title').text()).toBe(
          translations[locale].common.error
        )
        expect(retry.text()).toBe(translations[locale].common.retry)
        expect(retry.element.disabled).toBe(false)
        expect(document.activeElement).toBe(retry.element)
        expect(wrapper.find('.calendar-cell--skeleton').exists()).toBe(false)
        expect(wrapper.find('.schedule-detail-article').exists()).toBe(false)
        expect(firstSignal?.aborted).toBe(false)
        expectCalendarRequestCounts(1)
        expect.soft(description.element.textContent).toBe(raw ?? translations[locale].common.error)
      }

      const pendingRetry = Promise.withResolvers<ScheduleCalendarItem[]>()
      mocks.service.calendar.mockReturnValueOnce(pendingRetry.promise)
      await retry.trigger('click')
      await flushPromises()

      expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
      expect(wrapper.findAll('.calendar-cell--skeleton')).toHaveLength(42)
      expect(wrapper.find('.event-title').exists()).toBe(false)
      expect(firstSignal?.aborted).toBe(true)
      expectCalendarRequestCounts(2)
      const retrySignal = mocks.service.calendar.mock.calls[1]?.[1]?.signal
      expect(retrySignal).not.toBe(firstSignal)
      expect(retrySignal?.aborted).toBe(false)

      pendingRetry.resolve(recoveredCalendar)
      await flushPromises()

      expect(wrapper.find('.calendar-cell--skeleton').exists()).toBe(false)
      expect(wrapper.find('.state-indicator--error').exists()).toBe(false)
      expect(wrapper.get('.event-title').text()).toBe(recoveredEvent.title)
      expectCalendarRequestCounts(2, 1)
      expect(mocks.cacheWrite).toHaveBeenCalledExactlyOnceWith(
        calendarSnapshotScope,
        mocks.service.calendar.mock.calls[1]?.[0],
        recoveredCalendar
      )
    }
  )
})

describe('Schedule route detail persistent error language', () => {
  it.each(failureCases)(
    'retains $kind across language changes and recovers only on explicit retry',
    async ({ failure, raw }) => {
      expect(getFallbackScheduleById(eventId)).toBeNull()
      mocks.service.getById.mockRejectedValueOnce(failure)
      const { wrapper, i18n } = mountPage()
      await flushPromises()

      const indicator = wrapper.get('.schedule-detail-state.state-indicator--error')
      const description = indicator.get('.state-indicator__description')
      const retry = indicator.get<HTMLButtonElement>('.state-indicator__actions button')
      expect(description.element.textContent).toBe(raw ?? ja.common.error)
      expectRequestCounts(1)
      expectNoSideEffects()
      const firstSignal = mocks.service.getById.mock.calls[0]?.[1]?.signal
      expect(firstSignal?.aborted).toBe(false)
      retry.element.focus()
      expect(document.activeElement).toBe(retry.element)

      for (const locale of languageChanges) {
        i18n.global.locale.value = locale
        await nextTick()

        expect(wrapper.get('.schedule-detail-state.state-indicator--error').element).toBe(
          indicator.element
        )
        expect(indicator.get('.state-indicator__description').element).toBe(description.element)
        expect(indicator.get('.state-indicator__actions button').element).toBe(retry.element)
        expect(indicator.get('.state-indicator__title').text()).toBe(
          translations[locale].common.error
        )
        expect(retry.text()).toBe(translations[locale].common.retry)
        expect(retry.element.disabled).toBe(false)
        expect(document.activeElement).toBe(retry.element)
        expect(wrapper.find('.detail-loading').exists()).toBe(false)
        expect(wrapper.find('.schedule-detail-article').exists()).toBe(false)
        expect(firstSignal?.aborted).toBe(false)
        expectRequestCounts(1)
        expectNoSideEffects()
        expect.soft(description.element.textContent).toBe(raw ?? translations[locale].common.error)
      }

      const pendingRetry = Promise.withResolvers<ScheduleResponse>()
      mocks.service.getById.mockReturnValueOnce(pendingRetry.promise)
      await retry.trigger('click')
      await flushPromises()

      expect(wrapper.find('.schedule-detail-state').exists()).toBe(false)
      expect(wrapper.find('.detail-loading').exists()).toBe(true)
      expect(wrapper.find('.schedule-detail-article').exists()).toBe(false)
      expectRequestCounts(2)
      const retrySignal = mocks.service.getById.mock.calls[1]?.[1]?.signal
      expect(retrySignal).not.toBe(firstSignal)
      expect(retrySignal?.aborted).toBe(false)
      expectNoSideEffects()

      pendingRetry.resolve(recoveredEvent)
      await flushPromises()

      expect(wrapper.find('.detail-loading').exists()).toBe(false)
      expect(wrapper.find('.schedule-detail-state').exists()).toBe(false)
      expect(wrapper.get('.schedule-detail-article__title').text()).toBe(recoveredEvent.title)
      expectRequestCounts(2, eventId, 0, 1, 1)
      expect(mocks.cacheWrite).toHaveBeenCalledWith(
        detailSnapshotScope,
        { id: eventId },
        recoveredEvent
      )
      expectNoSideEffects()
    }
  )

  it('keeps the existing not-found state, description and retry after a real 404', async () => {
    mocks.service.getById.mockRejectedValueOnce(new ApiError('Synthetic missing schedule', 404))
    mocks.cacheWrite.mockRejectedValueOnce(new Error('Cache unavailable'))
    const { wrapper, i18n } = mountPage()
    await flushPromises()

    const indicator = wrapper.get('.schedule-detail-state.state-indicator--not-found')
    const description = indicator.get('.state-indicator__description')
    const retry = indicator.get<HTMLButtonElement>('.state-indicator__actions button')
    retry.element.focus()
    for (const locale of languageChanges) {
      i18n.global.locale.value = locale
      await nextTick()

      expect(wrapper.get('.schedule-detail-state.state-indicator--not-found').element).toBe(
        indicator.element
      )
      expect(mocks.cacheWrite).toHaveBeenCalledExactlyOnceWith(
        detailSnapshotScope,
        { id: eventId },
        null
      )
      expect(indicator.findAll('.state-indicator__title')).toHaveLength(1)
      expect(indicator.get('.state-indicator__title').text()).toBe(
        translations[locale].common.notFound
      )
      expect(indicator.get('.state-indicator__description').element).toBe(description.element)
      expect(description.text()).toBe(translations[locale].schedule.detail.notFoundDescription)
      expect(indicator.get('.state-indicator__actions button').element).toBe(retry.element)
      expect(retry.text()).toBe(translations[locale].common.retry)
      expect(retry.element.disabled).toBe(false)
      expect(document.activeElement).toBe(retry.element)
      expect(wrapper.find('.schedule-detail-article').exists()).toBe(false)
      expect(wrapper.find('.detail-loading').exists()).toBe(false)
      expectRequestCounts(1, eventId, 0, 1)
      expectNoSideEffects()
    }
  })

  it('keeps a real unavailable-service fallback detail visible without an error', async () => {
    const [fallbackItem] = getFallbackScheduleCalendar()
    if (!fallbackItem) throw new Error('Expected an existing schedule fallback event')
    const fallbackEvent = getFallbackScheduleById(fallbackItem.id)
    if (!fallbackEvent) throw new Error('Expected the matching schedule fallback detail')
    mocks.service.getById.mockRejectedValueOnce(new ApiError('Synthetic unavailable schedule', 503))
    const { wrapper, i18n } = mountPage(fallbackEvent)
    await flushPromises()

    const title = wrapper.get('.schedule-detail-article__title')
    for (const locale of languageChanges) {
      i18n.global.locale.value = locale
      await nextTick()

      expect(wrapper.get('.schedule-detail-article__title').element).toBe(title.element)
      expect(title.text()).toBe(fallbackEvent.title)
      expect(wrapper.find('.schedule-detail-state').exists()).toBe(false)
      expect(wrapper.find('.detail-loading').exists()).toBe(false)
      expectRequestCounts(1, fallbackEvent.id, 1, 0, 1)
      expectNoSideEffects()
    }
  })
})
