import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useScheduleStore } from '../schedule'

const mocks = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number

    constructor(status: number) {
      super(`HTTP ${status}`)
      this.status = status
    }
  }

  return { calendar: vi.fn(), isUnavailable: vi.fn(), ApiError: MockApiError }
})

vi.mock('@/api/scheduleService', () => ({ scheduleService: { calendar: mocks.calendar } }))
vi.mock('@/api', () => ({ ApiError: mocks.ApiError }))
vi.mock('@/fallbacks/publicPageFallback', () => ({
  isServiceUnavailableError: mocks.isUnavailable,
}))

describe('schedule store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.calendar.mockReset()
    mocks.isUnavailable.mockReset().mockReturnValue(false)
    vi.stubEnv('VITE_ENABLE_SCHEDULE_API', 'true')
  })

  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('clears the new event indicator after a successful empty calendar response', async () => {
    const store = useScheduleStore()
    const visitedAt = '2026-12-19T00:00:00.000Z'
    const latestStart = '2027-01-10T00:00:00.000Z'
    store.lastVisitedAt = visitedAt
    mocks.calendar
      .mockResolvedValueOnce([{ start: latestStart }, { start: '2026-12-20T00:00:00.000Z' }])
      .mockResolvedValueOnce([])

    await store.checkForNew()
    expect(store.latestEventTime).toBe(latestStart)
    expect(store.hasNew).toBe(true)

    await store.checkForNew()
    expect(mocks.calendar).toHaveBeenCalledTimes(2)
    expect(store.latestEventTime).toBeNull()
    expect(store.hasNew).toBe(false)
    expect(store.lastVisitedAt).toBe(visitedAt)
  })

  it('preserves the last successful event time when the calendar request fails', async () => {
    const store = useScheduleStore()
    const latestStart = '2027-01-10T00:00:00.000Z'
    store.lastVisitedAt = '2026-12-19T00:00:00.000Z'
    mocks.calendar
      .mockResolvedValueOnce([{ start: latestStart }])
      .mockRejectedValueOnce(new Error('Network disconnected'))

    await store.checkForNew()
    await store.checkForNew()

    expect(mocks.calendar).toHaveBeenCalledTimes(2)
    expect(store.latestEventTime).toBe(latestStart)
    expect(store.hasNew).toBe(true)
    expect(store.lastVisitedAt).toBe('2026-12-19T00:00:00.000Z')
  })

  it.each([429, 503, 'Service unavailable'] as const)(
    'allows the next check to recover after a temporary %s error',
    async (failure) => {
      const store = useScheduleStore()
      const visitedAt = '2026-12-19T00:00:00.000Z'
      const previousStart = '2026-12-18T00:00:00.000Z'
      const recoveredStart = '2027-01-10T00:00:00.000Z'
      const error = typeof failure === 'number' ? new mocks.ApiError(failure) : new Error(failure)
      store.lastVisitedAt = visitedAt
      mocks.isUnavailable.mockReturnValue(true)
      mocks.calendar
        .mockResolvedValueOnce([{ start: previousStart }])
        .mockRejectedValueOnce(error)
        .mockResolvedValueOnce([{ start: recoveredStart }])

      await store.checkForNew()
      await store.checkForNew()
      expect(store.latestEventTime).toBe(previousStart)
      expect(store.hasNew).toBe(false)
      expect(store.lastVisitedAt).toBe(visitedAt)

      await store.checkForNew()
      expect(mocks.calendar).toHaveBeenCalledTimes(3)
      expect(store.latestEventTime).toBe(recoveredStart)
      expect(store.hasNew).toBe(true)
      expect(store.lastVisitedAt).toBe(visitedAt)
    }
  )

  it('does not request the calendar when its API is explicitly disabled', async () => {
    vi.stubEnv('VITE_ENABLE_SCHEDULE_API', 'false')
    const store = useScheduleStore()

    await store.checkForNew()
    await store.checkForNew()

    expect(mocks.calendar).not.toHaveBeenCalled()
    expect(store.latestEventTime).toBeNull()
    expect(store.hasNew).toBe(false)
  })

  it('keeps an unsupported calendar endpoint disabled after a 404 response', async () => {
    const store = useScheduleStore()
    mocks.calendar.mockRejectedValueOnce(new mocks.ApiError(404))

    await store.checkForNew()
    await store.checkForNew()

    expect(mocks.calendar).toHaveBeenCalledOnce()
    expect(store.latestEventTime).toBeNull()
    expect(store.hasNew).toBe(false)
  })
})
