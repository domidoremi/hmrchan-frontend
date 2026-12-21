import { reportClientPerformance } from './clientReporter'

interface PerformanceMetrics {
  lcp?: number // Largest Contentful Paint
  fid?: number // First Input Delay
  cls?: number // Cumulative Layout Shift
  fcp?: number // First Contentful Paint
  ttfb?: number // Time to First Byte
  tti?: number // Time to Interactive
}

const metrics: PerformanceMetrics = {}
let isInitialized = false
let lcpObserver: PerformanceObserver | null = null
let fidObserver: PerformanceObserver | null = null
let clsObserver: PerformanceObserver | null = null
let fcpObserver: PerformanceObserver | null = null
let longTaskObserver: PerformanceObserver | null = null
let resourceObserver: PerformanceObserver | null = null
let visibilityHandler: (() => void) | null = null
let ttiLoadHandler: (() => void) | null = null
let ttiTimer: ReturnType<typeof setTimeout> | null = null

function observeLCP(): void {
  if (!('PerformanceObserver' in window)) return

  try {
    const observer = new PerformanceObserver((list) => {
      const entries = list.getEntries()
      const lastEntry = entries[entries.length - 1] as PerformanceEntry & { renderTime?: number }

      if (!lastEntry) return
      metrics.lcp = lastEntry.renderTime || lastEntry.startTime

      if (import.meta.env.DEV) {
        console.log('LCP:', metrics.lcp, 'ms')
      }
    })

    lcpObserver = observer
    observer.observe({ type: 'largest-contentful-paint', buffered: true })
  } catch {}
}

function observeFID(): void {
  if (!('PerformanceObserver' in window)) return

  try {
    const observer = new PerformanceObserver((list) => {
      const entries = list.getEntries()
      const firstInput = entries[0] as PerformanceEntry & { processingStart?: number }

      metrics.fid = firstInput.processingStart
        ? firstInput.processingStart - firstInput.startTime
        : 0

      if (import.meta.env.DEV) {
        console.log('FID:', metrics.fid, 'ms')
      }

      observer.disconnect()
      fidObserver = null
    })

    fidObserver = observer
    observer.observe({ type: 'first-input', buffered: true })
  } catch {}
}

function observeCLS(): void {
  if (!('PerformanceObserver' in window)) return

  try {
    let clsValue = 0

    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const layoutShift = entry as PerformanceEntry & { hadRecentInput?: boolean; value?: number }
        if (!layoutShift.hadRecentInput) {
          clsValue += layoutShift.value || 0
        }
      }

      metrics.cls = clsValue

      if (import.meta.env.DEV) {
        console.log('CLS:', metrics.cls.toFixed(4))
      }
    })
    clsObserver = observer

    observer.observe({ type: 'layout-shift', buffered: true })
  } catch {}
}

function observeFCP(): void {
  if (!('PerformanceObserver' in window)) return

  try {
    const observer = new PerformanceObserver((list) => {
      const entries = list.getEntries()
      const firstEntry = entries.find((entry) => entry.name === 'first-contentful-paint')
      if (!firstEntry) return

      metrics.fcp = firstEntry.startTime

      if (import.meta.env.DEV) {
        console.log('FCP:', metrics.fcp, 'ms')
      }

      observer.disconnect()
      fcpObserver = null
    })

    fcpObserver = observer
    observer.observe({ type: 'paint', buffered: true })
  } catch {}
}

function measureTTFB(): void {
  if (!('performance' in window)) return

  try {
    // Use modern Navigation Timing API Level 2
    const navigationEntry = performance.getEntriesByType(
      'navigation'
    )[0] as PerformanceNavigationTiming

    if (navigationEntry) {
      metrics.ttfb = navigationEntry.responseStart - navigationEntry.requestStart

      if (import.meta.env.DEV) {
        console.log('TTFB:', metrics.ttfb, 'ms')
      }
    }
  } catch {
    // Fallback silently if API not supported
  }
}

function estimateTTI(): void {
  if (!('performance' in window)) return

  const scheduleMeasurement = () => {
    ttiLoadHandler = null
    ttiTimer = setTimeout(() => {
      ttiTimer = null
      try {
        const navigationEntry = performance.getEntriesByType(
          'navigation'
        )[0] as PerformanceNavigationTiming

        if (navigationEntry) {
          metrics.tti = navigationEntry.loadEventEnd - navigationEntry.fetchStart

          if (import.meta.env.DEV) {
            console.log('TTI (estimated):', metrics.tti, 'ms')
          }
        }
      } catch {
        // Fallback silently if API not supported
      }
    }, 0)
  }

  if (document.readyState === 'complete') {
    scheduleMeasurement()
  } else {
    ttiLoadHandler = scheduleMeasurement
    window.addEventListener('load', ttiLoadHandler, { once: true })
  }
}

function observeLongTasks(): void {
  if (!('PerformanceObserver' in window)) return

  try {
    const LONG_TASK_THRESHOLD = 200
    const LOG_INTERVAL_MS = 2000
    let lastLogTime = 0

    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!import.meta.env.DEV) return

        if (entry.duration < LONG_TASK_THRESHOLD) {
          continue
        }

        const now = performance.now()
        if (now - lastLogTime < LOG_INTERVAL_MS) {
          continue
        }

        lastLogTime = now
        console.warn('Long Task detected:', {
          duration: entry.duration,
          startTime: entry.startTime,
        })
      }
    })

    longTaskObserver = observer
    observer.observe({ type: 'longtask', buffered: true })
  } catch {}
}

function observeResourceTiming(): void {
  if (!('PerformanceObserver' in window)) return

  try {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const resource = entry as PerformanceResourceTiming

        if (import.meta.env.DEV && resource.duration > 1000) {
          console.warn('Slow resource:', {
            name: resource.name,
            duration: resource.duration,
            size: resource.transferSize,
          })
        }
      }
    })

    resourceObserver = observer
    observer.observe({ type: 'resource', buffered: true })
  } catch {}
}

export function getMetrics(): PerformanceMetrics {
  return { ...metrics }
}

export function initPerformanceMonitoring(): void {
  if (typeof window === 'undefined') return
  if (isInitialized) return
  isInitialized = true

  observeLCP()
  observeFID()
  observeCLS()
  observeFCP()
  measureTTFB()
  estimateTTI()

  if (import.meta.env.DEV) {
    observeLongTasks()
    observeResourceTiming()
  }

  visibilityHandler = () => {
    if (document.visibilityState === 'hidden') {
      const finalMetrics = getMetrics()
      const performanceScore = getPerformanceScore()

      if (import.meta.env.DEV) {
        console.log('Final Performance Metrics:', finalMetrics)
      }

      reportClientPerformance('web-vitals.final', {
        ...finalMetrics,
        score: performanceScore.score,
        grade: performanceScore.grade,
      })
    }
  }

  window.addEventListener('visibilitychange', visibilityHandler)
}

export function disposePerformanceMonitoring(): void {
  if (typeof window === 'undefined') return
  if (!isInitialized) return

  lcpObserver?.disconnect()
  fidObserver?.disconnect()
  clsObserver?.disconnect()
  fcpObserver?.disconnect()
  longTaskObserver?.disconnect()
  resourceObserver?.disconnect()
  lcpObserver = null
  fidObserver = null
  clsObserver = null
  fcpObserver = null
  longTaskObserver = null
  resourceObserver = null

  if (visibilityHandler) {
    window.removeEventListener('visibilitychange', visibilityHandler)
    visibilityHandler = null
  }
  if (ttiLoadHandler) {
    window.removeEventListener('load', ttiLoadHandler)
    ttiLoadHandler = null
  }
  if (ttiTimer !== null) {
    clearTimeout(ttiTimer)
    ttiTimer = null
  }

  isInitialized = false
}

export function getPerformanceScore(): {
  score: number
  grade: 'A' | 'B' | 'C' | 'D' | 'F'
  details: Record<string, { value: number; score: number; threshold: string }>
} {
  const m = getMetrics()

  const scores = {
    lcp: calculateScore(m.lcp || 0, 2500, 4000), // Good: <2.5s, Poor: >4s
    fid: calculateScore(m.fid || 0, 100, 300), // Good: <100ms, Poor: >300ms
    cls: calculateScore(m.cls || 0, 0.1, 0.25), // Good: <0.1, Poor: >0.25
    fcp: calculateScore(m.fcp || 0, 1800, 3000), // Good: <1.8s, Poor: >3s
    ttfb: calculateScore(m.ttfb || 0, 800, 1800), // Good: <800ms, Poor: >1.8s
  }

  const avgScore = Object.values(scores).reduce((sum, s) => sum + s, 0) / Object.keys(scores).length

  const grade =
    avgScore >= 90 ? 'A' : avgScore >= 75 ? 'B' : avgScore >= 60 ? 'C' : avgScore >= 40 ? 'D' : 'F'

  return {
    score: Math.round(avgScore),
    grade,
    details: {
      lcp: { value: m.lcp || 0, score: scores.lcp, threshold: '<2.5s (good), >4s (poor)' },
      fid: { value: m.fid || 0, score: scores.fid, threshold: '<100ms (good), >300ms (poor)' },
      cls: { value: m.cls || 0, score: scores.cls, threshold: '<0.1 (good), >0.25 (poor)' },
      fcp: { value: m.fcp || 0, score: scores.fcp, threshold: '<1.8s (good), >3s (poor)' },
      ttfb: { value: m.ttfb || 0, score: scores.ttfb, threshold: '<800ms (good), >1.8s (poor)' },
    },
  }
}

function calculateScore(value: number, goodThreshold: number, poorThreshold: number): number {
  if (value <= goodThreshold) return 100
  if (value >= poorThreshold) return 0
  return Math.round(100 - ((value - goodThreshold) / (poorThreshold - goodThreshold)) * 100)
}
