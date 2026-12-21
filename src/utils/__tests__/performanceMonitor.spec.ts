import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const reportClientPerformance = vi.hoisted(() => vi.fn())
vi.mock('../clientReporter', () => ({ reportClientPerformance }))

let observers: MockPerformanceObserver[]
class MockPerformanceObserver {
  type = ''
  disconnect = vi.fn()
  constructor(private callback: PerformanceObserverCallback) {
    observers.push(this)
  }
  observe(options: PerformanceObserverInit) {
    this.type = options.type ?? ''
  }
  deliver(entries: Partial<PerformanceEntry>[]) {
    this.callback(
      { getEntries: () => entries } as PerformanceObserverEntryList,
      this as unknown as PerformanceObserver
    )
  }
}
function observer(type: string) {
  const value = observers.find((entry) => entry.type === type)
  if (!value) throw new Error(`Missing observer: ${type}`)
  return value
}
beforeEach(() => {
  vi.resetModules()
  reportClientPerformance.mockClear()
  observers = []
  vi.stubGlobal('PerformanceObserver', MockPerformanceObserver)
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(async () => {
  const monitor = await import('../performanceMonitor')
  monitor.disposePerformanceMonitoring()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
describe('performance paint measurements', () => {
  it('waits for first-contentful-paint instead of reporting first-paint', async () => {
    const monitor = await import('../performanceMonitor')
    monitor.initPerformanceMonitoring()
    const paint = observer('paint')
    paint.deliver([{ name: 'first-paint', startTime: 100 }])
    expect(monitor.getMetrics().fcp).toBeUndefined()
    expect(paint.disconnect).not.toHaveBeenCalled()
    paint.deliver([
      { name: 'first-paint', startTime: 100 },
      { name: 'first-contentful-paint', startTime: 250 },
    ])
    expect(monitor.getMetrics().fcp).toBe(250)
    expect(paint.disconnect).toHaveBeenCalledOnce()
  })
  it('keeps observing later largest-contentful-paint candidates until disposed', async () => {
    const monitor = await import('../performanceMonitor')
    monitor.initPerformanceMonitoring()
    const lcp = observer('largest-contentful-paint')
    lcp.deliver([{ startTime: 200 }])
    expect(monitor.getMetrics().lcp).toBe(200)
    expect(lcp.disconnect).not.toHaveBeenCalled()
    lcp.deliver([{ startTime: 350 }, { startTime: 600 }])
    expect(monitor.getMetrics().lcp).toBe(600)
    monitor.disposePerformanceMonitoring()
    expect(lcp.disconnect).toHaveBeenCalledOnce()
  })
  it('still releases a pending paint observer after first input', async () => {
    const monitor = await import('../performanceMonitor')
    monitor.initPerformanceMonitoring()
    observer('first-input').deliver([{ startTime: 10 }])
    monitor.disposePerformanceMonitoring()
    expect(observer('paint').disconnect).toHaveBeenCalledOnce()
  })
})

describe('performance load measurement lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading')
    vi.stubGlobal('performance', {
      getEntriesByType: vi.fn(() => [
        { fetchStart: 100, requestStart: 120, responseStart: 150, loadEventEnd: 900 },
      ]),
    })
  })

  it('measures after loading when monitoring starts before load', async () => {
    const monitor = await import('../performanceMonitor')
    monitor.initPerformanceMonitoring()
    vi.runAllTimers()
    expect(monitor.getMetrics().tti).toBeUndefined()

    window.dispatchEvent(new Event('load'))
    expect(monitor.getMetrics().tti).toBeUndefined()
    vi.runAllTimers()

    expect(monitor.getMetrics().tti).toBe(800)
  })

  it('measures when monitoring is enabled after the page has loaded', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete')
    const monitor = await import('../performanceMonitor')
    monitor.initPerformanceMonitoring()
    vi.runAllTimers()

    expect(monitor.getMetrics().tti).toBe(800)
  })

  it('removes a pending load listener when monitoring is disabled', async () => {
    const monitor = await import('../performanceMonitor')
    monitor.initPerformanceMonitoring()
    monitor.disposePerformanceMonitoring()
    window.dispatchEvent(new Event('load'))
    vi.runAllTimers()

    expect(monitor.getMetrics().tti).toBeUndefined()
  })

  it('cancels a queued load measurement when monitoring is disabled', async () => {
    const monitor = await import('../performanceMonitor')
    monitor.initPerformanceMonitoring()
    window.dispatchEvent(new Event('load'))
    vi.mocked(performance.getEntriesByType).mockClear()
    monitor.disposePerformanceMonitoring()
    vi.runAllTimers()

    expect(performance.getEntriesByType).not.toHaveBeenCalled()
    expect(monitor.getMetrics().tti).toBeUndefined()
  })

  it('does not carry a queued measurement into a new monitoring session', async () => {
    const monitor = await import('../performanceMonitor')
    monitor.initPerformanceMonitoring()
    window.dispatchEvent(new Event('load'))
    monitor.disposePerformanceMonitoring()
    monitor.initPerformanceMonitoring()
    vi.runAllTimers()
    expect(monitor.getMetrics().tti).toBeUndefined()

    window.dispatchEvent(new Event('load'))
    vi.runAllTimers()
    expect(monitor.getMetrics().tti).toBe(800)
  })
})

describe('performance monitoring disposal', () => {
  beforeEach(() => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  })

  const hidePage = () => document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))

  it('does not add duplicate observers or reporting listeners when initialized twice', async () => {
    const monitor = await import('../performanceMonitor')
    monitor.initPerformanceMonitoring()
    const observerCount = observers.length
    expect(observerCount).toBeGreaterThan(0)

    monitor.initPerformanceMonitoring()
    hidePage()

    expect(observers).toHaveLength(observerCount)
    expect(reportClientPerformance).toHaveBeenCalledOnce()
  })

  it('disconnects every observer and stops reporting after disposal', async () => {
    const monitor = await import('../performanceMonitor')
    monitor.initPerformanceMonitoring()
    hidePage()
    reportClientPerformance.mockClear()

    monitor.disposePerformanceMonitoring()
    monitor.disposePerformanceMonitoring()
    hidePage()

    for (const entry of observers) expect(entry.disconnect).toHaveBeenCalledOnce()
    expect(reportClientPerformance).not.toHaveBeenCalled()
  })

  it('restarts reporting once without reusing disposed observers', async () => {
    const monitor = await import('../performanceMonitor')
    monitor.initPerformanceMonitoring()
    const previousObservers = [...observers]
    monitor.disposePerformanceMonitoring()

    monitor.initPerformanceMonitoring()
    hidePage()

    expect(observers).toHaveLength(previousObservers.length * 2)
    for (const entry of previousObservers) expect(entry.disconnect).toHaveBeenCalledOnce()
    for (const entry of observers.slice(previousObservers.length))
      expect(entry.disconnect).not.toHaveBeenCalled()
    expect(reportClientPerformance).toHaveBeenCalledOnce()
  })
})
