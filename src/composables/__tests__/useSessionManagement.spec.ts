import { effectScope, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Device, DeviceListResponse } from '@/api/deviceService'
import type { RequestConfig } from '@/api/client'
import { assertUuidV7String } from '@/types/publicId'
import { useSessionManagement } from '../useSessionManagement'

const mocks = vi.hoisted(() => ({
  getDevices: vi.fn<(config?: RequestConfig) => Promise<DeviceListResponse>>(),
  getCurrentDevice: vi.fn<(config?: RequestConfig) => Promise<Device>>(),
  revokeAllDevices: vi.fn<() => Promise<{ revoked_count: number }>>(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('@/api', () => ({
  deviceService: {
    getDevices: mocks.getDevices,
    getCurrentDevice: mocks.getCurrentDevice,
    revokeAllDevices: mocks.revokeAllDevices,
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

  it('keeps one bulk revocation pending until the device list refresh completes', async () => {
    const confirmation = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const revocation = Promise.withResolvers<{ revoked_count: number }>()
    const refresh = Promise.withResolvers<DeviceListResponse>()
    mocks.revokeAllDevices.mockReturnValueOnce(revocation.promise)
    mocks.getDevices.mockReturnValueOnce(refresh.promise)

    const pending = state.revokeAllOthers()
    await state.revokeAllOthers()
    expect(state.isRevoking.value).toBe(true)
    expect(confirmation).toHaveBeenCalledOnce()
    expect(mocks.revokeAllDevices).toHaveBeenCalledOnce()

    revocation.resolve({ revoked_count: 1 })
    await vi.waitFor(() => expect(mocks.getDevices).toHaveBeenCalledOnce())
    await state.revokeAllOthers()
    expect(state.isRevoking.value).toBe(true)
    expect(confirmation).toHaveBeenCalledOnce()
    expect(mocks.revokeAllDevices).toHaveBeenCalledOnce()

    refresh.resolve({ items: [currentDevice] })
    await pending
    expect(state.isRevoking.value).toBe(false)
    expect(state.sessions.value).toEqual([currentDevice])
    expect(state.otherSessionsCount.value).toBe(0)
    expect(mocks.toastSuccess).toHaveBeenCalledExactlyOnceWith('devices.success.revokedAll')
  })

  it('allows bulk revocation to be retried after a request failure', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    mocks.revokeAllDevices.mockRejectedValueOnce(new Error('Request failed'))
    mocks.revokeAllDevices.mockResolvedValueOnce({ revoked_count: 1 })
    mocks.getDevices.mockResolvedValue({ items: [currentDevice] })

    await state.revokeAllOthers()
    expect(state.isRevoking.value).toBe(false)
    expect(mocks.getDevices).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('devices.error.revokeAllFailed')

    await state.revokeAllOthers()
    expect(state.isRevoking.value).toBe(false)
    expect(mocks.revokeAllDevices).toHaveBeenCalledTimes(2)
    expect(state.sessions.value).toEqual([currentDevice])
  })

  it('does not start a bulk revocation after confirmation is cancelled', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)

    await state.revokeAllOthers()

    expect(state.isRevoking.value).toBe(false)
    expect(mocks.revokeAllDevices).not.toHaveBeenCalled()
    expect(mocks.getDevices).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })
})
