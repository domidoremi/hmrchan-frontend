import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, apiClient } from '../client'
import { handleTransportError } from '../client/error-mapping'
import { userService } from '../userService'
import {
  clearAuthRuntimeSession,
  establishAuthRuntimeSession,
  getAuthRuntimeSession,
} from '../client/auth-runtime'
import * as clientSecurityModule from '../client/client-security'

const mockGetDeviceFingerprint = vi.hoisted(() => vi.fn(async () => 'fingerprint-123'))
const mockClientSecurity = vi.hoisted(() => ({
  ensureInitialized: vi.fn(() => Promise.resolve()),
  ensureRequestIntegrityCredentials: vi.fn(() => Promise.resolve()),
  init: vi.fn(() => Promise.resolve({ trust_level: 'untrusted' })),
  hasRequestIntegrityCredentials: vi.fn(() => false),
  isInitialized: vi.fn(() => false),
  getClientToken: vi.fn(() => null),
  getClientSecret: vi.fn(() => null),
  signRequest: vi.fn(() => Promise.resolve('mock-signature')),
}))
const mockEnsureVerificationToken = vi.hoisted(() => vi.fn())
const mockReportClientEvent = vi.hoisted(() => vi.fn())
const mockToastError = vi.hoisted(() => vi.fn())
const mockFetch = vi.hoisted(() => vi.fn())

global.fetch = mockFetch

const localStorageMock = (() => {
  let store: Record<string, string> = {}
  return {
    getItem: vi.fn((key: string) => store[key] || null),
    setItem: vi.fn((key: string, value: string) => {
      store[key] = value
    }),
    removeItem: vi.fn((key: string) => {
      delete store[key]
    }),
    clear: vi.fn(() => {
      store = {}
    }),
  }
})()

Object.defineProperty(global, 'localStorage', { value: localStorageMock })

vi.mock('@/i18n', () => ({
  default: {
    global: {
      t: (key: string) => key,
    },
  },
}))

vi.mock('@/stores/toast', () => ({
  useToastStore: () => ({
    error: mockToastError,
    success: vi.fn(),
  }),
}))

vi.mock('@/utils/fingerprint', () => ({
  getDeviceFingerprint: mockGetDeviceFingerprint,
}))

vi.mock('../verificationBridge', () => ({
  ensureVerificationToken: mockEnsureVerificationToken,
}))

vi.mock('../clientSecurityService', () => ({
  clientSecurityService: {
    ensureInitialized: mockClientSecurity.ensureInitialized,
    ensureRequestIntegrityCredentials: mockClientSecurity.ensureRequestIntegrityCredentials,
    init: mockClientSecurity.init,
  },
  clientSecurityManager: {
    hasRequestIntegrityCredentials: mockClientSecurity.hasRequestIntegrityCredentials,
    isInitialized: mockClientSecurity.isInitialized,
    getClientToken: mockClientSecurity.getClientToken,
    getClientSecret: mockClientSecurity.getClientSecret,
  },
  signRequest: mockClientSecurity.signRequest,
}))

vi.mock('@/utils/clientReporter', () => ({
  reportClientEvent: mockReportClientEvent,
}))

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers)
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  return new Response(JSON.stringify(body), {
    ...init,
    headers,
  })
}

function clearCsrfCookie() {
  document.cookie =
    '__Host-momi_origin_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax'
}

function getLastRequestInit(): RequestInit & { headers: Record<string, string> } {
  return (mockFetch.mock.calls.at(-1)?.[1] ?? {}) as RequestInit & {
    headers: Record<string, string>
  }
}

function establishRuntimeSession(permissionVersion = 1): void {
  establishAuthRuntimeSession({
    permission_version: permissionVersion,
    session_expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
    permissions: ['profile.read'],
    identity_provider: 'local',
  })
}

describe('ApiError', () => {
  it('creates an error with the expected properties', () => {
    const error = new ApiError('Test error', 404, 'NOT_FOUND', { id: 1 })

    expect(error.message).toBe('Test error')
    expect(error.status).toBe(404)
    expect(error.code).toBe('NOT_FOUND')
    expect(error.details).toEqual({ id: 1 })
    expect(error.name).toBe('ApiError')
  })

  it('supports optional error metadata', () => {
    const error = new ApiError('Test error', 500)

    expect(error.message).toBe('Test error')
    expect(error.status).toBe(500)
    expect(error.code).toBeUndefined()
    expect(error.details).toBeUndefined()
    expect(error.messageKey).toBeUndefined()
  })

  it.each([
    {
      name: 'timeout',
      error: Object.assign(new Error('aborted'), { name: 'AbortError' }),
      status: 408,
      messageKey: 'error.timeout',
    },
    {
      name: 'fetch',
      error: new TypeError('fetch failed'),
      status: 503,
      messageKey: 'error.serviceUnavailable',
    },
    {
      name: 'body-read',
      error: new SyntaxError('Unexpected end of JSON input'),
      status: 0,
      messageKey: 'error.networkError',
    },
  ])(
    'keeps a translation key for $name transport errors',
    async ({ error, status, messageKey }) => {
      await expect(handleTransportError(error, true)).rejects.toMatchObject({
        name: 'ApiError',
        message: messageKey,
        status,
        messageKey,
      })
    }
  )
})

describe('apiClient', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetch.mockReset()
    localStorageMock.clear()
    clearCsrfCookie()
    clearAuthRuntimeSession()
    mockGetDeviceFingerprint.mockResolvedValue('fingerprint-123')
    mockClientSecurity.ensureInitialized.mockResolvedValue(undefined)
    mockClientSecurity.ensureRequestIntegrityCredentials.mockResolvedValue(undefined)
    mockClientSecurity.init.mockResolvedValue({ trust_level: 'untrusted' })
    mockClientSecurity.hasRequestIntegrityCredentials.mockReturnValue(false)
    mockClientSecurity.isInitialized.mockReturnValue(false)
    mockClientSecurity.getClientToken.mockReturnValue(null)
    mockClientSecurity.getClientSecret.mockReturnValue(null)
    mockClientSecurity.signRequest.mockResolvedValue('mock-signature')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    clearCsrfCookie()
    clearAuthRuntimeSession()
  })

  describe('GET requests', () => {
    it.each([
      new Headers({ 'X-Custom': 'kept', 'Content-Type': 'application/custom+json' }),
      [
        ['X-Custom', 'kept'],
        ['content-type', 'application/custom+json'],
      ] as [string, string][],
    ])('preserves supported HeadersInit forms and explicit content type', async (headers) => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ ok: true }))
      await apiClient.post('/test', { value: 1 }, { headers })
      const sent = new Headers(mockFetch.mock.calls.at(-1)?.[1]?.headers)
      expect(sent.get('X-Custom')).toBe('kept')
      expect(sent.get('Content-Type')).toBe('application/custom+json')
      expect(sent.get('X-Request-Id')).toBeTruthy()
    })

    it('makes a GET request with cookie-session transport headers', async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ success: true, data: { id: 1, name: 'Test' }, meta: { api_version: '1' } })
      )

      const result = await apiClient.get('/test')
      const requestInit = getLastRequestInit()

      expect(mockFetch).toHaveBeenCalledWith(
        '/api/v1/test',
        expect.objectContaining({
          method: 'GET',
          credentials: 'include',
        })
      )
      expect(requestInit.headers['X-Request-Id']).toEqual(expect.any(String))
      expect(requestInit.headers['X-Client-Fingerprint']).toBe('fingerprint-123')
      expect(requestInit.headers['Authorization']).toBeUndefined()
      expect(result).toEqual({ id: 1, name: 'Test' })
    })

    it('keeps concurrent GET requests with different semantics independent', async () => {
      const firstHeaders = vi.fn()
      const secondHeaders = vi.fn()
      mockFetch.mockImplementation(async () =>
        jsonResponse(
          { success: true, data: { ok: true } },
          { headers: { 'X-Test-Response': 'present' } }
        )
      )

      await Promise.all([
        apiClient.get('/auth/me', {
          skipAuthLogoutOnUnauthorized: true,
          onResponseHeaders: firstHeaders,
        }),
        apiClient.get('/auth/me', {
          skipAuthLogoutOnUnauthorized: false,
          onResponseHeaders: secondHeaders,
        }),
      ])

      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(firstHeaders).toHaveBeenCalledTimes(1)
      expect(secondHeaders).toHaveBeenCalledTimes(1)
    })

    it('deduplicates only when callers explicitly provide the same equivalence key', async () => {
      let resolveFetch: ((response: Response) => void) | undefined
      mockFetch.mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve
          })
      )

      const first = apiClient.get('/posts', { dedupeKey: 'public-post-list' })
      const second = apiClient.get('/posts', { dedupeKey: 'public-post-list' })

      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1))
      resolveFetch?.(jsonResponse({ success: true, data: { items: [] } }))

      await expect(Promise.all([first, second])).resolves.toEqual([{ items: [] }, { items: [] }])
    })

    it('keeps endpoint and equivalence-key boundaries collision resistant', async () => {
      mockFetch.mockImplementation(async (url) =>
        jsonResponse({ success: true, data: { url: String(url) } })
      )

      const [first, second] = await Promise.all([
        apiClient.get<{ url: string }>('/posts:feed', { dedupeKey: 'page' }),
        apiClient.get<{ url: string }>('/posts', { dedupeKey: 'feed:page' }),
      ])

      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(first.url).not.toBe(second.url)
    })

    it('does not attach the contract header to client init requests', async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({
          success: true,
          data: { client_token: 'token', client_secret: 'secret', trust_level: 'verified' },
        })
      )

      await apiClient.post(
        '/client/init',
        { client_fingerprint: 'fingerprint-123' },
        { skipAuth: true }
      )

      expect(getLastRequestInit().headers['X-Client-Contract-Version']).toBeUndefined()
    })

    it('passes runtime auth context into client security headers for authenticated GET requests', async () => {
      establishRuntimeSession()
      const attachSecurityHeadersSpy = vi.spyOn(clientSecurityModule, 'attachClientSecurityHeaders')
      mockFetch.mockResolvedValueOnce(jsonResponse({ success: true, data: { ok: true } }))

      await apiClient.get('/posts')

      expect(attachSecurityHeadersSpy).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          method: 'GET',
          url: '/api/v1/posts',
          hadToken: true,
        })
      )
    })

    it('passes runtime auth context for authenticated relation-domain public profile reads', async () => {
      establishRuntimeSession()
      const attachSecurityHeadersSpy = vi.spyOn(clientSecurityModule, 'attachClientSecurityHeaders')
      mockFetch.mockResolvedValueOnce(jsonResponse({ success: true, data: { id: 'user-2' } }))

      await apiClient.get('/users/user-2/public-profile')

      expect(mockFetch).toHaveBeenCalledWith(
        '/api/v1/users/user-2/public-profile',
        expect.objectContaining({
          method: 'GET',
          credentials: 'include',
        })
      )
      expect(attachSecurityHeadersSpy).toHaveBeenCalledWith(
        expect.any(Object),
        expect.objectContaining({
          method: 'GET',
          url: '/api/v1/users/user-2/public-profile',
          hadToken: true,
        })
      )
    })

    it('normalizes paginated array envelopes', async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({
          success: true,
          data: [{ id: 1 }, { id: 2 }],
          pagination: { page: 1, page_size: 20, total: 2, total_pages: 1 },
        })
      )

      const result = await apiClient.get('/test')

      expect(result).toEqual({
        items: [{ id: 1 }, { id: 2 }],
        page: 1,
        page_size: 20,
        total: 2,
        total_pages: 1,
      })
    })

    it('keeps raw JSON when no API envelope is present', async () => {
      const payload = { id: 1, name: 'Raw' }
      mockFetch.mockResolvedValueOnce(jsonResponse(payload))

      const result = await apiClient.get('/raw')

      expect(result).toEqual(payload)
    })

    it('does not trust persisted frontend tokens for Authorization injection', async () => {
      localStorageMock.setItem('auth', JSON.stringify({ token: 'legacy-token' }))
      mockFetch.mockResolvedValueOnce(jsonResponse({ ok: true }))

      await apiClient.get('/test')

      expect(getLastRequestInit().headers['Authorization']).toBeUndefined()
    })

    it('forwards external abort signals to fetch', async () => {
      let capturedSignal: AbortSignal | undefined
      let rejectFetch: ((reason?: unknown) => void) | undefined
      mockFetch.mockImplementationOnce((_url: string, init?: RequestInit) => {
        capturedSignal = init?.signal ?? undefined
        return new Promise((_, reject) => {
          rejectFetch = reject
        })
      })

      const controller = new AbortController()
      const requestPromise = apiClient.response('/inbox/stream', {
        signal: controller.signal,
        skipAuth: true,
        skipSecurity: true,
      })

      await vi.waitFor(() => {
        expect(rejectFetch).toBeTypeOf('function')
      })

      controller.abort()
      rejectFetch?.(new DOMException('Aborted', 'AbortError'))

      await expect(requestPromise).rejects.toBeInstanceOf(Error)
      expect(capturedSignal?.aborted).toBe(true)
      expect(mockToastError).not.toHaveBeenCalled()
    })

    describe.each(['json', 'text', 'blob'] as const)('%s response lifetime', (responseType) => {
      it.each(['timeout', 'cancel'] as const)(
        'keeps %s active while consuming the response body',
        async (action) => {
          vi.useFakeTimers()
          const controller = new AbortController()
          let capturedSignal: AbortSignal | null | undefined
          let bodyController!: ReadableStreamDefaultController<Uint8Array>
          const response = new Response(
            new ReadableStream<Uint8Array>({
              start(streamController) {
                bodyController = streamController
              },
            })
          )
          mockFetch.mockImplementationOnce((_url: string, init?: RequestInit) => {
            capturedSignal = init?.signal
            capturedSignal?.addEventListener(
              'abort',
              () =>
                bodyController.error(Object.assign(new Error('Aborted'), { name: 'AbortError' })),
              { once: true }
            )
            return Promise.resolve(response)
          })
          const result = apiClient
            .request('/download', {
              responseType,
              timeout: 1000,
              signal: controller.signal,
              skipSecurity: true,
            })
            .catch((error: unknown) => error)

          try {
            await vi.waitFor(() => expect(response.bodyUsed).toBe(true))
            if (action === 'timeout') await vi.advanceTimersByTimeAsync(1000)
            else controller.abort()

            expect(capturedSignal?.aborted).toBe(true)
            expect(await result).toMatchObject({
              name: 'ApiError',
              message: 'error.timeout',
              status: 408,
            })
            expect(mockToastError.mock.calls).toEqual(
              action === 'timeout' ? [['error.timeout']] : []
            )
          } finally {
            bodyController.error(new Error('Test finished'))
          }
        }
      )
    })

    describe.each([403, 500])('%s error response lifetime', (status) => {
      it.each(['timeout', 'cancel'] as const)(
        'keeps %s active while reading the error body',
        async (action) => {
          vi.useFakeTimers()
          const controller = new AbortController()
          let capturedSignal: AbortSignal | null | undefined
          let bodyController!: ReadableStreamDefaultController<Uint8Array>
          const response = new Response(
            new ReadableStream<Uint8Array>({
              start(streamController) {
                bodyController = streamController
              },
            }),
            { status }
          )
          const readBody = vi.spyOn(response, 'clone')
          mockFetch.mockImplementationOnce((_url: string, init?: RequestInit) => {
            capturedSignal = init?.signal
            capturedSignal?.addEventListener(
              'abort',
              () =>
                bodyController.error(Object.assign(new Error('Aborted'), { name: 'AbortError' })),
              { once: true }
            )
            return Promise.resolve(response)
          })
          const result = apiClient
            .get('/interrupted-error', {
              timeout: 1000,
              signal: controller.signal,
              skipSecurity: true,
            })
            .catch((error: unknown) => error)

          try {
            await vi.waitFor(() => expect(readBody).toHaveBeenCalledOnce())
            if (action === 'timeout') await vi.advanceTimersByTimeAsync(1000)
            else controller.abort()

            expect(capturedSignal?.aborted).toBe(true)
            expect(await result).toMatchObject({
              name: 'ApiError',
              message: 'error.timeout',
              status: 408,
            })
            expect(mockToastError.mock.calls).toEqual(
              action === 'timeout' ? [['error.timeout']] : []
            )
            expect(mockFetch).toHaveBeenCalledOnce()
            expect(mockEnsureVerificationToken).not.toHaveBeenCalled()
          } finally {
            bodyController.error(new Error('Test finished'))
            await result
          }
        }
      )
    })

    it.each([
      { status: 401, body: { detail: 'Unauthorized' } },
      {
        status: 403,
        body: { error: { code: 'PERMISSION_VERSION_STALE', message: 'Permission version stale' } },
      },
    ])(
      'keeps the session when a $status error body completes after cancellation',
      async ({ status, body }) => {
        const controller = new AbortController()
        const errorBody = Promise.withResolvers<unknown>()
        const response = jsonResponse(body, { status })
        const clonedResponse = response.clone()
        const readBody = vi.spyOn(clonedResponse, 'json').mockReturnValueOnce(errorBody.promise)
        vi.spyOn(response, 'clone').mockReturnValueOnce(clonedResponse)
        mockFetch.mockResolvedValueOnce(response)
        establishRuntimeSession(3)
        const session = getAuthRuntimeSession()
        const logoutHandler = vi.fn()
        window.addEventListener('auth:logout', logoutHandler)

        const result = apiClient
          .get('/auth/me', {
            signal: controller.signal,
            skipSecurity: true,
            skipErrorToast: true,
          })
          .catch((error: unknown) => error)

        try {
          await vi.waitFor(() => expect(readBody).toHaveBeenCalledOnce())
          errorBody.resolve(body)
          controller.abort()

          expect(await result).toMatchObject({ name: 'ApiError', status: 408 })
          expect(logoutHandler).not.toHaveBeenCalled()
          expect(getAuthRuntimeSession()).toEqual(session)
          expect(mockFetch).toHaveBeenCalledOnce()
        } finally {
          window.removeEventListener('auth:logout', logoutHandler)
        }
      }
    )

    it('ignores an upgrade response when cancellation precedes response handling', async () => {
      const controller = new AbortController()
      const hardReloadHandler = vi.fn()
      window.addEventListener('app:hard-reload-required', hardReloadHandler)
      mockFetch.mockImplementationOnce(() => {
        queueMicrotask(() => controller.abort())
        return Promise.resolve(jsonResponse({ detail: 'Upgrade required' }, { status: 426 }))
      })

      try {
        await expect(
          apiClient.get('/auth/me', {
            signal: controller.signal,
            skipSecurity: true,
            skipErrorToast: true,
          })
        ).rejects.toMatchObject({ name: 'ApiError', status: 408 })
        expect(hardReloadHandler).not.toHaveBeenCalled()
        expect(mockFetch).toHaveBeenCalledOnce()
      } finally {
        window.removeEventListener('app:hard-reload-required', hardReloadHandler)
      }
    })

    it('keeps the session when cancellation occurs while skipping client reinitialization', async () => {
      const controller = new AbortController()
      const response = jsonResponse({ detail: 'Unauthorized' }, { status: 401 })
      const readHeader = response.headers.get.bind(response.headers)
      vi.spyOn(response.headers, 'get').mockImplementation((name) => {
        if (name === 'X-Client-Reinit-Required') {
          queueMicrotask(() => controller.abort())
          return 'true'
        }
        return readHeader(name)
      })
      mockFetch.mockResolvedValueOnce(response)
      establishRuntimeSession(3)
      const session = getAuthRuntimeSession()
      const logoutHandler = vi.fn()
      window.addEventListener('auth:logout', logoutHandler)

      try {
        await expect(
          apiClient.get('/auth/me', {
            signal: controller.signal,
            skipSecurity: true,
            skipErrorToast: true,
            skipClientReinitRetry: true,
          })
        ).rejects.toMatchObject({ name: 'ApiError', status: 408 })
        expect(logoutHandler).not.toHaveBeenCalled()
        expect(getAuthRuntimeSession()).toEqual(session)
        expect(mockClientSecurity.init).not.toHaveBeenCalled()
        expect(mockFetch).toHaveBeenCalledOnce()
      } finally {
        window.removeEventListener('auth:logout', logoutHandler)
      }
    })

    it.each(['json', 'text', 'blob', 'response'] as const)(
      'releases timeout and abort forwarding after returning a %s response',
      async (responseType) => {
        vi.useFakeTimers()
        const controller = new AbortController()
        let capturedSignal: AbortSignal | null | undefined
        mockFetch.mockImplementationOnce((_url: string, init?: RequestInit) => {
          capturedSignal = init?.signal
          return Promise.resolve(jsonResponse({ ok: true }))
        })

        await apiClient.request('/ready', {
          responseType,
          timeout: 1000,
          signal: controller.signal,
          skipSecurity: true,
        })
        await vi.advanceTimersByTimeAsync(2000)
        controller.abort()

        expect(capturedSignal?.aborted).toBe(false)
      }
    )

    it('releases the original timeout while interactive verification is pending', async () => {
      vi.useFakeTimers()
      const verification = Promise.withResolvers<string>()
      mockEnsureVerificationToken.mockReturnValueOnce(verification.promise)
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { detail: 'verification required' },
            { status: 403, headers: { 'X-Verification-Required': 'true' } }
          )
        )
        .mockResolvedValueOnce(jsonResponse({ ok: true }))
      const result = apiClient.post(
        '/settings',
        { value: 1 },
        { timeout: 1000, verificationAction: 'update_security_settings' }
      )
      await vi.waitFor(() => expect(mockEnsureVerificationToken).toHaveBeenCalledOnce())
      const originalSignal = getLastRequestInit().signal

      await vi.advanceTimersByTimeAsync(2000)
      expect(originalSignal?.aborted).toBe(false)
      verification.resolve('fixture-verification-token')

      await expect(result).resolves.toEqual({ ok: true })
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('raises the hard reload gate on 426 upgrade required responses', async () => {
      const hardReloadHandler = vi.fn()
      window.addEventListener('app:hard-reload-required', hardReloadHandler)

      mockFetch.mockResolvedValueOnce(
        jsonResponse(
          {
            success: false,
            error: {
              code: 'CLIENT_CONTRACT_MISMATCH',
              message: 'Upgrade required',
            },
          },
          { status: 426 }
        )
      )

      await expect(apiClient.get('/profile')).rejects.toMatchObject({
        status: 426,
        code: 'CLIENT_UPGRADE_REQUIRED',
      })
      expect(hardReloadHandler).toHaveBeenCalledTimes(1)

      window.removeEventListener('app:hard-reload-required', hardReloadHandler)
    })

    it('can suppress global logout dispatch for sensitive auth probes', async () => {
      establishRuntimeSession()
      const logoutHandler = vi.fn()
      window.addEventListener('auth:logout', logoutHandler)
      mockFetch.mockResolvedValueOnce(jsonResponse({ detail: 'Step-up required' }, { status: 401 }))

      await expect(
        apiClient.get('/auth/me', {
          skipAuthLogoutOnUnauthorized: true,
        })
      ).rejects.toMatchObject({
        status: 401,
      })

      expect(logoutHandler).not.toHaveBeenCalled()
      window.removeEventListener('auth:logout', logoutHandler)
    })

    it('does not retry or dispatch logout for handled step-up verification 401 responses', async () => {
      establishRuntimeSession()
      const logoutHandler = vi.fn()
      window.addEventListener('auth:logout', logoutHandler)
      mockFetch.mockResolvedValueOnce(
        jsonResponse(
          { detail: 'Password verification failed' },
          {
            status: 401,
            headers: {
              'X-Bff-Auth-Retry-Required': 'true',
            },
          }
        )
      )

      await expect(
        apiClient.post(
          '/auth/verify-identity',
          { password: 'wrong-password', action: 'update_security_settings' },
          {
            securityPolicy: 'sensitive',
            skipUnauthorizedRetry: true,
            skipAuthLogoutOnUnauthorized: true,
            skipErrorToast: true,
          }
        )
      ).rejects.toMatchObject({
        status: 401,
      })

      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(logoutHandler).not.toHaveBeenCalled()
      window.removeEventListener('auth:logout', logoutHandler)
    })

    it('dispatches logout for step-up verification 401 responses caused by a missing session', async () => {
      establishRuntimeSession()
      const logoutHandler = vi.fn()
      window.addEventListener('auth:logout', logoutHandler)
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ detail: 'Not authenticated' }, { status: 401 })
      )

      await expect(
        apiClient.post(
          '/auth/verify-identity',
          { password: 'current-password', action: 'update_security_settings' },
          {
            securityPolicy: 'sensitive',
            skipUnauthorizedRetry: true,
            skipAuthLogoutOnUnauthorized: true,
            skipErrorToast: true,
          }
        )
      ).rejects.toMatchObject({
        status: 401,
      })

      expect(logoutHandler).toHaveBeenCalledTimes(1)
      window.removeEventListener('auth:logout', logoutHandler)
    })
  })

  describe('signature recovery', () => {
    it.each(['POST', 'PUT', 'PATCH', 'DELETE'])(
      'does not retry a %s after nonce replay rejection even with an idempotency key',
      async (method) => {
        mockFetch.mockResolvedValueOnce(
          jsonResponse(
            { error: { code: 'REQUEST_NONCE_REPLAYED', message: 'request nonce already used' } },
            { status: 403 }
          )
        )

        await expect(
          apiClient.request('/discussions', {
            method,
            body: JSON.stringify({ title: 'publish once' }),
            idempotencyKey: 'optional-key-without-server-guarantee',
          })
        ).rejects.toMatchObject({ status: 403, code: 'REQUEST_NONCE_REPLAYED' })

        expect(mockFetch).toHaveBeenCalledTimes(1)
        expect(mockClientSecurity.init).not.toHaveBeenCalled()
      }
    )

    it('does not retry a write for legacy nonce replay messages without a code', async () => {
      mockFetch.mockResolvedValueOnce(
        jsonResponse({ detail: 'Request nonce already used' }, { status: 403 })
      )

      await expect(apiClient.post('/discussions', { title: 'publish once' })).rejects.toMatchObject(
        {
          status: 403,
        }
      )
      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(mockClientSecurity.init).not.toHaveBeenCalled()
    })

    it('still recovers a read rejected for a used nonce', async () => {
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { error: { code: 'REQUEST_NONCE_REPLAYED', message: 'request nonce already used' } },
            { status: 403 }
          )
        )
        .mockResolvedValueOnce(jsonResponse({ success: true, data: { recovered: true } }))

      await expect(apiClient.get('/discussions')).resolves.toEqual({ recovered: true })
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(mockClientSecurity.init).toHaveBeenCalledTimes(1)
    })

    it('still recovers writes rejected before execution for invalid credentials', async () => {
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { error: { code: 'INVALID_CLIENT_TOKEN', message: 'invalid client token' } },
            { status: 403 }
          )
        )
        .mockResolvedValueOnce(jsonResponse({ success: true, data: { id: 'discussion-1' } }))

      await expect(apiClient.post('/discussions', { title: 'publish once' })).resolves.toEqual({
        id: 'discussion-1',
      })
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(mockClientSecurity.init).toHaveBeenCalledTimes(1)
    })
  })

  describe('mutating requests', () => {
    it.each(['post', 'put', 'patch'] as const)(
      'keeps %s binary view bytes and signed bytes identical',
      async (method) => {
        mockFetch.mockResolvedValueOnce(jsonResponse({ ok: true }))
        const securitySpy = vi.spyOn(clientSecurityModule, 'attachClientSecurityHeaders')
        const data = new Uint8Array([99, 1, 2, 88]).subarray(1, 3)
        await apiClient[method]('/binary', data, {
          headers: { 'Content-Type': 'application/octet-stream' },
        })
        const body = getLastRequestInit().body
        expect(body).toBeInstanceOf(Uint8Array)
        expect(Array.from(body as Uint8Array)).toEqual([1, 2])
        expect(securitySpy.mock.calls[0]?.[1].bodyBytes).toEqual(body)
      }
    )

    it.each(['post', 'put', 'patch'] as const)(
      'sends omitted %s data with no body',
      async (method) => {
        mockFetch.mockResolvedValueOnce(jsonResponse({ ok: true }))
        await apiClient[method]('/empty')
        expect(getLastRequestInit().body).toBeNull()
      }
    )

    it('uses an explicit idempotency key for queued mutations', async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ success: true, data: { id: 'favorite-1' } }))

      await apiClient.post(
        '/favorites',
        { post_id: '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10' },
        { idempotencyKey: 'offline-favorite-1' }
      )

      expect(getLastRequestInit().headers['Idempotency-Key']).toBe('offline-favorite-1')
    })

    it('adds request-id, contract and idempotency headers for protected POST requests', async () => {
      const requestData = { name: 'Test' }
      mockFetch.mockResolvedValueOnce(jsonResponse({ id: 1, name: 'Test' }, { status: 201 }))

      const result = await apiClient.post('/contact/send', requestData, {
        securityPolicy: 'sensitive',
      })
      const requestInit = getLastRequestInit()

      expect(mockFetch).toHaveBeenCalledWith(
        '/api/v1/contact/send',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify(requestData),
        })
      )
      expect(requestInit.headers['Content-Type']).toBe('application/json')
      expect(requestInit.headers['X-Request-Id']).toEqual(expect.any(String))
      expect(requestInit.headers['Idempotency-Key']).toEqual(expect.any(String))
      expect(requestInit.headers['X-Security-Policy']).toBeUndefined()
      expect(result).toEqual({ id: 1, name: 'Test' })
    })

    it('serializes FormData into a signed multipart payload', async () => {
      const formData = new FormData()
      formData.append('file', new Blob(['test']), 'test.txt')
      mockFetch.mockResolvedValueOnce(jsonResponse({ success: true }))

      await apiClient.post('/upload', formData)

      expect(getLastRequestInit().headers['Content-Type']).toMatch(
        /^multipart\/form-data; boundary=----momi-/
      )
      expect(getLastRequestInit().body).toBeInstanceOf(Uint8Array)
    })

    it('supports PUT, PATCH and DELETE with the unified request contract', async () => {
      mockFetch
        .mockResolvedValueOnce(jsonResponse({ name: 'Updated' }))
        .mockResolvedValueOnce(jsonResponse({ name: 'Patched' }))
        .mockResolvedValueOnce(new Response(null, { status: 204, headers: new Headers() }))

      await apiClient.put('/test/1', { name: 'Updated' })
      expect(getLastRequestInit()).toEqual(
        expect.objectContaining({
          method: 'PUT',
          body: JSON.stringify({ name: 'Updated' }),
        })
      )

      await apiClient.patch('/test/1', { name: 'Patched' })
      expect(getLastRequestInit()).toEqual(
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({ name: 'Patched' }),
          headers: expect.objectContaining({
            'Content-Type': 'application/merge-patch+json',
          }),
        })
      )

      const deleted = await apiClient.delete('/test/1')
      expect(getLastRequestInit()).toEqual(
        expect.objectContaining({
          method: 'DELETE',
        })
      )
      expect(deleted).toBeUndefined()
    })
  })

  it.each([
    { name: 'Retry-After', retryAfter: '2', waitMs: 2000 },
    { name: 'the default cooldown', retryAfter: undefined, waitMs: 5000 },
  ])(
    'holds a queued request for $name after an active request is rate-limited',
    async ({ retryAfter, waitMs }) => {
      vi.resetModules()
      const { apiClient: isolatedApiClient } = await import('../client')
      vi.useFakeTimers()
      const responses = Array.from({ length: 4 }, () => Promise.withResolvers<Response>())
      mockFetch.mockImplementation(async () => jsonResponse({ ok: true }))
      for (const response of responses) mockFetch.mockReturnValueOnce(response.promise)
      const config = { skipSecurity: true, skipErrorToast: true }
      const active = responses.map((_, index) =>
        isolatedApiClient
          .get(`/rate-limit-active-${index}`, config)
          .catch((error: unknown) => error)
      )
      const queued = isolatedApiClient.get('/rate-limit-queued', config)
      const queuedOutcome = queued.catch((error: unknown) => error)

      try {
        await vi.advanceTimersByTimeAsync(0)
        expect(mockFetch).toHaveBeenCalledTimes(4)
        responses[0]?.resolve(
          jsonResponse(
            { error: { code: 'RATE_LIMITED', message: 'Too many requests' } },
            { status: 429, headers: retryAfter ? { 'Retry-After': retryAfter } : {} }
          )
        )

        await vi.advanceTimersByTimeAsync(waitMs - 1)
        expect(mockFetch).toHaveBeenCalledTimes(4)
        await vi.advanceTimersByTimeAsync(1)
        await expect(queued).resolves.toEqual({ ok: true })
        expect(mockFetch).toHaveBeenCalledTimes(5)
        await expect(active[0]).resolves.toMatchObject({ status: 429 })
      } finally {
        for (const response of responses) response.resolve(jsonResponse({ ok: true }))
        await vi.advanceTimersByTimeAsync(waitMs)
        await Promise.all([...active, queuedOutcome])
      }
    }
  )

  it('ignores a rate-limit response received after cancellation', async () => {
    vi.resetModules()
    const { apiClient: isolatedApiClient } = await import('../client')
    vi.useFakeTimers()
    const controller = new AbortController()
    const config = { skipSecurity: true, skipErrorToast: true }
    mockFetch.mockImplementationOnce(() => {
      queueMicrotask(() => controller.abort())
      return Promise.resolve(
        jsonResponse(
          { detail: 'Too many requests' },
          { status: 429, headers: { 'Retry-After': '2' } }
        )
      )
    })
    mockFetch.mockResolvedValue(jsonResponse({ ok: true }))
    const cancelled = isolatedApiClient
      .get('/cancelled-rate-limit', { ...config, signal: controller.signal })
      .catch((error: unknown) => error)

    await vi.advanceTimersByTimeAsync(0)
    await expect(cancelled).resolves.toMatchObject({ name: 'ApiError', status: 408 })
    const next = isolatedApiClient.get('/after-cancelled-rate-limit', config)
    const nextOutcome = next.catch((error: unknown) => error)
    try {
      await vi.advanceTimersByTimeAsync(0)
      expect(mockFetch).toHaveBeenCalledTimes(2)
      await expect(next).resolves.toEqual({ ok: true })
    } finally {
      await vi.runAllTimersAsync()
      await nextOutcome
    }
  })

  describe('avatar upload contract', () => {
    const busyBody = {
      success: false,
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Avatar upload is temporarily busy. Please try again.',
      },
      meta: {
        api_version: '1.0.0',
        request_id: 'arch72-avatar-capture',
        timestamp: '2026-11-23T05:21:44Z',
      },
    }

    function busyAvatarResponse(): Response {
      return jsonResponse(busyBody, { status: 503, headers: { 'Retry-After': '1' } })
    }

    it('forwards avatar upload cancellation to the in-flight fetch', async () => {
      establishRuntimeSession()
      const controller = new AbortController()
      const pending = Promise.withResolvers<Response>()
      mockFetch.mockReturnValueOnce(pending.promise)
      const file = new File(['avatar-fixture'], 'avatar.png', { type: 'image/png' })
      const upload = userService.uploadAvatar(file, {
        signal: controller.signal,
        skipErrorToast: true,
      })

      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(1))
      const signal = getLastRequestInit().signal
      expect(signal?.aborted).toBe(false)
      controller.abort()
      pending.reject(new DOMException('Aborted', 'AbortError'))
      await expect(upload).rejects.toBeInstanceOf(Error)
      expect(signal?.aborted).toBe(true)
    })

    it('surfaces a busy avatar upload without retrying or logging out', async () => {
      establishRuntimeSession()
      const session = getAuthRuntimeSession()
      const logoutHandler = vi.fn()
      window.addEventListener('auth:logout', logoutHandler)
      mockFetch.mockResolvedValueOnce(busyAvatarResponse())
      try {
        await expect(
          userService.uploadAvatar(
            new File(['avatar-fixture'], 'avatar.png', { type: 'image/png' })
          )
        ).rejects.toMatchObject({
          status: 503,
          code: 'SERVICE_UNAVAILABLE',
        })
        expect(mockFetch).toHaveBeenCalledTimes(1)
        expect(logoutHandler).not.toHaveBeenCalled()
        expect(getAuthRuntimeSession()).toBe(session)
        const request = getLastRequestInit()
        expect(mockFetch.mock.calls[0]?.[0]).toBe('/api/v1/upload/avatar')
        expect(request.headers['Content-Type']).toMatch(/^multipart\/form-data; boundary=/)
        expect(new TextDecoder().decode(request.body as Uint8Array)).toContain(
          'name="file"; filename="avatar.png"'
        )
      } finally {
        window.removeEventListener('auth:logout', logoutHandler)
      }
    })

    it('allows a fresh avatar request after a busy result with a new request ID', async () => {
      establishRuntimeSession()
      const file = new File(['avatar-fixture'], 'avatar.png', { type: 'image/png' })
      const uploaded = { url: '/api/v1/media/avatar/fixture.jpg', content_type: 'image/jpeg' }
      mockFetch
        .mockResolvedValueOnce(busyAvatarResponse())
        .mockResolvedValueOnce(jsonResponse({ success: true, data: uploaded }, { status: 200 }))

      await expect(userService.uploadAvatar(file)).rejects.toMatchObject({
        status: 503,
        code: 'SERVICE_UNAVAILABLE',
      })
      const firstHeaders = getLastRequestInit().headers
      await expect(userService.uploadAvatar(file)).resolves.toEqual(uploaded)
      const nextHeaders = getLastRequestInit().headers

      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(firstHeaders['X-Request-Id']).toEqual(expect.any(String))
      expect(nextHeaders['X-Request-Id']).not.toBe(firstHeaders['X-Request-Id'])
    })
  })

  describe('error handling', () => {
    it.each([false, true])(
      'normalizes malformed successful JSON with skipErrorToast=%s',
      async (skipErrorToast) => {
        mockFetch.mockResolvedValueOnce(new Response('{"items":'))

        await expect(apiClient.get('/feed', { skipErrorToast })).rejects.toMatchObject({
          name: 'ApiError',
          message: 'error.networkError',
          messageKey: 'error.networkError',
          status: 0,
        })
        expect(mockToastError).toHaveBeenCalledTimes(skipErrorToast ? 0 : 1)
        expect(mockReportClientEvent).toHaveBeenCalledWith(
          'client.request.transport_failed',
          { endpoint: '/feed', method: 'GET' },
          expect.any(Object)
        )
      }
    )

    it.each(['json', 'text', 'blob'] as const)(
      'normalizes an interrupted %s response body',
      async (responseType) => {
        const body = new ReadableStream({
          start(controller) {
            controller.error(new Error('Response body interrupted'))
          },
        })
        mockFetch.mockResolvedValueOnce(new Response(body))

        await expect(
          apiClient.request('/download', { responseType, skipErrorToast: true })
        ).rejects.toMatchObject({
          name: 'ApiError',
          message: 'error.networkError',
          messageKey: 'error.networkError',
          status: 0,
        })
      }
    )

    it('returns raw responses without consuming the body', async () => {
      const response = new Response('event: ready\ndata: {}\n\n')
      mockFetch.mockResolvedValueOnce(response)

      const result = await apiClient.response('/inbox/stream')

      expect(result).toBe(response)
      expect(result.bodyUsed).toBe(false)
      expect(mockReportClientEvent).not.toHaveBeenCalled()
    })

    it('throws ApiError for 404 responses', async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ detail: 'Not found' }, { status: 404 }))

      await expect(apiClient.get('/not-found')).rejects.toThrow(ApiError)
    })

    it('raises the hard reload gate when the backend reports CLIENT_CONTRACT_MISMATCH', async () => {
      const hardReloadHandler = vi.fn()
      window.addEventListener('app:hard-reload-required', hardReloadHandler)

      mockFetch.mockResolvedValueOnce(
        jsonResponse(
          {
            success: false,
            error: {
              code: 'CLIENT_CONTRACT_MISMATCH',
              message: 'Contract mismatch',
            },
          },
          { status: 409 }
        )
      )

      await expect(apiClient.get('/profile')).rejects.toMatchObject({
        status: 426,
        code: 'CLIENT_UPGRADE_REQUIRED',
      })
      expect(hardReloadHandler).toHaveBeenCalledTimes(1)

      window.removeEventListener('app:hard-reload-required', hardReloadHandler)
    })

    it('throws ApiError for 500 responses', async () => {
      mockFetch.mockResolvedValueOnce(jsonResponse({ detail: 'Server error' }, { status: 500 }))

      await expect(apiClient.get('/error')).rejects.toThrow(ApiError)
    })

    it('treats Cloudflare tunnel HTML failures as service unavailable', async () => {
      const cloudflareTunnelHtml = `
        <html>
          <body>
            <h1>Error 1033</h1>
            <h2>Cloudflare Tunnel error</h2>
          </body>
        </html>
      `

      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 404,
        headers: new Headers({
          'Content-Type': 'text/html; charset=utf-8',
        }),
        json: () => Promise.reject(new SyntaxError('Unexpected token < in JSON')),
        text: () => Promise.resolve(cloudflareTunnelHtml),
        clone() {
          return this
        },
      })

      await expect(apiClient.get('/home')).rejects.toMatchObject({
        message: 'error.serviceUnavailable',
        status: 530,
      })
    })

    it('retries JSON requests after verification is required', async () => {
      mockEnsureVerificationToken.mockResolvedValueOnce('verification-token-1')
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { detail: 'verification required' },
            { status: 403, headers: { 'X-Verification-Required': 'true' } }
          )
        )
        .mockResolvedValueOnce(jsonResponse({ success: true, data: { ok: true } }))

      const result = await apiClient.post(
        '/sensitive',
        { foo: 'bar' },
        { verificationAction: 'change_password' }
      )

      expect(result).toEqual({ ok: true })
      expect(mockEnsureVerificationToken).toHaveBeenCalledWith('change_password', {
        resourceId: undefined,
      })
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(mockFetch.mock.calls[1]?.[1]).toEqual(
        expect.objectContaining({
          body: JSON.stringify({ foo: 'bar', verification_token: 'verification-token-1' }),
        })
      )
    })

    it('retries DELETE requests with a verification header', async () => {
      mockEnsureVerificationToken.mockResolvedValueOnce('verification-token-2')
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { detail: 'verification required' },
            { status: 403, headers: { 'X-Verification-Required': 'true' } }
          )
        )
        .mockResolvedValueOnce(new Response(null, { status: 204, headers: new Headers() }))

      const result = await apiClient.delete('/devices/1', {
        verificationAction: 'revoke_sessions',
      })

      expect(result).toBeUndefined()
      expect(mockEnsureVerificationToken).toHaveBeenCalledWith('revoke_sessions', {
        resourceId: undefined,
      })
      expect(mockFetch.mock.calls[1]?.[1]).toEqual(
        expect.objectContaining({
          headers: expect.objectContaining({
            'X-Verification-Token': 'verification-token-2',
          }),
        })
      )
    })

    it('dispatches auth:logout on authenticated 401 responses', async () => {
      const logoutHandler = vi.fn()
      window.addEventListener('auth:logout', logoutHandler)
      establishRuntimeSession()
      mockFetch
        .mockResolvedValueOnce(jsonResponse({ detail: 'Unauthorized' }, { status: 401 }))
        .mockResolvedValueOnce(jsonResponse({ detail: 'Unauthorized' }, { status: 401 }))

      await expect(apiClient.get('/profile')).rejects.toThrow(ApiError)

      expect(logoutHandler).toHaveBeenCalledTimes(1)
      expect(logoutHandler.mock.calls[0]?.[0]).toMatchObject({
        detail: { reason: 'auth_failed' },
      })
      window.removeEventListener('auth:logout', logoutHandler)
    })

    it('rebuilds client security headers and retries once after proxy refreshes cookies on 401', async () => {
      establishRuntimeSession()

      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { error: 'UNAUTHORIZED', message: 'Unauthorized' },
            {
              status: 401,
              headers: {
                'X-Bff-Auth-Retry-Required': 'true',
              },
            }
          )
        )
        .mockResolvedValueOnce(jsonResponse({ ok: true }))

      await expect(apiClient.get('/auth/me')).resolves.toEqual({ ok: true })

      expect(mockFetch).toHaveBeenCalledTimes(2)

      const firstInit = mockFetch.mock.calls[0]?.[1] as RequestInit
      const secondInit = mockFetch.mock.calls[1]?.[1] as RequestInit
      const firstHeaders = firstInit.headers as Record<string, string>
      const secondHeaders = secondInit.headers as Record<string, string>

      expect(firstHeaders['X-Request-Id']).toBeTruthy()
      expect(secondHeaders['X-Request-Id']).toBeTruthy()
      expect(secondHeaders['X-Request-Id']).not.toBe(firstHeaders['X-Request-Id'])
      expect(secondHeaders['X-Client-Fingerprint']).toBe('fingerprint-123')
    })

    it('does not attempt browser-side refresh when concurrent requests return 401', async () => {
      establishRuntimeSession()

      mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input)

        if (url.endsWith('/api/v1/profile')) {
          return jsonResponse({ detail: 'Unauthorized' }, { status: 401 })
        }

        if (url.endsWith('/api/v1/settings')) {
          return jsonResponse({ detail: 'Unauthorized' }, { status: 401 })
        }

        throw new Error(`Unexpected URL: ${url}`)
      })

      const logoutHandler = vi.fn()
      window.addEventListener('auth:logout', logoutHandler)

      const results = await Promise.allSettled([
        apiClient.get('/profile'),
        apiClient.get('/settings'),
      ])
      const requestedUrls = mockFetch.mock.calls.map(([input]) => String(input))

      expect(results).toHaveLength(2)
      expect(results.every((result) => result.status === 'rejected')).toBe(true)
      expect(requestedUrls.filter((url) => url.endsWith('/api/v1/profile'))).toHaveLength(1)
      expect(requestedUrls.filter((url) => url.endsWith('/api/v1/settings'))).toHaveLength(1)
      expect(requestedUrls.some((url) => url.endsWith('/api/v1/auth/refresh'))).toBe(false)
      expect(logoutHandler).toHaveBeenCalledTimes(1)

      window.removeEventListener('auth:logout', logoutHandler)
    })

    it('does not fall back to a refresh transport after a 401', async () => {
      const logoutHandler = vi.fn()
      window.addEventListener('auth:logout', logoutHandler)

      establishRuntimeSession()

      mockFetch.mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input)

        if (url.endsWith('/api/v1/profile')) {
          return jsonResponse({ detail: 'Unauthorized' }, { status: 401 })
        }

        throw new Error(`Unexpected URL: ${url}`)
      })

      await expect(apiClient.get('/profile')).rejects.toThrow(ApiError)

      expect(logoutHandler).toHaveBeenCalledTimes(1)
      expect(logoutHandler.mock.calls[0]?.[0]).toMatchObject({
        detail: { reason: 'auth_failed' },
      })

      window.removeEventListener('auth:logout', logoutHandler)
    })

    it('does not retry more than once after proxy refreshes cookies on 401', async () => {
      const logoutHandler = vi.fn()
      window.addEventListener('auth:logout', logoutHandler)

      establishRuntimeSession()

      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { error: 'UNAUTHORIZED', message: 'Unauthorized' },
            {
              status: 401,
              headers: {
                'X-Bff-Auth-Retry-Required': 'true',
              },
            }
          )
        )
        .mockResolvedValueOnce(
          jsonResponse(
            { error: 'UNAUTHORIZED', message: 'Unauthorized' },
            {
              status: 401,
              headers: {
                'X-Bff-Auth-Retry-Required': 'true',
              },
            }
          )
        )

      await expect(apiClient.get('/auth/me')).rejects.toThrow(ApiError)

      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(logoutHandler).toHaveBeenCalledTimes(1)

      window.removeEventListener('auth:logout', logoutHandler)
    })
  })
})
