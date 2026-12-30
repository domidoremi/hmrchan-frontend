import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestConfig } from '../client'

const {
  MockApiError,
  mockApiClient,
  mockRequestClientChallenge,
  mockGetDeviceFingerprint,
  mockGetDeviceFingerprintMetadata,
  mockGetScreenResolution,
  mockGetTimezone,
  mockGetRandomHex,
  mockHmacSha256,
  mockReportClientEvent,
} = vi.hoisted(() => ({
  MockApiError: class ApiError extends Error {
    status: number
    code: string | undefined
    details: Record<string, unknown> | undefined

    constructor(message: string, status: number, code?: string, details?: Record<string, unknown>) {
      super(message)
      this.name = 'ApiError'
      this.status = status
      this.code = code
      this.details = details
    }
  },
  mockApiClient: {
    post: vi.fn(),
    get: vi.fn(),
  },
  mockRequestClientChallenge: vi.fn(),
  mockGetDeviceFingerprint: vi.fn(),
  mockGetDeviceFingerprintMetadata: vi.fn(),
  mockGetScreenResolution: vi.fn(() => '1920x1080'),
  mockGetTimezone: vi.fn(() => 'Asia/Tokyo'),
  mockGetRandomHex: vi.fn(() => 'nonce-1234'),
  mockHmacSha256: vi.fn(),
  mockReportClientEvent: vi.fn(),
}))

vi.mock('../client', () => ({
  ApiError: MockApiError,
  apiClient: mockApiClient,
}))

vi.mock('../clientChallengeBridge', () => ({
  requestClientChallenge: mockRequestClientChallenge,
}))

vi.mock('@/utils/fingerprint', () => ({
  getDeviceFingerprint: mockGetDeviceFingerprint,
  getDeviceFingerprintMetadata: mockGetDeviceFingerprintMetadata,
}))

vi.mock('@/utils/device', () => ({
  getScreenResolution: mockGetScreenResolution,
  getTimezone: mockGetTimezone,
}))

vi.mock('@/utils/crypto', () => ({
  getRandomHex: mockGetRandomHex,
  hmacSha256: mockHmacSha256,
}))

vi.mock('@/utils/clientReporter', () => ({
  reportClientEvent: mockReportClientEvent,
}))

import { clientSecurityManager, clientSecurityService } from '../clientSecurityService'

describe('clientSecurityService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    mockGetDeviceFingerprint.mockResolvedValue('fingerprint-123')
    mockGetDeviceFingerprintMetadata.mockResolvedValue({
      value: 'fingerprint-123',
      source: 'oss_browser',
      componentsVersion: 'fingerprintjs-oss@5.2.0',
      generatedAt: 1710000000000,
    })
    mockApiClient.post.mockResolvedValue({
      client_token: 'client-token',
      client_secret: 'client-secret',
      trust_level: 'basic',
    })
    mockApiClient.get.mockResolvedValue({
      trust_level: 'basic',
      challenge_required: false,
    })
    mockReportClientEvent.mockReset()

    Object.defineProperty(window.navigator, 'platform', {
      value: 'Win32',
      configurable: true,
    })
  })

  it('only skips security headers for client init', async () => {
    await clientSecurityService.init()

    expect(mockApiClient.post).toHaveBeenCalledWith(
      '/client/init',
      expect.objectContaining({
        client_fingerprint: 'fingerprint-123',
        fingerprint_source: 'oss_browser',
        fingerprint_components_version: 'fingerprintjs-oss@5.2.0',
        client_type: 'web',
        timezone: 'Asia/Tokyo',
        screen_resolution: '1920x1080',
        platform: 'Win32',
        nonce: 'nonce-1234',
        timestamp: expect.any(Number),
      }),
      expect.objectContaining({
        skipAuth: true,
        skipErrorToast: true,
        skipSecurity: true,
      })
    )
  })

  it('keeps security headers enabled for client verify requests', async () => {
    await clientSecurityService.verify('turnstile-token')

    expect(mockApiClient.post).toHaveBeenCalledWith(
      '/client/verify',
      { turnstile_token: 'turnstile-token' },
      expect.objectContaining({
        skipAuth: true,
        skipErrorToast: true,
      })
    )

    const config = mockApiClient.post.mock.calls[0]?.[2] as RequestConfig | undefined
    expect(config?.skipSecurity).not.toBe(true)
  })

  it('does not dispatch verification for an already cancelled caller', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(
      clientSecurityService.verify('token', { signal: controller.signal })
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(mockApiClient.post).not.toHaveBeenCalled()
  })

  it.each(['response', 'recoverable-error'] as const)(
    'discards a late verification %s without recovery',
    async (outcome) => {
      const controller = new AbortController()
      let finish!: () => void
      const pending = new Promise<void>((resolve) => {
        finish = resolve
      })
      mockApiClient.post.mockImplementationOnce(async () => {
        await pending
        if (outcome === 'recoverable-error')
          throw new MockApiError('expired', 400, 'CLIENT_TOKEN_EXPIRED')
        return { success: true, trust_level: 'verified' }
      })
      const result = clientSecurityService.verify('token', { signal: controller.signal })
      const rejected = result.catch((error: unknown) => error)
      controller.abort()
      finish()
      expect(await rejected).toMatchObject({ name: 'AbortError' })
      expect(mockApiClient.post).toHaveBeenCalledOnce()
      expect(mockApiClient.post.mock.calls[0]?.[2].signal).toBe(controller.signal)
      expect(mockReportClientEvent).not.toHaveBeenCalled()
    }
  )

  it('leaves shared initialization usable but does not retry verification after caller cancellation', async () => {
    const controller = new AbortController()
    let finish!: (value: unknown) => void
    const pending = new Promise((resolve) => {
      finish = resolve
    })
    mockApiClient.post
      .mockRejectedValueOnce(new MockApiError('expired', 400, 'CLIENT_TOKEN_EXPIRED'))
      .mockReturnValueOnce(pending)
    const result = clientSecurityService.verify('token', { signal: controller.signal })
    const rejected = result.catch((error: unknown) => error)
    await vi.waitFor(() => expect(mockApiClient.post).toHaveBeenCalledTimes(2))
    controller.abort()
    finish({ client_token: 'reissued', client_secret: 'reissued-secret', trust_level: 'basic' })
    expect(await rejected).toMatchObject({ name: 'AbortError' })
    expect(mockApiClient.post).toHaveBeenCalledTimes(2)
    expect(clientSecurityManager.getClientToken()).toBe('reissued')
    expect(mockReportClientEvent).not.toHaveBeenCalled()
  })

  it('keeps security headers enabled for client status requests', async () => {
    await clientSecurityService.getStatus()

    expect(mockApiClient.get).toHaveBeenCalledWith(
      '/client/status',
      expect.objectContaining({
        skipAuth: true,
        skipErrorToast: true,
      })
    )

    const config = mockApiClient.get.mock.calls[0]?.[1] as RequestConfig | undefined
    expect(config?.skipSecurity).not.toBe(true)
  })

  it('forwards status cancellation while preserving the public request policy', async () => {
    const controller = new AbortController()
    await clientSecurityService.getStatus({
      signal: controller.signal,
      skipAuth: false,
      skipErrorToast: false,
    })
    expect(mockApiClient.get).toHaveBeenCalledExactlyOnceWith('/client/status', {
      signal: controller.signal,
      skipAuth: true,
      skipErrorToast: true,
    })
  })

  it('stores client token even when init response omits client secret', async () => {
    mockApiClient.post.mockResolvedValueOnce({
      client_token: 'token-only',
      trust_level: 'untrusted',
      challenge_required: true,
    })

    await clientSecurityService.init()

    expect(clientSecurityManager.getClientToken()).toBe('token-only')
    expect(clientSecurityManager.isInitialized()).toBe(true)
  })

  it('persists canonical and risk response fields as a local summary only', async () => {
    mockApiClient.post.mockResolvedValueOnce({
      client_token: 'client-token',
      client_secret: 'client-secret',
      trust_level: 'basic',
      canonical_fingerprint: 'canonical-123',
      fingerprint_source: 'oss_browser',
      fingerprint_components_version: 'fingerprintjs-oss@5.2.0',
      client_type: 'web',
      risk_score: 17,
      risk_decision: 'allow',
    })

    await clientSecurityService.init()

    const stored = JSON.parse(localStorage.getItem('momi_client_security') ?? '{}') as Record<
      string,
      unknown
    >
    expect(stored).toEqual(
      expect.objectContaining({
        client_token: 'client-token',
        canonical_fingerprint: 'canonical-123',
        fingerprint_source: 'oss_browser',
        fingerprint_components_version: 'fingerprintjs-oss@5.2.0',
        client_type: 'web',
        risk_score: 17,
        risk_decision: 'allow',
        init_summary_updated_at: expect.any(Number),
      })
    )
    expect(stored['client_secret']).toBeUndefined()
    expect(clientSecurityManager.getClientSecret()).toBe('client-secret')
  })

  it('force reissues once when request integrity still lacks signing credentials after silent init', async () => {
    mockApiClient.post
      .mockResolvedValueOnce({
        client_token: '',
        trust_level: 'basic',
        challenge_required: false,
      })
      .mockResolvedValueOnce({
        client_token: 'reissued-token',
        client_secret: 'reissued-secret',
        trust_level: 'basic',
        challenge_required: false,
      })

    await clientSecurityService.ensureRequestIntegrityCredentials()

    expect(mockApiClient.post).toHaveBeenNthCalledWith(
      1,
      '/client/init',
      expect.not.objectContaining({
        force_reissue: true,
      }),
      expect.objectContaining({
        skipSecurity: true,
      })
    )
    expect(mockApiClient.post).toHaveBeenNthCalledWith(
      2,
      '/client/init',
      expect.objectContaining({
        force_reissue: true,
      }),
      expect.objectContaining({
        skipSecurity: true,
      })
    )
    expect(clientSecurityManager.hasRequestIntegrityCredentials()).toBe(true)
    expect(clientSecurityManager.getClientToken()).toBe('reissued-token')
    expect(clientSecurityManager.getClientSecret()).toBe('reissued-secret')
  })

  it('deduplicates concurrent init requests', async () => {
    const pendingInit: {
      resolve?: (value: {
        client_token: string
        client_secret: string
        trust_level: 'untrusted'
      }) => void
    } = {}

    mockApiClient.post.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          pendingInit.resolve = resolve
        })
    )

    const first = clientSecurityService.init()
    const second = clientSecurityService.init()

    await vi.waitFor(() => {
      expect(mockApiClient.post).toHaveBeenCalledTimes(1)
    })

    if (!pendingInit.resolve) {
      throw new Error('Client initialization resolver was not captured')
    }
    pendingInit.resolve({
      client_token: 'shared-token',
      client_secret: 'shared-secret',
      trust_level: 'untrusted',
    })

    await expect(Promise.all([first, second])).resolves.toEqual([
      {
        client_token: 'shared-token',
        client_secret: 'shared-secret',
        trust_level: 'untrusted',
      },
      {
        client_token: 'shared-token',
        client_secret: 'shared-secret',
        trust_level: 'untrusted',
      },
    ])
  })

  it('supports silent init without opening challenge dialog', async () => {
    mockApiClient.post.mockResolvedValueOnce({
      client_token: 'silent-token',
      client_secret: 'silent-secret',
      trust_level: 'untrusted',
      challenge_required: true,
      turnstile_site_key: 'site-key',
    })

    await clientSecurityService.init(false, { promptChallenge: false })

    expect(mockRequestClientChallenge).not.toHaveBeenCalled()
  })

  it('re-initializes once when verify fails due to missing client token', async () => {
    mockApiClient.post
      .mockRejectedValueOnce(
        new MockApiError('客户端凭证无效，请刷新页面', 400, undefined, {
          rawMessage: 'missing client token',
        })
      )
      .mockResolvedValueOnce({
        client_token: 'reissued-token',
        client_secret: 'reissued-secret',
        trust_level: 'untrusted',
        challenge_required: true,
      })
      .mockResolvedValueOnce({
        success: true,
        trust_level: 'basic',
      })

    const result = await clientSecurityService.verify('turnstile-token', {
      diagnosticsContext: 'google-auth',
    })

    expect(result).toEqual({
      success: true,
      trust_level: 'basic',
    })
    expect(mockApiClient.post).toHaveBeenNthCalledWith(
      2,
      '/client/init',
      expect.objectContaining({
        force_reissue: true,
      }),
      expect.objectContaining({
        skipSecurity: true,
      })
    )
    expect(mockApiClient.post).toHaveBeenNthCalledWith(
      3,
      '/client/verify',
      { turnstile_token: 'turnstile-token' },
      expect.objectContaining({
        skipAuth: true,
        skipErrorToast: true,
      })
    )
    expect(mockReportClientEvent).toHaveBeenCalledWith(
      'google.challenge.verify_reinit_recovered',
      expect.objectContaining({
        errorCode: null,
        recoveredTrustLevel: 'basic',
      }),
      expect.objectContaining({
        category: 'security',
        severity: 'warn',
      })
    )
  })

  it('re-initializes once when verify fails with INVALID_CLIENT_TOKEN code', async () => {
    mockApiClient.post
      .mockRejectedValueOnce(new MockApiError('Invalid client token', 400, 'INVALID_CLIENT_TOKEN'))
      .mockResolvedValueOnce({
        client_token: 'reissued-token',
        client_secret: 'reissued-secret',
        trust_level: 'untrusted',
      })
      .mockResolvedValueOnce({
        success: true,
        trust_level: 'basic',
      })

    const result = await clientSecurityService.verify('turnstile-token')

    expect(result).toEqual({
      success: true,
      trust_level: 'basic',
    })
    expect(mockApiClient.post).toHaveBeenNthCalledWith(
      2,
      '/client/init',
      expect.objectContaining({
        force_reissue: true,
      }),
      expect.objectContaining({
        skipSecurity: true,
      })
    )
  })
})
