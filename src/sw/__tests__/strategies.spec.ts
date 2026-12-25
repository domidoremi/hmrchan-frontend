import { beforeEach, describe, expect, it, vi } from 'vitest'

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
    idbMocks.getMediaMetaStats.mockResolvedValue({ count: 0, totalSize: 0 })
    idbMocks.idbGet.mockResolvedValue(undefined)
    idbMocks.idbPut.mockResolvedValue(undefined)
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
    cache.match.mockResolvedValueOnce(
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
