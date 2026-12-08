// @vitest-environment node

import { setImmediate } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaMetaRecord } from '../idb'
import type { FetchEventLike } from '../types'

const idbMocks = vi.hoisted(() => ({
  getMediaMetaStats: vi.fn(),
  idbDelete: vi.fn(),
  idbGet: vi.fn(),
  idbGetAll: vi.fn(),
  idbPut: vi.fn(),
  openDatabase: vi.fn(),
}))

vi.mock('../idb', () => ({ MEDIA_META_STORE: 'media-meta', ...idbMocks }))

const origin = 'https://momichan.com/'
const streamUrl = `${origin}api/v1/media/018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10/stream`
const cache = { delete: vi.fn(), keys: vi.fn(), match: vi.fn(), put: vi.fn() }
const openCache = vi.fn()
const fetchMock = vi.fn()

type Observation<T> = {
  status: 'pending' | 'fulfilled' | 'rejected'
  value?: T
  reason?: unknown
}

function observe<T>(promise: PromiseLike<T>): Observation<T> {
  const state: Observation<T> = { status: 'pending' }
  void Promise.resolve(promise).then(
    (value) => {
      state.status = 'fulfilled'
      state.value = value
    },
    (reason: unknown) => {
      state.status = 'rejected'
      state.reason = reason
    }
  )
  return state
}

// Observe settlement on the next turn without racing the product promise or a timer.
async function nextTurn(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
  await setImmediate()
}

function createFetchEvent(request: Request, registrationError?: Error) {
  const result = Promise.withResolvers<Response>()
  const lifetimes: Observation<unknown>[] = []
  const lifetimePromises: Promise<unknown>[] = []
  const waitUntil = vi.fn(function (this: FetchEventLike, promise: Promise<unknown>) {
    if (this !== event) throw new TypeError('waitUntil lost its event receiver')
    if (registrationError) throw registrationError
    lifetimes.push(observe(promise))
    lifetimePromises.push(promise)
  })
  const respondWith = vi.fn((value: Response | Promise<Response>) => result.resolve(value))
  const event = {
    request,
    preloadResponse: Promise.resolve(undefined),
    waitUntil,
    respondWith,
  } as unknown as FetchEventLike
  return {
    event,
    waitUntil,
    respondWith,
    lifetimes,
    lifetimePromises,
    response: observe(result.promise),
  }
}

function cachedMedia(body = 'cached-media'): Response {
  return new Response(body, {
    headers: { 'Content-Type': 'image/webp', 'X-Cached-At': new Date().toISOString() },
  })
}

function metadata(url: string): MediaMetaRecord {
  return { url, size: 12, cachedAt: Date.now(), lastAccess: 0 }
}

function withDestination(request: Request, destination: RequestDestination): Request {
  Object.defineProperty(request, 'destination', { value: destination })
  return request
}

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  cache.delete.mockResolvedValue(true)
  cache.keys.mockResolvedValue([])
  cache.match.mockResolvedValue(undefined)
  cache.put.mockResolvedValue(undefined)
  openCache.mockResolvedValue(cache)
  fetchMock.mockRejectedValue(new Error('unexpected network request'))
  idbMocks.idbGet.mockResolvedValue(undefined)
  idbMocks.idbPut.mockResolvedValue(undefined)
  idbMocks.getMediaMetaStats.mockResolvedValue({ count: 0, totalSize: 0 })
  vi.stubGlobal('self', { location: new URL(origin) })
  vi.stubGlobal('__SW_CACHE_VERSION__', 'media-touch-test')
  vi.stubGlobal('__SW_STARTUP_ASSETS__', [])
  vi.stubGlobal('caches', { open: openCache })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(async () => {
  await nextTurn()
  vi.unstubAllGlobals()
})

describe('fetch media cache hit lifetime', () => {
  it('registers synchronously and delivers the same cached response before get and put settle', async () => {
    const { handleFetch } = await import('../fetch')
    const request = new Request(`${origin}media/hit.webp`)
    const cached = cachedMedia()
    const openGate = Promise.withResolvers<typeof cache>()
    const getGate = Promise.withResolvers<MediaMetaRecord | undefined>()
    const putGate = Promise.withResolvers<void>()
    openCache.mockReturnValue(openGate.promise)
    cache.match.mockResolvedValue(cached)
    idbMocks.idbGet.mockReturnValue(getGate.promise)
    idbMocks.idbPut.mockReturnValue(putGate.promise)
    const captured = createFetchEvent(request)

    try {
      handleFetch(captured.event)
      expect(captured.waitUntil).toHaveBeenCalledTimes(1)
      expect(captured.respondWith).toHaveBeenCalledTimes(1)
      expect(captured.lifetimes).toHaveLength(1)
      expect(cache.match).not.toHaveBeenCalled()
      expect(idbMocks.idbGet).not.toHaveBeenCalled()

      openGate.resolve(cache)
      await nextTurn()
      expect(captured.response.status).toBe('fulfilled')
      expect(captured.response.value).toBe(cached)
      expect(await cached.text()).toBe('cached-media')
      expect(captured.lifetimes[0]?.status).toBe('pending')
      expect(idbMocks.idbGet).toHaveBeenCalledWith('media-meta', request.url)
      expect(idbMocks.idbPut).not.toHaveBeenCalled()
      expect(openCache).toHaveBeenCalledWith('hmrchan-media-media-touch-test')

      getGate.resolve(metadata(request.url))
      await nextTurn()
      expect(idbMocks.idbPut).toHaveBeenCalledTimes(1)
      expect(captured.lifetimes[0]?.status).toBe('pending')
      expect(captured.response.value).toBe(cached)

      putGate.resolve()
      await nextTurn()
      expect(captured.lifetimes[0]?.status).toBe('fulfilled')
      expect(fetchMock).not.toHaveBeenCalled()
      expect(cache.put).not.toHaveBeenCalled()
    } finally {
      openGate.resolve(cache)
      getGate.resolve(metadata(request.url))
      putGate.resolve()
      await nextTurn()
    }
  })

  it('keeps one background slot through get and put, skips busy touches, and retries the skipped URL', async () => {
    const { handleFetch } = await import('../fetch')
    const first = new Request(`${origin}media/first.webp`)
    const busy = new Request(`${origin}media/busy.webp`)
    const laterBusy = new Request(`${origin}media/later-busy.webp`)
    const firstCached = cachedMedia('first')
    const busyCached = cachedMedia('busy')
    const laterCached = cachedMedia('later')
    const entries = new Map([
      [first.url, firstCached],
      [busy.url, busyCached],
      [laterBusy.url, laterCached],
    ])
    const getGate = Promise.withResolvers<MediaMetaRecord | undefined>()
    const putGate = Promise.withResolvers<void>()
    cache.match.mockImplementation((request: Request) => Promise.resolve(entries.get(request.url)))
    idbMocks.idbGet.mockImplementation((_store, url: string) =>
      url === first.url ? getGate.promise : Promise.resolve(metadata(url))
    )
    idbMocks.idbPut.mockReturnValueOnce(putGate.promise)
    const firstEvent = createFetchEvent(first)
    const busyEvent = createFetchEvent(busy)
    const laterEvent = createFetchEvent(laterBusy)

    try {
      handleFetch(firstEvent.event)
      await nextTurn()
      expect(firstEvent.response.value).toBe(firstCached)
      expect(firstEvent.lifetimes[0]?.status).toBe('pending')

      handleFetch(busyEvent.event)
      await nextTurn()
      expect(busyEvent.response.value).toBe(busyCached)
      expect(busyEvent.lifetimes[0]?.status).toBe('fulfilled')
      expect(idbMocks.idbGet).toHaveBeenCalledTimes(1)

      getGate.resolve(metadata(first.url))
      await nextTurn()
      expect(idbMocks.idbPut).toHaveBeenCalledTimes(1)
      expect(firstEvent.lifetimes[0]?.status).toBe('pending')
      handleFetch(laterEvent.event)
      await nextTurn()
      expect(laterEvent.response.value).toBe(laterCached)
      expect(laterEvent.lifetimes[0]?.status).toBe('fulfilled')
      expect(idbMocks.idbGet).toHaveBeenCalledTimes(1)

      putGate.resolve()
      await nextTurn()
      expect(firstEvent.lifetimes[0]?.status).toBe('fulfilled')
      expect(idbMocks.idbGet).toHaveBeenCalledTimes(1)
      const retryEvent = createFetchEvent(busy)
      handleFetch(retryEvent.event)
      await nextTurn()
      expect(retryEvent.response.value).toBe(busyCached)
      expect(retryEvent.lifetimes[0]?.status).toBe('fulfilled')
      expect(idbMocks.idbGet).toHaveBeenCalledTimes(2)
      expect(idbMocks.idbGet).toHaveBeenLastCalledWith('media-meta', busy.url)
      expect(idbMocks.idbPut).toHaveBeenCalledTimes(2)
    } finally {
      getGate.resolve(metadata(first.url))
      putGate.resolve()
      await nextTurn()
    }
  })

  it.each([
    ['get', 'early'],
    ['get', 'late'],
    ['put', 'early'],
    ['put', 'late'],
  ] as const)(
    'settles lifetime and releases the slot after %s rejects %s',
    async (operation, timing) => {
      const { handleFetch } = await import('../fetch')
      const request = new Request(`${origin}media/failure.webp`)
      const cached = cachedMedia()
      const getGate = Promise.withResolvers<MediaMetaRecord | undefined>()
      const putGate = Promise.withResolvers<void>()
      const failure = new Error(`${operation} ${timing}`)
      const unhandled: unknown[] = []
      const onUnhandled = (reason: unknown) => {
        unhandled.push(reason)
      }
      process.on('unhandledRejection', onUnhandled)
      cache.match.mockResolvedValue(cached)
      idbMocks.idbGet.mockResolvedValue(metadata(request.url))
      if (operation === 'get') {
        idbMocks.idbGet.mockImplementationOnce(() =>
          timing === 'early' ? Promise.reject(failure) : getGate.promise
        )
      } else {
        idbMocks.idbPut.mockImplementationOnce(() =>
          timing === 'early' ? Promise.reject(failure) : putGate.promise
        )
      }
      const captured = createFetchEvent(request)

      try {
        handleFetch(captured.event)
        expect(captured.waitUntil).toHaveBeenCalledTimes(1)
        await nextTurn()
        expect(captured.response.value).toBe(cached)
        expect(captured.lifetimes[0]?.status).toBe(timing === 'late' ? 'pending' : 'fulfilled')
        if (timing === 'late') {
          if (operation === 'get') getGate.reject(failure)
          else putGate.reject(failure)
        }
        await nextTurn()
        expect(captured.lifetimes[0]?.status).toBe('fulfilled')
        expect(captured.response.value).toBe(cached)
        expect(unhandled).toEqual([])

        const retry = new Request(`${origin}media/after-failure.webp`)
        const callsBeforeRetry = idbMocks.idbGet.mock.calls.length
        idbMocks.idbGet.mockResolvedValue(metadata(retry.url))
        const retryEvent = createFetchEvent(retry)
        handleFetch(retryEvent.event)
        await nextTurn()
        expect(retryEvent.response.value).toBe(cached)
        expect(retryEvent.lifetimes[0]?.status).toBe('fulfilled')
        expect(idbMocks.idbGet).toHaveBeenCalledTimes(callsBeforeRetry + 1)
        expect(idbMocks.idbGet).toHaveBeenLastCalledWith('media-meta', retry.url)
        expect(unhandled).toEqual([])
      } finally {
        getGate.resolve(metadata(request.url))
        putGate.resolve()
        await nextTurn()
        process.off('unhandledRejection', onUnhandled)
      }
    }
  )

  it('keeps a direct caller without a lifetime hook waiting for get and put', async () => {
    const { cacheFirstMedia } = await import('../strategies')
    const request = new Request(`${origin}media/no-hook.webp`)
    const cached = cachedMedia()
    const getGate = Promise.withResolvers<MediaMetaRecord | undefined>()
    const putGate = Promise.withResolvers<void>()
    cache.match.mockResolvedValue(cached)
    idbMocks.idbGet.mockReturnValue(getGate.promise)
    idbMocks.idbPut.mockReturnValue(putGate.promise)

    try {
      const response = observe(cacheFirstMedia(request))
      await nextTurn()
      expect(response.status).toBe('pending')
      expect(idbMocks.idbGet).toHaveBeenCalledTimes(1)
      getGate.resolve(metadata(request.url))
      await nextTurn()
      expect(response.status).toBe('pending')
      expect(idbMocks.idbPut).toHaveBeenCalledTimes(1)
      putGate.resolve()
      await nextTurn()
      expect(response.status).toBe('fulfilled')
      expect(response.value).toBe(cached)
    } finally {
      getGate.resolve(metadata(request.url))
      putGate.resolve()
      await nextTurn()
    }
  })

  it('falls back to the same awaited touch when waitUntil registration throws', async () => {
    const { handleFetch } = await import('../fetch')
    const request = new Request(`${origin}media/closed-event.webp`)
    const cached = cachedMedia()
    const getGate = Promise.withResolvers<MediaMetaRecord | undefined>()
    const putGate = Promise.withResolvers<void>()
    cache.match.mockResolvedValue(cached)
    idbMocks.idbGet.mockReturnValue(getGate.promise)
    idbMocks.idbPut.mockReturnValue(putGate.promise)
    const captured = createFetchEvent(request, new Error('event registration closed'))

    try {
      handleFetch(captured.event)
      expect(captured.waitUntil).toHaveBeenCalledTimes(1)
      expect(captured.respondWith).toHaveBeenCalledTimes(1)
      expect(captured.lifetimes).toHaveLength(0)
      await nextTurn()
      expect(captured.response.status).toBe('pending')
      getGate.resolve(metadata(request.url))
      await nextTurn()
      expect(captured.response.status).toBe('pending')
      expect(idbMocks.idbPut).toHaveBeenCalledTimes(1)
      putGate.resolve()
      await nextTurn()
      expect(captured.response.value).toBe(cached)
      expect(idbMocks.idbGet).toHaveBeenCalledTimes(1)
      expect(idbMocks.idbPut).toHaveBeenCalledTimes(1)
    } finally {
      getGate.resolve(metadata(request.url))
      putGate.resolve()
      await nextTurn()
    }
  })

  it('delivers a miss before persistence and keeps its slot through put, metadata, and limits', async () => {
    const { handleFetch } = await import('../fetch')
    const request = new Request(`${origin}media/miss.webp`)
    const network = new Response('fresh', {
      headers: { 'Content-Type': 'image/webp', 'Content-Length': '5', 'X-Source': 'kept' },
    })
    const cacheGate = Promise.withResolvers<void>()
    const metadataGate = Promise.withResolvers<void>()
    const limitsGate = Promise.withResolvers<{ count: number; totalSize: number }>()
    fetchMock.mockResolvedValueOnce(network)
    cache.put.mockReturnValue(cacheGate.promise)
    idbMocks.idbPut.mockReturnValue(metadataGate.promise)
    idbMocks.getMediaMetaStats.mockReturnValue(limitsGate.promise)
    const captured = createFetchEvent(request)
    let busySequence = 0

    async function checkBusy() {
      const busyNetwork = new Response('busy')
      const reader = vi.spyOn(busyNetwork.body!, 'getReader')
      const clone = vi.spyOn(busyNetwork, 'clone')
      fetchMock.mockResolvedValueOnce(busyNetwork)
      const busy = createFetchEvent(new Request(`${origin}media/busy-${busySequence++}.webp`))
      handleFetch(busy.event)
      await nextTurn()
      expect(busy.response.value).toBe(busyNetwork)
      expect(busy.lifetimes[0]?.status).toBe('fulfilled')
      expect(reader).not.toHaveBeenCalled()
      expect(clone).not.toHaveBeenCalled()
      expect(cache.put).toHaveBeenCalledTimes(1)
    }

    try {
      handleFetch(captured.event)
      expect(captured.waitUntil).toHaveBeenCalledTimes(1)
      expect(captured.respondWith).toHaveBeenCalledTimes(1)
      await nextTurn()
      expect(captured.response.status).toBe('fulfilled')
      expect(captured.response.value?.headers.get('X-Source')).toBe('kept')
      expect(cache.put).not.toHaveBeenCalled()
      expect(captured.lifetimes[0]?.status).toBe('pending')
      expect(await captured.response.value?.text()).toBe('fresh')
      await nextTurn()
      expect(cache.put).toHaveBeenCalledWith(request, expect.any(Response))
      expect(idbMocks.idbPut).not.toHaveBeenCalled()
      await checkBusy()
      cacheGate.resolve()
      await nextTurn()
      expect(idbMocks.idbPut).toHaveBeenCalledWith(
        'media-meta',
        expect.objectContaining({ url: request.url, size: 5 })
      )
      expect(captured.lifetimes[0]?.status).toBe('pending')
      await checkBusy()
      metadataGate.resolve()
      await nextTurn()
      expect(idbMocks.getMediaMetaStats).toHaveBeenCalledTimes(1)
      expect(captured.lifetimes[0]?.status).toBe('pending')
      await checkBusy()
      limitsGate.resolve({ count: 0, totalSize: 0 })
      await nextTurn()
      expect(captured.lifetimes[0]?.status).toBe('fulfilled')
      expect(idbMocks.idbGet).not.toHaveBeenCalled()

      fetchMock.mockResolvedValueOnce(new Response('retry'))
      const retry = createFetchEvent(new Request(`${origin}media/retry.webp`))
      handleFetch(retry.event)
      await nextTurn()
      expect(await retry.response.value?.text()).toBe('retry')
      await nextTurn()
      expect(cache.put).toHaveBeenCalledTimes(2)
      expect(retry.lifetimes[0]?.status).toBe('fulfilled')
    } finally {
      cacheGate.resolve()
      metadataGate.resolve()
      limitsGate.resolve({ count: 0, totalSize: 0 })
      await nextTurn()
    }
  })

  it('delivers the first unknown-length bytes before EOF and caches the complete body for offline use', async () => {
    const { handleFetch } = await import('../fetch')
    const request = new Request(`${origin}media/unknown.webp`)
    let controller!: ReadableStreamDefaultController<Uint8Array>
    const source = new ReadableStream<Uint8Array>(
      {
        start(value) {
          controller = value
        },
      },
      { highWaterMark: 0 }
    )
    const network = new Response(source, { headers: { 'Content-Type': 'image/webp' } })
    const clone = vi.spyOn(network, 'clone')
    let stored: Response | undefined
    cache.put.mockImplementation(async (_request: Request, response: Response) => {
      stored = new Response(await response.arrayBuffer(), { headers: response.headers })
    })
    fetchMock.mockResolvedValueOnce(network)
    const captured = createFetchEvent(request)
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    try {
      handleFetch(captured.event)
      expect(captured.waitUntil).toHaveBeenCalledTimes(1)
      await nextTurn()
      expect(captured.response.status).toBe('fulfilled')
      expect(cache.put).not.toHaveBeenCalled()
      reader = captured.response.value!.body!.getReader()
      const first = observe(reader.read())
      controller.enqueue(new Uint8Array([1, 2]))
      await nextTurn()
      expect(first.value).toEqual({ done: false, value: new Uint8Array([1, 2]) })
      expect(captured.lifetimes[0]?.status).toBe('pending')
      expect(cache.put).not.toHaveBeenCalled()
      controller.enqueue(new Uint8Array([3, 4, 5]))
      controller.close()
      expect(await reader.read()).toEqual({ done: false, value: new Uint8Array([3, 4, 5]) })
      expect((await reader.read()).done).toBe(true)
      await Promise.all(captured.lifetimePromises)
      await nextTurn()
      expect(captured.lifetimes[0]?.status).toBe('fulfilled')
      expect(clone).not.toHaveBeenCalled()
      expect(idbMocks.idbPut).toHaveBeenCalledWith(
        'media-meta',
        expect.objectContaining({ url: request.url, size: 5 })
      )
      expect(stored?.headers.get('X-Cached-At')).toBeTruthy()
      cache.match.mockImplementation(async () => stored?.clone())
      fetchMock.mockRejectedValue(new Error('offline'))
      const offline = createFetchEvent(request)
      handleFetch(offline.event)
      await nextTurn()
      expect(new Uint8Array(await offline.response.value!.arrayBuffer())).toEqual(
        new Uint8Array([1, 2, 3, 4, 5])
      )
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } finally {
      try {
        controller.close()
      } catch {
        /* The source may already be closed. */
      }
      await reader?.cancel()
      reader?.releaseLock()
      await nextTurn()
    }
  })

  it.each(['missing hook', 'registration throws'] as const)(
    'keeps the awaited miss fallback with %s',
    async (mode) => {
      const { cacheFirstMedia } = await import('../strategies')
      const network = new Response('fresh', { headers: { 'Content-Length': '5' } })
      const put = Promise.withResolvers<void>()
      const metadata = Promise.withResolvers<void>()
      const limits = Promise.withResolvers<{ count: number; totalSize: number }>()
      fetchMock.mockResolvedValueOnce(network)
      cache.put.mockReturnValue(put.promise)
      idbMocks.idbPut.mockReturnValue(metadata.promise)
      idbMocks.getMediaMetaStats.mockReturnValue(limits.promise)
      const waitUntil =
        mode === 'missing hook'
          ? undefined
          : () => {
              throw new Error('registration closed')
            }
      try {
        const response = observe(
          cacheFirstMedia(
            new Request(`${origin}media/fallback.webp`),
            waitUntil ? { waitUntil } : {}
          )
        )
        await nextTurn()
        expect(response.status).toBe('pending')
        put.resolve()
        await nextTurn()
        expect(response.status).toBe('pending')
        expect(idbMocks.idbPut).toHaveBeenCalledTimes(1)
        metadata.resolve()
        await nextTurn()
        expect(response.status).toBe('pending')
        expect(idbMocks.getMediaMetaStats).toHaveBeenCalledTimes(1)
        limits.resolve({ count: 0, totalSize: 0 })
        await nextTurn()
        expect(response.value).toBe(network)
        expect(await network.text()).toBe('fresh')
      } finally {
        put.resolve()
        metadata.resolve()
        limits.resolve({ count: 0, totalSize: 0 })
        await nextTurn()
      }
    }
  )

  it.each([
    ['avatar', `${origin}avatars/member`, '' as RequestDestination],
    ['image stream', streamUrl, 'image' as RequestDestination],
  ] as const)(
    'registers background hit work for the %s route',
    async (_route, url, destination) => {
      const { handleFetch } = await import('../fetch')
      const request = withDestination(new Request(url), destination)
      const cached = cachedMedia()
      const gate = Promise.withResolvers<MediaMetaRecord | undefined>()
      cache.match.mockResolvedValue(cached)
      idbMocks.idbGet.mockReturnValue(gate.promise)
      const captured = createFetchEvent(request)

      try {
        handleFetch(captured.event)
        expect(captured.waitUntil).toHaveBeenCalledTimes(1)
        expect(captured.respondWith).toHaveBeenCalledTimes(1)
        await nextTurn()
        expect(captured.response.value).toBe(cached)
        expect(captured.lifetimes[0]?.status).toBe('pending')
        expect(idbMocks.idbGet).toHaveBeenCalledWith('media-meta', request.url)
        expect(fetchMock).not.toHaveBeenCalled()
      } finally {
        gate.resolve(metadata(request.url))
        await nextTurn()
      }
    }
  )

  it.each<[string, RequestInit, RequestDestination]>([
    ['range', { headers: { Range: 'bytes=0-1023' } }, 'image'],
    ['empty range', { headers: { Range: '' } }, 'image'],
    ['authorization', { headers: { Authorization: 'Bearer fixture' } }, 'image'],
    ['empty authorization', { headers: { Authorization: '' } }, 'image'],
    ['auth cookie', { headers: { Cookie: 'refresh_token=fixture' } }, 'image'],
    ['preference cookie', { headers: { Cookie: 'preference=light' } }, 'image'],
    ['empty cookie', { headers: { Cookie: '' } }, 'image'],
    ['HEAD method', { method: 'HEAD' }, 'image'],
    ['POST method', { method: 'POST', body: 'fixture' }, 'image'],
    ['empty destination', {}, ''],
    ['video destination', {}, 'video'],
    ['audio destination', {}, 'audio'],
  ])(
    'leaves a stream with %s to native browser fetching without worker work',
    async (_case, init, destination) => {
      const { handleFetch } = await import('../fetch')
      const request = withDestination(new Request(streamUrl, init), destination)
      const captured = createFetchEvent(request)

      expect(handleFetch(captured.event)).toBeUndefined()
      expect(captured.respondWith).not.toHaveBeenCalled()
      expect(captured.waitUntil).not.toHaveBeenCalled()
      await nextTurn()
      expect(captured.respondWith).not.toHaveBeenCalled()
      expect(captured.waitUntil).not.toHaveBeenCalled()
      expect(captured.lifetimes).toEqual([])
      expect(captured.lifetimePromises).toEqual([])
      expect(fetchMock).not.toHaveBeenCalled()
      expect(openCache).not.toHaveBeenCalled()
      for (const operation of Object.values(cache)) {
        expect(operation).not.toHaveBeenCalled()
      }
      for (const operation of Object.values(idbMocks)) {
        expect(operation).not.toHaveBeenCalled()
      }
    }
  )

  it('retains navigation handling when a stream URL is opened as a document', async () => {
    const { handleFetch } = await import('../fetch')
    const request = withDestination(new Request(streamUrl), 'document')
    Object.defineProperty(request, 'mode', { value: 'navigate' })
    const network = new Response('<!doctype html><title>Stream document</title>')
    fetchMock.mockResolvedValue(network)
    const captured = createFetchEvent(request)

    handleFetch(captured.event)
    expect(captured.respondWith).toHaveBeenCalledTimes(1)
    await nextTurn()
    expect(captured.response.value).toBe(network)
    expect(fetchMock.mock.calls.map(([calledRequest]) => calledRequest)).toEqual([request])
  })

  it('keeps the eligible image stream failure response instead of a placeholder', async () => {
    const { handleFetch } = await import('../fetch')
    const request = withDestination(new Request(streamUrl), 'image')
    const captured = createFetchEvent(request)

    handleFetch(captured.event)
    await nextTurn()
    expect(captured.response.status).toBe('fulfilled')
    expect(captured.response.value?.status).toBe(503)
    expect(captured.response.value?.headers.get('Content-Type')).toContain('text/plain')
    expect(await captured.response.value?.text()).toBe('Media unavailable')
    expect(captured.lifetimes[0]?.status).toBe('fulfilled')
    expect(cache.put).not.toHaveBeenCalled()
  })

  it('does not cache a non-image response for an eligible image stream', async () => {
    const { handleFetch } = await import('../fetch')
    const request = withDestination(new Request(streamUrl), 'image')
    const network = new Response('{}', { headers: { 'Content-Type': 'application/json' } })
    fetchMock.mockResolvedValue(network)
    const captured = createFetchEvent(request)

    handleFetch(captured.event)
    await nextTurn()
    expect(captured.response.value).toBe(network)
    expect(captured.lifetimes[0]?.status).toBe('fulfilled')
    expect(cache.put).not.toHaveBeenCalled()
    expect(idbMocks.idbPut).not.toHaveBeenCalled()
  })
})
