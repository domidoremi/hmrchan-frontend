// @vitest-environment node

import { strict as assert } from 'node:assert'
import { createServer, type Server } from 'node:http'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FetchEventLike } from '../types'

// Preserve native fetch before replacing the strategy's network dependency.
const nativeFetch = globalThis.fetch.bind(globalThis)
const indexHtml = '<!doctype html><title>Index fixture</title><main>Index fixture</main>'
const offlineHtml = '<!doctype html><title>Offline fixture</title><main>Offline fixture</main>'
const authHtml = '<!doctype html><title>Auth fixture</title><main>Auth fixture missing</main>'
const authPaths = ['/login', '/auth/passkeys/recovery/', '/auth/passkeys/recovery/unit-fixture']

let server: Server | undefined
let origin: string
let indexResponse: Response
let offlineResponse: Response
let authResponse: Response
let directResponse: Response
let emptyResponse: Response
let manualRedirectResponse: Response

function navigationEvent(
  redirect: RequestRedirect,
  pathname = '/thread/unit-fixture',
  preload?: Response
): FetchEventLike {
  return Object.assign(new Event('fetch'), {
    request: new Request(new URL(pathname, origin), { redirect }),
    preloadResponse: Promise.resolve(preload),
    respondWith: vi.fn(),
    waitUntil: vi.fn(),
  })
}

function expectReconstructed(response: Response, source: Response): void {
  expect(source.redirected).toBe(true)
  expect(response).not.toBe(source)
  expect(response.body).toBe(source.body)
  expect(response.status).toBe(source.status)
  expect(response.statusText).toBe(source.statusText)
  expect([...response.headers.entries()]).toEqual([...source.headers.entries()])
  expect(response.redirected).toBe(false)
  expect(response.url).toBe('')
  expect(source.bodyUsed).toBe(false)
  expect(response.bodyUsed).toBe(false)
}

describe('navigation response redirect compatibility', () => {
  const cache = { match: vi.fn() }
  const openCache = vi.fn()
  const fetchMock = vi.fn()

  function mockPendingFetch(): void {
    fetchMock.mockImplementation(
      (_request: Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal
          if (!signal) {
            reject(new Error('Expected navigation timeout signal'))
            return
          }
          signal.addEventListener(
            'abort',
            () => reject(new DOMException('Navigation request timed out', 'AbortError')),
            { once: true }
          )
        })
    )
  }

  beforeAll(async () => {
    const redirects = new Map([
      ['/index.html', '/'],
      ['/offline.html', '/offline'],
      ['/auth-redirect', '/auth-final'],
    ])
    const fixtureServer = createServer((request, response) => {
      const pathname = request.url ?? '/'
      const target = redirects.get(pathname)
      if (target) {
        response.writeHead(302, { Location: target, Connection: 'close' })
        response.end()
        return
      }
      if (pathname === '/no-content') {
        response.writeHead(204, { Connection: 'close' })
        response.end()
        return
      }
      const auth = pathname === '/auth-final'
      const offline = pathname === '/offline'
      response.writeHead(auth ? 404 : 200, auth ? 'Fixture Missing' : 'Fixture OK', {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
        'Cache-Control': auth ? 'no-store' : 'public, max-age=60',
        'X-Unit-Fixture': auth ? 'auth' : offline ? 'offline' : 'index',
        Connection: 'close',
      })
      response.end(auth ? authHtml : offline ? offlineHtml : indexHtml)
    })
    server = fixtureServer
    await new Promise<void>((resolve, reject) => {
      fixtureServer.once('error', reject)
      fixtureServer.listen(0, '127.0.0.1', () => {
        fixtureServer.off('error', reject)
        resolve()
      })
    })
    const address = fixtureServer.address()
    if (!address || typeof address === 'string') throw new Error('Missing fixture port')
    origin = `http://127.0.0.1:${address.port}`
    const fetchFixture = (path: string) =>
      nativeFetch(new URL(path, origin), { redirect: 'follow' })
    ;[
      indexResponse,
      offlineResponse,
      authResponse,
      directResponse,
      emptyResponse,
      manualRedirectResponse,
    ] = await Promise.all([
      fetchFixture('/index.html'),
      fetchFixture('/offline.html'),
      fetchFixture('/auth-redirect'),
      fetchFixture('/'),
      fetchFixture('/no-content'),
      nativeFetch(new URL('/index.html', origin), { redirect: 'manual' }),
    ] as const)
    for (const [response, path, status] of [
      [indexResponse, '/', 200],
      [offlineResponse, '/offline', 200],
      [authResponse, '/auth-final', 404],
    ] as const) {
      assert.equal(response.redirected, true)
      assert.equal(response.url, new URL(path, origin).href)
      assert.equal(response.status, status)
    }
    assert.equal(directResponse.redirected, false)
    assert.equal(emptyResponse.redirected, false)
    assert.equal(emptyResponse.status, 204)
  })

  afterAll(async () => {
    if (!server?.listening) return
    const fixtureServer = server
    await new Promise<void>((resolve, reject) => {
      fixtureServer.close((error) => (error ? reject(error) : resolve()))
      fixtureServer.closeAllConnections()
    })
  })

  beforeEach(() => {
    vi.resetModules()
    cache.match.mockReset().mockResolvedValue(undefined)
    openCache.mockReset().mockResolvedValue(cache)
    fetchMock.mockReset().mockRejectedValue(new Error('offline'))
    vi.stubGlobal('self', { location: new URL(origin) })
    vi.stubGlobal('__SW_CACHE_VERSION__', 'navigation-redirect-test')
    vi.stubGlobal('__SW_STARTUP_ASSETS__', [])
    vi.stubGlobal('caches', { open: openCache })
    vi.stubGlobal('fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each(['manual', 'error'] as const)(
    'reconstructs a followed index response for native redirect=%s',
    async (redirect) => {
      const source = indexResponse.clone()
      cache.match.mockResolvedValue(source)
      const { handleNavigationRequest } = await import('../strategies')
      const event = navigationEvent(redirect)

      const response = await handleNavigationRequest(event)

      expect(event.request.redirect).toBe(redirect)
      expectReconstructed(response, source)
      expect(openCache).toHaveBeenCalledWith('hmrchan-static-navigation-redirect-test')
      expect(cache.match.mock.calls.map(([key]) => key)).toEqual(['/index.html'])
      expect(fetchMock.mock.calls.map(([request]) => request)).toEqual([event.request])
      expect(await response.text()).toBe(indexHtml)
      expect(source.bodyUsed).toBe(true)
      expect(response.bodyUsed).toBe(true)
    }
  )

  it('retains the followed index response when the native request allows follow', async () => {
    const source = indexResponse.clone()
    cache.match.mockResolvedValue(source)
    const { handleNavigationRequest } = await import('../strategies')

    const response = await handleNavigationRequest(navigationEvent('follow'))

    expect(response).toBe(source)
    expect(response.redirected).toBe(true)
    expect(cache.match.mock.calls.map(([key]) => key)).toEqual(['/index.html'])
    expect(await response.text()).toBe(indexHtml)
  })

  it.each(['network failure', 'preload rejection'] as const)(
    'uses the followed offline response after a %s when the index is absent',
    async (kind) => {
      const source = offlineResponse.clone()
      cache.match.mockImplementation(async (key: string) =>
        key === '/offline.html' ? source : undefined
      )
      const { handleNavigationRequest } = await import('../strategies')
      const event = navigationEvent('manual')
      if (kind === 'preload rejection') event.preloadResponse = Promise.reject(new Error('offline'))

      const response = await handleNavigationRequest(event)

      expect(response.status).toBe(200)
      expectReconstructed(response, source)
      expect(cache.match.mock.calls.map(([key]) => key)).toEqual(['/index.html', '/offline.html'])
      expect(await response.text()).toBe(offlineHtml)
    }
  )

  it.each(['preload', 'network'] as const)(
    'uses the cached public index after a %s HTTP 503 without a second network request',
    async (kind) => {
      const source = indexResponse.clone()
      cache.match.mockResolvedValue(source)
      const unavailable = new Response('Service unavailable', { status: 503 })
      if (kind === 'network') fetchMock.mockResolvedValue(unavailable)
      const { handleNavigationRequest } = await import('../strategies')
      const event = navigationEvent(
        'manual',
        '/thread/unit-fixture',
        kind === 'preload' ? unavailable : undefined
      )

      const response = await handleNavigationRequest(event)

      expect(response.status).toBe(200)
      expectReconstructed(response, source)
      expect(cache.match.mock.calls.map(([key]) => key)).toEqual(['/index.html'])
      expect(fetchMock.mock.calls.map(([request]) => request)).toEqual(
        kind === 'network' ? [event.request] : []
      )
      expect(await response.text()).toBe(indexHtml)
    }
  )

  it('preserves a public HTTP 404 from the regular navigation fetch', async () => {
    const notFound = new Response('Not found', {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })
    fetchMock.mockResolvedValue(notFound)
    cache.match.mockResolvedValue(indexResponse.clone())
    const { handleNavigationRequest } = await import('../strategies')
    const event = navigationEvent('manual', '/thread/missing')

    const response = await handleNavigationRequest(event)

    expect(response).toBe(notFound)
    expect(await response.text()).toBe('Not found')
    expect(openCache).not.toHaveBeenCalled()
    expect(fetchMock.mock.calls.map(([request]) => request)).toEqual([event.request])
  })

  it.each([
    [
      'opaque redirect',
      // Node's Fetch exposes the 302; model the browser's filtered response separately.
      () =>
        Object.defineProperty(Response.error(), 'type', { value: 'opaqueredirect' }) as Response,
    ],
    ['HTTP redirect', () => manualRedirectResponse.clone()],
  ] as const)(
    'passes the %s from the regular navigation fetch back to the browser',
    async (_label, makeResponse) => {
      const source = makeResponse()
      expect(source.redirected).toBe(false)
      fetchMock.mockResolvedValue(source)
      cache.match.mockResolvedValue(indexResponse.clone())
      const { handleNavigationRequest } = await import('../strategies')
      const event = navigationEvent('manual', '/index.html')

      expect(await handleNavigationRequest(event)).toBe(source)
      expect(openCache).not.toHaveBeenCalled()
      expect(fetchMock.mock.calls.map(([request]) => request)).toEqual([event.request])
    }
  )

  it.each(['preload', 'network'] as const)(
    'keeps the original public %s server error when only the offline page is cached',
    async (kind) => {
      cache.match.mockImplementation(async (key: string) =>
        key === '/offline.html' ? offlineResponse.clone() : undefined
      )
      const unavailable = new Response('Service unavailable', {
        status: 503,
        headers: { 'Retry-After': '120' },
      })
      if (kind === 'network') fetchMock.mockResolvedValue(unavailable)
      const { handleNavigationRequest } = await import('../strategies')
      const event = navigationEvent(
        'manual',
        '/thread/unit-fixture',
        kind === 'preload' ? unavailable : undefined
      )

      const response = await handleNavigationRequest(event)

      expect(response).toBe(unavailable)
      expect(response.headers.get('Retry-After')).toBe('120')
      expect(cache.match.mock.calls.map(([key]) => key)).toEqual(['/index.html'])
      expect(fetchMock.mock.calls.map(([request]) => request)).toEqual(
        kind === 'network' ? [event.request] : []
      )
      expect(await response.text()).toBe('Service unavailable')
    }
  )

  it.each(['open', 'match'])(
    'preserves the server response on a storage failure during %s',
    async (operation) => {
      const failure = new Error('storage unavailable')
      if (operation === 'open') openCache.mockRejectedValueOnce(failure)
      else cache.match.mockRejectedValueOnce(failure)
      const unavailable = new Response('Try again later', {
        status: 502,
        headers: { 'Retry-After': '60' },
      })
      fetchMock.mockResolvedValueOnce(unavailable)
      const { handleNavigationRequest } = await import('../strategies')

      const response = await handleNavigationRequest(navigationEvent('manual'))

      expect(response).toBe(unavailable)
      expect(fetchMock).toHaveBeenCalledOnce()
      expect(await response.text()).toBe('Try again later')
    }
  )

  it('uses the offline page after a storage failure reading the public index', async () => {
    const source = offlineResponse.clone()
    cache.match.mockRejectedValueOnce(new Error('index unavailable')).mockResolvedValueOnce(source)
    const { handleNavigationRequest } = await import('../strategies')

    const response = await handleNavigationRequest(navigationEvent('manual'))

    expect(cache.match.mock.calls.map(([key]) => key)).toEqual(['/index.html', '/offline.html'])
    expectReconstructed(response, source)
    expect(await response.text()).toBe(offlineHtml)
  })

  it('returns the plain authentication fallback on offline page storage failure', async () => {
    cache.match.mockRejectedValueOnce(new Error('offline page unavailable'))
    const { handleNavigationRequest } = await import('../strategies')

    const response = await handleNavigationRequest(navigationEvent('manual', '/login'))

    expect(cache.match).toHaveBeenCalledExactlyOnceWith('/offline.html')
    expect(response.status).toBe(503)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(await response.text()).toBe('Authentication page unavailable offline')
  })

  it('retains a 503 for non-navigation HTML requests on storage failure', async () => {
    openCache.mockRejectedValueOnce(new Error('storage unavailable'))
    const { networkOnly } = await import('../strategies')
    const request = new Request(new URL('/fragment', origin), { headers: { Accept: 'text/html' } })

    const response = await networkOnly(request)

    expect(response.status).toBe(503)
    expect(await response.text()).toBe('Offline')
  })

  it.each(authPaths)('skips the public index for an offline navigation to %s', async (path) => {
    const source = offlineResponse.clone()
    cache.match.mockResolvedValue(source)
    const { handleNavigationRequest } = await import('../strategies')

    const response = await handleNavigationRequest(navigationEvent('error', path))

    expectReconstructed(response, source)
    expect(cache.match.mock.calls.map(([key]) => key)).toEqual(['/offline.html'])
    expect(await response.text()).toBe(offlineHtml)
  })

  it.each([
    ['preload', 'manual'],
    ['network', 'error'],
  ] as const)(
    'reconstructs a followed %s response before consulting caches',
    async (kind, redirect) => {
      const source = indexResponse.clone()
      if (kind === 'network') fetchMock.mockResolvedValue(source)
      const { handleNavigationRequest } = await import('../strategies')
      const event = navigationEvent(
        redirect,
        '/thread/unit-fixture',
        kind === 'preload' ? source : undefined
      )

      const response = await handleNavigationRequest(event)

      expectReconstructed(response, source)
      expect(openCache).not.toHaveBeenCalled()
      expect(cache.match).not.toHaveBeenCalled()
      expect(fetchMock.mock.calls.map(([request]) => request)).toEqual(
        kind === 'network' ? [event.request] : []
      )
      expect(await response.text()).toBe(indexHtml)
    }
  )

  it.each([
    ['preload', '/offline.html', 'offline'],
    ['network', '/index.html', 'index'],
  ] as const)(
    'uses the cached fallback when a navigation %s remains pending',
    async (kind, fallbackPath, fixture) => {
      const fallbackResponse = fixture === 'offline' ? offlineResponse : indexResponse
      const fallbackHtml = fixture === 'offline' ? offlineHtml : indexHtml
      const source = fallbackResponse.clone()
      cache.match.mockImplementation(async (key: string) =>
        key === fallbackPath ? source : undefined
      )
      if (kind === 'network') mockPendingFetch()
      const { handleNavigationRequest } = await import('../strategies')
      const event = navigationEvent('manual')
      if (kind === 'preload') {
        event.preloadResponse = new Promise<Response | undefined>(() => {})
      }

      vi.useFakeTimers()
      try {
        const responsePromise = handleNavigationRequest(event)
        await vi.advanceTimersByTimeAsync(5000)
        const response = await responsePromise

        expectReconstructed(response, source)
        expect(cache.match.mock.calls.map(([key]) => key)).toEqual(
          fallbackPath === '/index.html' ? ['/index.html'] : ['/index.html', '/offline.html']
        )
        expect(await response.text()).toBe(fallbackHtml)
        expect(fetchMock).toHaveBeenCalledTimes(kind === 'network' ? 1 : 0)
        const fetchOptions = fetchMock.mock.calls[0]?.[1] as RequestInit | undefined
        expect(fetchOptions?.signal instanceof AbortSignal).toBe(kind === 'network')
        expect(fetchOptions?.signal?.aborted ?? false).toBe(kind === 'network')
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it('does not use the public index when an authentication navigation times out', async () => {
    cache.match.mockImplementation(async (key: string) =>
      key === '/index.html' ? indexResponse.clone() : undefined
    )
    mockPendingFetch()
    const { handleNavigationRequest } = await import('../strategies')
    const event = navigationEvent('manual', '/login')

    vi.useFakeTimers()
    try {
      const responsePromise = handleNavigationRequest(event)
      await vi.advanceTimersByTimeAsync(5000)
      const response = await responsePromise

      expect(response.status).toBe(503)
      expect(await response.text()).toBe('Authentication page unavailable offline')
      expect(cache.match.mock.calls.map(([key]) => key)).toEqual(['/offline.html'])
      expect((fetchMock.mock.calls[0]?.[1] as RequestInit).signal?.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('retains authentication network priority and a followed final 404', async () => {
    const source = authResponse.clone()
    fetchMock.mockResolvedValue(source)
    const { handleNavigationRequest } = await import('../strategies')

    const response = await handleNavigationRequest(navigationEvent('manual', '/login'))

    expectReconstructed(response, source)
    expect(response.status).toBe(404)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(openCache).not.toHaveBeenCalled()
    expect(await response.text()).toBe(authHtml)
  })

  it.each(authPaths)(
    'returns a preload HTTP 503 for %s without opening the public cache',
    async (path) => {
      cache.match.mockResolvedValue(indexResponse.clone())
      const unavailable = new Response('Sign-in unavailable', {
        status: 503,
        headers: { 'Retry-After': '60' },
      })
      const { handleNavigationRequest } = await import('../strategies')

      const response = await handleNavigationRequest(navigationEvent('manual', path, unavailable))

      expect(response).toBe(unavailable)
      expect(response.headers.get('Retry-After')).toBe('60')
      expect(openCache).not.toHaveBeenCalled()
      expect(fetchMock).not.toHaveBeenCalled()
    }
  )

  it.each([
    ['direct HTTP response', () => directResponse.clone()],
    ['native error response', () => Response.error()],
    ['native HTTP redirect response', () => Response.redirect(new URL('/', origin).href, 302)],
    ['native null-body 204 response', () => emptyResponse.clone()],
    ['public HTTP 404 response', () => new Response(null, { status: 404 })],
  ] as const)(
    'retains the nonredirected %s without reconstruction',
    async (_label, makeResponse) => {
      const source = makeResponse()
      expect(source.redirected).toBe(false)
      const { handleNavigationRequest } = await import('../strategies')

      const response = await handleNavigationRequest(
        navigationEvent('manual', '/thread/unit-fixture', source)
      )

      expect(response).toBe(source)
      expect(response.bodyUsed).toBe(false)
      expect(openCache).not.toHaveBeenCalled()
      expect(fetchMock).not.toHaveBeenCalled()
    }
  )
})
