import { flushPromises } from '@vue/test-utils'
import { effectScope, reactive, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SecuritySummary, auditService } from '@/api/auditService'
import type { Device, deviceService } from '@/api/deviceService'
import type { UserProfile, userService } from '@/api/userService'
import { ApiError } from '@/api'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { assertUuidV7String } from '@/types/publicId'
import { useProfileSecurityData } from '../useProfileSecurityData'

const securityMocks = vi.hoisted(() => ({
  getDevices: vi.fn<typeof deviceService.getDevices>(),
  getCurrentDevice: vi.fn<typeof deviceService.getCurrentDevice>(),
  getProfile: vi.fn<typeof userService.getProfile>(),
  getMySecuritySummary: vi.fn<typeof auditService.getMySecuritySummary>(),
  authStore: undefined as unknown as { user: { id: string } | null; isLoggingOut: boolean },
  error: vi.fn(),
  success: vi.fn(),
}))

vi.mock('@/api', () => {
  class ApiError extends Error {
    constructor(
      message: string,
      public status?: number
    ) {
      super(message)
    }
  }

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
    transitionAuthSessionScope('first-user')
    authStore = reactive({ user: { id: 'first-user' }, isLoggingOut: false })
    securityMocks.authStore = authStore
    securityMocks.getDevices.mockResolvedValue({ items: [secondUserDevice] })
    securityMocks.getCurrentDevice.mockResolvedValue(secondUserDevice)
    securityMocks.getProfile.mockResolvedValue({
      id: 'first-user',
      username: 'current-session',
      email: 'first@example.com',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    })
    securityMocks.getMySecuritySummary.mockResolvedValue({
      total_logins: 2,
      failed_logins: 0,
      password_changes: 0,
      new_devices: 1,
      security_events: 0,
    })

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

  it('does not publish previous session data after the same user starts a new session', async () => {
    const previousProfile: UserProfile = {
      id: 'first-user',
      username: 'previous-session',
      email: 'first@example.com',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    }
    const currentProfile = { ...previousProfile, username: 'current-session' }
    const previousSummary: SecuritySummary = {
      total_logins: 1,
      failed_logins: 0,
      password_changes: 0,
      new_devices: 1,
      security_events: 0,
    }
    const currentSummary = { ...previousSummary, total_logins: 2 }
    const previousProfileRead = Promise.withResolvers<UserProfile>()
    const previousSummaryRead = Promise.withResolvers<SecuritySummary>()
    const previousDevicesRead = Promise.withResolvers<{ items: Device[] }>()
    securityMocks.getProfile
      .mockResolvedValue(currentProfile)
      .mockReturnValueOnce(previousProfileRead.promise)
    securityMocks.getMySecuritySummary
      .mockResolvedValue(currentSummary)
      .mockReturnValueOnce(previousSummaryRead.promise)
    securityMocks.getDevices.mockReturnValueOnce(previousDevicesRead.promise)

    const instance = scope.run(useProfileSecurityData)
    if (!instance) throw new Error('Expected a profile security data instance')
    securityData = instance

    try {
      await flushPromises()
      const profileSignal = securityMocks.getProfile.mock.calls[0]?.[0]?.signal
      const summarySignal = securityMocks.getMySecuritySummary.mock.calls[0]?.[1]?.signal
      const devicesSignal = securityMocks.getDevices.mock.calls[0]?.[0]?.signal
      expect(profileSignal?.aborted).toBe(false)
      expect(summarySignal?.aborted).toBe(false)
      expect(devicesSignal?.aborted).toBe(false)

      transitionAuthSessionScope('first-user')

      expect.soft(profileSignal?.aborted).toBe(true)
      expect.soft(summarySignal?.aborted).toBe(true)
      expect.soft(devicesSignal?.aborted).toBe(true)
      await flushPromises()
      expect.soft(securityMocks.getProfile).toHaveBeenCalledTimes(2)
      expect.soft(securityMocks.getMySecuritySummary).toHaveBeenCalledTimes(2)
      expect.soft(securityMocks.getDevices).toHaveBeenCalledTimes(2)
      expect.soft(securityData.profile.value).toEqual(currentProfile)
      expect.soft(securityData.securitySummary.value).toEqual(currentSummary)
      expect.soft(securityData.sessionManagement.sessions.value).toEqual([secondUserDevice])

      previousProfileRead.resolve(previousProfile)
      previousSummaryRead.resolve(previousSummary)
      previousDevicesRead.resolve({ items: [firstUserDevice] })
      await flushPromises()

      expect.soft(securityData.profile.value).toEqual(currentProfile)
      expect.soft(securityData.securitySummary.value).toEqual(currentSummary)
      expect.soft(securityData.sessionManagement.sessions.value).toEqual([secondUserDevice])
    } finally {
      previousProfileRead.resolve(previousProfile)
      previousSummaryRead.resolve(previousSummary)
      previousDevicesRead.resolve({ items: [firstUserDevice] })
      await flushPromises()
    }
  })

  it.each([
    { principalId: 'second-user', transition: 'different principal' },
    { principalId: null, transition: 'signed-out session' },
  ])('clears a $transition before the auth store user is updated', async ({ principalId }) => {
    securityMocks.getDevices.mockResolvedValueOnce({ items: [firstUserDevice] })
    const instance = scope.run(useProfileSecurityData)
    if (!instance) throw new Error('Expected a profile security data instance')
    securityData = instance
    await flushPromises()

    const previousProfile = securityData.profile.value
    const previousSummary = securityData.securitySummary.value
    if (!previousProfile || !previousSummary) throw new Error('Expected loaded security data')
    expect(securityData.sessionManagement.sessions.value).toEqual([firstUserDevice])

    const currentProfile = { ...previousProfile, id: 'second-user' }
    const currentSummary = { ...previousSummary, total_logins: 3 }
    const previousProfileRead = Promise.withResolvers<UserProfile>()
    const previousSummaryRead = Promise.withResolvers<SecuritySummary>()
    const previousDevicesRead = Promise.withResolvers<{ items: Device[] }>()
    securityMocks.getProfile
      .mockResolvedValue(currentProfile)
      .mockReturnValueOnce(previousProfileRead.promise)
    securityMocks.getMySecuritySummary
      .mockResolvedValue(currentSummary)
      .mockReturnValueOnce(previousSummaryRead.promise)
    securityMocks.getDevices.mockReturnValueOnce(previousDevicesRead.promise)
    const previousRefresh = securityData.refreshSecurityCenter()

    try {
      const profileSignal = securityMocks.getProfile.mock.calls[1]?.[0]?.signal
      const summarySignal = securityMocks.getMySecuritySummary.mock.calls[1]?.[1]?.signal
      const devicesSignal = securityMocks.getDevices.mock.calls[1]?.[0]?.signal
      expect(profileSignal?.aborted).toBe(false)
      expect(summarySignal?.aborted).toBe(false)
      expect(devicesSignal?.aborted).toBe(false)
      expect(securityData.isProfileLoading.value).toBe(true)
      expect(securityData.sessionManagement.isLoading.value).toBe(true)

      transitionAuthSessionScope(principalId)

      expect(profileSignal?.aborted).toBe(true)
      expect(summarySignal?.aborted).toBe(true)
      expect(devicesSignal?.aborted).toBe(true)
      expect(securityData.profile.value).toBeNull()
      expect(securityData.securitySummary.value).toBeNull()
      expect(securityData.sessionManagement.sessions.value).toEqual([])
      expect(securityData.isProfileLoading.value).toBe(false)
      expect(securityData.sessionManagement.isLoading.value).toBe(false)
      expect(securityMocks.getProfile).toHaveBeenCalledTimes(2)
      expect(securityMocks.getMySecuritySummary).toHaveBeenCalledTimes(2)
      expect(securityMocks.getDevices).toHaveBeenCalledTimes(2)
      await flushPromises()

      previousProfileRead.resolve(previousProfile)
      previousSummaryRead.resolve(previousSummary)
      previousDevicesRead.resolve({ items: [firstUserDevice] })
      await previousRefresh

      expect(securityData.profile.value).toBeNull()
      expect(securityData.securitySummary.value).toBeNull()
      expect(securityData.sessionManagement.sessions.value).toEqual([])
      if (principalId === null) transitionAuthSessionScope('second-user')
      expect(securityMocks.getProfile).toHaveBeenCalledTimes(2)
      expect(securityMocks.getMySecuritySummary).toHaveBeenCalledTimes(2)
      expect(securityMocks.getDevices).toHaveBeenCalledTimes(2)

      authStore.user = { id: 'second-user' }

      expect(securityMocks.getProfile).toHaveBeenCalledTimes(3)
      expect(securityMocks.getMySecuritySummary).toHaveBeenCalledTimes(3)
      expect(securityMocks.getDevices).toHaveBeenCalledTimes(3)
      await flushPromises()
      expect(securityData.profile.value).toEqual(currentProfile)
      expect(securityData.securitySummary.value).toEqual(currentSummary)
      expect(securityData.sessionManagement.sessions.value).toEqual([secondUserDevice])
    } finally {
      previousProfileRead.resolve(previousProfile)
      previousSummaryRead.resolve(previousSummary)
      previousDevicesRead.resolve({ items: [firstUserDevice] })
      await previousRefresh
    }
  })

  it('does not refresh after its effect scope is disposed', async () => {
    const instance = scope.run(useProfileSecurityData)
    if (!instance) throw new Error('Expected a profile security data instance')
    securityData = instance
    await flushPromises()
    expect(securityMocks.getProfile).toHaveBeenCalledTimes(1)
    expect(securityMocks.getMySecuritySummary).toHaveBeenCalledTimes(1)
    expect(securityMocks.getDevices).toHaveBeenCalledTimes(1)

    scope.stop()
    transitionAuthSessionScope('first-user')
    await flushPromises()

    expect(securityMocks.getProfile).toHaveBeenCalledTimes(1)
    expect(securityMocks.getMySecuritySummary).toHaveBeenCalledTimes(1)
    expect(securityMocks.getDevices).toHaveBeenCalledTimes(1)
    expect(securityData.profile.value).toBeNull()
    expect(securityData.securitySummary.value).toBeNull()
    expect(securityData.sessionManagement.sessions.value).toEqual([])
  })
  it.each([undefined, 500, 401, 403])(
    'preserves loaded profile on a transient refresh and clears rejected auth (status %s)',
    async (status) => {
      const instance = scope.run(useProfileSecurityData)
      if (!instance) throw new Error('Expected a profile security data instance')
      securityData = instance
      await flushPromises()
      const loadedProfile = securityData.profile.value
      expect(loadedProfile).not.toBeNull()
      securityMocks.getProfile.mockRejectedValueOnce(
        status === undefined
          ? new Error('Temporary network failure')
          : new ApiError('Unavailable', status)
      )

      await securityData.fetchProfile()

      expect(securityData.profile.value).toBe(
        status === 401 || status === 403 ? null : loadedProfile
      )
      expect(securityData.profileError.value).toBe(
        status === undefined ? 'common.error' : 'Unavailable'
      )
      expect(securityData.isProfileLoading.value).toBe(false)
    }
  )
})
