import { beforeEach, describe, expect, it, vi } from 'vitest'
import { assertUuidV7String } from '@/types/publicId'

const deviceId = assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a001')

const clientMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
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

describe('deviceService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    verificationMocks.ensureVerificationToken.mockResolvedValue('verification-token')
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
  })

  it('verifies and revokes all other devices without automatic error toasts', async () => {
    const response = { success: true, revoked_count: 2 }
    clientMocks.delete.mockResolvedValue(response)

    await expect(deviceService.revokeAllDevices()).resolves.toEqual(response)

    expect(verificationMocks.ensureVerificationToken).toHaveBeenCalledExactlyOnceWith(
      'revoke_sessions'
    )
    expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/devices', {
      securityPolicy: 'sensitive',
      skipErrorToast: true,
      headers: {
        'X-Verification-Token': 'verification-token',
      },
    })
  })
})
