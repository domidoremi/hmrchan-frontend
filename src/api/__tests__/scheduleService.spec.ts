import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { apiClient } from '../client'
import { scheduleService } from '../scheduleService'

vi.mock('../client', () => ({ apiClient: { get: vi.fn() } }))

const get = vi.mocked(apiClient.get)

beforeEach(() => {
  get.mockReset()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

async function loadScheduleService(enabled: 'true' | 'false') {
  vi.stubEnv('VITE_ENABLE_SCHEDULE_API', enabled)
  vi.resetModules()
  return (await import('../scheduleService')).scheduleService
}

it('keeps the month probe distinct from the legacy range and forwards the abort signal', async () => {
  const config = { signal: new AbortController().signal, skipErrorToast: true }
  const malformed = { calendar_month: '2026-07', has_more: false }
  const emptyPage = { items: [], next_cursor: null, has_more: false }
  get.mockResolvedValueOnce(malformed).mockResolvedValueOnce(emptyPage)

  expect(
    await scheduleService.list(
      { month: '2026-07', limit: 100, cursor: 'next+/=', published_only: true },
      config
    )
  ).toEqual(malformed)
  expect(
    await scheduleService.list({ start: '2026-07-01T00:00:00+08:00', published_only: true }, config)
  ).toEqual(emptyPage)

  expect(get.mock.calls).toEqual([
    ['/schedules?limit=100&cursor=next%2B%2F%3D&month=2026-07&published_only=true', config],
    ['/schedules?start=2026-07-01T00%3A00%3A00%2B08%3A00&published_only=true', config],
  ])
})

it.each([
  ['missing items', { has_more: false }],
  ['missing has_more', { items: [] }],
])('preserves a legacy range response with %s for Journal validation', async (_issue, response) => {
  get.mockResolvedValueOnce(response)

  expect(
    await scheduleService.list({
      start: '2026-07-01T00:00:00+08:00',
      end: '2026-07-31T23:59:59.999999+08:00',
    })
  ).toStrictEqual(response)
})

it('skips calendar requests when disabled without disabling schedule details', async () => {
  const service = await loadScheduleService('false')

  expect(await service.calendar({ category: 'media' })).toEqual([])
  expect(get).not.toHaveBeenCalled()

  const detail = { id: 'fixture-42' }
  get.mockResolvedValueOnce(detail)
  expect(await service.getById(detail.id)).toEqual(detail)
  expect(get).toHaveBeenCalledExactlyOnceWith('/schedules/fixture-42', { skipErrorToast: true })
})

it('encodes calendar filters, forwards the abort signal, and suppresses error toasts by default', async () => {
  const service = await loadScheduleService('true')
  const start = '2026-07-01T00:00:00+08:00'
  const end = '2026-07-02T00:00:00+08:00'
  const signal = new AbortController().signal
  const events = [
    { id: 'fixture-42', title: 'Fixture', start, end, allDay: false, category: 'media' },
  ]
  get.mockResolvedValueOnce(events)

  expect(await service.calendar({ start, end, category: 'media' }, { signal })).toEqual(events)
  expect(get).toHaveBeenCalledExactlyOnceWith(
    '/schedules/calendar?start=2026-07-01T00%3A00%3A00%2B08%3A00&end=2026-07-02T00%3A00%3A00%2B08%3A00&category=media',
    { signal, skipErrorToast: true }
  )
  expect(get.mock.lastCall?.[1]?.signal).toBe(signal)
})

it('omits an empty calendar query and honors an explicit error toast option', async () => {
  const service = await loadScheduleService('true')
  get.mockResolvedValueOnce([])

  await service.calendar({}, { skipErrorToast: false })

  expect(get).toHaveBeenCalledExactlyOnceWith('/schedules/calendar', { skipErrorToast: false })
})

it('honors an explicit error toast option and forwards the abort signal for schedule details', async () => {
  const signal = new AbortController().signal
  const detail = { id: 'fixture-42' }
  get.mockResolvedValueOnce(detail)

  expect(await scheduleService.getById(detail.id, { signal, skipErrorToast: false })).toEqual(
    detail
  )
  expect(get).toHaveBeenCalledExactlyOnceWith('/schedules/fixture-42', {
    signal,
    skipErrorToast: false,
  })
  expect(get.mock.lastCall?.[1]?.signal).toBe(signal)
})
