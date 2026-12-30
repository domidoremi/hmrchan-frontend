import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FetchEventLike } from '../types'

const NativeRequest = globalThis.Request

class ServiceWorkerRequest extends NativeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === 'string' ? new URL(input, 'https://momichan.com/') : input, init)
  }
}

const idbMocks = vi.hoisted(() => ({
  getMediaMetaStats: vi.fn(),
  idbDelete: vi.fn(),
  idbGet: vi.fn(),
  idbGetAll: vi.fn(),
  idbPut: vi.fn(),
  openDatabase: vi.fn(),
}))

vi.mock('../idb', () => ({
  MEDIA_META_STORE: 'media-meta',
  ...idbMocks,
}))

async function loadStrategies() {
  vi.resetModules()
  vi.stubGlobal('__SW_CACHE_VERSION__', 'test-v1')
  vi.stubGlobal('__SW_STARTUP_ASSETS__', [])
  return import('../strategies')
}

const runtimeStrategyNames = ['static', 'media', 'post', 'api'] as const
type RuntimeStrategyName = (typeof runtimeStrategyNames)[number]
const contentStrategyNames = ['post', 'api'] as const

function contentRequest(name: (typeof contentStrategyNames)[number], alternate = false): Request {
  return new Request(
    name === 'post'
      ? `https://momichan.com/api/v1/posts/${alternate ? '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a11' : '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10'}`
      : `https://momichan.com/api/v1/${alternate ? 'authors' : 'posts'}`
  )
}

function cachedContent(): Response {
  return new Response('previously-public-content', {
    headers: { 'X-Cached-At': new Date(Date.now() - 360000).toISOString() },
  })
}

function apiPageRequest(page: number, headers?: HeadersInit): Request {
  return new Request(
    `https://momichan.com/api/v1/posts?page=${page}&limit=20`,
    headers ? { headers } : undefined
  )
}

function createMemoryCache() {
  const entries = new Map<Request, Response>()
  const toRequest = (input: RequestInfo): Request =>
    typeof input === 'string' ? new Request(input) : input
  const matchingKeys = (input: RequestInfo): Request[] => {
    const request = toRequest(input)
    return [...entries].flatMap(([key, response]) => {
      const vary = response.headers.get('Vary')?.split(',') ?? []
      const matches =
        key.url === request.url &&
        key.method === request.method &&
        vary.every(
          (header) => key.headers.get(header.trim()) === request.headers.get(header.trim())
        )
      return matches ? [key] : []
    })
  }
  const cache = {
    delete: vi.fn(async (input: RequestInfo) => {
      const keys = matchingKeys(input)
      for (const key of keys) entries.delete(key)
      return keys.length > 0
    }),
    keys: vi.fn(async () => [...entries.keys()].map((request) => request.clone())),
    match: vi.fn(async (input: RequestInfo) => {
      const key = matchingKeys(input)[0]
      return key ? entries.get(key)?.clone() : undefined
    }),
    put: vi.fn(async (input: RequestInfo, response: Response) => {
      for (const key of matchingKeys(input)) entries.delete(key)
      entries.set(toRequest(input).clone(), response.clone())
    }),
  }

  return {
    cache,
    entries,
    seed(request: Request, response = cachedContent()) {
      entries.set(request.clone(), response.clone())
    },
  }
}

async function runRuntimeStrategy(name: RuntimeStrategyName): Promise<Response> {
  const strategies = await loadStrategies()
  if (name === 'static') {
    return strategies.cacheFirst(new Request('https://momichan.com/assets/app.js'), 'static')
  }
  if (name === 'media') {
    return strategies.cacheFirstMedia(new Request('https://momichan.com/image.webp'))
  }
  if (name === 'post') {
    return strategies.staleWhileRevalidatePost(
      new Request('https://momichan.com/api/v1/posts/018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10')
    )
  }
  return strategies.networkFirstApi(new Request('https://momichan.com/api/v1/posts'))
}

describe('service worker cache strategies', () => {
  const cache = {
    delete: vi.fn(),
    keys: vi.fn(),
    match: vi.fn(),
    put: vi.fn(),
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('Request', ServiceWorkerRequest)
    vi.stubGlobal('caches', {
      open: vi.fn().mockResolvedValue(cache),
      keys: vi.fn().mockResolvedValue([]),
      delete: vi.fn(),
    })
    cache.match.mockResolvedValue(undefined)
    cache.put.mockResolvedValue(undefined)
    cache.keys.mockResolvedValue([])
    cache.delete.mockResolvedValue(true)
    idbMocks.getMediaMetaStats.mockResolvedValue({ count: 0, totalSize: 0 })
    idbMocks.idbGet.mockResolvedValue(undefined)
    idbMocks.idbPut.mockResolvedValue(undefined)
  })

  it.each(runtimeStrategyNames)(
    'returns the network response for %s when Cache Storage cannot open',
    async (name) => {
      vi.mocked(caches.open).mockRejectedValue(new DOMException('disabled', 'SecurityError'))
      const source = new Response('network-resource', {
        headers: { 'Content-Type': 'text/javascript', 'X-Network-Response': 'preserved' },
      })
      const fetchResource = vi.fn().mockResolvedValue(source)
      vi.stubGlobal('fetch', fetchResource)

      const response = await runRuntimeStrategy(name)

      expect(response).toBe(source)
      expect(await response.text()).toBe('network-resource')
      expect(response.headers.get('X-Network-Response')).toBe('preserved')
      expect(fetchResource).toHaveBeenCalledOnce()
      expect(cache.put).not.toHaveBeenCalled()
    }
  )

  it.each(['static', 'media', 'post'] as const)(
    'fetches %s when the cache lookup fails',
    async (name) => {
      cache.match.mockRejectedValue(new Error('cache read failed'))
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('network-resource')))

      const response = await runRuntimeStrategy(name)

      expect(response.status).toBe(200)
      expect(await response.text()).toBe('network-resource')
      expect(cache.match).toHaveBeenCalledOnce()
    }
  )

  it.each(runtimeStrategyNames)(
    'preserves a successful %s response when writing the cache exceeds quota',
    async (name) => {
      cache.put.mockRejectedValue(new DOMException('quota exhausted', 'QuotaExceededError'))
      const source = new Response('network-resource')
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(source))

      const response = await runRuntimeStrategy(name)

      expect(response).toBe(source)
      expect(await response.text()).toBe('network-resource')
      expect(cache.put).toHaveBeenCalledOnce()
    }
  )

  it.each(
    runtimeStrategyNames.flatMap((name) =>
      (['open', 'match'] as const).map((operation) => ({ name, operation }))
    )
  )(
    'returns a controlled offline response for $name after cache $operation fails',
    async ({ name, operation }) => {
      if (operation === 'open') {
        vi.mocked(caches.open).mockRejectedValue(new Error('cache unavailable'))
      } else {
        cache.match.mockRejectedValue(new Error('cache read failed'))
      }
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

      const response = await runRuntimeStrategy(name)

      const expected = {
        static: { status: 503, contentType: 'text/plain;charset=UTF-8', text: 'Offline' },
        media: { status: 200, contentType: 'image/svg+xml', text: 'Image unavailable' },
        post: { status: 503, contentType: 'application/json', text: '帖子数据不可用' },
        api: { status: 503, contentType: 'application/json', text: 'Offline' },
      }[name]
      expect(response.status).toBe(expected.status)
      expect(response.headers.get('Content-Type')).toBe(expected.contentType)
      expect(await response.text()).toContain(expected.text)
    }
  )

  it.each(['media', 'post'] as const)(
    'refetches an expired %s entry even when cache deletion fails',
    async (name) => {
      cache.match.mockResolvedValue(
        new Response('expired-resource', {
          headers: { 'X-Cached-At': new Date(Date.now() - 8 * 86400000).toISOString() },
        })
      )
      cache.delete.mockRejectedValue(new Error('cache deletion failed'))
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('network-resource')))

      const response = await runRuntimeStrategy(name)

      expect(await response.text()).toBe('network-resource')
      expect(cache.delete).toHaveBeenCalledOnce()
    }
  )

  it('rejects an expired offline API entry even when cache deletion fails', async () => {
    cache.match.mockResolvedValue(
      new Response('expired-resource', {
        headers: { 'X-Cached-At': new Date(Date.now() - 8 * 86400000).toISOString() },
      })
    )
    cache.delete.mockRejectedValue(new Error('cache deletion failed'))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))

    expect((await runRuntimeStrategy('api')).status).toBe(503)
    expect(cache.delete).toHaveBeenCalledOnce()
  })

  describe.each(contentStrategyNames)('%s network response order', (name) => {
    it.each([
      { change: 'refresh', status: 200, expected: 'newer' },
      { change: 'deletion', status: 410, expected: undefined },
      { change: 'no-store', status: 200, expected: undefined },
      { change: 'server error', status: 503, expected: 'older' },
      { change: 'different language', status: 200, expected: 'older' },
      { change: 'different query', status: 200, expected: 'older' },
    ])(
      'keeps the right offline entry after a faster $change',
      async ({ change, status, expected }) => {
        const memory = createMemoryCache()
        vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
        const url = contentRequest(name).url
        const request = new Request(url, { headers: { 'Accept-Language': 'zh' } })
        const next = new Request(change === 'different query' ? url + '?page=2' : url, {
          headers: { 'Accept-Language': change === 'different language' ? 'en' : 'zh' },
        })
        const started = Promise.withResolvers<void>()
        const delayed = Promise.withResolvers<Response>()
        const earlier = new Response('older', { headers: { Vary: 'Accept-Language' } })
        const later = new Response('newer', {
          status,
          headers: {
            Vary: 'Accept-Encoding, Accept-Language',
            'Cache-Control': change === 'no-store' ? 'no-store' : 'public',
          },
        })
        vi.stubGlobal(
          'fetch',
          vi
            .fn()
            .mockImplementationOnce(() => {
              started.resolve()
              return delayed.promise
            })
            .mockResolvedValueOnce(later)
            .mockRejectedValue(new Error('offline'))
        )
        const strategies = await loadStrategies()
        const run =
          name === 'post' ? strategies.staleWhileRevalidatePost : strategies.networkFirstApi

        const pending = run(request)
        await started.promise
        expect(await run(next)).toBe(later)
        delayed.resolve(earlier)
        expect(await pending).toBe(earlier)

        const offline = await run(request)
        expect(offline.status).toBe(expected ? 200 : 503)
        expect(offline.ok ? await offline.text() : undefined).toBe(expected)
        const independent = change === 'different language' || change === 'different query'
        expect(await (await memory.cache.match(next))?.text()).toBe(
          independent ? 'newer' : expected
        )
      }
    )
  })

  describe.each(contentStrategyNames)('%s request cancellation', (name) => {
    it('aborts the fetch and keeps a newer cache entry if the old response arrives late', async () => {
      const memory = createMemoryCache()
      vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
      const controller = new AbortController()
      const current = contentRequest(name)
      const old = new Request(current, { signal: controller.signal })
      const started = Promise.withResolvers<void>()
      const delayed = Promise.withResolvers<Response>()
      const fetchResource = vi
        .fn<typeof fetch>()
        .mockImplementationOnce(() => {
          started.resolve()
          return delayed.promise
        })
        .mockResolvedValueOnce(new Response('newer'))
      vi.stubGlobal('fetch', fetchResource)
      const strategies = await loadStrategies()
      const run = name === 'post' ? strategies.staleWhileRevalidatePost : strategies.networkFirstApi

      const previous = run(old)
      await started.promise
      controller.abort()
      await run(current)
      delayed.resolve(new Response('older'))
      await previous

      expect.soft(fetchResource.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
      expect(await (await memory.cache.match(current))?.text()).toBe('newer')
      expect(memory.cache.put).toHaveBeenCalledOnce()
    })

    it('propagates a cancelled fetch instead of falling back to stale content', async () => {
      const controller = new AbortController()
      const request = new Request(contentRequest(name), { signal: controller.signal })
      cache.match.mockResolvedValue(cachedContent())
      const cancellation = new DOMException('Cancelled', 'AbortError')
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          controller.abort()
          throw cancellation
        })
      )
      const strategies = await loadStrategies()
      const run = name === 'post' ? strategies.staleWhileRevalidatePost : strategies.networkFirstApi

      await expect(run(request)).rejects.toBe(cancellation)
      expect(cache.put).not.toHaveBeenCalled()
    })

    it('still invalidates a previously public entry on a late no-store response', async () => {
      const controller = new AbortController()
      const request = new Request(contentRequest(name), { signal: controller.signal })
      cache.match.mockResolvedValue(cachedContent())
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          controller.abort()
          return new Response('restricted', { headers: { 'Cache-Control': 'no-store' } })
        })
      )
      const strategies = await loadStrategies()
      const run = name === 'post' ? strategies.staleWhileRevalidatePost : strategies.networkFirstApi

      await run(request)
      expect(cache.delete).toHaveBeenCalledOnce()
      expect(cache.put).not.toHaveBeenCalled()
    })

    it('keeps the body deadline after receiving headers without native signal helpers', async () => {
      const strategies = await loadStrategies()
      const run = name === 'post' ? strategies.staleWhileRevalidatePost : strategies.networkFirstApi
      const request = contentRequest(name)
      const originalSignal = AbortSignal
      const fetchResource = vi.fn<typeof fetch>().mockResolvedValue(new Response('body'))
      vi.stubGlobal('fetch', fetchResource)
      vi.useFakeTimers()
      try {
        vi.stubGlobal('AbortSignal', {})
        await run(request)
        const signal = fetchResource.mock.calls[0]?.[1]?.signal
        await vi.advanceTimersByTimeAsync((name === 'post' ? 10000 : 5000) - 1)
        expect(signal?.aborted).toBe(false)
        await vi.advanceTimersByTimeAsync(1)
        expect(signal?.aborted).toBe(true)
      } finally {
        vi.stubGlobal('AbortSignal', originalSignal)
        vi.useRealTimers()
      }
    })
  })

  it('cancels an API write while it is queued behind another response', async () => {
    const controller = new AbortController()
    const request = new Request(apiPageRequest(2), { signal: controller.signal })
    const blocked = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    cache.put.mockImplementationOnce(() => {
      blocked.resolve()
      return release.promise
    })
    const queued = Promise.withResolvers<void>()
    const source = new Response('second')
    const clone = source.clone.bind(source)
    vi.spyOn(source, 'clone').mockImplementation(() => {
      queued.resolve()
      return clone()
    })
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(new Response('first')).mockResolvedValueOnce(source)
    )
    const { networkFirstApi } = await loadStrategies()

    const blocker = networkFirstApi(apiPageRequest(1))
    await blocked.promise
    const pending = networkFirstApi(request)
    await queued.promise
    controller.abort()
    release.resolve()
    await Promise.all([pending, blocker])

    expect(cache.put).toHaveBeenCalledOnce()
  })

  it('does not start a network request for a fresh post cache hit', async () => {
    cache.match.mockResolvedValue(
      new Response('fresh', { headers: { 'X-Cached-At': new Date().toISOString() } })
    )
    vi.stubGlobal('fetch', vi.fn())
    const { staleWhileRevalidatePost } = await loadStrategies()
    expect(await (await staleWhileRevalidatePost(contentRequest('post'))).text()).toBe('fresh')
    expect(fetch).not.toHaveBeenCalled()
  })

  describe('API cache capacity', () => {
    it.each(['serial', 'concurrent'] as const)(
      'retains the newest 100 query variants after 150 %s requests',
      async (mode) => {
        const memory = createMemoryCache()
        vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
        const requests = Array.from({ length: 150 }, (_, index) => apiPageRequest(index + 1))
        const sources = new Map(requests.map((request) => [request.url, new Response(request.url)]))
        const fetchResource = vi.fn(async (request: Request) => sources.get(request.url)!)
        vi.stubGlobal('fetch', fetchResource)
        const { networkFirstApi } = await loadStrategies()

        const responses: Response[] = []
        if (mode === 'serial') {
          for (const request of requests) {
            responses.push(await networkFirstApi(request))
          }
        } else {
          responses.push(
            ...(await Promise.all(requests.map((request) => networkFirstApi(request))))
          )
        }
        responses.forEach((response, index) => {
          expect(response).toBe(sources.get(requests[index]!.url))
        })

        expect([...memory.entries.keys()].map((request) => request.url)).toEqual(
          requests.slice(50).map((request) => request.url)
        )
        fetchResource.mockRejectedValue(new Error('offline'))
        expect((await networkFirstApi(requests[0]!)).status).toBe(503)
        const retained = await networkFirstApi(requests[50]!)
        expect(await retained.text()).toBe(requests[50]!.url)
        expect(retained.headers.get('X-From-Cache')).toBe('true')
      }
    )

    it('fetches concurrently while serializing the complete put, keys and trim sequence', async () => {
      const memory = createMemoryCache()
      for (let page = 1; page <= 100; page += 1) memory.seed(apiPageRequest(page))
      vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
      const keysStarted = Promise.withResolvers<void>()
      const releaseKeys = Promise.withResolvers<void>()
      const deleteStarted = Promise.withResolvers<void>()
      const releaseDelete = Promise.withResolvers<void>()
      const secondCloned = Promise.withResolvers<void>()
      const readKeys = memory.cache.keys.getMockImplementation()!
      const deleteEntry = memory.cache.delete.getMockImplementation()!
      memory.cache.keys.mockImplementationOnce(async () => {
        keysStarted.resolve()
        await releaseKeys.promise
        return readKeys()
      })
      memory.cache.delete.mockImplementationOnce(async (request) => {
        deleteStarted.resolve()
        await releaseDelete.promise
        return deleteEntry(request)
      })
      const firstSource = new Response('first-network')
      const secondSource = new Response('second-network')
      const cloneSecond = secondSource.clone.bind(secondSource)
      vi.spyOn(secondSource, 'clone').mockImplementation(() => {
        secondCloned.resolve()
        return cloneSecond()
      })
      const fetchResource = vi
        .fn()
        .mockResolvedValueOnce(firstSource)
        .mockResolvedValueOnce(secondSource)
      vi.stubGlobal('fetch', fetchResource)
      const { networkFirstApi } = await loadStrategies()

      const first = networkFirstApi(apiPageRequest(101))
      await keysStarted.promise
      const second = networkFirstApi(apiPageRequest(102))
      await secondCloned.promise
      expect(fetchResource).toHaveBeenCalledTimes(2)
      expect(memory.cache.put).toHaveBeenCalledOnce()
      releaseKeys.resolve()
      await deleteStarted.promise
      expect(memory.cache.put).toHaveBeenCalledOnce()
      releaseDelete.resolve()

      const responses = await Promise.all([first, second])
      expect(responses[0]).toBe(firstSource)
      expect(responses[1]).toBe(secondSource)
      expect(memory.cache.put).toHaveBeenCalledTimes(2)
      expect(memory.entries.size).toBe(100)
    })

    it.each(['keys', 'delete'] as const)(
      'isolates API reads and queued writes after %s rejects without disabling other namespaces',
      async (operation) => {
        const memory = createMemoryCache()
        for (let page = 1; page <= 100; page += 1) memory.seed(apiPageRequest(page))
        const other = createMemoryCache()
        other.seed(contentRequest('post'))
        other.seed(new Request('https://momichan.com/assets/app.js'))
        other.seed(new Request('https://momichan.com/image.webp'))
        vi.mocked(caches.open).mockImplementation(async (name) => {
          return (name.startsWith('hmrchan-api-') ? memory.cache : other.cache) as unknown as Cache
        })
        const maintenanceStarted = Promise.withResolvers<void>()
        const maintenance = Promise.withResolvers<void>()
        const secondCloned = Promise.withResolvers<void>()
        if (operation === 'keys') {
          memory.cache.keys.mockImplementationOnce(async () => {
            maintenanceStarted.resolve()
            await maintenance.promise
            return []
          })
        } else {
          memory.cache.delete.mockImplementationOnce(async () => {
            maintenanceStarted.resolve()
            await maintenance.promise
            return true
          })
        }
        const sources = ['first', 'second', 'later'].map(
          (name) =>
            new Response(`${name}-network`, {
              status: 201,
              statusText: 'Created',
              headers: { 'X-Network-Response': name },
            })
        )
        const secondSource = sources[1]!
        const cloneSecond = secondSource.clone.bind(secondSource)
        vi.spyOn(secondSource, 'clone').mockImplementation(() => {
          secondCloned.resolve()
          return cloneSecond()
        })
        const fetchResource = vi
          .fn()
          .mockResolvedValueOnce(sources[0])
          .mockResolvedValueOnce(sources[1])
          .mockRejectedValue(new Error('offline'))
        vi.stubGlobal('fetch', fetchResource)
        const strategies = await loadStrategies()

        const first = strategies.networkFirstApi(apiPageRequest(101))
        await maintenanceStarted.promise
        const second = strategies.networkFirstApi(apiPageRequest(102))
        await secondCloned.promise
        maintenance.reject(new Error('cache maintenance failed'))
        const responses = await Promise.all([first, second])
        for (const [index, response] of responses.entries()) {
          expect(response).toBe(sources[index])
          expect(response.status).toBe(201)
          expect(response.statusText).toBe('Created')
          expect(response.headers.get('X-Network-Response')).toBe(index === 0 ? 'first' : 'second')
          expect(await response.text()).toBe(index === 0 ? 'first-network' : 'second-network')
        }
        expect(memory.cache.put).toHaveBeenCalledOnce()
        fetchResource.mockResolvedValueOnce(sources[2])
        expect(await strategies.networkFirstApi(apiPageRequest(103))).toBe(sources[2])
        expect(memory.cache.put).toHaveBeenCalledOnce()
        expect((await strategies.networkFirstApi(apiPageRequest(1))).status).toBe(503)
        expect(memory.cache.match).not.toHaveBeenCalled()

        expect(
          await (await strategies.staleWhileRevalidatePost(contentRequest('post'))).text()
        ).toBe('previously-public-content')
        expect(
          await (
            await strategies.cacheFirst(new Request('https://momichan.com/assets/app.js'), 'static')
          ).text()
        ).toBe('previously-public-content')
        expect(
          await (
            await strategies.cacheFirstMedia(new Request('https://momichan.com/image.webp'))
          ).text()
        ).toBe('previously-public-content')
      }
    )

    it('recovers the write queue and keeps offline reuse after a put rejection', async () => {
      const memory = createMemoryCache()
      for (let page = 1; page <= 100; page += 1) memory.seed(apiPageRequest(page))
      vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
      const putStarted = Promise.withResolvers<void>()
      const put = Promise.withResolvers<void>()
      const secondCloned = Promise.withResolvers<void>()
      memory.cache.put.mockImplementationOnce(async () => {
        putStarted.resolve()
        await put.promise
      })
      const firstSource = new Response('first-network')
      const secondSource = new Response('second-network')
      const cloneSecond = secondSource.clone.bind(secondSource)
      vi.spyOn(secondSource, 'clone').mockImplementation(() => {
        secondCloned.resolve()
        return cloneSecond()
      })
      const fetchResource = vi
        .fn()
        .mockResolvedValueOnce(firstSource)
        .mockResolvedValueOnce(secondSource)
        .mockRejectedValue(new Error('offline'))
      vi.stubGlobal('fetch', fetchResource)
      const { networkFirstApi } = await loadStrategies()

      const first = networkFirstApi(apiPageRequest(101))
      await putStarted.promise
      const second = networkFirstApi(apiPageRequest(102))
      await secondCloned.promise
      put.reject(new DOMException('quota exhausted', 'QuotaExceededError'))
      const responses = await Promise.all([first, second])
      expect(responses[0]).toBe(firstSource)
      expect(responses[1]).toBe(secondSource)
      expect(memory.cache.put).toHaveBeenCalledTimes(2)
      expect(memory.entries.size).toBe(100)
      expect(await (await networkFirstApi(apiPageRequest(102))).text()).toBe('second-network')
    })

    it.each(
      (['put', 'keys'] as const).flatMap((operation) =>
        (['403', 'private', 'no-store'] as const).map((restriction) => ({ operation, restriction }))
      )
    )(
      'keeps a $restriction invalidation after earlier writes blocked in $operation',
      async ({ operation, restriction }) => {
        const memory = createMemoryCache()
        const request = apiPageRequest(2)
        memory.seed(request)
        vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
        const blocked = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        const publicCloned = Promise.withResolvers<void>()
        const restrictedClassified = Promise.withResolvers<void>()
        if (operation === 'put') {
          const putEntry = memory.cache.put.getMockImplementation()!
          memory.cache.put.mockImplementationOnce(async (key, response) => {
            blocked.resolve()
            await release.promise
            await putEntry(key, response)
          })
        } else {
          const readKeys = memory.cache.keys.getMockImplementation()!
          memory.cache.keys.mockImplementationOnce(async () => {
            blocked.resolve()
            await release.promise
            return readKeys()
          })
        }
        const blockerSource = new Response('blocker-network')
        const publicSource = new Response('previously-public-network')
        const clonePublic = publicSource.clone.bind(publicSource)
        vi.spyOn(publicSource, 'clone').mockImplementation(() => {
          publicCloned.resolve()
          return clonePublic()
        })
        const restrictedSource = new Response('restricted-network-content', {
          status: restriction === '403' ? 403 : 200,
          headers: {
            'Cache-Control': restriction === '403' ? 'public, max-age=0' : restriction,
            'X-Network-Response': 'preserved',
          },
        })
        const getHeader = restrictedSource.headers.get.bind(restrictedSource.headers)
        vi.spyOn(restrictedSource.headers, 'get').mockImplementation((name) => {
          if (name.toLowerCase() === 'cache-control') restrictedClassified.resolve()
          return getHeader(name)
        })
        const fetchResource = vi
          .fn()
          .mockResolvedValueOnce(blockerSource)
          .mockResolvedValueOnce(publicSource)
          .mockResolvedValueOnce(restrictedSource)
          .mockRejectedValue(new Error('offline'))
        vi.stubGlobal('fetch', fetchResource)
        const { networkFirstApi } = await loadStrategies()

        const blocker = networkFirstApi(apiPageRequest(1))
        await blocked.promise
        const publicWrite = networkFirstApi(request)
        await publicCloned.promise
        const invalidation = networkFirstApi(request)
        await restrictedClassified.promise
        release.resolve()
        const responses = await Promise.all([blocker, publicWrite, invalidation])

        expect(responses).toEqual([blockerSource, publicSource, restrictedSource])
        expect(responses[2]).toBe(restrictedSource)
        expect(restrictedSource.headers.get('X-Network-Response')).toBe('preserved')
        expect(await restrictedSource.text()).toBe('restricted-network-content')
        expect([...memory.entries.keys()].some((key) => key.url === request.url)).toBe(false)
        expect((await networkFirstApi(request)).status).toBe(503)
      }
    )

    it('waits for a queued invalidation before reusing an API entry offline', async () => {
      const memory = createMemoryCache()
      const request = apiPageRequest(2)
      memory.seed(request)
      vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
      const blocked = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const classified = Promise.withResolvers<void>()
      const offlineStarted = Promise.withResolvers<void>()
      const offlineFetch = Promise.withResolvers<Response>()
      const readKeys = memory.cache.keys.getMockImplementation()!
      memory.cache.keys.mockImplementationOnce(async () => {
        blocked.resolve()
        await release.promise
        return readKeys()
      })
      const restrictedSource = new Response('restricted-network-content', { status: 403 })
      const getHeader = restrictedSource.headers.get.bind(restrictedSource.headers)
      vi.spyOn(restrictedSource.headers, 'get').mockImplementation((name) => {
        if (name.toLowerCase() === 'cache-control') classified.resolve()
        return getHeader(name)
      })
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(new Response('blocker-network'))
          .mockResolvedValueOnce(restrictedSource)
          .mockImplementationOnce(() => {
            offlineStarted.resolve()
            return offlineFetch.promise
          })
      )
      const { networkFirstApi } = await loadStrategies()

      const blocker = networkFirstApi(apiPageRequest(1))
      await blocked.promise
      const invalidation = networkFirstApi(request)
      await classified.promise
      const offline = networkFirstApi(request)
      await offlineStarted.promise
      offlineFetch.reject(new Error('offline'))
      await Promise.resolve()
      const matchesBeforeRelease = memory.cache.match.mock.calls.length
      release.resolve()
      const [, restricted, unavailable] = await Promise.all([blocker, invalidation, offline])

      expect(matchesBeforeRelease).toBe(0)
      expect(restricted).toBe(restrictedSource)
      expect(unavailable.status).toBe(503)
      expect([...memory.entries.keys()].some((key) => key.url === request.url)).toBe(false)
    })

    it('reads a preceding queued refresh before deciding whether an API entry expired', async () => {
      const memory = createMemoryCache()
      const request = apiPageRequest(2)
      memory.seed(
        request,
        new Response('expired-public-content', {
          headers: { 'X-Cached-At': new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString() },
        })
      )
      vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
      const blocked = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const freshCloned = Promise.withResolvers<void>()
      const offlineStarted = Promise.withResolvers<void>()
      const offlineFetch = Promise.withResolvers<Response>()
      const readKeys = memory.cache.keys.getMockImplementation()!
      memory.cache.keys.mockImplementationOnce(async () => {
        blocked.resolve()
        await release.promise
        return readKeys()
      })
      const freshSource = new Response('fresh-network-content')
      const cloneFresh = freshSource.clone.bind(freshSource)
      vi.spyOn(freshSource, 'clone').mockImplementation(() => {
        freshCloned.resolve()
        return cloneFresh()
      })
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(new Response('blocker-network'))
          .mockResolvedValueOnce(freshSource)
          .mockImplementationOnce(() => {
            offlineStarted.resolve()
            return offlineFetch.promise
          })
      )
      const { networkFirstApi } = await loadStrategies()

      const blocker = networkFirstApi(apiPageRequest(1))
      await blocked.promise
      const refresh = networkFirstApi(request)
      await freshCloned.promise
      const offline = networkFirstApi(request)
      await offlineStarted.promise
      offlineFetch.reject(new Error('offline'))
      await Promise.resolve()
      const matchesBeforeRelease = memory.cache.match.mock.calls.length
      release.resolve()
      const [, network, cached] = await Promise.all([blocker, refresh, offline])

      expect(matchesBeforeRelease).toBe(0)
      expect(network).toBe(freshSource)
      expect(cached.headers.get('X-From-Cache')).toBe('true')
      expect(await cached.text()).toBe('fresh-network-content')
      expect(memory.cache.delete).not.toHaveBeenCalled()
      expect([...memory.entries.keys()].some((key) => key.url === request.url)).toBe(true)
    })

    it.each([
      {
        name: 'invalidation',
        status: 403,
        expectedStatus: 503,
        expectedBody: '{"error":"Offline"}',
        fromCache: null,
      },
      {
        name: 'refresh',
        status: 200,
        expectedStatus: 200,
        expectedBody: 'new-network-content',
        fromCache: 'true',
      },
    ])(
      'rechecks an in-flight API lookup after a successful $name',
      async ({ status, expectedStatus, expectedBody, fromCache }) => {
        const memory = createMemoryCache()
        const request = apiPageRequest(1)
        memory.seed(request)
        vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
        const lookupStarted = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        const readEntry = memory.cache.match.getMockImplementation()!
        memory.cache.match.mockImplementationOnce(async (key) => {
          const snapshot = await readEntry(key)
          lookupStarted.resolve()
          await release.promise
          return snapshot
        })
        const source = new Response('new-network-content', { status })
        vi.stubGlobal(
          'fetch',
          vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(source)
        )
        const { networkFirstApi } = await loadStrategies()

        const pending = networkFirstApi(request)
        await lookupStarted.promise
        const network = await networkFirstApi(request)
        release.resolve()
        const response = await pending

        expect(network).toBe(source)
        expect(response.status).toBe(expectedStatus)
        expect(response.headers.get('X-From-Cache')).toBe(fromCache)
        expect(await response.text()).toBe(expectedBody)
        expect(memory.cache.match).toHaveBeenCalledTimes(2)
      }
    )

    it('trims an oversized existing cache, tolerates absent evictions and rewrites one key', async () => {
      const memory = createMemoryCache()
      for (let page = 1; page <= 125; page += 1) memory.seed(apiPageRequest(page))
      const deleteEntry = memory.cache.delete.getMockImplementation()!
      memory.cache.delete.mockImplementationOnce(async (request) => {
        await deleteEntry(request)
        return false
      })
      vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('network-content'))
      )
      const { networkFirstApi } = await loadStrategies()

      await networkFirstApi(apiPageRequest(126))
      expect(memory.entries.size).toBe(100)
      expect(memory.cache.delete).toHaveBeenCalledTimes(26)
      await networkFirstApi(apiPageRequest(126))
      expect(memory.entries.size).toBe(100)
      expect(memory.cache.put).toHaveBeenCalledTimes(2)
    })

    it('uses the complete FIFO request key when evicting a response with Vary', async () => {
      const memory = createMemoryCache()
      const japanese = apiPageRequest(1, { 'Accept-Language': 'ja' })
      const english = apiPageRequest(1, { 'Accept-Language': 'en' })
      for (const [request, body] of [
        [japanese, 'japanese-list'],
        [english, 'english-list'],
      ] as const) {
        memory.seed(
          request,
          new Response(body, {
            headers: { Vary: 'Accept-Language', 'X-Cached-At': new Date().toISOString() },
          })
        )
      }
      for (let page = 2; page <= 99; page += 1) memory.seed(apiPageRequest(page))
      vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(new Response('new-list'))
          .mockRejectedValue(new Error('offline'))
      )
      const { networkFirstApi } = await loadStrategies()

      await networkFirstApi(apiPageRequest(100))
      const evicted = memory.cache.delete.mock.calls[0]![0] as Request
      expect(evicted).toBeInstanceOf(NativeRequest)
      expect(evicted.url).toBe(japanese.url)
      expect(evicted.headers.get('Accept-Language')).toBe('ja')
      expect(memory.entries.size).toBe(100)
      expect((await networkFirstApi(japanese)).status).toBe(503)
      expect(await (await networkFirstApi(english)).text()).toBe('english-list')
    })

    it.each([
      {
        name: 'private response',
        path: '/api/v1/posts',
        method: 'GET',
        headers: { 'Cache-Control': 'private' },
      },
      {
        name: 'no-store response',
        path: '/api/v1/posts',
        method: 'GET',
        headers: { 'Cache-Control': 'no-store' },
      },
      {
        name: 'Set-Cookie response',
        path: '/api/v1/posts',
        method: 'GET',
        headers: { 'Set-Cookie': 'session=value' },
      },
      { name: 'disallowed path', path: '/api/v1/account', method: 'GET', headers: {} },
      { name: 'non-GET method', path: '/api/v1/posts', method: 'POST', headers: {} },
    ])('does not insert a $name', async ({ path, method, headers }) => {
      const memory = createMemoryCache()
      vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
      const source = new Response('network-content', { headers })
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(source))
      const { networkFirstApi } = await loadStrategies()

      expect(await networkFirstApi(new Request(`https://momichan.com${path}`, { method }))).toBe(
        source
      )
      expect(memory.cache.put).not.toHaveBeenCalled()
      expect(memory.cache.keys).not.toHaveBeenCalled()
      expect(memory.entries.size).toBe(0)
    })

    it.each([23, 25])(
      'enforces the 24-hour offline lifetime for a %i-hour entry',
      async (hours) => {
        const memory = createMemoryCache()
        const request = apiPageRequest(1)
        memory.seed(
          request,
          new Response('cached-list', {
            headers: { 'X-Cached-At': new Date(Date.now() - hours * 3600000).toISOString() },
          })
        )
        vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
        const { networkFirstApi } = await loadStrategies()

        const response = await networkFirstApi(request)
        expect(response.status).toBe(hours === 23 ? 200 : 503)
        expect(memory.entries.size).toBe(hours === 23 ? 1 : 0)
      }
    )
  })

  describe.each(contentStrategyNames)('%s cache invalidation failures', (name) => {
    it.each(['403', 'private', 'no-store'] as const)(
      'keeps %s network responses and refuses the namespace after deletion fails',
      async (restriction) => {
        cache.match.mockImplementation(async () => cachedContent())
        cache.delete.mockRejectedValue(new Error('cache deletion failed'))
        const source = new Response('restricted-network-content', {
          status: restriction === '403' ? 403 : 200,
          headers: {
            'Cache-Control': restriction === '403' ? 'public, max-age=0' : restriction,
            'X-Network-Response': 'preserved',
          },
        })
        const fetchResource = vi
          .fn()
          .mockResolvedValueOnce(source)
          .mockRejectedValue(new Error('offline'))
        vi.stubGlobal('fetch', fetchResource)
        const strategies = await loadStrategies()
        const run =
          name === 'post' ? strategies.staleWhileRevalidatePost : strategies.networkFirstApi
        const request = contentRequest(name)

        const response = await run(request)
        expect(response).toBe(source)
        expect(await response.text()).toBe('restricted-network-content')
        expect(response.headers.get('X-Network-Response')).toBe('preserved')
        expect((await run(request)).status).toBe(503)
        expect((await run(contentRequest(name, true))).status).toBe(503)

        const recovered = new Response('current-network-content')
        fetchResource.mockResolvedValueOnce(recovered)
        expect(await run(request)).toBe(recovered)
        expect((await run(request)).status).toBe(503)
      }
    )

    it('does not disable other cache namespaces', async () => {
      cache.match.mockImplementation(async () => cachedContent())
      cache.delete.mockRejectedValue(new Error('cache deletion failed'))
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(new Response('access revoked', { status: 403 }))
          .mockRejectedValue(new Error('offline'))
      )
      const strategies = await loadStrategies()
      const run = name === 'post' ? strategies.staleWhileRevalidatePost : strategies.networkFirstApi
      await run(contentRequest(name))

      const unaffected =
        name === 'post'
          ? await strategies.networkFirstApi(contentRequest('api'))
          : await strategies.staleWhileRevalidatePost(contentRequest('post'))
      expect(await unaffected.text()).toBe('previously-public-content')
      expect(
        await (
          await strategies.cacheFirst(new Request('https://momichan.com/assets/app.js'), 'static')
        ).text()
      ).toBe('previously-public-content')
      expect(
        await (
          await strategies.cacheFirstMedia(new Request('https://momichan.com/image.webp'))
        ).text()
      ).toBe('previously-public-content')
    })

    it('keeps valid sibling entries available when deletion succeeds', async () => {
      cache.match.mockImplementation(async () => cachedContent())
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(new Response('access revoked', { status: 403 }))
          .mockRejectedValue(new Error('offline'))
      )
      const strategies = await loadStrategies()
      const run = name === 'post' ? strategies.staleWhileRevalidatePost : strategies.networkFirstApi
      await run(contentRequest(name))

      expect(await (await run(contentRequest(name, true))).text()).toBe('previously-public-content')
    })

    it('keeps refusing old content after cache access recovers', async () => {
      vi.mocked(caches.open).mockRejectedValueOnce(new Error('cache unavailable'))
      cache.match.mockImplementation(async () => cachedContent())
      const source = new Response('network-content')
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValueOnce(source).mockRejectedValue(new Error('offline'))
      )
      const strategies = await loadStrategies()
      const run = name === 'post' ? strategies.staleWhileRevalidatePost : strategies.networkFirstApi

      expect(await run(contentRequest(name))).toBe(source)
      expect((await run(contentRequest(name))).status).toBe(503)
      expect(cache.match).not.toHaveBeenCalled()
    })

    it('rejects a cache lookup that completes after another request isolates the namespace', async () => {
      const lookup = Promise.withResolvers<Response>()
      const lookupStarted = Promise.withResolvers<void>()
      cache.match
        .mockImplementationOnce(() => {
          lookupStarted.resolve()
          return lookup.promise
        })
        .mockImplementation(async () => cachedContent())
      cache.delete.mockRejectedValue(new Error('cache deletion failed'))
      const firstRequest = contentRequest(name)
      const invalidatingRequest = contentRequest(name, true)
      vi.stubGlobal(
        'fetch',
        vi.fn(async (request: Request) => {
          if (request.url === invalidatingRequest.url) {
            return new Response('access revoked', { status: 403 })
          }
          throw new Error('offline')
        })
      )
      const strategies = await loadStrategies()
      const run = name === 'post' ? strategies.staleWhileRevalidatePost : strategies.networkFirstApi
      const pending = run(firstRequest)
      await lookupStarted.promise
      expect((await run(invalidatingRequest)).status).toBe(403)
      lookup.resolve(cachedContent())

      expect((await pending).status).toBe(503)
    })
  })

  it.each([
    { change: 'deletion', status: 410, expected: 503 },
    { change: 'no-store', status: 200, expected: 503 },
    { change: 'refresh', status: 200, expected: 200 },
  ])(
    'rechecks the post fallback after concurrent $change',
    async ({ change, status, expected }) => {
      const memory = createMemoryCache()
      const request = contentRequest('post')
      memory.seed(request)
      vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
      const started = Promise.withResolvers<void>()
      const first = Promise.withResolvers<Response>()
      const replacement = new Response('updated', {
        status,
        headers: { 'Cache-Control': change === 'no-store' ? 'no-store' : 'public' },
      })
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockImplementationOnce(() => {
            started.resolve()
            return first.promise
          })
          .mockResolvedValueOnce(replacement)
      )
      const { staleWhileRevalidatePost } = await loadStrategies()

      const pending = staleWhileRevalidatePost(request)
      await started.promise
      expect(await staleWhileRevalidatePost(request)).toBe(replacement)
      first.reject(new Error('offline'))
      const response = await pending

      expect(response.status).toBe(expected)
      expect(response.headers.get('X-From-Cache')).toBe(expected === 200 ? 'true' : null)
      expect(await response.text()).toBe(
        expected === 200
          ? 'updated'
          : JSON.stringify({ error: 'Offline', message: '帖子数据不可用' })
      )
    }
  )

  describe('post cache mutation order', () => {
    it.each([410, 200])('keeps a later %i response after an earlier put stalls', async (status) => {
      const memory = createMemoryCache()
      const request = contentRequest('post')
      vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
      const writing = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const put = memory.cache.put.getMockImplementation()!
      memory.cache.put.mockImplementationOnce(async (key, response) => {
        writing.resolve()
        await release.promise
        await put(key, response)
      })
      const previous = new Response('old post')
      const replacement = new Response('latest post', { status })
      const classified = Promise.withResolvers<void>()
      const getHeader = replacement.headers.get.bind(replacement.headers)
      vi.spyOn(replacement.headers, 'get').mockImplementation((name) => {
        if (name.toLowerCase() === 'cache-control') classified.resolve()
        return getHeader(name)
      })
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(previous)
          .mockResolvedValueOnce(replacement)
          .mockRejectedValue(new Error('offline'))
      )
      const { staleWhileRevalidatePost } = await loadStrategies()

      const first = staleWhileRevalidatePost(request)
      await writing.promise
      const next = staleWhileRevalidatePost(request)
      await classified.promise
      release.resolve()
      const responses = await Promise.all([first, next])
      expect(responses[0]).toBe(previous)
      expect(responses[1]).toBe(replacement)

      const offline = await staleWhileRevalidatePost(request)
      expect(offline.status).toBe(status === 410 ? 503 : 200)
      expect(await offline.text()).not.toContain('old post')
      expect(await (await memory.cache.match(request))?.text()).toBe(
        status === 410 ? undefined : 'latest post'
      )
    })

    it('skips a cancelled queued refresh even when the previous write fails', async () => {
      const request = contentRequest('post')
      const controller = new AbortController()
      const interrupted = new Request(request, { signal: controller.signal })
      const writing = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      cache.put.mockImplementationOnce(() => {
        writing.resolve()
        return release.promise
      })
      const queued = Promise.withResolvers<void>()
      const source = new Response('cancelled')
      const getHeader = source.headers.get.bind(source.headers)
      vi.spyOn(source.headers, 'get').mockImplementation((name) => {
        if (name.toLowerCase() === 'cache-control') queued.resolve()
        return getHeader(name)
      })
      const final = new Response('latest')
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(new Response('initial'))
          .mockResolvedValueOnce(source)
          .mockResolvedValueOnce(final)
      )
      const { staleWhileRevalidatePost } = await loadStrategies()

      const first = staleWhileRevalidatePost(request)
      await writing.promise
      const second = staleWhileRevalidatePost(interrupted)
      await queued.promise
      controller.abort()
      release.reject(new Error('quota exceeded'))
      await Promise.all([first, second])
      expect(cache.put).toHaveBeenCalledOnce()
      expect(await staleWhileRevalidatePost(request)).toBe(final)
      expect(cache.put).toHaveBeenCalledTimes(2)
    })

    it('does not let a held offline lookup return a removed post', async () => {
      const memory = createMemoryCache()
      const request = contentRequest('post')
      memory.seed(request)
      vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
      const reading = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const match = memory.cache.match.getMockImplementation()!
      memory.cache.match.mockImplementationOnce(match).mockImplementationOnce(async (key) => {
        const snapshot = await match(key)
        reading.resolve()
        await release.promise
        return snapshot
      })
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockRejectedValueOnce(new Error('offline'))
          .mockResolvedValueOnce(new Response('gone', { status: 410 }))
      )
      const { staleWhileRevalidatePost } = await loadStrategies()
      const pending = staleWhileRevalidatePost(request)
      await reading.promise
      expect((await staleWhileRevalidatePost(request)).status).toBe(410)
      release.resolve()
      expect((await pending).status).toBe(503)
    })

    it('lets other post URLs proceed while a deletion is pending and waits before offline reuse', async () => {
      const memory = createMemoryCache()
      const request = contentRequest('post')
      const other = contentRequest('post', true)
      memory.seed(request)
      memory.seed(other)
      vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
      const deleting = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const remove = memory.cache.delete.getMockImplementation()!
      memory.cache.delete.mockImplementationOnce(async (key) => {
        deleting.resolve()
        await release.promise
        return remove(key)
      })
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(new Response('gone', { status: 410 }))
          .mockRejectedValue(new Error('offline'))
      )
      const { staleWhileRevalidatePost } = await loadStrategies()
      const pending = staleWhileRevalidatePost(request)
      await deleting.promise
      const offline = staleWhileRevalidatePost(request)
      const sibling = await staleWhileRevalidatePost(other)
      release.resolve()
      expect((await pending).status).toBe(410)
      expect((await offline).status).toBe(503)
      expect(await sibling.text()).toBe('previously-public-content')
    })
  })

  it('rejects a post that crosses the age limit while revalidating', async () => {
    const { staleWhileRevalidatePost } = await loadStrategies()
    vi.useFakeTimers()
    try {
      const timestamp = new Date(Date.now() - 86400000 + 1000).toISOString()
      cache.match.mockImplementation(
        async () => new Response('almost expired', { headers: { 'X-Cached-At': timestamp } })
      )
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          vi.advanceTimersByTime(1000)
          throw new Error('offline')
        })
      )

      const response = await staleWhileRevalidatePost(contentRequest('post'))
      expect(response.status).toBe(503)
      expect(cache.delete).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('can use a newly cached post if the concurrent lookup initially missed', async () => {
    const memory = createMemoryCache()
    const request = contentRequest('post')
    vi.mocked(caches.open).mockResolvedValue(memory.cache as unknown as Cache)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        memory.seed(
          request,
          new Response('latest', { headers: { 'X-Cached-At': new Date().toISOString() } })
        )
        throw new Error('offline')
      })
    )
    const { staleWhileRevalidatePost } = await loadStrategies()
    const response = await staleWhileRevalidatePost(request)
    expect(response.headers.get('X-From-Cache')).toBe('true')
    expect(response.headers.has('X-Cache-Stale')).toBe(false)
    expect(await response.text()).toBe('latest')
  })

  it.each(['open', 'delete'] as const)(
    'rejects an already-read post fallback after another request cache %s fails',
    async (failure) => {
      cache.match.mockImplementation(async () => cachedContent())
      const network = Promise.withResolvers<Response>()
      const fetchStarted = Promise.withResolvers<void>()
      const fetchResource = vi
        .fn()
        .mockImplementationOnce(() => {
          fetchStarted.resolve()
          return network.promise
        })
        .mockResolvedValueOnce(new Response('access revoked', { status: 403 }))
      vi.stubGlobal('fetch', fetchResource)
      const { staleWhileRevalidatePost } = await loadStrategies()
      const pending = staleWhileRevalidatePost(contentRequest('post'))
      await fetchStarted.promise
      if (failure === 'open') {
        vi.mocked(caches.open).mockRejectedValueOnce(new Error('cache unavailable'))
      } else {
        cache.delete.mockRejectedValueOnce(new Error('cache deletion failed'))
      }
      expect((await staleWhileRevalidatePost(contentRequest('post', true))).status).toBe(403)
      network.reject(new Error('offline'))

      expect((await pending).status).toBe(503)
    }
  )

  it.each(['open', 'match'] as const)(
    'preserves a navigation server error when cache %s fails',
    async (operation) => {
      if (operation === 'open') {
        vi.mocked(caches.open).mockRejectedValue(new Error('cache unavailable'))
      } else {
        cache.match.mockRejectedValue(new Error('cache read failed'))
      }
      const source = new Response('Service unavailable', { status: 503 })
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(source))
      const event: FetchEventLike = Object.assign(new Event('fetch'), {
        request: new Request('https://momichan.com/explore'),
        preloadResponse: Promise.resolve(undefined),
        respondWith: vi.fn(),
        waitUntil: vi.fn(),
      })
      const { handleNavigationRequest } = await loadStrategies()

      const response = await handleNavigationRequest(event)

      expect(response).toBe(source)
      expect(await response.text()).toBe('Service unavailable')
    }
  )

  it('returns an offline response for document requests when fallback cache access fails', async () => {
    vi.mocked(caches.open).mockRejectedValue(new Error('cache unavailable'))
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const { networkOnly } = await loadStrategies()

    const response = await networkOnly(
      new Request('https://momichan.com/explore', { headers: { Accept: 'text/html' } })
    )

    expect(response.status).toBe(503)
  })

  it.each(['text/html; charset=utf-8', 'Application/XHTML+XML; charset=UTF-8'])(
    'does not retain a %s response for a static asset',
    async (contentType) => {
      const request = new Request('https://momichan.com/assets/route.js')
      let saved: Response | undefined
      cache.match.mockImplementation(async () => saved?.clone())
      cache.put.mockImplementation(async (_request: Request, response: Response) => {
        saved = response
      })
      const script = 'export const ready = true'
      const fetchAsset = vi
        .fn()
        .mockResolvedValueOnce(
          new Response('<html>Try again</html>', {
            headers: { 'Content-Type': contentType },
          })
        )
        .mockResolvedValueOnce(
          new Response(script, {
            headers: { 'Content-Type': 'text/javascript' },
          })
        )
        .mockRejectedValue(new Error('offline'))
      vi.stubGlobal('fetch', fetchAsset)
      const { cacheFirst } = await loadStrategies()

      expect(await (await cacheFirst(request, 'static')).text()).toBe('<html>Try again</html>')
      expect(await (await cacheFirst(request, 'static')).text()).toBe(script)
      expect(await (await cacheFirst(request, 'static')).text()).toBe(script)
      expect(fetchAsset).toHaveBeenCalledTimes(2)
    }
  )

  it('refetches a static asset when an older worker cached HTML at its URL', async () => {
    const request = new Request('https://momichan.com/assets/route.js')
    cache.match.mockResolvedValue(
      new Response('<html>Try again</html>', {
        headers: { 'Content-Type': 'text/html' },
      })
    )
    const script = 'export const ready = true'
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(script, {
          headers: { 'Content-Type': 'text/javascript' },
        })
      )
    )
    const { cacheFirst } = await loadStrategies()

    expect(await (await cacheFirst(request, 'static')).text()).toBe(script)
    expect(cache.put).toHaveBeenCalledOnce()
  })

  function failCacheOperation(operation: 'open' | 'match' | 'put' | 'delete') {
    const failure = new Error('storage unavailable')
    if (operation === 'delete') cache.match.mockResolvedValueOnce(new Response('undated'))
    if (operation === 'open') vi.mocked(caches.open).mockRejectedValueOnce(failure)
    else cache[operation].mockRejectedValueOnce(failure)
  }

  it.each(['open', 'match', 'put'] as const)(
    'returns the network script when cache storage fails during %s',
    async (operation) => {
      failCacheOperation(operation)
      const request = new Request('https://momichan.com/assets/route.js')
      const script = new Response('export const ready = true', {
        headers: { 'Content-Type': 'text/javascript' },
      })
      const fetchAsset = vi.fn().mockResolvedValue(script)
      vi.stubGlobal('fetch', fetchAsset)
      const { cacheFirst } = await loadStrategies()

      const response = await cacheFirst(request, 'static')

      expect(fetchAsset).toHaveBeenCalledExactlyOnceWith(request)
      expect(response.status).toBe(200)
      expect(response.headers.get('Content-Type')).toBe('text/javascript')
      expect(await response.text()).toBe('export const ready = true')
    }
  )

  it.each(['open', 'match', 'delete'] as const)(
    'returns fresh media when cache storage fails during %s',
    async (operation) => {
      failCacheOperation(operation)
      const request = new Request('https://momichan.com/photo.webp')
      const fetchMedia = vi.fn().mockResolvedValue(new Response('network-image'))
      vi.stubGlobal('fetch', fetchMedia)
      const { cacheFirstMedia } = await loadStrategies()

      const response = await cacheFirstMedia(request)

      expect(fetchMedia).toHaveBeenCalledExactlyOnceWith(request)
      expect(await response.text()).toBe('network-image')
    }
  )

  it('returns cached media even when access metadata fails', async () => {
    const cached = new Response('cached-image', {
      headers: { 'X-Cached-At': new Date().toISOString() },
    })
    cache.match.mockResolvedValue(cached)
    idbMocks.idbGet.mockRejectedValue(new Error('idb unavailable'))
    const { cacheFirstMedia } = await loadStrategies()

    const response = await cacheFirstMedia(new Request('https://momichan.com/image.webp'))

    expect(await response.text()).toBe('cached-image')
  })

  it('returns successful network media when cache or metadata persistence fails', async () => {
    cache.put.mockRejectedValue(new Error('cache quota exceeded'))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('network-image')))
    const { cacheFirstMedia } = await loadStrategies()

    const response = await cacheFirstMedia(new Request('https://momichan.com/image.webp'))

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('network-image')
  })

  it('uses the placeholder only when the media fetch itself fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const { cacheFirstMedia } = await loadStrategies()

    const response = await cacheFirstMedia(new Request('https://momichan.com/image.webp'))

    expect(response.headers.get('Content-Type')).toBe('image/svg+xml')
    expect(await response.text()).toContain('Image unavailable')
  })

  const detailPath = '/api/v1/posts/018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10'
  const listPath = '/api/v1/posts?limit=1'

  it.each([
    ['staleWhileRevalidatePost', detailPath, 'open'],
    ['staleWhileRevalidatePost', detailPath, 'match'],
    ['staleWhileRevalidatePost', detailPath, 'delete'],
    ['networkFirstApi', listPath, 'open'],
  ] as const)(
    'returns the network response for %s (%s) when data cache %s fails',
    async (strategy, path, operation) => {
      failCacheOperation(operation)
      cache.keys.mockResolvedValue([])
      const request = new Request(path)
      const fetchData = vi.fn().mockResolvedValue(Response.json({ source: 'network' }))
      vi.stubGlobal('fetch', fetchData)
      const strategies = await loadStrategies()

      const response = await strategies[strategy](request)

      expect(fetchData).toHaveBeenCalledExactlyOnceWith(request, {
        signal: expect.any(AbortSignal),
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ source: 'network' })
    }
  )

  it.each([
    ['staleWhileRevalidatePost', detailPath, 'open'],
    ['networkFirstApi', listPath, 'match'],
    ['networkFirstApi', listPath, 'delete'],
  ] as const)(
    'keeps the offline JSON for %s (%s) when data cache %s fails',
    async (strategy, path, operation) => {
      failCacheOperation(operation)
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
      const strategies = await loadStrategies()

      const response = await strategies[strategy](new Request(path))

      expect(response.status).toBe(503)
      expect(response.headers.get('Content-Type')).toBe('application/json')
      expect(await response.json()).toMatchObject({ error: 'Offline' })
    }
  )

  it.each([
    ['staleWhileRevalidatePost', detailPath, 'true'],
    ['networkFirstApi', listPath, null],
  ] as const)('preserves cached data and offline headers for %s', async (strategy, path, stale) => {
    cache.match.mockImplementation(
      async () =>
        new Response('cached', {
          headers: { 'X-Cached-At': new Date(Date.now() - 360000).toISOString() },
        })
    )
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const strategies = await loadStrategies()

    const response = await strategies[strategy](new Request(path))

    expect(response.headers.get('X-From-Cache')).toBe('true')
    expect(response.headers.get('X-Cache-Stale')).toBe(stale)
    expect(await response.text()).toBe('cached')
  })

  it.each([401, 403, 404, 410])(
    'evicts a post after status %i and never serves it offline',
    async (status) => {
      let entry: Response | undefined = new Response('old post', {
        headers: { 'X-Cached-At': new Date(Date.now() - 360000).toISOString() },
      })
      cache.match.mockImplementation(async () => entry?.clone())
      cache.delete.mockImplementation(async () => {
        entry = undefined
        return true
      })
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(new Response('gone', { status }))
          .mockRejectedValue(new Error('offline'))
      )
      const { staleWhileRevalidatePost } = await loadStrategies()
      const request = new Request(
        'https://momichan.com/api/v1/posts/018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10'
      )
      expect((await staleWhileRevalidatePost(request)).status).toBe(status)
      expect((await staleWhileRevalidatePost(request)).status).toBe(503)
    }
  )

  it.each(['private', 'no-store', 'PRIVATE, max-age=0'])(
    'evicts API data when Cache-Control becomes %s',
    async (cacheControl) => {
      let entry: Response | undefined = new Response('old list', {
        headers: { 'X-Cached-At': new Date().toISOString() },
      })
      cache.match.mockImplementation(async () => entry?.clone())
      cache.delete.mockImplementation(async () => {
        entry = undefined
        return true
      })
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValueOnce(
            new Response('private list', {
              headers: { 'Cache-Control': cacheControl },
            })
          )
          .mockRejectedValue(new Error('offline'))
      )
      const { networkFirstApi } = await loadStrategies()
      const request = new Request('https://momichan.com/api/v1/posts')
      expect(await (await networkFirstApi(request)).text()).toBe('private list')
      expect((await networkFirstApi(request)).status).toBe(503)
    }
  )

  it.each(['', 'invalid', new Date(Date.now() - 8 * 86400000).toISOString()])(
    'does not serve expired or undated post/API/media entries (%s)',
    async (timestamp) => {
      cache.match.mockImplementation(
        async () => new Response('expired', { headers: { 'X-Cached-At': timestamp } })
      )
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
      const { networkFirstApi, staleWhileRevalidatePost, cacheFirstMedia } = await loadStrategies()
      expect((await networkFirstApi(new Request('https://momichan.com/api/v1/posts'))).status).toBe(
        503
      )
      expect(
        (await staleWhileRevalidatePost(new Request('https://momichan.com/api/v1/posts/example')))
          .status
      ).toBe(503)
      const media = await cacheFirstMedia(new Request('https://momichan.com/image.webp'))
      expect(media.headers.get('Content-Type')).toBe('image/svg+xml')
      expect(await media.text()).toContain('Image unavailable')
    }
  )

  it('tolerates optional precache failures but rejects missing essential assets', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) =>
        request.url.endsWith('/manifest.json')
          ? new Response('missing', { status: 404 })
          : new Response('asset')
      )
    )
    let strategies = await loadStrategies()
    await expect(strategies.precacheStaticAssets()).resolves.toBeUndefined()

    vi.stubGlobal(
      'fetch',
      vi.fn(async (request: Request) =>
        request.url.endsWith('/offline.html')
          ? new Response('missing', { status: 404 })
          : new Response('asset')
      )
    )
    strategies = await loadStrategies()
    await expect(strategies.precacheStaticAssets()).rejects.toThrow('Essential precache failed')
  })
})
