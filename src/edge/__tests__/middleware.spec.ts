import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { onRequest } from '../../../functions/_middleware'

const BACKEND_ORIGIN = 'https://backend.test'

class PassthroughHTMLRewriter {
  on() {
    return this
  }

  transform(response: Response) {
    return response
  }
}

describe('Cloudflare HTML middleware', () => {
  beforeEach(() => {
    vi.stubGlobal('HTMLRewriter', PassthroughHTMLRewriter)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('preserves non-html responses without injecting html headers', async () => {
    const response = await onRequest({
      request: new Request('https://momichan.com/api/health'),
      env: {},
      next: () =>
        Promise.resolve(
          new Response('{"ok":true}', {
            headers: { 'content-type': 'application/json' },
            status: 200,
          })
        ),
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('content-security-policy')).toBeNull()
    expect(await response.text()).toBe('{"ok":true}')
  })

  it('returns real 404 status and security headers for unknown html routes', async () => {
    const response = await onRequest({
      request: new Request('https://momichan.com/this-route-does-not-exist'),
      env: {},
      next: () =>
        Promise.resolve(
          new Response('<!doctype html><html><head><title>App</title></head><body></body></html>', {
            headers: { 'content-type': 'text/html; charset=utf-8' },
            status: 200,
          })
        ),
    })

    expect(response.status).toBe(404)
    expect(response.statusText).toBe('Not Found')
    expect(response.headers.get('content-security-policy')).toContain("script-src 'self'")
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('strict-transport-security')).toContain('max-age=')
  })

  it('serves a direct session recovery navigation without caching its target', async () => {
    const response = await onRequest({
      request: new Request(
        'https://momichan.com/session-unavailable?redirect=%2Fprofile%2Ffavorites%3Ffrom%3Doffline'
      ),
      env: {},
      next: async () =>
        new Response('<!doctype html><div id="app-root"></div>', {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'public, max-age=60',
          },
        }),
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toContain('no-store')
  })

  it('returns 404 for missing upstream post detail pages', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'NOT_FOUND' } }), { status: 404 })
      )
    vi.stubGlobal('fetch', fetchMock)

    const response = await onRequest({
      request: new Request('https://momichan.com/post/01900000-0000-7000-8000-000000000001'),
      env: {
        API_BASE_URL: BACKEND_ORIGIN,
      },
      next: () =>
        Promise.resolve(
          new Response('<!doctype html><html><head><title>App</title></head><body></body></html>', {
            headers: { 'content-type': 'text/html; charset=utf-8' },
            status: 200,
          })
        ),
    })

    expect(fetchMock).toHaveBeenCalledOnce()
    expect(response.status).toBe(404)
    expect(response.statusText).toBe('Not Found')
  })
})
