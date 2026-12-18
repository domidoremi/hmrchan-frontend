import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useScheduleStore } from '../schedule'

const mocks = vi.hoisted(() => ({ calendar: vi.fn() }))

vi.mock('@/api/scheduleService', () => ({ scheduleService: { calendar: mocks.calendar } }))
vi.mock('@/api', () => ({ ApiError: class extends Error {} }))
vi.mock('@/fallbacks/publicPageFallback', () => ({ isServiceUnavailableError: () => false }))

describe('schedule store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.calendar.mockReset()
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
})
