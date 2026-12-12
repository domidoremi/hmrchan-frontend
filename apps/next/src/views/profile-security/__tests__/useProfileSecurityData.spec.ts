import { flushPromises } from '@vue/test-utils'
import { effectScope, reactive, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Device, deviceService } from '@/api/deviceService'
import { assertUuidV7String } from '@/types/publicId'
import { useProfileSecurityData } from '../useProfileSecurityData'

const securityMocks = vi.hoisted(() => ({
  getDevices: vi.fn<typeof deviceService.getDevices>(),
  getCurrentDevice: vi.fn<typeof deviceService.getCurrentDevice>(),
  getProfile: vi.fn(),
  getMySecuritySummary: vi.fn(),
  authStore: undefined as unknown as { user: { id: string } | null; isLoggingOut: boolean },
  error: vi.fn(),
  success: vi.fn(),
}))

vi.mock('@/api', () => {
  class ApiError extends Error {}

  return {
    ApiError,
    auditService: { getMySecuritySummary: securityMocks.getMySecuritySummary },
    deviceService: {
      getDevices: securityMocks.getDevices,
      getCurrentDevice: securityMocks.getCurrentDevice,
    },
    userService: { getProfile: securityMocks.getProfile },
  }
})

vi.mock('@/stores', () => ({
  useAuthStore: () => securityMocks.authStore,
}))

vi.mock('@/stores/toast', () => ({
  useToastStore: () => ({ error: securityMocks.error, success: securityMocks.success }),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('@/api/verificationBridge', () => ({
  isVerificationCancelledError: () => false,
}))

const firstUserDevice = {
  id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a011'),
  device_name: 'First user device',
  device_type: 'desktop' as const,
  is_current: true,
  is_trusted: false,
}

const secondUserDevice = {
  id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a012'),
  device_name: 'Second user device',
  device_type: 'desktop' as const,
  is_current: true,
  is_trusted: false,
}

describe('useProfileSecurityData', () => {
  let scope: EffectScope
  let authStore: { user: { id: string } | null; isLoggingOut: boolean }
  let securityData: ReturnType<typeof useProfileSecurityData>

  beforeEach(() => {
    vi.resetAllMocks()
    authStore = reactive({ user: { id: 'first-user' }, isLoggingOut: false })
    securityMocks.authStore = authStore
    securityMocks.getDevices.mockResolvedValue({ items: [secondUserDevice] })
    securityMocks.getCurrentDevice.mockResolvedValue(secondUserDevice)
    securityMocks.getProfile.mockResolvedValue({})
    securityMocks.getMySecuritySummary.mockResolvedValue({})

    scope = effectScope()
  })

  afterEach(() => {
    scope.stop()
    vi.restoreAllMocks()
  })

  it('does not publish a previous user device list after an account switch', async () => {
    const firstRead = Promise.withResolvers<{ items: Device[] }>()
    const secondRead = Promise.withResolvers<{ items: Device[] }>()
    securityMocks.getDevices
      .mockReturnValueOnce(firstRead.promise)
      .mockReturnValueOnce(secondRead.promise)

    const instance = scope.run(useProfileSecurityData)
    if (!instance) throw new Error('Expected a profile security data instance')
    securityData = instance

    await flushPromises()
    const firstSignal = securityMocks.getDevices.mock.calls[0]?.[0]?.signal
    expect(firstSignal?.aborted).toBe(false)

    authStore.user = { id: 'second-user' }

    expect(firstSignal?.aborted).toBe(true)
    expect(securityMocks.getDevices).toHaveBeenCalledTimes(2)

    secondRead.resolve({ items: [secondUserDevice] })
    await flushPromises()
    expect(securityData.sessionManagement.sessions.value).toEqual([secondUserDevice])

    firstRead.resolve({ items: [firstUserDevice] })
    await flushPromises()

    expect(securityData.sessionManagement.sessions.value).toEqual([secondUserDevice])
  })
})
