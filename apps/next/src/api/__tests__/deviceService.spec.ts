import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as authSessionScope from '@/services/authSessionScope'
import { assertUuidV7String } from '@/types/publicId'
import type { RequestConfig } from '../client'

const deviceId = assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a001')

const clientMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn<(endpoint: string, config?: RequestConfig) => Promise<unknown>>(),
}))

const verificationMocks = vi.hoisted(() => ({
  ensureVerificationToken: vi.fn(),
}))

vi.mock('../client', () => ({
  apiClient: {
    get: clientMocks.get,
    post: clientMocks.post,
    delete: clientMocks.delete,
  },
}))

vi.mock('../verificationBridge', () => ({
  ensureVerificationToken: verificationMocks.ensureVerificationToken,
}))

import { deviceService } from '../deviceService'

const sessionTransitions = [
  { name: 'the same account starts a new session', principalId: 'device-owner' },
  { name: 'another account starts a session', principalId: 'replacement-device-owner' },
]

const revocations = [
  {
    name: 'revokeDevice',
    revoke: () => deviceService.revokeDevice(deviceId),
    endpoint: '/devices/0195fe30-6f9d-7f31-9e6f-c9a5c478a001',
    response: undefined,
  },
  {
    name: 'revokeAllDevices',
    revoke: () => deviceService.revokeAllDevices(),
    endpoint: '/devices',
    response: { success: true, revoked_count: 2 },
  },
]

describe('deviceService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    authSessionScope.transitionAuthSessionScope('device-owner')
    verificationMocks.ensureVerificationToken.mockResolvedValue('verification-token')
  })

  afterEach(() => {
    authSessionScope.transitionAuthSessionScope(null)
    vi.restoreAllMocks()
  })

  it('sends device_id in trust and untrust requests', async () => {
    vi.mocked(clientMocks.post).mockResolvedValue({ success: true })

    await deviceService.trustDevice(deviceId)
    await deviceService.untrustDevice(deviceId)

    expect(clientMocks.post).toHaveBeenNthCalledWith(
      1,
      '/devices/trust',
      { device_id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a001' },
      expect.objectContaining({
        securityPolicy: 'sensitive',
        skipErrorToast: true,
        verificationAction: 'update_security_settings',
      })
    )
    expect(clientMocks.post).toHaveBeenNthCalledWith(
      2,
      '/devices/untrust',
      { device_id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a001' },
      { skipErrorToast: true }
    )
  })

  it('uses UUIDv7 device ids for revoke and rename requests', async () => {
    vi.mocked(clientMocks.delete).mockResolvedValue(undefined)
    vi.mocked(clientMocks.post).mockResolvedValue({ success: true })

    await deviceService.revokeDevice(deviceId)
    await deviceService.updateDeviceName(deviceId, 'My browser')

    expect(verificationMocks.ensureVerificationToken).toHaveBeenCalledExactlyOnceWith(
      'revoke_sessions'
    )
    expect(clientMocks.delete).toHaveBeenCalledWith(
      '/devices/0195fe30-6f9d-7f31-9e6f-c9a5c478a001',
      {
        signal: expect.any(AbortSignal),
        securityPolicy: 'sensitive',
        skipErrorToast: true,
        headers: {
          'X-Verification-Token': 'verification-token',
        },
      }
    )
    expect(clientMocks.post).toHaveBeenCalledWith(
      '/devices/rename',
      {
        device_id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a001',
        device_name: 'My browser',
      },
      {
        securityPolicy: 'sensitive',
        skipErrorToast: true,
      }
    )

    const requestSignal = clientMocks.delete.mock.calls[0]?.[1]?.signal
    expect(requestSignal?.aborted).toBe(false)
    authSessionScope.transitionAuthSessionScope('device-owner')
    expect(requestSignal?.aborted).toBe(false)
  })

  it('verifies and revokes all other devices without automatic error toasts', async () => {
    const response = { success: true, revoked_count: 2 }
    clientMocks.delete.mockResolvedValue(response)

    await expect(deviceService.revokeAllDevices()).resolves.toEqual(response)

    expect(verificationMocks.ensureVerificationToken).toHaveBeenCalledExactlyOnceWith(
      'revoke_sessions'
    )
    expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/devices', {
      signal: expect.any(AbortSignal),
      securityPolicy: 'sensitive',
      skipErrorToast: true,
      headers: {
        'X-Verification-Token': 'verification-token',
      },
    })

    const requestSignal = clientMocks.delete.mock.calls[0]?.[1]?.signal
    expect(requestSignal?.aborted).toBe(false)
    authSessionScope.transitionAuthSessionScope('device-owner')
    expect(requestSignal?.aborted).toBe(false)
  })

  describe('session changes after verification completes', () => {
    it.each(sessionTransitions)('does not revoke a device when $name', async ({ principalId }) => {
      const verification = Promise.withResolvers<string>()
      verificationMocks.ensureVerificationToken.mockReturnValueOnce(verification.promise)
      clientMocks.delete.mockResolvedValue(undefined)

      const revocation = deviceService.revokeDevice(deviceId)
      expect(verificationMocks.ensureVerificationToken).toHaveBeenCalledExactlyOnceWith(
        'revoke_sessions'
      )

      verification.resolve('verification-token')
      authSessionScope.transitionAuthSessionScope(principalId)
      await expect(revocation).rejects.toMatchObject({ name: 'AbortError' })

      expect(clientMocks.delete).not.toHaveBeenCalled()
    })

    it.each(sessionTransitions)(
      'does not revoke all devices when $name',
      async ({ principalId }) => {
        const verification = Promise.withResolvers<string>()
        verificationMocks.ensureVerificationToken.mockReturnValueOnce(verification.promise)
        clientMocks.delete.mockResolvedValue({ success: true, revoked_count: 2 })

        const revocation = deviceService.revokeAllDevices()
        expect(verificationMocks.ensureVerificationToken).toHaveBeenCalledExactlyOnceWith(
          'revoke_sessions'
        )

        verification.resolve('verification-token')
        authSessionScope.transitionAuthSessionScope(principalId)
        await expect(revocation).rejects.toMatchObject({ name: 'AbortError' })

        expect(clientMocks.delete).not.toHaveBeenCalled()
      }
    )
  })

  describe.each(revocations)('$name session lifecycle', ({ revoke, endpoint, response }) => {
    it.each([...sessionTransitions, { name: 'the account signs out', principalId: null }])(
      'aborts the pending request when $name',
      async ({ principalId }) => {
        const request = Promise.withResolvers<unknown>()
        const requestStarted = Promise.withResolvers<void>()
        let requestSignal: RequestConfig['signal']
        clientMocks.delete.mockImplementationOnce((_endpoint, config) => {
          requestSignal = config?.signal
          requestStarted.resolve()
          return request.promise
        })

        const revocation = revoke()
        await requestStarted.promise

        expect(requestSignal).toBeInstanceOf(AbortSignal)
        expect(requestSignal?.aborted).toBe(false)
        authSessionScope.transitionAuthSessionScope(principalId)
        expect(requestSignal?.aborted).toBe(true)

        request.resolve(response)
        await revocation
      }
    )

    it('releases the operation when verification is cancelled', async () => {
      const createOperation = vi.spyOn(authSessionScope, 'createAuthSessionOperation')
      const verificationError = Object.assign(new Error('Verification cancelled'), {
        code: 'VERIFICATION_CANCELLED',
      })
      verificationMocks.ensureVerificationToken.mockRejectedValueOnce(verificationError)

      await expect(revoke()).rejects.toBe(verificationError)

      expect(clientMocks.delete).not.toHaveBeenCalled()
      expect(createOperation).toHaveBeenCalledExactlyOnceWith('device-owner')
      const operation = createOperation.mock.results[0]?.value
      expect(operation?.signal).toBeInstanceOf(AbortSignal)
      expect(operation?.signal.aborted).toBe(false)
      authSessionScope.transitionAuthSessionScope('device-owner')
      expect(operation?.signal.aborted).toBe(false)
    })

    it('releases the operation when the request fails', async () => {
      const requestError = new Error('Device revocation failed')
      clientMocks.delete.mockRejectedValueOnce(requestError)

      await expect(revoke()).rejects.toBe(requestError)

      const requestSignal = clientMocks.delete.mock.calls[0]?.[1]?.signal
      expect(requestSignal).toBeInstanceOf(AbortSignal)
      expect(requestSignal?.aborted).toBe(false)
      authSessionScope.transitionAuthSessionScope('device-owner')
      expect(requestSignal?.aborted).toBe(false)
    })

    it('preserves successful revocation when there is no active principal', async () => {
      authSessionScope.transitionAuthSessionScope(null)
      clientMocks.delete.mockResolvedValueOnce(response)

      await expect(revoke()).resolves.toEqual(response)

      expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith(endpoint, {
        securityPolicy: 'sensitive',
        skipErrorToast: true,
        headers: {
          'X-Verification-Token': 'verification-token',
        },
      })
    })
  })
})
