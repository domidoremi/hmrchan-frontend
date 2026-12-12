import { effectScope, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Device, DeviceListResponse } from '@/api/deviceService'
import type { RequestConfig } from '@/api/client'
import { assertUuidV7String } from '@/types/publicId'
import { useSessionManagement } from '../useSessionManagement'

const mocks = vi.hoisted(() => ({
  getDevices: vi.fn<(config?: RequestConfig) => Promise<DeviceListResponse>>(),
  getCurrentDevice: vi.fn<(config?: RequestConfig) => Promise<Device>>(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('@/api', () => ({
  deviceService: {
    getDevices: mocks.getDevices,
    getCurrentDevice: mocks.getCurrentDevice,
  },
}))

vi.mock('@/api/verificationBridge', () => ({
  isVerificationCancelledError: () => false,
}))

vi.mock('@/stores/toast', () => ({
  useToastStore: () => ({ error: mocks.toastError, success: mocks.toastSuccess }),
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}))

function device(id: string, isCurrent = false): Device {
  return {
    id: assertUuidV7String(id),
    device_type: 'desktop',
    is_current: isCurrent,
    is_trusted: false,
  }
}

const otherDevice = device('0195fe30-6f9d-7f31-9e6f-c9a5c478a001')
const currentDevice = device('0195fe30-6f9d-7f31-9e6f-c9a5c478a002', true)

describe('useSessionManagement request lifecycle', () => {
  let scope: EffectScope
  let state: ReturnType<typeof useSessionManagement>

  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    scope = effectScope()
    scope.run(() => {
      state = useSessionManagement()
    })
  })

  afterEach(() => {
    scope.stop()
    vi.restoreAllMocks()
  })

  it('includes the current device returned by the fallback request', async () => {
    mocks.getDevices.mockResolvedValue({ items: [otherDevice] })
    mocks.getCurrentDevice.mockResolvedValue(currentDevice)

    await state.fetchSessions()

    expect(state.sessions.value).toEqual([currentDevice, otherDevice])
    expect(state.otherSessionsCount.value).toBe(1)
    expect(state.isLoading.value).toBe(false)
  })

  it('keeps the device list available when the fallback fails without cancellation', async () => {
    mocks.getDevices.mockResolvedValue({ items: [otherDevice] })
    mocks.getCurrentDevice.mockRejectedValue(new Error('Current device unavailable'))

    await state.fetchSessions()

    expect(state.sessions.value).toEqual([otherDevice])
    expect(state.isLoading.value).toBe(false)
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('preserves newer sessions when an older fallback rejects after refresh', async () => {
    const fallback = Promise.withResolvers<Device>()
    mocks.getDevices.mockResolvedValueOnce({ items: [otherDevice] })
    mocks.getCurrentDevice.mockReturnValueOnce(fallback.promise)
    const olderRequest = state.fetchSessions()
    await vi.waitFor(() => expect(mocks.getCurrentDevice).toHaveBeenCalledOnce())

    mocks.getDevices.mockResolvedValueOnce({ items: [currentDevice] })
    await state.fetchSessions()
    expect(mocks.getCurrentDevice.mock.calls[0]?.[0]?.signal?.aborted).toBe(true)

    fallback.reject(new DOMException('Aborted', 'AbortError'))
    await olderRequest

    expect(state.sessions.value).toEqual([currentDevice])
    expect(state.isLoading.value).toBe(false)
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it('does not publish fallback results after its scope is disposed', async () => {
    mocks.getDevices.mockResolvedValueOnce({ items: [currentDevice] })
    await state.fetchSessions()

    const fallback = Promise.withResolvers<Device>()
    mocks.getDevices.mockResolvedValueOnce({ items: [otherDevice] })
    mocks.getCurrentDevice.mockReturnValueOnce(fallback.promise)
    const pendingRequest = state.fetchSessions()
    await vi.waitFor(() => expect(mocks.getCurrentDevice).toHaveBeenCalledOnce())

    scope.stop()
    expect(mocks.getCurrentDevice.mock.calls[0]?.[0]?.signal?.aborted).toBe(true)
    fallback.reject(new DOMException('Aborted', 'AbortError'))
    await pendingRequest

    expect(state.sessions.value).toEqual([currentDevice])
    expect(mocks.toastError).not.toHaveBeenCalled()
  })
})
