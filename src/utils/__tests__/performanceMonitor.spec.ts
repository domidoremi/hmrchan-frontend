import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../clientReporter', () => ({ reportClientPerformance: vi.fn() }))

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
  observers = []
  vi.stubGlobal('PerformanceObserver', MockPerformanceObserver)
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(async () => {
  const monitor = await import('../performanceMonitor')
  monitor.disposePerformanceMonitoring()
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
