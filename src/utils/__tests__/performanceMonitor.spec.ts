import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { reportPerformance } = vi.hoisted(() => ({ reportPerformance: vi.fn() }))
vi.mock('../clientReporter', () => ({ reportClientPerformance: reportPerformance }))

const navigation = {
  fetchStart: 100,
  requestStart: 150,
  responseStart: 350,
  loadEventEnd: 1200,
}
const getEntriesByType = vi.fn<(type: string) => Partial<PerformanceNavigationTiming>[]>()
let monitor: typeof import('../performanceMonitor') | undefined

async function startMonitoring() {
  monitor = await import('../performanceMonitor')
  monitor.initPerformanceMonitoring()
  return monitor
}

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.stubEnv('DEV', false)
  Object.assign(navigation, {
    fetchStart: 100,
    requestStart: 150,
    responseStart: 350,
    loadEventEnd: 1200,
  })
  getEntriesByType.mockImplementation((type) => (type === 'navigation' ? [navigation] : []))
  vi.stubGlobal('performance', { getEntriesByType, now: () => 0 })
  vi.stubGlobal(
    'PerformanceObserver',
    class {
      observe() {}
      disconnect() {}
    }
  )
  vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete')
})

afterEach(() => {
  monitor?.disposePerformanceMonitoring()
  monitor = undefined
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('performance monitoring TTI lifecycle', () => {
  it('estimates TTI when enabled after the document has already loaded', async () => {
    const monitoring = await startMonitoring()
    expect(monitoring.getMetrics().tti).toBeUndefined()

    vi.runOnlyPendingTimers()
    expect(monitoring.getMetrics()).toMatchObject({ ttfb: 200, tti: 1100 })

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    window.dispatchEvent(new Event('visibilitychange'))
    expect(reportPerformance).toHaveBeenCalledExactlyOnceWith(
      'web-vitals.final',
      expect.objectContaining({ ttfb: 200, tti: 1100 })
    )
  })

  it.each(['loading', 'interactive'] as const)(
    'waits for load while the document is %s',
    async (state) => {
      vi.spyOn(document, 'readyState', 'get').mockReturnValue(state)
      const monitoring = await startMonitoring()
      vi.runOnlyPendingTimers()
      expect(monitoring.getMetrics().tti).toBeUndefined()

      window.dispatchEvent(new Event('load'))
      expect(monitoring.getMetrics().tti).toBeUndefined()
      vi.runOnlyPendingTimers()
      expect(monitoring.getMetrics().tti).toBe(1100)
    }
  )

  it('estimates only once across repeated initialization and load events', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading')
    const monitoring = await startMonitoring()
    monitoring.initPerformanceMonitoring()
    window.dispatchEvent(new Event('load'))
    window.dispatchEvent(new Event('load'))
    vi.runOnlyPendingTimers()
    monitoring.initPerformanceMonitoring()
    vi.runOnlyPendingTimers()

    expect(monitoring.getMetrics().tti).toBe(1100)
    expect(getEntriesByType).toHaveBeenCalledTimes(2)
  })

  it('removes the pending load handler when monitoring is disposed', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading')
    const monitoring = await startMonitoring()
    monitoring.disposePerformanceMonitoring()
    window.dispatchEvent(new Event('load'))
    vi.runOnlyPendingTimers()

    expect(monitoring.getMetrics().tti).toBeUndefined()
    expect(getEntriesByType).toHaveBeenCalledTimes(1)
  })

  it('cancels an estimate queued by load when monitoring is disposed', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading')
    const monitoring = await startMonitoring()
    window.dispatchEvent(new Event('load'))
    monitoring.disposePerformanceMonitoring()
    vi.runOnlyPendingTimers()

    expect(monitoring.getMetrics().tti).toBeUndefined()
    expect(getEntriesByType).toHaveBeenCalledTimes(1)
  })

  it('cancels a late-start estimate when monitoring is immediately disposed', async () => {
    const monitoring = await startMonitoring()
    monitoring.disposePerformanceMonitoring()
    vi.runOnlyPendingTimers()

    expect(monitoring.getMetrics().tti).toBeUndefined()
    expect(getEntriesByType).toHaveBeenCalledTimes(1)
  })

  it('only runs the current estimate after monitoring is disposed and enabled again', async () => {
    const monitoring = await startMonitoring()
    monitoring.disposePerformanceMonitoring()
    getEntriesByType.mockClear()
    navigation.loadEventEnd = 1600
    monitoring.initPerformanceMonitoring()
    vi.runOnlyPendingTimers()

    expect(monitoring.getMetrics().tti).toBe(1500)
    expect(getEntriesByType).toHaveBeenCalledTimes(2)
  })

  it('keeps TTI absent when navigation timing is unavailable', async () => {
    getEntriesByType.mockReturnValue([])
    const monitoring = await startMonitoring()
    expect(() => vi.runOnlyPendingTimers()).not.toThrow()

    expect(monitoring.getMetrics().tti).toBeUndefined()
    expect(getEntriesByType).toHaveBeenCalledTimes(2)
  })

  it('handles navigation timing failures in the late-start estimate', async () => {
    const monitoring = await startMonitoring()
    getEntriesByType.mockImplementationOnce(() => {
      throw new Error('Navigation timing is unavailable')
    })
    expect(() => vi.runOnlyPendingTimers()).not.toThrow()

    expect(monitoring.getMetrics().tti).toBeUndefined()
    expect(getEntriesByType).toHaveBeenCalledTimes(2)
  })
})
