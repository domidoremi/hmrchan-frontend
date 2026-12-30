export function batchDOMRead<T>(reader: () => T): T {
  return reader()
}

export function batchDOMWrite(writer: () => void): void {
  requestAnimationFrame(writer)
}

export function scheduleDOMUpdate<T>(read: () => T, write: (values: T) => void): void {
  const values = read()

  requestAnimationFrame(() => write(values))
}

export function batchInsertNodes(parent: Element, createNodes: () => Node[]): void {
  const fragment = document.createDocumentFragment()
  const nodes = createNodes()
  nodes.forEach((node) => fragment.appendChild(node))
  requestAnimationFrame(() => parent.appendChild(fragment))
}

export class LayoutCache {
  private cache = new Map<string, { value: unknown; timestamp: number }>()
  private maxAge = 16
  private maxSize = 100

  get<T>(key: string, getter: () => T): T {
    const cached = this.cache.get(key)
    const now = performance.now()

    if (cached && now - cached.timestamp < this.maxAge) {
      return cached.value as T
    }

    if (this.cache.size >= this.maxSize) {
      const oldest = this.cache.keys().next().value
      if (oldest !== undefined) this.cache.delete(oldest)
    }

    const value = getter()
    this.cache.set(key, { value, timestamp: now })
    return value
  }

  invalidate(key?: string): void {
    if (key) {
      this.cache.delete(key)
    } else {
      this.cache.clear()
    }
  }
}

export const layoutCache = new LayoutCache()

export function debounce<T extends (...args: Parameters<T>) => void>(
  fn: T,
  delay: number
): ((...args: Parameters<T>) => void) & { cancel?: () => void } {
  let timeoutId: ReturnType<typeof setTimeout> | null = null
  const debounced = (...args: Parameters<T>) => {
    if (timeoutId !== null) {
      clearTimeout(timeoutId)
    }
    timeoutId = setTimeout(() => {
      timeoutId = null
      fn(...args)
    }, delay)
  }

  debounced.cancel = () => {
    if (timeoutId !== null) {
      clearTimeout(timeoutId)
      timeoutId = null
    }
  }

  return debounced
}

export type ThrottledRafHandler<T extends unknown[]> = ((...args: T) => void) & {
  cancel?: () => void
}

export function throttleRAF<T extends unknown[]>(fn: (...args: T) => void): ThrottledRafHandler<T> {
  let rafId: number | null = null
  let lastArgs: T | null = null
  const throttled = (...args: T) => {
    lastArgs = args

    if (rafId === null) {
      rafId = requestAnimationFrame(() => {
        const args = lastArgs
        rafId = null
        lastArgs = null
        if (args) {
          fn(...args)
        }
      })
    }
  }

  throttled.cancel = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    lastArgs = null
  }

  return throttled
}

export function createLazyObserver(
  callback: (entry: IntersectionObserverEntry) => void,
  options: IntersectionObserverInit = {}
): IntersectionObserver {
  return new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          callback(entry)
        }
      })
    },
    {
      rootMargin: '50px',
      threshold: 0,
      ...options,
    }
  )
}

export function supportsWillChange(): boolean {
  return CSS.supports('will-change', 'transform')
}

export function enableGPUAcceleration(element: HTMLElement): void {
  if (supportsWillChange()) {
    element.style.willChange = 'transform, opacity'
  }
  element.style.transform = 'translateZ(0)'
  element.style.backfaceVisibility = 'hidden'
}

export function disableGPUAcceleration(element: HTMLElement): void {
  element.style.willChange = 'auto'
  element.style.transform = ''
  element.style.backfaceVisibility = ''
}

export function runWhenIdle(task: () => void, timeout = 2000): () => void {
  if (typeof window === 'undefined') return () => {}

  const idleWindow = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
    cancelIdleCallback?: (id: number) => void
  }

  let cancelled = false
  let idleHandle: number | null = null
  let timerHandle: number | null = null

  const runTask = () => {
    idleHandle = null
    timerHandle = null
    if (cancelled) return
    task()
  }

  if (idleWindow.requestIdleCallback) {
    idleHandle = idleWindow.requestIdleCallback(runTask, { timeout })
  } else {
    timerHandle = window.setTimeout(runTask, 1)
  }

  return () => {
    if (cancelled) return
    cancelled = true

    if (idleHandle !== null && idleWindow.cancelIdleCallback) {
      idleWindow.cancelIdleCallback(idleHandle)
      idleHandle = null
    }

    if (timerHandle !== null) {
      window.clearTimeout(timerHandle)
      timerHandle = null
    }
  }
}

function appendResourceHint(link: HTMLLinkElement, signal?: AbortSignal): void {
  if (signal?.aborted) return
  signal?.addEventListener('abort', () => link.remove(), { once: true })
  document.head.appendChild(link)
}

export function preloadResource(
  url: string,
  as: 'script' | 'style' | 'image' | 'font' | 'fetch' = 'fetch',
  signal?: AbortSignal,
  responsive?: { srcset: string; sizes: string }
): void {
  // Deduplicate: skip if a preload link for this URL already exists
  if (document.querySelector(`link[rel="preload"][href="${CSS.escape(url)}"]`)) return

  const link = document.createElement('link')
  link.rel = 'preload'
  link.href = url
  link.as = as

  if (as === 'font') {
    link.crossOrigin = 'anonymous'
  } else if (as === 'image' && responsive) {
    link.setAttribute('imagesrcset', responsive.srcset)
    link.setAttribute('imagesizes', responsive.sizes)
  }

  appendResourceHint(link, signal)
}

export function preconnect(url: string, signal?: AbortSignal): void {
  if (document.querySelector(`link[rel="preconnect"][href="${CSS.escape(url)}"]`)) return

  const link = document.createElement('link')
  link.rel = 'preconnect'
  link.href = url
  link.crossOrigin = 'anonymous'
  appendResourceHint(link, signal)
}

const pendingDecodedImages = new Map<string, Promise<boolean>>()
const IMAGE_WARM_TIMEOUT_MS = 10_000

export function warmDecodedImage(url: string | null | undefined): Promise<boolean> {
  if (typeof window === 'undefined' || typeof Image === 'undefined' || !url) {
    return Promise.resolve(false)
  }

  const existing = pendingDecodedImages.get(url)
  if (existing) {
    return existing
  }

  const promise = new Promise<boolean>((resolve) => {
    const image = new Image()
    image.decoding = 'async'
    let decodeStarted = false
    let settled = false

    const settle = (success: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      image.onload = null
      image.onerror = null
      resolve(success)
    }

    // A stalled speculative load must not prevent later requests for the same URL.
    const timer = setTimeout(() => {
      settle(false)
      image.removeAttribute('src')
    }, IMAGE_WARM_TIMEOUT_MS)

    const decodeIfPossible = () => {
      if (settled || decodeStarted) return
      decodeStarted = true

      if (typeof image.decode !== 'function') {
        settle(true)
        return
      }

      image.decode().then(
        () => settle(true),
        () => settle(false)
      )
    }

    image.onload = () => {
      decodeIfPossible()
    }
    image.onerror = () => {
      settle(false)
    }
    image.src = url

    if (image.complete) {
      decodeIfPossible()
    }
  }).finally(() => {
    pendingDecodedImages.delete(url)
  })

  pendingDecodedImages.set(url, promise)
  return promise
}

export function applyContainment(
  element: HTMLElement,
  value: 'strict' | 'content' | 'size' | 'layout' | 'paint' | 'style' = 'content'
): void {
  element.style.contain = value
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined') return false
  if (typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function getPreferredScrollBehavior(): ScrollBehavior {
  if (typeof document === 'undefined') return 'smooth'
  const root = document.documentElement
  const motion = root.dataset['motion']
  const journalMotion = document.body.dataset['motion']
  if (
    motion === 'none' ||
    motion === 'reduced' ||
    journalMotion === 'reduced' ||
    (journalMotion !== 'full' && prefersReducedMotion())
  ) {
    return 'instant'
  }
  return root.dataset['smoothScroll'] ? 'auto' : 'smooth'
}

export function getAnimationDuration(defaultMs: number): number {
  return prefersReducedMotion() ? 0 : defaultMs
}
