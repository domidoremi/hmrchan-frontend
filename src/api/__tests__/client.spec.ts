import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, ApiNetworkError, apiClient } from '../client'
import { userService } from '../userService'
import {
  clearAuthRuntimeSession,
  establishAuthRuntimeSession,
  getAuthRuntimeSession,
} from '../client/auth-runtime'
import * as clientSecurityModule from '../client/client-security'
import {
  clientChallengeState,
  dismissClientChallenge,
  resolveClientChallenge,
} from '../clientChallengeBridge'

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
    error: vi.fn(),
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

function mockPendingResponse(status: number) {
  let streamController!: ReadableStreamDefaultController<Uint8Array>
  let signal: AbortSignal | null | undefined
  const { promise: reading, resolve: markReading } = Promise.withResolvers<void>()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      streamController = controller
      controller.enqueue(new TextEncoder().encode('{"started":true'))
    },
    pull() {
      markReading()
    },
  })
  const response = new Response(body, { status })
  const onAbort = () => streamController.error(signal?.reason)
  mockFetch.mockImplementationOnce(async (_url: string, init: RequestInit) => {
    signal = init.signal
    signal?.addEventListener('abort', onAbort, { once: true })
    return response
  })

  return {
    response,
    reading,
    get signal() {
      return signal
    },
    finish() {
      signal?.removeEventListener('abort', onAbort)
      if (!signal?.aborted) {
        streamController.enqueue(new TextEncoder().encode('}'))
        streamController.close()
      }
    },
  }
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
  })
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

    it('keeps equivalent reads with independent cancellation signals separate', async () => {
      const responses: Array<(response: Response) => void> = []
      mockFetch.mockImplementation(
        (_url, init) =>
          new Promise<Response>((resolve, reject) => {
            const signal = init?.signal
            if (signal?.aborted) {
              reject(signal.reason)
              return
            }
            signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
            responses.push(resolve)
          })
      )
      const firstController = new AbortController()
      const secondController = new AbortController()
      const first = apiClient
        .get('/posts', { dedupeKey: 'public-post-list', signal: firstController.signal })
        .catch((error: unknown) => error)
      const second = apiClient.get('/posts', {
        dedupeKey: 'public-post-list',
        signal: secondController.signal,
      })

      await vi.waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2))
      firstController.abort()
      await expect(first).resolves.toBe(firstController.signal.reason)
      expect(secondController.signal.aborted).toBe(false)

      responses[1]?.(jsonResponse({ success: true, data: { id: 'second' } }))
      await expect(second).resolves.toEqual({ id: 'second' })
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
        skipErrorToast: true,
      })

      await vi.waitFor(() => {
        expect(rejectFetch).toBeTypeOf('function')
      })

      controller.abort()
      rejectFetch?.(new DOMException('Aborted', 'AbortError'))

      await expect(requestPromise).rejects.toBeInstanceOf(Error)
      expect(capturedSignal?.aborted).toBe(true)
    })

    it.each([
      { status: 200, abort: 'timeout', responseType: 'json' },
      { status: 200, abort: 'caller', responseType: 'text' },
      { status: 401, abort: 'timeout', responseType: 'json' },
    ] as const)(
      'aborts a stalled $status response body on $abort',
      async ({ status, abort, responseType }) => {
        vi.useFakeTimers()
        establishRuntimeSession()
        const pending = mockPendingResponse(status)
        const controller = new AbortController()
        const onResponseHeaders = vi.fn()
        const result = apiClient
          .get('/test', {
            signal: controller.signal,
            timeout: 100,
            responseType,
            onResponseHeaders,
            skipSecurity: true,
            skipErrorToast: true,
          })
          .catch((error: unknown) => error)

        try {
          await pending.reading
          expect(onResponseHeaders).toHaveBeenCalledTimes(status === 200 ? 1 : 0)

          if (abort === 'caller') controller.abort()
          else await vi.advanceTimersByTimeAsync(100)

          expect(pending.signal?.aborted).toBe(true)
          const assertOutcome = {
            caller: (error: unknown) => expect(error).toBe(controller.signal.reason),
            timeout: (error: unknown) =>
              expect(error).toMatchObject({ status: 408, message: 'error.timeout' }),
          }
          assertOutcome[abort](await result)
          expect(getAuthRuntimeSession()).toBeTruthy()
          expect(mockFetch).toHaveBeenCalledTimes(1)
        } finally {
          pending.finish()
          await result
          vi.useRealTimers()
        }
      }
    )

    it('hands off an unread raw response without aborting its stream later', async () => {
      vi.useFakeTimers()
      const pending = mockPendingResponse(200)
      const controller = new AbortController()
      try {
        const response = await apiClient.response('/inbox/stream', {
          signal: controller.signal,
          timeout: 100,
          skipAuth: true,
          skipSecurity: true,
        })

        expect(response).toBe(pending.response)
        expect(response.bodyUsed).toBe(false)
        await vi.advanceTimersByTimeAsync(100)
        controller.abort()
        expect(pending.signal?.aborted).toBe(false)
      } finally {
        pending.finish()
        vi.useRealTimers()
      }
      await expect(pending.response.json()).resolves.toEqual({ started: true })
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

    it('ignores a cancelled identity check even if a missing-session response arrives later', async () => {
      const controller = new AbortController()
      const pending = Promise.withResolvers<Response>()
      const sent = Promise.withResolvers<void>()
      establishRuntimeSession()
      mockFetch.mockImplementationOnce(() => {
        sent.resolve()
        return pending.promise
      })
      const result = apiClient.post('/auth/verify-identity', null, {
        signal: controller.signal,
        skipUnauthorizedRetry: true,
        skipAuthLogoutOnUnauthorized: true,
        skipErrorToast: true,
      })
      await sent.promise
      controller.abort()
      establishRuntimeSession(2)
      pending.resolve(jsonResponse({ detail: 'Not authenticated' }, { status: 401 }))
      await expect(result).rejects.toBe(controller.signal.reason)
      expect(getAuthRuntimeSession()?.permissionVersion).toBe('2')
      expect(mockFetch).toHaveBeenCalledTimes(1)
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

  describe('challenge recovery', () => {
    function challengeResponse(): Response {
      return jsonResponse(
        {
          error: { code: 'CHALLENGE_REQUIRED', message: 'Challenge required' },
          turnstile_site_key: 'test-site-key',
        },
        { status: 403 }
      )
    }

    afterEach(() => {
      if (clientChallengeState.isOpen.value) dismissClientChallenge()
    })

    it('retries after a successful challenge and stops after a second challenge rejection', async () => {
      mockFetch.mockImplementation(async () => challengeResponse())
      const result = apiClient.get('/challenged', { skipErrorToast: true })
      const outcome = result.catch((error: unknown) => error)
      await vi.waitFor(() => expect(clientChallengeState.isOpen.value).toBe(true))
      expect(clientChallengeState.turnstileSiteKey.value).toBe('test-site-key')
      resolveClientChallenge()

      await expect(outcome).resolves.toMatchObject({ status: 403, code: 'CHALLENGE_REQUIRED' })
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(clientChallengeState.isOpen.value).toBe(false)
    })

    it('retries a challenged request with a fresh active timeout signal', async () => {
      mockFetch
        .mockResolvedValueOnce(challengeResponse())
        .mockResolvedValueOnce(jsonResponse({ recovered: true }))
      const result = apiClient.get('/challenged')
      await vi.waitFor(() => expect(clientChallengeState.isOpen.value).toBe(true))
      resolveClientChallenge()

      await expect(result).resolves.toEqual({ recovered: true })
      expect(mockFetch).toHaveBeenCalledTimes(2)
      const firstSignal = mockFetch.mock.calls[0]?.[1].signal as AbortSignal
      const retrySignal = mockFetch.mock.calls[1]?.[1].signal as AbortSignal
      expect(retrySignal).not.toBe(firstSignal)
      expect(retrySignal.aborted).toBe(false)
    })

    it('returns the challenge error without retrying when the dialog is dismissed', async () => {
      mockFetch.mockResolvedValueOnce(challengeResponse())
      const result = apiClient.get('/challenged', { skipErrorToast: true })
      const outcome = result.catch((error: unknown) => error)
      await vi.waitFor(() => expect(clientChallengeState.isOpen.value).toBe(true))
      dismissClientChallenge()

      await expect(outcome).resolves.toMatchObject({ status: 403, code: 'CHALLENGE_REQUIRED' })
      expect(mockFetch).toHaveBeenCalledOnce()
    })

    it.each(['external abort', 'configured timeout'] as const)(
      'cancels challenge waiting after %s and ignores late challenge completion',
      async (cancelReason) => {
        mockFetch.mockResolvedValueOnce(challengeResponse())
        const controller = new AbortController()
        const rejected = vi.fn()
        const result = apiClient
          .get('/challenged', {
            signal: controller.signal,
            timeout: cancelReason === 'configured timeout' ? 100 : 1000,
            skipErrorToast: true,
          })
          .catch(rejected)
        await vi.waitFor(() => expect(clientChallengeState.isOpen.value).toBe(true))
        if (cancelReason === 'external abort') controller.abort()

        try {
          await vi.waitFor(() => expect(rejected).toHaveBeenCalledOnce())
          const timeoutFailure = expect.objectContaining({ status: 408 })
          expect(rejected).toHaveBeenCalledWith(
            cancelReason === 'external abort' ? controller.signal.reason : timeoutFailure
          )
          expect(clientChallengeState.isOpen.value).toBe(false)
          expect(controller.signal.aborted).toBe(cancelReason === 'external abort')
        } finally {
          resolveClientChallenge()
          await result
        }
        expect(mockFetch).toHaveBeenCalledOnce()
      }
    )

    it('cancels one challenged request while another completes and retries', async () => {
      mockFetch
        .mockResolvedValueOnce(challengeResponse())
        .mockResolvedValueOnce(challengeResponse())
        .mockResolvedValueOnce(jsonResponse({ recovered: true }))
      const controller = new AbortController()
      const rejected = vi.fn()
      const first = apiClient
        .get('/first', { signal: controller.signal, skipErrorToast: true })
        .catch(rejected)
      await vi.waitFor(() => expect(clientChallengeState.isOpen.value).toBe(true))
      const second = apiClient.get('/second')
      await vi.waitFor(() =>
        expect(
          mockReportClientEvent.mock.calls.filter(
            ([event]) => event === 'client.challenge.requested'
          )
        ).toHaveLength(2)
      )

      try {
        controller.abort()
        await vi.waitFor(() => expect(rejected).toHaveBeenCalledOnce())
        expect(rejected).toHaveBeenCalledWith(controller.signal.reason)
        expect(clientChallengeState.isOpen.value).toBe(true)
      } finally {
        resolveClientChallenge()
        await first
        await expect(second).resolves.toEqual({ recovered: true })
      }
      expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([
        '/api/v1/first',
        '/api/v1/second',
        '/api/v1/second',
      ])
    })
  })

  describe('signature recovery', () => {
    it.each(['external abort', 'configured timeout'] as const)(
      'stops waiting for required client reinitialization after %s',
      async (cancelReason) => {
        const refresh = Promise.withResolvers<{ trust_level: string }>()
        mockClientSecurity.init.mockReturnValueOnce(refresh.promise)
        mockFetch.mockResolvedValueOnce(
          jsonResponse(
            { error: { code: 'CLIENT_REINIT_REQUIRED', message: 'Client reinit required' } },
            { status: 403, headers: { 'X-Client-Reinit-Required': 'true' } }
          )
        )
        const controller = new AbortController()
        const rejected = vi.fn()
        const result = apiClient
          .get('/reinitialize', {
            signal: controller.signal,
            timeout: cancelReason === 'configured timeout' ? 100 : 1000,
            skipErrorToast: true,
          })
          .catch(rejected)

        try {
          await vi.waitFor(() => expect(mockClientSecurity.init).toHaveBeenCalledOnce())
          if (cancelReason === 'external abort') controller.abort()
          await vi.waitFor(() => expect(rejected).toHaveBeenCalledOnce())
          const timeoutFailure = expect.objectContaining({ status: 408 })
          expect(rejected).toHaveBeenCalledWith(
            cancelReason === 'external abort' ? controller.signal.reason : timeoutFailure
          )
          expect(mockFetch).toHaveBeenCalledOnce()
        } finally {
          refresh.resolve({ trust_level: 'untrusted' })
          await result
        }
        await vi.waitFor(() =>
          expect(clientSecurityModule.isCredentialRefreshInProgress()).toBe(false)
        )
        expect(mockFetch).toHaveBeenCalledOnce()
      }
    )

    it.each([
      ['initiating', 'signature'],
      ['waiting', 'signature'],
      ['initiating', 'reinit'],
      ['waiting', 'reinit'],
    ])(
      'cancels the %s request during credential refresh without stopping the other request',
      async (cancelledRequest, recoveryType) => {
        const refresh = Promise.withResolvers<{ trust_level: string }>()
        mockClientSecurity.init.mockReturnValueOnce(refresh.promise)
        const invalidCredentials = () =>
          jsonResponse(
            { error: { code: 'INVALID_CLIENT_TOKEN', message: 'invalid client token' } },
            {
              status: 403,
              ...(recoveryType === 'reinit'
                ? { headers: { 'X-Client-Reinit-Required': 'true' } }
                : {}),
            }
          )
        mockFetch
          .mockResolvedValueOnce(invalidCredentials())
          .mockResolvedValueOnce(invalidCredentials())
          .mockResolvedValueOnce(jsonResponse({ recovered: true }))
        const subscribe = vi.spyOn(clientSecurityModule, 'subscribeCredentialRefresh')
        const firstController = new AbortController()
        const secondController = new AbortController()
        const firstRejected = vi.fn()
        const secondRejected = vi.fn()
        const first = apiClient
          .get('/first', { signal: firstController.signal, skipErrorToast: true })
          .catch(firstRejected)
        let second: Promise<unknown> | undefined

        try {
          await vi.waitFor(() => expect(mockClientSecurity.init).toHaveBeenCalledOnce())
          second = apiClient
            .get('/second', { signal: secondController.signal, skipErrorToast: true })
            .catch(secondRejected)
          await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(2))

          const controller = cancelledRequest === 'initiating' ? firstController : secondController
          const rejected = cancelledRequest === 'initiating' ? firstRejected : secondRejected
          controller.abort()
          await vi.waitFor(() => expect(rejected).toHaveBeenCalledOnce())
          expect(rejected).toHaveBeenCalledWith(controller.signal.reason)
          expect(clientSecurityModule.isCredentialRefreshInProgress()).toBe(true)
          expect(mockFetch).toHaveBeenCalledTimes(2)
        } finally {
          refresh.resolve({ trust_level: 'untrusted' })
          const [firstResult, secondResult] = await Promise.all([first, second])
          expect(cancelledRequest === 'initiating' ? secondResult : firstResult).toEqual({
            recovered: true,
          })
        }

        expect(mockClientSecurity.init).toHaveBeenCalledExactlyOnceWith(true, {
          promptChallenge: false,
        })
        expect(mockFetch.mock.calls.map(([url]) => url)).toEqual([
          '/api/v1/first',
          '/api/v1/second',
          cancelledRequest === 'initiating' ? '/api/v1/second' : '/api/v1/first',
        ])
        expect(clientSecurityModule.isCredentialRefreshInProgress()).toBe(false)
      }
    )

    it.each(['success', 'failure'])(
      'stops waiting for credential refresh before its late %s when the request timeout expires',
      async (outcome) => {
        const refresh = Promise.withResolvers<{ trust_level: string }>()
        mockClientSecurity.init.mockReturnValueOnce(refresh.promise)
        mockFetch.mockResolvedValueOnce(
          jsonResponse(
            { error: { code: 'INVALID_CLIENT_TOKEN', message: 'invalid client token' } },
            { status: 403 }
          )
        )
        const rejected = vi.fn()
        const result = apiClient
          .get('/timeout', { timeout: 100, skipErrorToast: true })
          .catch(rejected)

        try {
          await vi.waitFor(() => expect(rejected).toHaveBeenCalledOnce())
          expect(rejected).toHaveBeenCalledWith(expect.objectContaining({ status: 408 }))
          expect(clientSecurityModule.isCredentialRefreshInProgress()).toBe(true)
          expect(mockFetch).toHaveBeenCalledOnce()
        } finally {
          if (outcome === 'success') refresh.resolve({ trust_level: 'untrusted' })
          else refresh.reject(new Error('Refresh failed'))
          await result
        }

        await vi.waitFor(() =>
          expect(clientSecurityModule.isCredentialRefreshInProgress()).toBe(false)
        )
      }
    )

    it('settles all refresh waiters after a failure and allows a new refresh', async () => {
      const refresh = Promise.withResolvers<{ trust_level: string }>()
      mockClientSecurity.init.mockReturnValueOnce(refresh.promise)
      const invalidCredentials = () =>
        jsonResponse(
          { error: { code: 'INVALID_CLIENT_TOKEN', message: 'invalid client token' } },
          { status: 403 }
        )
      mockFetch
        .mockResolvedValueOnce(invalidCredentials())
        .mockResolvedValueOnce(invalidCredentials())
        .mockResolvedValueOnce(invalidCredentials())
        .mockResolvedValueOnce(jsonResponse({ recovered: true }))
      const subscribe = vi.spyOn(clientSecurityModule, 'subscribeCredentialRefresh')
      const results = Promise.allSettled([
        apiClient.get('/first', { skipErrorToast: true }),
        apiClient.get('/second', { skipErrorToast: true }),
      ])
      await vi.waitFor(() => expect(subscribe).toHaveBeenCalledTimes(2))
      refresh.reject(new Error('Refresh failed'))

      for (const result of await results) {
        expect(result).toMatchObject({
          status: 'rejected',
          reason: { status: 403, code: 'INVALID_CLIENT_TOKEN' },
        })
      }
      expect(clientSecurityModule.isCredentialRefreshInProgress()).toBe(false)
      await expect(apiClient.get('/third')).resolves.toEqual({ recovered: true })
      expect(mockClientSecurity.init).toHaveBeenCalledTimes(2)
      expect(mockFetch).toHaveBeenCalledTimes(4)
    })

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
    function reinitRequired() {
      return jsonResponse(
        { detail: 'Reinitialize' },
        {
          status: 403,
          headers: { 'X-Client-Reinit-Required': 'true' },
        }
      )
    }

    function proxyRetryRequired() {
      return jsonResponse(
        { detail: 'Refresh complete' },
        {
          status: 401,
          headers: { 'X-Bff-Auth-Retry-Required': 'true' },
        }
      )
    }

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

    it('keeps one submission key across client reinitialization and proxy retries only', async () => {
      const payload = { message: 'Follow up on my request' }
      const options = Object.freeze({ skipErrorToast: true })
      mockFetch
        .mockResolvedValueOnce(reinitRequired())
        .mockResolvedValueOnce(proxyRetryRequired())
        .mockResolvedValueOnce(jsonResponse({ ok: true }))
        .mockResolvedValueOnce(jsonResponse({ ok: true }))

      await expect(apiClient.post('/feedback', payload, options)).resolves.toEqual({ ok: true })
      expect(mockFetch).toHaveBeenCalledTimes(3)
      const attempts = mockFetch.mock.calls.map(
        ([, init]) => new Headers((init as RequestInit).headers)
      )
      const key = attempts[0]?.get('Idempotency-Key')
      expect(key).toBeTruthy()
      expect(attempts.map((headers) => headers.get('Idempotency-Key'))).toEqual([key, key, key])
      const requestIds = attempts.map((headers) => headers.get('X-Request-Id'))
      expect(requestIds.every(Boolean)).toBe(true)
      expect(new Set(requestIds).size).toBe(3)

      await apiClient.post('/feedback', payload, options)
      const nextKey = getLastRequestInit().headers['Idempotency-Key']
      expect(nextKey).toBeTruthy()
      expect(nextKey).not.toBe(key)
    })

    it('accepts a successful null result after reinitialization instead of reporting the first error', async () => {
      mockFetch
        .mockResolvedValueOnce(reinitRequired())
        .mockResolvedValueOnce(jsonResponse({ success: true, data: null }))

      await expect(
        apiClient.post('/contact/send', { message: 'Example' }, { skipAuth: true })
      ).resolves.toBeNull()
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('stops after one reinitialization if the second attempt is also rejected', async () => {
      mockFetch.mockResolvedValueOnce(reinitRequired()).mockResolvedValueOnce(reinitRequired())

      await expect(apiClient.post('/feedback', { message: 'Example' })).rejects.toMatchObject({
        status: 403,
      })
      expect(mockClientSecurity.init).toHaveBeenCalledTimes(1)
      expect(mockFetch).toHaveBeenCalledTimes(2)
    })

    it('keeps the export key when the user completes required verification', async () => {
      mockEnsureVerificationToken.mockResolvedValueOnce('test-export-verification')
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { detail: 'Verification required' },
            {
              status: 403,
              headers: { 'X-Verification-Required': 'true' },
            }
          )
        )
        .mockResolvedValueOnce(jsonResponse({ ok: true }))

      await apiClient.post('/account/export-data', null, { verificationAction: 'export_data' })
      expect(mockFetch).toHaveBeenCalledTimes(2)
      const first = new Headers((mockFetch.mock.calls[0]?.[1] as RequestInit).headers)
      const second = new Headers(getLastRequestInit().headers)
      expect(first.get('Idempotency-Key')).toBeTruthy()
      expect(second.get('Idempotency-Key')).toBe(first.get('Idempotency-Key'))
      expect(second.get('X-Verification-Token')).toBe('test-export-verification')
    })

    it.each([false, 'feedback-queue-1'] as const)(
      'honors the configured idempotency setting (%s) on a proxy retry',
      async (idempotencyKey) => {
        mockFetch
          .mockResolvedValueOnce(proxyRetryRequired())
          .mockResolvedValueOnce(jsonResponse({ ok: true }))
        await apiClient.post('/feedback', { message: 'Example' }, { idempotencyKey })
        expect(mockFetch).toHaveBeenCalledTimes(2)
        for (const [, init] of mockFetch.mock.calls) {
          expect(new Headers((init as RequestInit).headers).get('Idempotency-Key')).toBe(
            idempotencyKey || null
          )
        }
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

  describe('request preparation cancellation', () => {
    it('does not read files or prepare headers for an already cancelled upload', async () => {
      const controller = new AbortController()
      controller.abort()
      const read = vi.spyOn(Blob.prototype, 'arrayBuffer')
      const formData = new FormData()
      formData.append('files', new File(['image'], 'image.png', { type: 'image/png' }))

      const result = apiClient.post('/comment-images', formData, {
        signal: controller.signal,
        skipErrorToast: true,
      })
      const error = await result.catch((error: unknown) => error)

      expect(read).not.toHaveBeenCalled()
      expect(mockGetDeviceFingerprint).not.toHaveBeenCalled()
      expect(mockFetch).not.toHaveBeenCalled()
      expect(error).toBe(controller.signal.reason)
    })

    it.each(['multipart', 'blob'])(
      'stops %s preparation after a cancelled file read',
      async (type) => {
        const controller = new AbortController()
        const reason = new DOMException('Upload cancelled', 'AbortError')
        const pending = Promise.withResolvers<ArrayBuffer>()
        const read = vi
          .spyOn(Blob.prototype, 'arrayBuffer')
          .mockReturnValueOnce(pending.promise)
          .mockResolvedValue(new ArrayBuffer(1))
        const file = new File(['image'], 'image.png', { type: 'image/png' })
        const formData = new FormData()
        formData.append('files', file)
        formData.append('files', new File(['other image'], 'other.png', { type: 'image/png' }))
        const result = apiClient.post('/upload', type === 'multipart' ? formData : file, {
          signal: controller.signal,
          skipErrorToast: true,
        })
        expect(read).toHaveBeenCalledOnce()

        controller.abort(reason)
        const rejected = result.catch((error: unknown) => error)
        pending.resolve(new ArrayBuffer(1))
        const error = await rejected

        expect(read).toHaveBeenCalledOnce()
        expect(mockGetDeviceFingerprint).not.toHaveBeenCalled()
        expect(mockFetch).not.toHaveBeenCalled()
        expect(error).toBe(reason)
      }
    )

    it('stops preparing headers when cancelled while waiting for the fingerprint', async () => {
      const controller = new AbortController()
      const pending = Promise.withResolvers<string>()
      mockGetDeviceFingerprint.mockReturnValueOnce(pending.promise)
      const securitySpy = vi.spyOn(clientSecurityModule, 'attachClientSecurityHeaders')
      const result = apiClient.post('/upload', new Blob(['image']), {
        signal: controller.signal,
        skipErrorToast: true,
      })
      await vi.waitFor(() => expect(mockGetDeviceFingerprint).toHaveBeenCalledOnce())

      controller.abort()
      pending.resolve('fingerprint-123')
      await expect(result).rejects.toBe(controller.signal.reason)

      expect(new Headers(securitySpy.mock.calls[0]?.[0]).get('X-Client-Fingerprint')).toBeNull()
      expect(mockFetch).not.toHaveBeenCalled()
    })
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
    it.each([
      ['Failed to fetch', 503],
      ['Load failed', 0],
    ] as const)(
      'distinguishes a rejected fetch (%s) from HTTP failures',
      async (message, status) => {
        mockFetch.mockRejectedValueOnce(new TypeError(message))
        const result = apiClient.post('/favorites', {}, { skipErrorToast: true })
        await expect(result).rejects.toBeInstanceOf(ApiNetworkError)
        await expect(result).rejects.toMatchObject({ status })
      }
    )

    it('does not classify a server 503, abort or response callback error as an offline fetch', async () => {
      mockFetch
        .mockResolvedValueOnce(jsonResponse({ detail: 'Unavailable' }, { status: 503 }))
        .mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))
        .mockResolvedValueOnce(jsonResponse({ ok: true }))
      for (const status of [503, 408, 503]) {
        const result = apiClient.get('/favorites', {
          skipErrorToast: true,
          onResponseHeaders() {
            throw new TypeError('Failed to fetch')
          },
        })
        await expect(result).rejects.toMatchObject({ status })
        await expect(result).rejects.not.toBeInstanceOf(ApiNetworkError)
      }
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

    it('cancels a requested verification retry when the page leaves', async () => {
      const controller = new AbortController()
      const entered = Promise.withResolvers<void>()
      const confirmation = Promise.withResolvers<string>()
      mockEnsureVerificationToken.mockImplementationOnce(() => {
        entered.resolve()
        return confirmation.promise
      })
      mockFetch.mockResolvedValueOnce(
        jsonResponse(
          { detail: 'verification required' },
          { status: 403, headers: { 'X-Verification-Required': 'true' } }
        )
      )
      const result = apiClient.post('/account/export-data', null, {
        verificationAction: 'export_data',
        signal: controller.signal,
        skipErrorToast: true,
      })
      await entered.promise
      controller.abort()
      confirmation.resolve('late')
      await expect(result).rejects.toBe(controller.signal.reason)
      expect(mockFetch).toHaveBeenCalledTimes(1)
      expect(mockEnsureVerificationToken).toHaveBeenCalledExactlyOnceWith('export_data', {
        forceRefresh: true,
        signal: getLastRequestInit().signal,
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
        forceRefresh: true,
        signal: mockFetch.mock.calls[0]?.[1].signal,
      })
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(mockFetch.mock.calls[1]?.[1]).toEqual(
        expect.objectContaining({
          body: JSON.stringify({ foo: 'bar', verification_token: 'verification-token-1' }),
        })
      )
    })

    it('replaces the declined account deletion header without adding a second confirmation to its body', async () => {
      mockEnsureVerificationToken.mockResolvedValueOnce('first').mockResolvedValueOnce('renewed')
      mockFetch
        .mockResolvedValueOnce(
          jsonResponse(
            { detail: 'verification required' },
            { status: 403, headers: { 'X-Verification-Required': 'true' } }
          )
        )
        .mockResolvedValueOnce(jsonResponse({ success: true }))
      await userService.deleteAccount('request')
      expect(mockFetch).toHaveBeenCalledTimes(2)
      expect(mockEnsureVerificationToken).toHaveBeenNthCalledWith(2, 'delete_account', {
        forceRefresh: true,
        signal: mockFetch.mock.calls[0]?.[1].signal,
      })
      const retry = mockFetch.mock.calls[1]?.[1] as RequestInit
      expect(new Headers(retry.headers).get('X-Verification-Token')).toBe('renewed')
      expect(retry.body).toBe(JSON.stringify({ confirm: true, reason: 'request' }))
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
        forceRefresh: true,
        signal: mockFetch.mock.calls[0]?.[1].signal,
      })
      expect(mockFetch.mock.calls[1]?.[1]).toEqual(
        expect.objectContaining({
          headers: expect.objectContaining({
            'X-Verification-Token': 'verification-token-2',
          }),
        })
      )
    })

    it.each(['external abort', 'configured timeout'] as const)(
      'cancels the verification wait after %s without retrying the protected request',
      async (cancelReason) => {
        const controller = new AbortController()
        mockFetch.mockResolvedValueOnce(
          jsonResponse(
            { detail: 'verification required' },
            { status: 403, headers: { 'X-Verification-Required': 'true' } }
          )
        )
        mockEnsureVerificationToken.mockImplementationOnce(
          (_action: string, { signal }: { signal: AbortSignal }) =>
            new Promise((_resolve, reject) => {
              signal.addEventListener('abort', () => reject(signal.reason), { once: true })
            })
        )
        const result = apiClient.post(
          '/sensitive',
          { foo: 'bar' },
          {
            verificationAction: 'delete_content',
            verificationResourceId: 'content-1',
            signal: controller.signal,
            timeout: cancelReason === 'configured timeout' ? 100 : 1000,
            skipErrorToast: true,
          }
        )
        const outcome = result.catch((error: unknown) => error)
        await vi.waitFor(() => expect(mockEnsureVerificationToken).toHaveBeenCalledOnce())
        expect(mockEnsureVerificationToken).toHaveBeenCalledWith('delete_content', {
          resourceId: 'content-1',
          forceRefresh: true,
          signal: getLastRequestInit().signal,
        })
        if (cancelReason === 'external abort') controller.abort()
        const assertOutcome = {
          'external abort': (error: unknown) => expect(error).toBe(controller.signal.reason),
          'configured timeout': (error: unknown) => expect(error).toMatchObject({ status: 408 }),
        }
        assertOutcome[cancelReason](await outcome)
        expect(mockFetch).toHaveBeenCalledOnce()
      }
    )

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
