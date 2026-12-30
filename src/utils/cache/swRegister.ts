export const SW_PATH = '/sw.js'
const isVitestRuntime =
  import.meta.env.MODE === 'test' ||
  Boolean((import.meta as ImportMeta & { vitest?: unknown }).vitest)

function buildSwConfig(): { apiBase: string; apiHostnames: string[] } {
  const apiBase =
    import.meta.env.VITE_API_ENDPOINT || `${import.meta.env.VITE_API_URL || '/api'}/v1`
  const hostnames = new Set<string>()

  try {
    if (apiBase.startsWith('http')) {
      hostnames.add(new URL(apiBase).hostname)
    }
  } catch {
    // ignore
  }

  // Fallback to current origin if API base is relative
  if (!hostnames.size && typeof window !== 'undefined') {
    hostnames.add(window.location.hostname)
  }

  return { apiBase, apiHostnames: Array.from(hostnames) }
}

function setupWorkerConfig(
  container: ServiceWorkerContainer,
  registration: ServiceWorkerRegistration,
  options: AddEventListenerOptions
): void {
  const { signal } = options
  let configured: ServiceWorker | null = null
  const configure = (worker: ServiceWorker | null) => {
    if (!worker || configured === worker || signal?.aborted) return
    try {
      worker.postMessage({ type: 'CONFIG', payload: buildSwConfig() })
      configured = worker
    } catch (error) {
      console.warn('[SW] Failed to send runtime config:', error)
    }
  }

  // A protected page may keep running through multiple controller changes without reloading.
  container.addEventListener('controllerchange', () => configure(container.controller), options)
  configure(registration.active ?? container.controller)
  if (!registration.active) {
    void container.ready
      .then(() => configure(registration.active ?? container.controller))
      .catch((error: unknown) => {
        if (!signal?.aborted) console.warn('[SW] Worker not ready for runtime config:', error)
      })
  }
}

interface SWRegistrationResult {
  success: boolean
  registration?: ServiceWorkerRegistration
  error?: Error
}

export async function registerServiceWorker(signal?: AbortSignal): Promise<SWRegistrationResult> {
  if (!('serviceWorker' in navigator)) {
    return { success: false, error: new Error('Service Worker not supported') }
  }

  if (signal?.aborted || (import.meta.env.DEV && !isVitestRuntime)) {
    return { success: false }
  }

  try {
    const container = navigator.serviceWorker
    const registration = await container.register(SW_PATH, {
      scope: '/',
      updateViaCache: 'none',
    })
    if (signal?.aborted) return { success: false }

    const options = signal ? { signal } : {}
    setupWorkerConfig(container, registration, options)

    const onUpdateFound = () => {
      const newWorker = registration.installing
      if (!newWorker) return

      const onStateChange = () => {
        if (newWorker.state === 'installed' && container.controller) {
          dispatchSWUpdateEvent()
        }
      }
      newWorker.addEventListener('statechange', onStateChange, options)
    }
    registration.addEventListener('updatefound', onUpdateFound, options)

    registration.update().catch(() => {})

    return { success: true, registration }
  } catch (error) {
    return { success: false, error: error as Error }
  }
}

const SYNC_REGISTRATION_TIMEOUT_MS = 5000

type BackgroundSyncRegistration = ServiceWorkerRegistration & {
  sync: { register(tag: string): Promise<void> }
}

export function getSyncWorker(): ServiceWorkerContainer | undefined {
  try {
    return navigator.serviceWorker
  } catch (error) {
    console.warn('[Sync] Service worker access unavailable:', error)
    return undefined
  }
}

// Worker readiness can stay pending indefinitely. Limit the entire handoff,
// and never start a late registration after the page has taken over.
export async function requestOfflineSync(isCurrent?: () => boolean): Promise<boolean> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    if (
      typeof ServiceWorkerRegistration === 'undefined' ||
      !('sync' in ServiceWorkerRegistration.prototype)
    ) {
      return false
    }
    const worker = getSyncWorker()
    if (!worker?.controller) return false
    const expired = new Promise<null>((resolve) => {
      timeout = setTimeout(() => resolve(null), SYNC_REGISTRATION_TIMEOUT_MS)
    })
    const currentRegistration = await Promise.race([worker.getRegistration(), expired])
    if (!currentRegistration?.active || (isCurrent && !isCurrent())) return false
    const registration = await Promise.race([worker.ready, expired])
    if (!registration || (isCurrent && !isCurrent())) return false

    const { sync } = registration as BackgroundSyncRegistration
    return (await Promise.race([sync.register('sync-offline-actions'), expired])) !== null
  } catch (error) {
    console.warn('[Sync] Background sync registration failed:', error)
    return false
  } finally {
    clearTimeout(timeout)
  }
}

export async function unregisterServiceWorker(): Promise<boolean> {
  if (!('serviceWorker' in navigator)) {
    return false
  }

  try {
    const registration = await navigator.serviceWorker.getRegistration()
    if (registration) {
      await registration.unregister()
      return true
    }
    return false
  } catch {
    return false
  }
}

export function skipWaiting(): void {
  navigator.serviceWorker.controller?.postMessage({ type: 'SKIP_WAITING' })
}

export function clearSWCache(): void {
  navigator.serviceWorker.controller?.postMessage({ type: 'CLEAR_CACHE' })
}

function dispatchSWUpdateEvent(): void {
  window.dispatchEvent(new CustomEvent('sw-update-available'))
}

export function onSWUpdate(callback: () => void): () => void {
  const handler = () => callback()
  window.addEventListener('sw-update-available', handler)
  return () => window.removeEventListener('sw-update-available', handler)
}
