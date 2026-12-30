import { flushPromises } from '@vue/test-utils'
import { effectScope, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Device, deviceService } from '@/api/deviceService'
import { assertUuidV7String } from '@/types/publicId'
import { useSessionManagement } from '../useSessionManagement'

const sessionMocks = vi.hoisted(() => ({
  getDevices: vi.fn<typeof deviceService.getDevices>(),
  getCurrentDevice: vi.fn<typeof deviceService.getCurrentDevice>(),
  error: vi.fn(),
  success: vi.fn(),
}))

vi.mock('@/api', () => ({
  deviceService: {
    getDevices: sessionMocks.getDevices,
    getCurrentDevice: sessionMocks.getCurrentDevice,
  },
}))

vi.mock('@/stores/toast', () => ({
  useToastStore: () => ({ error: sessionMocks.error, success: sessionMocks.success }),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

vi.mock('@/api/verificationBridge', () => ({
  isVerificationCancelledError: () => false,
}))

const otherDevice: Device = {
  id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a001'),
  device_name: 'Other browser',
  device_type: 'desktop',
  is_current: false,
  is_trusted: false,
}

const currentDevice: Device = {
  id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a002'),
  device_name: 'Current browser',
  device_type: 'desktop',
  is_current: true,
  is_trusted: true,
}

describe('useSessionManagement', () => {
  let scope: EffectScope
  let session: ReturnType<typeof useSessionManagement>

  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    scope = effectScope()
    const instance = scope.run(useSessionManagement)
    if (!instance) throw new Error('Expected a session management instance')
    session = instance
  })

  afterEach(() => {
    scope.stop()
    vi.restoreAllMocks()
  })

  it.each([
    new DOMException('Device lookup aborted', 'AbortError'),
    new Error('Current device lookup failed'),
  ])(
    'keeps the newer list after a superseded current-device lookup rejects (%s)',
    async (error) => {
      const currentLookup = Promise.withResolvers<Device>()
      sessionMocks.getDevices
        .mockResolvedValueOnce({ items: [otherDevice] })
        .mockResolvedValueOnce({ items: [currentDevice] })
      sessionMocks.getCurrentDevice.mockReturnValueOnce(currentLookup.promise)

      const previousRead = session.fetchSessions()
      await flushPromises()
      const previousSignal = sessionMocks.getCurrentDevice.mock.calls[0]?.[0]?.signal
      expect(previousSignal?.aborted).toBe(false)

      await session.fetchSessions()
      expect(previousSignal?.aborted).toBe(true)
      expect(session.sessions.value).toEqual([currentDevice])

      currentLookup.reject(error)
      await previousRead

      expect(session.sessions.value).toEqual([currentDevice])
      expect(session.otherSessionsCount.value).toBe(0)
      expect(session.isLoading.value).toBe(false)
      expect(sessionMocks.error).not.toHaveBeenCalled()
    }
  )

  it('does not publish a list after its scope stops while the current-device lookup is pending', async () => {
    const currentLookup = Promise.withResolvers<Device>()
    sessionMocks.getDevices.mockResolvedValueOnce({ items: [otherDevice] })
    sessionMocks.getCurrentDevice.mockReturnValueOnce(currentLookup.promise)

    const pending = session.fetchSessions()
    await flushPromises()
    const signal = sessionMocks.getCurrentDevice.mock.calls[0]?.[0]?.signal
    expect(signal?.aborted).toBe(false)

    scope.stop()
    expect(signal?.aborted).toBe(true)
    currentLookup.reject(new DOMException('Device lookup aborted', 'AbortError'))
    await pending

    expect(session.sessions.value).toEqual([])
    expect(session.otherSessionsCount.value).toBe(0)
    expect(sessionMocks.error).not.toHaveBeenCalled()
  })

  it('keeps the fetched list when the current request cannot look up its current device', async () => {
    sessionMocks.getDevices.mockResolvedValueOnce({ items: [otherDevice] })
    sessionMocks.getCurrentDevice.mockRejectedValueOnce(new Error('Current device unavailable'))

    await session.fetchSessions()

    expect(session.sessions.value).toEqual([otherDevice])
    expect(session.otherSessionsCount.value).toBe(1)
    expect(session.isLoading.value).toBe(false)
    expect(sessionMocks.error).not.toHaveBeenCalled()
  })
})
