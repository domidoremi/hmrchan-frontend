import {
  API_CACHE_CONFIG,
  CACHE_NAMES,
  ESSENTIAL_STATIC_ASSETS,
  MEDIA_CACHE_CONFIG,
  MEDIA_CACHE_TAP_LIMITS,
  OFFLINE_FALLBACK,
  POST_CACHE_CONFIG,
  STARTUP_ASSETS,
  STATIC_ASSETS,
  acceptsHtml,
  addCacheHeader,
  getPlaceholderImage,
  isAuthRoutePath,
  isCacheableApiRequest,
  isCacheableResponse,
  swLog,
  swWarn,
  withCacheTimestamp,
} from './runtime'
import { MEDIA_META_STORE, idbDelete, idbGet, idbGetAll, idbPut, type MediaMetaRecord } from './idb'
import { enforceMediaLimits } from './mediaCacheLimits'
import { createMediaCacheTap } from './mediaCacheTap'
import type { FetchEventLike } from './types'

const mediaCacheTap = createMediaCacheTap(MEDIA_CACHE_TAP_LIMITS)
const mediaAccessWriteBuffer = new Map<string, number>()
let mediaAccessUpdatePending = false
const untrustedContentCaches = new Set<string>()
let apiCacheMutationQueue: Promise<void> = Promise.resolve()

interface PostCacheOperations {
  readers: number
  revision: number
  pending: Promise<void> | null
}
const activePostCaches = new Map<string, PostCacheOperations>()

interface PendingContentFetch {
  headers: Headers
  superseded: boolean
}
const pendingContentFetches = new Map<string, Set<PendingContentFetch>>()

function distrustContentCache(name: string): void {
  if (name === CACHE_NAMES.posts || name === CACHE_NAMES.api) {
    // Invalidation or maintenance failures disable content reuse for this worker's lifetime.
    untrustedContentCaches.add(name)
  }
}

function isRuntimeCacheTrusted(name: string): boolean {
  return !untrustedContentCaches.has(name)
}

function enqueueApiCacheMutation(mutate: () => Promise<void>): Promise<void> {
  const mutation = apiCacheMutationQueue.then(mutate)
  // A failed mutation must not block later invalidation or recoverable writes.
  apiCacheMutationQueue = mutation.catch(() => undefined)
  return mutation
}

function enqueueApiCacheWrite(
  cache: Cache,
  request: Request,
  response: Response,
  signal: AbortSignal
): Promise<void> {
  return enqueueApiCacheMutation(async () => {
    if (signal.aborted || !isRuntimeCacheTrusted(CACHE_NAMES.api)) return

    // Keep the complete write and FIFO trim together while network requests run concurrently.
    await cache.put(request, withCacheTimestamp(response))

    try {
      const keys = await cache.keys()
      const excess = Math.max(0, keys.length - API_CACHE_CONFIG.maxItems)
      for (const key of keys.slice(0, excess)) {
        await cache.delete(key)
      }
    } catch (error) {
      distrustContentCache(CACHE_NAMES.api)
      throw error
    }
  })
}

async function openRuntimeCache(name: string): Promise<Cache | null> {
  try {
    return await caches.open(name)
  } catch (error) {
    distrustContentCache(name)
    swWarn('[SW] Cache unavailable:', name, error)
    return null
  }
}

async function matchRuntimeCache(
  cache: Cache | null,
  request: RequestInfo,
  cacheName?: string
): Promise<Response | undefined> {
  if (cacheName && !isRuntimeCacheTrusted(cacheName)) return undefined
  try {
    const response = await cache?.match(request)
    return cacheName && !isRuntimeCacheTrusted(cacheName) ? undefined : response
  } catch (error) {
    swWarn('[SW] Cache lookup failed:', request, error)
    return undefined
  }
}

async function deleteRuntimeCache(
  cache: Cache | null,
  request: RequestInfo,
  cacheName: string
): Promise<void> {
  if (!cache) {
    distrustContentCache(cacheName)
    return
  }
  try {
    await cache.delete(request)
  } catch (error) {
    distrustContentCache(cacheName)
    swWarn('[SW] Cache deletion failed:', request, error)
  }
}

function cacheAge(response: Response): number {
  const timestamp = Date.parse(response.headers.get('X-Cached-At') ?? '')
  const age = Date.now() - timestamp
  return Number.isFinite(age) && age >= 0 ? age : Infinity
}

function invalidatesCachedResponse(response: Response): boolean {
  const cacheControl = response.headers.get('Cache-Control')?.toLowerCase() ?? ''
  return (
    (response.status >= 400 && response.status < 500) ||
    /(?:^|,)\s*(?:private|no-store)(?:\s*(?:=|,)|$)/.test(cacheControl) ||
    response.headers.has('Set-Cookie')
  )
}

function matchesContentVariant(earlier: Headers, current: Headers, vary: string[]): boolean {
  try {
    return vary.every((field) => earlier.get(field) === current.get(field))
  } catch {
    // A malformed Vary field cannot establish that the older response is independent.
    return true
  }
}

async function fetchContent(request: Request, signal: AbortSignal, cacheName: string) {
  const key = cacheName + ':' + request.url.split('#', 1)[0]
  const pending = pendingContentFetches.get(key) ?? new Set<PendingContentFetch>()
  const current = { headers: request.headers, superseded: false }
  pending.add(current)
  pendingContentFetches.set(key, pending)
  try {
    const response = await fetch(request, { signal })
    const invalidate = invalidatesCachedResponse(response)
    const write = !current.superseded && !signal.aborted && isCacheableResponse(response)
    if (write || invalidate) {
      // The mutation queues preserve arrival order. Also fence off earlier fetches still in flight.
      const vary =
        response.headers
          .get('Vary')
          ?.split(',')
          .map((field) => field.trim()) ?? []
      for (const earlier of pending) {
        if (earlier === current) break
        if (matchesContentVariant(earlier.headers, current.headers, vary)) earlier.superseded = true
      }
    }
    return { response, write, invalidate }
  } finally {
    pending.delete(current)
    if (!pending.size) pendingContentFetches.delete(key)
  }
}

function getAbortSignalWithTimeout(signal: AbortSignal, ms: number): AbortSignal {
  if (signal.aborted) return signal
  if (typeof AbortSignal.any === 'function' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.any([signal, AbortSignal.timeout(ms)])
  }

  // Keep cancellation active for the response body, not just until fetch returns headers.
  const controller = new AbortController()
  const abort = () => {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
    controller.abort()
  }
  const timeout = setTimeout(abort, ms)
  signal.addEventListener('abort', abort, { once: true })
  return controller.signal
}

const NAVIGATION_NETWORK_TIMEOUT_MS = 5000
const HTTP_REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined

  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Navigation response timed out')), timeoutMs)
    }),
  ]).finally(() => {
    if (timeout !== undefined) clearTimeout(timeout)
  })
}

async function fetchNavigationResponse(request: Request): Promise<Response> {
  const controller = new AbortController()
  const abortOnRequestSignal = () => controller.abort()
  if (request.signal.aborted) abortOnRequestSignal()
  else request.signal.addEventListener('abort', abortOnRequestSignal, { once: true })
  const timeout = setTimeout(abortOnRequestSignal, NAVIGATION_NETWORK_TIMEOUT_MS)

  try {
    return await fetch(request, { signal: controller.signal })
  } finally {
    clearTimeout(timeout)
    request.signal.removeEventListener('abort', abortOnRequestSignal)
  }
}

export async function precacheStaticAssets(): Promise<void> {
  const cache = await caches.open(CACHE_NAMES.static)
  const results = await Promise.allSettled(
    STATIC_ASSETS.map((asset) => cacheStaticAsset(cache, asset))
  )

  const failures = results.flatMap((result, index) =>
    result.status === 'rejected' ? [{ result, asset: STATIC_ASSETS[index] }] : []
  )

  if (failures.length > 0) {
    swWarn(
      '[SW] Install completed with partial precache failure:',
      failures.map(({ asset, result }) => ({
        asset,
        reason: result.reason instanceof Error ? result.reason.message : String(result.reason),
      }))
    )
  }

  const missingEssentialAssets = ESSENTIAL_STATIC_ASSETS.filter((asset) => {
    const index = STATIC_ASSETS.indexOf(asset)
    const result = index >= 0 ? results[index] : null
    return !result || result.status === 'rejected'
  })

  if (missingEssentialAssets.length > 0) {
    swWarn('[SW] Essential precache assets missing:', missingEssentialAssets)
    throw new Error(`Essential precache failed: ${missingEssentialAssets.join(', ')}`)
  }
}

export async function cleanupOutdatedCaches(): Promise<void> {
  const cacheNames = await caches.keys()
  await Promise.all(
    cacheNames
      .filter(
        (name) =>
          name.startsWith('hmrchan-') &&
          !Object.values(CACHE_NAMES).some((current) => current === name)
      )
      .map((name) => caches.delete(name))
  )
}

export async function handleNavigationRequest(event: FetchEventLike): Promise<Response> {
  const response = await resolveNavigationResponse(event)
  if (!response.redirected || event.request.redirect === 'follow') return response

  // Preserve the stream and headers while clearing redirect history for navigation.
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  })
}

async function resolveNavigationResponse(event: FetchEventLike): Promise<Response> {
  const { request } = event
  const authRoute = isAuthRoutePath(new URL(request.url).pathname)
  let serverError: Response | undefined

  try {
    const preload = await withTimeout(event.preloadResponse, NAVIGATION_NETWORK_TIMEOUT_MS)
    const response = preload ?? (await fetchNavigationResponse(request))
    // A manual redirect has status 0 in browsers; pass it through so navigation can follow it.
    if (
      authRoute ||
      response.ok ||
      response.type === 'opaqueredirect' ||
      HTTP_REDIRECT_STATUSES.has(response.status) ||
      (response.status >= 400 && response.status < 500) ||
      (preload && response.status < 500)
    ) {
      return response
    }
    if (response.status >= 500) serverError = response
  } catch {
    // ignore
  }

  const cache = await openRuntimeCache(CACHE_NAMES.static)
  if (!authRoute) {
    const cached = await matchRuntimeCache(cache, '/index.html')
    if (cached) return cached
  }

  // The standalone offline page can reload while online; keep a real server error instead.
  if (serverError) return serverError

  const offline = await matchRuntimeCache(cache, OFFLINE_FALLBACK)
  if (offline) return offline

  return new Response(authRoute ? 'Authentication page unavailable offline' : 'Offline', {
    status: 503,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/plain; charset=utf-8',
    },
  })
}

export async function networkOnly(request: Request): Promise<Response> {
  try {
    return await fetch(request)
  } catch (error) {
    swWarn('[SW] Network-only request failed:', request.url, error)

    if (request.mode === 'navigate' || request.destination === 'document' || acceptsHtml(request)) {
      const cache = await openRuntimeCache(CACHE_NAMES.static)
      const cachedIndex = await matchRuntimeCache(cache, '/index.html')
      if (cachedIndex) return cachedIndex

      const offline = await matchRuntimeCache(cache, OFFLINE_FALLBACK)
      if (offline) return offline
    }

    return new Response('Offline', { status: 503 })
  }
}

function isCacheableStaticResponse(response: Response | undefined): response is Response {
  if (!isCacheableResponse(response)) return false
  const mediaType = response.headers.get('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase()
  return mediaType !== 'text/html' && mediaType !== 'application/xhtml+xml'
}

export async function cacheFirst(request: Request, cacheName: string): Promise<Response> {
  const cache = await openRuntimeCache(cacheName)
  const cached = await matchRuntimeCache(cache, request)

  if (isCacheableStaticResponse(cached)) {
    return cached
  }

  try {
    const response = await fetch(request)
    if (cache && isCacheableStaticResponse(response)) {
      try {
        await cache.put(request, withCacheTimestamp(response.clone()))
      } catch (error) {
        swWarn('[SW] Static cache update failed:', request.url, error)
      }
    }
    return response
  } catch (error) {
    swWarn('[SW] Fetch failed:', request.url, error)
    return new Response('Offline', { status: 503 })
  }
}

export async function cacheFirstMedia(
  request: Request,
  options: {
    allowPlaceholder?: boolean
    requireImageResponse?: boolean
    waitUntil?: FetchEventLike['waitUntil']
  } = {}
): Promise<Response> {
  let finishLifetime = () => {}
  let registered = false
  if (options.waitUntil) {
    const lifetime = new Promise<void>((resolve) => {
      finishLifetime = resolve
    })
    try {
      options.waitUntil(lifetime)
      registered = true
    } catch {
      finishLifetime()
    }
  }

  let maintenance: Promise<void> | undefined
  const scheduleAccessUpdate = registered
    ? (update: () => Promise<void>) => {
        // One background touch per worker; busy hits skip this optional LRU update.
        if (mediaAccessUpdatePending) return
        mediaAccessUpdatePending = true
        const release = () => {
          mediaAccessUpdatePending = false
        }
        maintenance = Promise.resolve().then(update).then(release, release)
      }
    : undefined

  const scheduleCacheWrite = registered
    ? (cache: Cache, response: Response) => {
        const tap = mediaCacheTap.tryCache(response, async (candidate, size) => {
          try {
            await manageMediaCache(cache, request, candidate, size)
          } catch (error) {
            swWarn('[SW] Media cache metadata update failed:', request.url, error)
          }
        })
        maintenance = tap.completion
        return tap.response
      }
    : undefined

  try {
    return await cacheFirstMediaResponse(request, options, scheduleAccessUpdate, scheduleCacheWrite)
  } finally {
    // Keep the fetch event alive through the actual admitted helper settlement.
    if (maintenance) void maintenance.then(finishLifetime, finishLifetime)
    else finishLifetime()
  }
}

async function cacheFirstMediaResponse(
  request: Request,
  options: { allowPlaceholder?: boolean; requireImageResponse?: boolean },
  scheduleAccessUpdate?: (update: () => Promise<void>) => void,
  scheduleCacheWrite?: (cache: Cache, response: Response) => Response
): Promise<Response> {
  const allowPlaceholder = options.allowPlaceholder !== false
  const requireImageResponse = options.requireImageResponse === true
  if (request.method !== 'GET') {
    return fetch(request)
  }
  if (
    requireImageResponse &&
    (request.destination !== 'image' ||
      request.headers.has('Range') ||
      request.headers.has('Authorization') ||
      request.headers.has('Cookie'))
  ) {
    return fetch(request)
  }

  const cache = await openRuntimeCache(CACHE_NAMES.media)
  let cached = await matchRuntimeCache(cache, request)

  if (cached && (!isCacheableResponse(cached) || cacheAge(cached) >= MEDIA_CACHE_CONFIG.maxAge)) {
    await deleteRuntimeCache(cache, request, CACHE_NAMES.media)
    cached = undefined
  }

  if (cached) {
    if (scheduleAccessUpdate) {
      scheduleAccessUpdate(() => updateMediaAccessTime(request.url))
    } else {
      try {
        await updateMediaAccessTime(request.url)
      } catch (error) {
        swWarn('[SW] Media access metadata update failed:', request.url, error)
      }
    }
    return cached
  }

  try {
    const response = await fetch(request)
    const contentType = response.headers.get('Content-Type')?.toLowerCase() ?? ''
    const canCache =
      response.ok &&
      response.status === 200 &&
      isCacheableResponse(response) &&
      (!requireImageResponse || contentType.startsWith('image/'))

    if (cache && canCache) {
      if (scheduleCacheWrite) return scheduleCacheWrite(cache, response)
      try {
        await manageMediaCache(cache, request, response.clone())
      } catch (error) {
        swWarn('[SW] Media cache metadata update failed:', request.url, error)
      }
    }

    return response
  } catch (error) {
    swWarn('[SW] Media fetch failed:', request.url, error)
    if (!allowPlaceholder) {
      return new Response('Media unavailable', {
        status: 503,
        headers: {
          'Cache-Control': 'no-store',
          'Content-Type': 'text/plain; charset=utf-8',
        },
      })
    }
    return getPlaceholderImage()
  }
}

function enqueuePostCacheMutation(operations: PostCacheOperations, mutate: () => Promise<void>) {
  operations.revision++
  const mutation = (operations.pending ?? Promise.resolve()).then(mutate)
  const settled = mutation.catch(() => undefined)
  operations.pending = settled
  return mutation.finally(() => {
    if (operations.pending === settled) operations.pending = null
  })
}

async function readCachedPost(
  cache: Cache | null,
  request: Request,
  operations: PostCacheOperations,
  offline = false
): Promise<Response | undefined> {
  let cached: Response | undefined
  let revision: number
  do {
    // Let a new fetch run alongside a write. Offline reads need its final result.
    if (operations.pending && !offline) return undefined
    revision = operations.revision
    if (operations.pending) await operations.pending
    cached = await matchRuntimeCache(cache, request, CACHE_NAMES.posts)
  } while (revision !== operations.revision)
  if (!cached) return undefined
  if (isCacheableResponse(cached) && cacheAge(cached) < POST_CACHE_CONFIG.maxAge) return cached
  await enqueuePostCacheMutation(operations, () =>
    deleteRuntimeCache(cache, request, CACHE_NAMES.posts)
  )
  return undefined
}

export async function staleWhileRevalidatePost(request: Request): Promise<Response> {
  if (request.method !== 'GET') {
    return fetch(request)
  }

  const url = new URL(request.url)
  const normalizedRequest = new Request(`${url.origin}${url.pathname}${url.search}`, {
    method: request.method,
    headers: request.headers,
  })
  const key = normalizedRequest.url
  const operations = activePostCaches.get(key) ?? { readers: 0, revision: 0, pending: null }
  operations.readers++
  activePostCaches.set(key, operations)
  try {
    return await resolvePost(request, normalizedRequest, operations)
  } finally {
    operations.readers--
    if (!operations.readers) activePostCaches.delete(key)
  }
}

async function resolvePost(
  request: Request,
  normalizedRequest: Request,
  operations: PostCacheOperations
): Promise<Response> {
  const cache = await openRuntimeCache(CACHE_NAMES.posts)
  const cached = await readCachedPost(cache, normalizedRequest, operations)

  const fetchAndUpdate = async (): Promise<Response | null> => {
    try {
      const signal = getAbortSignalWithTimeout(request.signal, 10000)
      const { response, write, invalidate } = await fetchContent(request, signal, CACHE_NAMES.posts)

      try {
        if (write && cache && isRuntimeCacheTrusted(CACHE_NAMES.posts)) {
          await enqueuePostCacheMutation(operations, async () => {
            if (signal.aborted || !isRuntimeCacheTrusted(CACHE_NAMES.posts)) return
            await cache.put(normalizedRequest, withCacheTimestamp(response.clone()))
            await managePostCache(cache)
          })
        } else if (invalidate) {
          await enqueuePostCacheMutation(operations, () =>
            deleteRuntimeCache(cache, normalizedRequest, CACHE_NAMES.posts)
          )
        }
      } catch (error) {
        swWarn('[SW] Post cache update failed:', request.url, error)
      }

      return response
    } catch (error) {
      if (request.signal.aborted) throw error
      swLog('[SW] Post fetch failed:', error instanceof Error ? error.message : String(error))
      return null
    }
  }

  if (
    cached &&
    isRuntimeCacheTrusted(CACHE_NAMES.posts) &&
    cacheAge(cached) < POST_CACHE_CONFIG.staleWhileRevalidate
  ) {
    return cached
  }

  const networkResponse = await fetchAndUpdate()
  if (networkResponse) {
    return networkResponse
  }
  // Revalidation may have raced with another request that replaced or removed this entry.
  const fallback = await readCachedPost(cache, normalizedRequest, operations, true)
  if (fallback && isRuntimeCacheTrusted(CACHE_NAMES.posts)) {
    return addCacheHeader(fallback, cacheAge(fallback) >= POST_CACHE_CONFIG.staleWhileRevalidate)
  }

  return new Response(JSON.stringify({ error: 'Offline', message: '帖子数据不可用' }), {
    status: 503,
    headers: { 'Content-Type': 'application/json' },
  })
}

export async function networkFirstApi(request: Request): Promise<Response> {
  if (request.method !== 'GET') {
    return fetch(request)
  }

  const url = new URL(request.url)
  if (!isCacheableApiRequest(url, request)) {
    return fetch(request)
  }

  const cache = await openRuntimeCache(CACHE_NAMES.api)

  try {
    const signal = getAbortSignalWithTimeout(request.signal, 5000)
    const { response, write, invalidate } = await fetchContent(request, signal, CACHE_NAMES.api)

    try {
      if (write && cache && isRuntimeCacheTrusted(CACHE_NAMES.api)) {
        await enqueueApiCacheWrite(cache, request, response.clone(), signal)
      } else if (invalidate) {
        await enqueueApiCacheMutation(() => deleteRuntimeCache(cache, request, CACHE_NAMES.api))
      }
    } catch (error) {
      swWarn('[SW] API cache update failed:', request.url, error)
    }

    return response
  } catch (error) {
    if (request.signal.aborted) throw error
    let pending: Promise<void>
    let cached: Response | undefined
    // Reads wait for preceding mutations without blocking a later invalidation.
    do {
      pending = apiCacheMutationQueue
      await pending
      cached = await matchRuntimeCache(cache, request, CACHE_NAMES.api)
    } while (pending !== apiCacheMutationQueue)

    if (
      cached &&
      isRuntimeCacheTrusted(CACHE_NAMES.api) &&
      isCacheableResponse(cached) &&
      cacheAge(cached) < API_CACHE_CONFIG.maxAge
    ) {
      const headers = new Headers(cached.headers)
      headers.set('X-From-Cache', 'true')
      return new Response(cached.body, {
        status: cached.status,
        statusText: cached.statusText,
        headers,
      })
    }

    if (cached) {
      await enqueueApiCacheMutation(() => deleteRuntimeCache(cache, request, CACHE_NAMES.api))
    }

    return new Response(JSON.stringify({ error: 'Offline' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json' },
    })
  }
}

export async function clearOldMedia(): Promise<number> {
  const cache = await caches.open(CACHE_NAMES.media)
  const metas = await idbGetAll<MediaMetaRecord>(MEDIA_META_STORE)
  const cutoff = Date.now() - MEDIA_CACHE_CONFIG.maxAge
  let deleted = 0

  for (const meta of metas) {
    if ((meta.cachedAt || 0) < cutoff) {
      await cache.delete(meta.url)
      await idbDelete(MEDIA_META_STORE, meta.url)
      deleted += 1
    }
  }

  swLog(`[SW] Cleared ${deleted} old media files`)
  return deleted
}

export async function clearAllCaches(): Promise<void> {
  const cacheNames = await caches.keys()
  await Promise.all(
    cacheNames.filter((name) => name.startsWith('hmrchan-')).map((name) => caches.delete(name))
  )

  try {
    const metas = await idbGetAll<MediaMetaRecord>(MEDIA_META_STORE)
    await Promise.all(metas.map((meta) => idbDelete(MEDIA_META_STORE, meta.url)))
  } catch {
    // ignore
  }
}

export async function getCacheSize(): Promise<number> {
  const cacheNames = await caches.keys()
  let totalSize = 0

  for (const name of cacheNames) {
    if (!name.startsWith('hmrchan-')) continue

    const cache = await caches.open(name)
    const keys = await cache.keys()

    for (const request of keys) {
      const response = await cache.match(request)
      if (!response?.body) continue
      totalSize += (await response.blob()).size
    }
  }

  return totalSize
}

async function cacheStaticAsset(cache: Cache, asset: string): Promise<void> {
  const request = new Request(asset, { cache: 'reload' })
  const response = await fetch(request)

  if (!response.ok) {
    throw new Error(`Request failed for ${asset} with status ${response.status}`)
  }

  if (STARTUP_ASSETS.includes(asset)) {
    const contentType = response.headers.get('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase()
    const expectedTypes = asset.endsWith('.css')
      ? ['text/css']
      : ['text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript']
    if (!isCacheableResponse(response) || !contentType || !expectedTypes.includes(contentType)) {
      throw new Error(`Invalid startup asset response: ${asset}`)
    }
  }

  await cache.put(asset, response.clone())
}

async function managePostCache(cache: Cache): Promise<void> {
  const keys = await cache.keys()

  if (keys.length <= POST_CACHE_CONFIG.maxItems) {
    return
  }

  const toDelete = keys.slice(0, keys.length - POST_CACHE_CONFIG.maxItems)
  await Promise.all(toDelete.map((key) => cache.delete(key)))
  swLog(`[SW] Post cache cleanup: removed ${toDelete.length} items`)
}

async function manageMediaCache(
  cache: Cache,
  request: Request,
  response: Response,
  measuredSize?: number
): Promise<void> {
  const size = measuredSize ?? (await getResponseSize(response))
  const now = Date.now()

  await cache.put(request, withCacheTimestamp(response))
  await idbPut(MEDIA_META_STORE, {
    url: request.url,
    size,
    cachedAt: now,
    lastAccess: now,
  } satisfies MediaMetaRecord)

  await enforceMediaLimits(cache)
}

async function getResponseSize(response: Response): Promise<number> {
  try {
    const contentLength = response.headers.get('content-length')
    if (contentLength !== null && /^(?:0|[1-9]\d*)$/.test(contentLength)) {
      const parsed = Number(contentLength)
      if (Number.isSafeInteger(parsed)) return parsed
    }

    return (await response.clone().blob()).size || 0
  } catch {
    return 0
  }
}

async function updateMediaAccessTime(url: string): Promise<void> {
  try {
    const now = Date.now()
    const last = mediaAccessWriteBuffer.get(url) || 0
    if (now - last < 5000) return

    mediaAccessWriteBuffer.set(url, now)
    const meta = await idbGet<MediaMetaRecord>(MEDIA_META_STORE, url)
    if (meta) {
      meta.lastAccess = now
      await idbPut(MEDIA_META_STORE, meta)
    }
  } catch {
    // ignore
  }
}
