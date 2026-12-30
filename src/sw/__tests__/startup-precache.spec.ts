import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const NativeRequest = globalThis.Request
const origin = 'https://momichan.com'
const startupAssets = ['/assets/js/startup.js', '/assets/css/startup.css']

class WorkerRequest extends NativeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    super(typeof input === 'string' ? new URL(input, origin) : input, init)
  }
}

describe('required startup precache', () => {
  const entries = new Map<string, Response>()
  const cache = {
    match: vi.fn(async (input: RequestInfo) =>
      entries.get(typeof input === 'string' ? new URL(input, origin).href : input.url)?.clone()
    ),
    put: vi.fn(async (input: RequestInfo, response: Response) => {
      entries.set(
        typeof input === 'string' ? new URL(input, origin).href : input.url,
        response.clone()
      )
    }),
  }
  const fetchResponse = async (request: Request) => {
    const css = request.url.endsWith('.css')
    const js = request.url.endsWith('.js')
    return new Response(css ? 'body{color:black}' : js ? 'export const ready=true' : 'shell', {
      headers: { 'Content-Type': css ? 'text/css' : js ? 'text/javascript' : 'text/html' },
    })
  }
  const fetchAsset = vi.fn(fetchResponse)

  beforeEach(() => {
    vi.resetModules()
    vi.clearAllMocks()
    fetchAsset.mockImplementation(fetchResponse)
    entries.clear()
    cache.put.mockImplementation(async (input, response) => {
      entries.set(
        typeof input === 'string' ? new URL(input, origin).href : input.url,
        response.clone()
      )
    })
    vi.stubGlobal('Request', WorkerRequest)
    vi.stubGlobal('self', { location: new URL(origin) })
    vi.stubGlobal('__SW_CACHE_VERSION__', 'startup-test')
    vi.stubGlobal('__SW_STARTUP_ASSETS__', startupAssets)
    vi.stubGlobal('caches', { open: vi.fn().mockResolvedValue(cache) })
    vi.stubGlobal('fetch', fetchAsset)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('stores generated JS and CSS and serves their exact bodies without the network', async () => {
    const { precacheStaticAssets, cacheFirst } = await import('../strategies')
    await precacheStaticAssets()
    const requested = fetchAsset.mock.calls.map(([request]) => new URL(request.url).pathname)
    expect(requested).toEqual(expect.arrayContaining(startupAssets))
    fetchAsset.mockRejectedValue(new Error('offline'))

    for (const [asset, body] of [
      [startupAssets[0]!, 'export const ready=true'],
      [startupAssets[1]!, 'body{color:black}'],
    ]) {
      const response = await cacheFirst(new Request(`${origin}${asset}`), 'static')
      expect(response.status).toBe(200)
      expect(await response.text()).toBe(body)
    }
  })

  it.each([
    ['404', () => new Response('missing', { status: 404 })],
    [
      'HTML fallback',
      () => new Response('<html>fallback</html>', { headers: { 'Content-Type': 'text/html' } }),
    ],
    ['wrong MIME', () => new Response('source', { headers: { 'Content-Type': 'text/plain' } })],
    [
      'no-store',
      () =>
        new Response('source', {
          headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-store' },
        }),
    ],
    [
      'private',
      () =>
        new Response('source', {
          headers: { 'Content-Type': 'text/javascript', 'Cache-Control': 'private' },
        }),
    ],
    [
      'Set-Cookie',
      () =>
        new Response('source', {
          headers: { 'Content-Type': 'text/javascript', 'Set-Cookie': 'fixture=1' },
        }),
    ],
    [
      'network failure',
      () => {
        throw new Error('network unavailable')
      },
    ],
  ] as const)('rejects installation when required JS receives %s', async (_label, response) => {
    fetchAsset.mockImplementation(async (request) =>
      request.url.endsWith(startupAssets[0]!) ? response() : fetchResponse(request)
    )
    const { precacheStaticAssets } = await import('../strategies')
    await expect(precacheStaticAssets()).rejects.toThrow('Essential precache failed')
    expect(entries.has(`${origin}${startupAssets[0]}`)).toBe(false)
  })

  it('rejects installation if required CSS cannot be written to CacheStorage', async () => {
    cache.put.mockImplementation(async (input, response) => {
      if (input === startupAssets[1]) throw new DOMException('full', 'QuotaExceededError')
      entries.set(
        typeof input === 'string' ? new URL(input, origin).href : input.url,
        response.clone()
      )
    })
    const { precacheStaticAssets } = await import('../strategies')
    await expect(precacheStaticAssets()).rejects.toThrow('Essential precache failed')
  })
})
