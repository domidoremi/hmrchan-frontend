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

class TestPerformanceObserver {
  static instances: TestPerformanceObserver[] = []
  options: PerformanceObserverInit | undefined
  private active = false

  constructor(private callback: PerformanceObserverCallback) {
    TestPerformanceObserver.instances.push(this)
  }

  observe = vi.fn((options: PerformanceObserverInit) => {
    this.options = options
    this.active = true
  })

  disconnect = vi.fn(() => {
    this.active = false
  })

  deliver(entries: PerformanceEntry[]) {
    if (!this.active) return
    const list: PerformanceObserverEntryList = {
      getEntries: () => entries,
      getEntriesByType: (type) => entries.filter((entry) => entry.entryType === type),
      getEntriesByName: (name, type) =>
        entries.filter((entry) => entry.name === name && (!type || entry.entryType === type)),
    }
    this.callback(list, this as unknown as PerformanceObserver)
  }
}

function getLcpObserver() {
  const observer = TestPerformanceObserver.instances.find(
    (instance) => instance.options?.type === 'largest-contentful-paint'
  )
  if (!observer) throw new Error('LCP observer was not registered')
  return observer
}

function lcpEntry(startTime: number, renderTime = startTime) {
  return {
    name: '',
    entryType: 'largest-contentful-paint',
    startTime,
    renderTime,
    duration: 0,
    toJSON: () => ({}),
  }
}

function getFcpObserver() {
  const observer = TestPerformanceObserver.instances.find(
    (instance) => instance.options?.type === 'paint'
  )
  if (!observer) throw new Error('FCP observer was not registered')
  return observer
}

function paintEntry(
  name: 'first-paint' | 'first-contentful-paint',
  startTime: number
): PerformanceEntry {
  return {
    name,
    entryType: 'paint',
    startTime,
    duration: 0,
    toJSON: () => ({}),
  }
}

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
  TestPerformanceObserver.instances = []
  vi.stubGlobal('PerformanceObserver', TestPerformanceObserver)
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

describe('performance monitoring LCP lifecycle', () => {
  it('keeps the latest candidate across deliveries for metrics, scoring, and the final report', async () => {
    const monitoring = await startMonitoring()
    const observer = getLcpObserver()
    expect(observer.observe).toHaveBeenCalledExactlyOnceWith({
      type: 'largest-contentful-paint',
      buffered: true,
    })

    observer.deliver([lcpEntry(700), lcpEntry(1400)])
    expect(monitoring.getMetrics().lcp).toBe(1400)
    observer.deliver([lcpEntry(4100)])
    expect(monitoring.getMetrics().lcp).toBe(4100)
    expect(monitoring.getPerformanceScore().details['lcp']).toMatchObject({ value: 4100, score: 0 })

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    window.dispatchEvent(new Event('visibilitychange'))
    expect(reportPerformance).toHaveBeenCalledExactlyOnceWith(
      'web-vitals.final',
      expect.objectContaining({ lcp: 4100, score: 80, grade: 'B' })
    )
    expect(observer.disconnect).not.toHaveBeenCalled()
  })

  it('falls back to startTime when the candidate has no render time', async () => {
    const monitoring = await startMonitoring()
    const observer = getLcpObserver()
    observer.deliver([lcpEntry(900)])
    observer.deliver([lcpEntry(2200, 0)])
    expect(monitoring.getMetrics().lcp).toBe(2200)
  })

  it('does not register another observer when initialization repeats after a candidate', async () => {
    const monitoring = await startMonitoring()
    const observer = getLcpObserver()
    observer.deliver([lcpEntry(900)])
    monitoring.initPerformanceMonitoring()
    const lcpObservers = TestPerformanceObserver.instances.filter(
      (instance) => instance.options?.type === 'largest-contentful-paint'
    )
    expect(lcpObservers).toEqual([observer])
    observer.deliver([lcpEntry(2200)])
    expect(monitoring.getMetrics().lcp).toBe(2200)
  })

  it('disconnects the live observer and removes final reporting on disposal', async () => {
    const monitoring = await startMonitoring()
    const observer = getLcpObserver()
    observer.deliver([lcpEntry(900)])
    expect(observer.disconnect).not.toHaveBeenCalled()
    monitoring.disposePerformanceMonitoring()
    expect(observer.disconnect).toHaveBeenCalledTimes(1)
    observer.deliver([lcpEntry(4100)])
    expect(monitoring.getMetrics().lcp).toBe(900)

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    window.dispatchEvent(new Event('visibilitychange'))
    expect(reportPerformance).not.toHaveBeenCalled()
  })

  it('only accepts candidates from the new observer after monitoring restarts', async () => {
    const monitoring = await startMonitoring()
    const previousObserver = getLcpObserver()
    previousObserver.deliver([lcpEntry(900)])
    monitoring.disposePerformanceMonitoring()
    monitoring.initPerformanceMonitoring()
    const lcpObservers = TestPerformanceObserver.instances.filter(
      (instance) => instance.options?.type === 'largest-contentful-paint'
    )
    expect(lcpObservers).toHaveLength(2)
    const currentObserver = lcpObservers[1]
    if (!currentObserver) throw new Error('Restarted LCP observer was not registered')
    currentObserver.deliver([lcpEntry(2200)])
    previousObserver.deliver([lcpEntry(4100)])
    expect(monitoring.getMetrics().lcp).toBe(2200)
    expect(previousObserver.disconnect).toHaveBeenCalledTimes(1)
  })
})

describe('performance monitoring FCP selection', () => {
  it('selects contentful paint from a mixed batch for metrics, scoring, and the final report', async () => {
    const monitoring = await startMonitoring()
    const observer = getFcpObserver()
    expect(observer.observe).toHaveBeenCalledExactlyOnceWith({ type: 'paint', buffered: true })

    observer.deliver([paintEntry('first-paint', 800), paintEntry('first-contentful-paint', 3200)])

    expect(monitoring.getMetrics().fcp).toBe(3200)
    expect(monitoring.getPerformanceScore().details['fcp']).toMatchObject({ value: 3200, score: 0 })
    expect(observer.disconnect).toHaveBeenCalledTimes(1)

    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    window.dispatchEvent(new Event('visibilitychange'))
    expect(reportPerformance).toHaveBeenCalledExactlyOnceWith(
      'web-vitals.final',
      expect.objectContaining({ fcp: 3200, score: 80, grade: 'B' })
    )
  })

  it('keeps observing after first paint until a contentful paint entry arrives', async () => {
    const monitoring = await startMonitoring()
    const observer = getFcpObserver()

    observer.deliver([paintEntry('first-paint', 800)])
    expect(monitoring.getMetrics().fcp).toBeUndefined()
    expect(observer.disconnect).not.toHaveBeenCalled()

    observer.deliver([paintEntry('first-contentful-paint', 3200)])
    expect(monitoring.getMetrics().fcp).toBe(3200)
    expect(observer.disconnect).toHaveBeenCalledTimes(1)
  })

  it('disconnects a pending paint observer on disposal after the first input', async () => {
    const monitoring = await startMonitoring()
    const paintObserver = getFcpObserver()
    const inputObserver = TestPerformanceObserver.instances.find(
      (instance) => instance.options?.type === 'first-input'
    )
    if (!inputObserver) throw new Error('FID observer was not registered')
    const firstInput: PerformanceEntry & { processingStart: number } = {
      name: 'mousedown',
      entryType: 'first-input',
      startTime: 900,
      processingStart: 940,
      duration: 0,
      toJSON: () => ({}),
    }

    paintObserver.deliver([paintEntry('first-paint', 800)])
    inputObserver.deliver([firstInput])
    expect(monitoring.getMetrics().fid).toBe(40)
    expect(inputObserver.disconnect).toHaveBeenCalledTimes(1)
    expect(paintObserver.disconnect).not.toHaveBeenCalled()

    monitoring.disposePerformanceMonitoring()
    expect(paintObserver.disconnect).toHaveBeenCalledTimes(1)
    paintObserver.deliver([paintEntry('first-contentful-paint', 3200)])
    expect(monitoring.getMetrics().fcp).toBeUndefined()
  })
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
