import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiClientPost = vi.hoisted(() => vi.fn())
const apiClientGet = vi.hoisted(() => vi.fn())

vi.mock('../client', async () => {
  const actual = await vi.importActual<typeof import('../client')>('../client')
  return {
    ...actual,
    apiClient: {
      post: apiClientPost,
      get: apiClientGet,
    },
  }
})

import { ApiError, authService } from '../authService'

describe('authService', () => {
  it('allows passive passkey discovery to return a challenge without opening a dialog', async () => {
    apiClientPost.mockRejectedValueOnce(
      new ApiError('Challenge required', 403, 'CHALLENGE_REQUIRED')
    )
    await expect(
      authService.beginPasswordlessLogin(undefined, { skipChallengeRetry: true })
    ).rejects.toMatchObject({ code: 'CHALLENGE_REQUIRED' })
    expect(apiClientPost).toHaveBeenCalledWith(
      '/auth/passkeys/login/options',
      {},
      expect.objectContaining({ skipAuth: true, skipChallengeRetry: true })
    )
  })
  beforeEach(() => {
    apiClientPost.mockReset()
    apiClientGet.mockReset()
    vi.useRealTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('passes cancellation through the anonymous session check', async () => {
    const { signal } = new AbortController()
    apiClientPost.mockResolvedValueOnce({ authenticated: false })

    await expect(authService.resolveSession({ signal })).resolves.toEqual({ authenticated: false })
    expect(apiClientPost).toHaveBeenCalledExactlyOnceWith('/auth/session:resolve', null, {
      signal,
      skipAuth: true,
      skipErrorToast: true,
    })
  })

  it('forwards recovery entry cancellation while preserving its anonymous request policy', async () => {
    const { signal } = new AbortController()
    const start = { identifier: 'tester@example.com' }
    const verification = { ...start, verification_code: '123456' }
    const config = { signal, skipAuth: true, skipErrorToast: true, skipChallengeRetry: true }

    await authService.startPasskeyRecovery(start, { signal })
    await authService.verifyPasskeyRecovery(verification, { signal })

    expect(apiClientPost.mock.calls).toEqual([
      ['/auth/passkeys/recovery/start', start, config],
      ['/auth/passkeys/recovery/verify', verification, config],
    ])
  })

  it('forwards recovery cancellation with the original payload and anonymous security policy', async () => {
    const controller = new AbortController()
    const config = { signal: controller.signal, skipAuth: true, skipErrorToast: true }
    const credential = { id: 'credential' } as never
    await authService.getPasskeyRecoveryStatus('recovery', { signal: controller.signal })
    await authService.beginRecoveryPasskeyRegistration(
      { recovery_id: 'recovery', device_name: 'Device' },
      { signal: controller.signal }
    )
    await authService.finishRecoveryPasskeyRegistration(
      'recovery',
      'ceremony',
      credential,
      'Device',
      { signal: controller.signal }
    )
    expect(apiClientGet).toHaveBeenCalledExactlyOnceWith(
      '/auth/passkeys/recovery/recovery/status',
      config
    )
    expect(apiClientPost.mock.calls).toEqual([
      [
        '/auth/passkeys/recovery/register/options',
        { recovery_id: 'recovery', device_name: 'Device' },
        config,
      ],
      [
        '/auth/passkeys/recovery/register/verify',
        { recovery_id: 'recovery', ceremony_id: 'ceremony', credential, device_name: 'Device' },
        config,
      ],
    ])
  })

  it('attaches security warnings to authenticated BFF summaries without access tokens', async () => {
    apiClientPost.mockImplementationOnce((_path, _data, config) => {
      config.onResponseHeaders(new Headers({ 'X-Security-Warning': 'high' }))
      return Promise.resolve({ authenticated: true, user: { id: 'user-1' } })
    })
    await expect(
      authService.login({ username: 'tester', password: 'test-password' })
    ).resolves.toMatchObject({
      authenticated: true,
      _securityWarning: 'high',
    })
  })

  it('does not attach session warnings to an unfinished MFA challenge', async () => {
    apiClientPost.mockImplementationOnce((_path, _data, config) => {
      config.onResponseHeaders(new Headers({ 'X-Security-Warning': 'high' }))
      return Promise.resolve({
        requires_mfa: true,
        pending_mfa_login_token: 'challenge',
        methods: ['totp'],
      })
    })
    const result = await authService.login({ username: 'tester', password: 'test-password' })
    expect(result).not.toHaveProperty('_securityWarning')
  })

  it('handles verify-identity 401 responses as step-up failures instead of auth logout', async () => {
    apiClientPost.mockResolvedValueOnce({
      verified: true,
      verification_token: 'step-up-token',
      expires_in: 300,
    })

    await authService.verifyIdentity('current-password', 'update_security_settings')

    expect(apiClientPost).toHaveBeenCalledWith(
      '/auth/verify-identity',
      { password: 'current-password', action: 'update_security_settings' },
      expect.objectContaining({
        securityPolicy: 'sensitive',
        skipUnauthorizedRetry: true,
        skipAuthLogoutOnUnauthorized: true,
        skipErrorToast: true,
      })
    )
  })

  it('backs off repeated passkey options requests after a 429 response', async () => {
    vi.useFakeTimers()
    apiClientPost.mockRejectedValueOnce(new ApiError('Too many requests', 429, 'RATE_LIMITED'))

    await expect(authService.beginPasswordlessLogin({ username: 'tester' })).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
    })

    await expect(authService.beginPasswordlessLogin({ username: 'tester' })).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
    })
    expect(apiClientPost).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(10_000)
    apiClientPost.mockResolvedValueOnce({
      ceremony_id: 'ceremony-1',
      options: {},
    })

    await expect(authService.beginPasswordlessLogin({ username: 'tester' })).resolves.toEqual({
      ceremony_id: 'ceremony-1',
      options: {},
    })
    expect(apiClientPost).toHaveBeenCalledTimes(2)
  })
})
