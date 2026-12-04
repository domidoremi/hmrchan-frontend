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
