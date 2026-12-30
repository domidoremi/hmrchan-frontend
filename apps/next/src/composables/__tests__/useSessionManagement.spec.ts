import { effectScope, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Device, DeviceListResponse, deviceService } from '@/api/deviceService'
import type { RequestConfig } from '@/api/client'
import { assertUuidV7String } from '@/types/publicId'
import { useSessionManagement } from '../useSessionManagement'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { resetPrivateSessionState } from '@/services/privateSessionState'

const mocks = vi.hoisted(() => ({
  getDevices: vi.fn<(config?: RequestConfig) => Promise<DeviceListResponse>>(),
  getCurrentDevice: vi.fn<(config?: RequestConfig) => Promise<Device>>(),
  revokeDevice: vi.fn<(id: Device['id']) => Promise<void>>(),
  revokeAllDevices: vi.fn<typeof deviceService.revokeAllDevices>(),
  trustDevice: vi.fn<(id: Device['id']) => Promise<{ success: boolean }>>(),
  untrustDevice: vi.fn<(id: Device['id']) => Promise<{ success: boolean }>>(),
  updateDeviceName: vi.fn<(id: Device['id'], name: string) => Promise<{ success: boolean }>>(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}))

vi.mock('@/api', () => ({
  deviceService: {
    getDevices: mocks.getDevices,
    getCurrentDevice: mocks.getCurrentDevice,
    revokeDevice: mocks.revokeDevice,
    revokeAllDevices: mocks.revokeAllDevices,
    trustDevice: mocks.trustDevice,
    untrustDevice: mocks.untrustDevice,
    updateDeviceName: mocks.updateDeviceName,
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

const mutations: {
  name: string
  prepare: (pending: Promise<void>) => void
  run: (state: ReturnType<typeof useSessionManagement>) => Promise<void | boolean>
  isPending: (state: ReturnType<typeof useSessionManagement>) => boolean
}[] = [
  {
    name: 'single revocation',
    prepare: (pending) => mocks.revokeDevice.mockReturnValueOnce(pending),
    run: (state) => state.revokeSession(otherDevice.id),
    isPending: (state) => state.revokingSessionIds.value.has(otherDevice.id),
  },
  {
    name: 'bulk revocation',
    prepare: (pending) =>
      mocks.revokeAllDevices.mockReturnValueOnce(pending.then(() => ({ revoked_count: 1 }))),
    run: (state) => state.revokeAllOthers(),
    isPending: (state) => state.isRevoking.value,
  },
  {
    name: 'trust',
    prepare: (pending) =>
      mocks.trustDevice.mockReturnValueOnce(pending.then(() => ({ success: true }))),
    run: (state) => state.toggleTrust(currentDevice),
    isPending: (state) => state.trustingSessionIds.value.has(currentDevice.id),
  },
  {
    name: 'untrust',
    prepare: (pending) =>
      mocks.untrustDevice.mockReturnValueOnce(pending.then(() => ({ success: true }))),
    run: (state) => state.toggleTrust({ ...currentDevice, is_trusted: true }),
    isPending: (state) => state.trustingSessionIds.value.has(currentDevice.id),
  },
  {
    name: 'rename',
    prepare: (pending) =>
      mocks.updateDeviceName.mockReturnValueOnce(pending.then(() => ({ success: true }))),
    run: (state) => state.updateDeviceName(currentDevice.id, 'New name'),
    isPending: (state) => state.savingSessionIds.value.has(currentDevice.id),
  },
]

describe('useSessionManagement request lifecycle', () => {
  let scope: EffectScope
  let state: ReturnType<typeof useSessionManagement>

  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    transitionAuthSessionScope('alice')
    scope = effectScope()
    scope.run(() => {
      state = useSessionManagement()
    })
  })

  afterEach(() => {
    scope.stop()
    transitionAuthSessionScope(null)
    vi.restoreAllMocks()
  })

  it.each([
    ['2026-12-15T09:00:00+08:00', '2026-12-15T02:00:00Z'],
    ['2026-12-15T02:00:00Z', '2026-12-15T01:00:00-02:00'],
    ['2026-12-15T02:00:00', '2026-12-15T02:00:00.500Z'],
    ['invalid', '2026-12-15T02:00:00Z'],
  ])('keeps the newer duplicate device for %s and %s', async (olderTime, newerTime) => {
    const older = { ...otherDevice, fingerprint: 'same-device', last_active_at: olderTime }
    const newer = {
      ...device('0195fe30-6f9d-7f31-9e6f-c9a5c478a003'),
      fingerprint: 'same-device',
      last_used_at: newerTime,
    }

    for (const duplicates of [
      [older, newer],
      [newer, older],
    ]) {
      mocks.getDevices.mockResolvedValueOnce({ items: [currentDevice, ...duplicates] })
      await state.fetchSessions()
      expect(state.sessions.value).toEqual([newer, currentDevice])
      expect(state.otherSessionsCount.value).toBe(1)
    }
  })

  it('prefers the current device over a newer record with the same fingerprint', async () => {
    const current = { ...currentDevice, fingerprint: 'same-device' }
    const newer = {
      ...otherDevice,
      fingerprint: 'same-device',
      last_active_at: '2026-12-15T02:00:00Z',
    }

    for (const items of [
      [current, newer],
      [newer, current],
    ]) {
      mocks.getDevices.mockResolvedValueOnce({ items })
      await state.fetchSessions()
      expect(state.sessions.value).toEqual([current])
      expect(state.otherSessionsCount.value).toBe(0)
    }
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

  it.each(['replacement', 'logout', 'private reset'] as const)(
    'does not publish a previous session read after %s',
    async (resetMode) => {
      const response = Promise.withResolvers<DeviceListResponse>()
      mocks.getDevices.mockReturnValueOnce(response.promise)
      const pending = state.fetchSessions()
      state.sessions.value = [otherDevice]

      if (resetMode !== 'private reset') {
        transitionAuthSessionScope(resetMode === 'replacement' ? 'alice' : null)
      } else {
        resetPrivateSessionState()
      }
      response.resolve({ items: [currentDevice] })
      await pending

      expect(state.sessions.value).toEqual([])
      expect(state.otherSessionsCount.value).toBe(0)
      expect(state.isLoading.value).toBe(false)
      expect(mocks.getDevices.mock.calls[0]?.[0]?.signal?.aborted).toBe(true)
      expect(mocks.toastError).not.toHaveBeenCalled()
    }
  )

  it('does not join the replacement session refresh when an old fallback finishes', async () => {
    const fallback = Promise.withResolvers<Device>()
    const replacement = Promise.withResolvers<DeviceListResponse>()
    mocks.getDevices
      .mockResolvedValueOnce({ items: [otherDevice] })
      .mockReturnValueOnce(replacement.promise)
    mocks.getCurrentDevice.mockReturnValueOnce(fallback.promise)
    let oldReadFinished = false
    const oldRead = state.fetchSessions().then(() => {
      oldReadFinished = true
    })
    await vi.waitFor(() => expect(mocks.getCurrentDevice).toHaveBeenCalledOnce())

    transitionAuthSessionScope('alice')
    resetPrivateSessionState()
    const currentRead = state.fetchSessions()
    fallback.resolve(currentDevice)
    await vi.waitFor(() => expect(oldReadFinished).toBe(true))
    await oldRead

    expect(state.isLoading.value).toBe(true)
    expect(state.sessions.value).toEqual([])
    replacement.resolve({ items: [currentDevice] })
    await currentRead
    expect(state.sessions.value).toEqual([currentDevice])
    expect(state.isLoading.value).toBe(false)
  })

  describe.each(['resolve', 'reject'] as const)(
    'when a previous session mutation will %s',
    (outcome) => {
      it.each(mutations)(
        'ignores a late $name after same-account replacement',
        async ({ prepare, run }) => {
          vi.spyOn(window, 'confirm').mockReturnValue(true)
          const pending = Promise.withResolvers<void>()
          prepare(pending.promise)
          const response = run(state)

          transitionAuthSessionScope('alice')
          resetPrivateSessionState()
          state.sessions.value = [currentDevice, otherDevice]
          if (outcome === 'resolve') pending.resolve()
          else pending.reject(new Error('Previous session request failed'))
          const result = await response

          expect(result).not.toBe(true)
          expect(state.sessions.value).toEqual([currentDevice, otherDevice])
          expect(mocks.getDevices).not.toHaveBeenCalled()
          expect(mocks.toastError).not.toHaveBeenCalled()
          expect(mocks.toastSuccess).not.toHaveBeenCalled()
        }
      )
    }
  )

  it.each(mutations)(
    'keeps a new-session $name locked when the old operation finishes',
    async ({ prepare, run, isPending }) => {
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      const oldResponse = Promise.withResolvers<void>()
      const newResponse = Promise.withResolvers<void>()
      prepare(oldResponse.promise)
      const oldMutation = run(state)
      expect(isPending(state)).toBe(true)

      transitionAuthSessionScope('alice')
      resetPrivateSessionState()
      expect(isPending(state)).toBe(false)
      prepare(newResponse.promise)
      const newMutation = run(state)
      expect(isPending(state)).toBe(true)

      oldResponse.resolve()
      await oldMutation
      expect(isPending(state)).toBe(true)
      expect(mocks.getDevices).not.toHaveBeenCalled()
      expect(mocks.toastError).not.toHaveBeenCalled()
      expect(mocks.toastSuccess).not.toHaveBeenCalled()

      mocks.getDevices.mockResolvedValueOnce({ items: [currentDevice] })
      newResponse.resolve()
      await newMutation
      expect(isPending(state)).toBe(false)
      expect(state.sessions.value).toEqual([currentDevice])
      expect(mocks.toastSuccess).toHaveBeenCalledOnce()
    }
  )

  it('keeps one bulk revocation pending until the device list refresh completes', async () => {
    const confirmation = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const revocation = Promise.withResolvers<{ revoked_count: number }>()
    const refresh = Promise.withResolvers<DeviceListResponse>()
    mocks.revokeAllDevices.mockReturnValueOnce(revocation.promise)
    mocks.getDevices.mockReturnValueOnce(refresh.promise)

    const pending = state.revokeAllOthers()
    await state.revokeAllOthers()
    void state.revokeSession(otherDevice.id)
    expect(mocks.revokeDevice).not.toHaveBeenCalled()
    expect(state.isRevoking.value).toBe(true)
    expect(confirmation).toHaveBeenCalledOnce()
    expect(mocks.revokeAllDevices).toHaveBeenCalledOnce()

    revocation.resolve({ revoked_count: 1 })
    await vi.waitFor(() => expect(mocks.getDevices).toHaveBeenCalledOnce())
    await state.revokeAllOthers()
    void state.revokeSession(otherDevice.id)
    expect(mocks.revokeDevice).not.toHaveBeenCalled()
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

  it('keeps the device list when the service declines bulk revocation', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    state.sessions.value = [currentDevice, otherDevice]
    mocks.revokeAllDevices.mockResolvedValueOnce({ success: false })

    await state.revokeAllOthers()

    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('devices.error.revokeAllFailed')
    expect(mocks.getDevices).not.toHaveBeenCalled()
    expect(state.sessions.value).toEqual([currentDevice, otherDevice])
    expect(state.isRevoking.value).toBe(false)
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

  it('sends one revocation per device until its list refresh completes', async () => {
    const confirmation = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const revocation = Promise.withResolvers<void>()
    const refresh = Promise.withResolvers<DeviceListResponse>()
    mocks.revokeDevice.mockReturnValueOnce(revocation.promise)
    mocks.getDevices.mockReturnValueOnce(refresh.promise)

    const response = state.revokeSession(otherDevice.id)
    await state.revokeSession(otherDevice.id)
    void state.revokeAllOthers()
    expect(mocks.revokeAllDevices).not.toHaveBeenCalled()
    expect(mocks.revokeDevice).toHaveBeenCalledExactlyOnceWith(otherDevice.id)
    expect(confirmation).toHaveBeenCalledOnce()
    expect(state.revokingSessionIds.value.has(otherDevice.id)).toBe(true)

    revocation.resolve()
    await vi.waitFor(() => expect(mocks.getDevices).toHaveBeenCalledOnce())
    await state.revokeSession(otherDevice.id)
    void state.revokeAllOthers()
    expect(mocks.revokeAllDevices).not.toHaveBeenCalled()
    expect(mocks.revokeDevice).toHaveBeenCalledOnce()
    expect(confirmation).toHaveBeenCalledOnce()
    expect(state.revokingSessionIds.value.has(otherDevice.id)).toBe(true)

    refresh.resolve({ items: [currentDevice] })
    await response
    expect(state.revokingSessionIds.value.size).toBe(0)
    expect(state.sessions.value).toEqual([currentDevice])
  })

  it('allows a single-device revocation to be retried after failure', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    mocks.revokeDevice.mockRejectedValueOnce(new Error('Request failed'))
    mocks.revokeDevice.mockResolvedValueOnce(undefined)
    mocks.getDevices.mockResolvedValueOnce({ items: [currentDevice] })

    await state.revokeSession(otherDevice.id)
    expect(state.revokingSessionIds.value.size).toBe(0)
    expect(mocks.getDevices).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('devices.error.revokeFailed')

    await state.revokeSession(otherDevice.id)
    expect(mocks.revokeDevice).toHaveBeenCalledTimes(2)
    expect(state.revokingSessionIds.value.size).toBe(0)
    expect(state.sessions.value).toEqual([currentDevice])
  })

  it('does not block another device while a revocation is pending', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const first = Promise.withResolvers<void>()
    const second = Promise.withResolvers<void>()
    const anotherDevice = device('0195fe30-6f9d-7f31-9e6f-c9a5c478a003')
    mocks.revokeDevice.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    mocks.getDevices.mockResolvedValue({ items: [currentDevice] })

    const firstResponse = state.revokeSession(otherDevice.id)
    const secondResponse = state.revokeSession(anotherDevice.id)
    expect(mocks.revokeDevice).toHaveBeenCalledTimes(2)
    expect(state.revokingSessionIds.value.size).toBe(2)

    first.resolve()
    await firstResponse
    expect(state.revokingSessionIds.value.has(otherDevice.id)).toBe(false)
    expect(state.revokingSessionIds.value.has(anotherDevice.id)).toBe(true)

    second.resolve()
    await secondResponse
    expect(state.revokingSessionIds.value.size).toBe(0)
  })

  it('does not mark a device pending after revocation confirmation is cancelled', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)

    await state.revokeSession(otherDevice.id)

    expect(state.revokingSessionIds.value.size).toBe(0)
    expect(mocks.revokeDevice).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it.each([false, true])(
    'sends one trust change through refresh (was trusted: %s)',
    async (isTrusted) => {
      const request = Promise.withResolvers<{ success: boolean }>()
      const refresh = Promise.withResolvers<DeviceListResponse>()
      const service = isTrusted ? mocks.untrustDevice : mocks.trustDevice
      service.mockReturnValueOnce(request.promise)
      mocks.getDevices.mockReturnValueOnce(refresh.promise)
      const session = { ...currentDevice, is_trusted: isTrusted }

      const response = state.toggleTrust(session)
      await state.toggleTrust(session)
      expect(service).toHaveBeenCalledExactlyOnceWith(session.id)
      expect(state.trustingSessionIds.value.has(session.id)).toBe(true)

      request.resolve({ success: true })
      await vi.waitFor(() => expect(mocks.getDevices).toHaveBeenCalledOnce())
      await state.toggleTrust(session)
      expect(service).toHaveBeenCalledOnce()
      expect(state.trustingSessionIds.value.has(session.id)).toBe(true)

      refresh.resolve({ items: [{ ...session, is_trusted: !isTrusted }] })
      await response
      expect(state.trustingSessionIds.value.size).toBe(0)
      expect(state.sessions.value[0]?.is_trusted).toBe(!isTrusted)
    }
  )

  it.each([false, true])(
    'keeps the trust lock through replacement refreshes (latest fails: %s)',
    async (fails) => {
      mocks.trustDevice.mockResolvedValue({ success: true })
      mocks.getDevices.mockImplementationOnce(
        (config) =>
          new Promise((_, reject) => {
            config?.signal?.addEventListener('abort', () =>
              reject(new DOMException('Aborted', 'AbortError'))
            )
          })
      )
      const latest = Promise.withResolvers<DeviceListResponse>()
      mocks.getDevices.mockReturnValueOnce(latest.promise)
      state.sessions.value = [currentDevice]
      const mutation = state.toggleTrust(currentDevice)
      await vi.waitFor(() => expect(mocks.getDevices).toHaveBeenCalledOnce())
      const replacement = state.fetchSessions()
      await new Promise((resolve) => setTimeout(resolve, 0))

      expect(state.isLoading.value).toBe(true)
      expect(state.trustingSessionIds.value.has(currentDevice.id)).toBe(true)
      await state.toggleTrust(currentDevice)
      expect(mocks.trustDevice).toHaveBeenCalledOnce()

      const confirmed = { ...currentDevice, is_trusted: true }
      const refreshed = { ...confirmed, device_name: 'Refreshed' }
      if (fails) latest.reject(new Error('Refresh unavailable'))
      else latest.resolve({ items: [refreshed] })
      await Promise.all([replacement, mutation])
      expect(state.trustingSessionIds.value.size).toBe(0)
      expect(state.isLoading.value).toBe(false)
      expect(state.sessions.value).toEqual([fails ? confirmed : refreshed])
    }
  )

  it.each([false, true])(
    'keeps the previous trust state when the service declines the change (was trusted: %s)',
    async (isTrusted) => {
      const service = isTrusted ? mocks.untrustDevice : mocks.trustDevice
      const session = { ...currentDevice, is_trusted: isTrusted }
      state.sessions.value = [session]
      service.mockResolvedValueOnce({ success: false })

      await state.toggleTrust(session)

      expect(mocks.toastSuccess).not.toHaveBeenCalled()
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('devices.error.trustFailed')
      expect(mocks.getDevices).not.toHaveBeenCalled()
      expect(state.sessions.value[0]?.is_trusted).toBe(isTrusted)
      expect(state.trustingSessionIds.value.size).toBe(0)
    }
  )

  it('does not apply confirmed trust to a different current device', async () => {
    const request = Promise.withResolvers<{ success: boolean }>()
    mocks.trustDevice.mockReturnValueOnce(request.promise)
    mocks.getDevices.mockRejectedValueOnce(new Error('Refresh unavailable'))
    state.sessions.value = [currentDevice]
    const pending = state.toggleTrust(currentDevice)
    const previous = { ...currentDevice, is_current: false }
    const current = { ...otherDevice, is_current: true }
    state.sessions.value = [previous, current]
    request.resolve({ success: true })
    await pending

    expect(state.sessions.value).toEqual([previous, current])
  })

  it('allows a trust change to be retried after failure', async () => {
    mocks.trustDevice.mockRejectedValueOnce(new Error('Request failed'))
    mocks.trustDevice.mockResolvedValueOnce({ success: true })
    mocks.getDevices.mockResolvedValueOnce({ items: [{ ...currentDevice, is_trusted: true }] })

    await state.toggleTrust(currentDevice)
    expect(state.trustingSessionIds.value.size).toBe(0)
    expect(mocks.getDevices).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('devices.error.trustFailed')

    await state.toggleTrust(currentDevice)
    expect(mocks.trustDevice).toHaveBeenCalledTimes(2)
    expect(state.trustingSessionIds.value.size).toBe(0)
    expect(state.sessions.value[0]?.is_trusted).toBe(true)
  })

  it.each([false, true])(
    'reports the requested trust change if session state changes while pending (%s)',
    async (isTrusted) => {
      const pending = Promise.withResolvers<{ success: boolean }>()
      const service = isTrusted ? mocks.untrustDevice : mocks.trustDevice
      service.mockReturnValueOnce(pending.promise)
      mocks.getDevices.mockResolvedValueOnce({ items: [currentDevice] })
      const session = { ...currentDevice, is_trusted: isTrusted }

      const response = state.toggleTrust(session)
      session.is_trusted = !isTrusted
      pending.resolve({ success: true })
      await response

      expect(mocks.toastSuccess).toHaveBeenCalledExactlyOnceWith(
        isTrusted ? 'devices.success.untrusted' : 'devices.success.trusted'
      )
    }
  )

  it('does not allow trust changes to other devices', async () => {
    await state.toggleTrust(otherDevice)

    expect(mocks.trustDevice).not.toHaveBeenCalled()
    expect(mocks.untrustDevice).not.toHaveBeenCalled()
    expect(state.trustingSessionIds.value.size).toBe(0)
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('devices.error.trustCurrentOnly')
  })

  it('sends one name update per device until its list refresh completes', async () => {
    const request = Promise.withResolvers<{ success: boolean }>()
    const refresh = Promise.withResolvers<DeviceListResponse>()
    mocks.updateDeviceName.mockReturnValueOnce(request.promise)
    mocks.getDevices.mockReturnValueOnce(refresh.promise)

    const response = state.updateDeviceName(currentDevice.id, ' New name ')
    expect(await state.updateDeviceName(currentDevice.id, 'Another name')).toBe(false)
    expect(mocks.updateDeviceName).toHaveBeenCalledExactlyOnceWith(currentDevice.id, 'New name')
    expect(state.savingSessionIds.value.has(currentDevice.id)).toBe(true)

    request.resolve({ success: true })
    await vi.waitFor(() => expect(mocks.getDevices).toHaveBeenCalledOnce())
    expect(await state.updateDeviceName(currentDevice.id, 'Another name')).toBe(false)
    expect(mocks.updateDeviceName).toHaveBeenCalledOnce()
    expect(state.savingSessionIds.value.has(currentDevice.id)).toBe(true)

    refresh.resolve({ items: [{ ...currentDevice, device_name: 'Server name' }] })
    expect(await response).toBe(true)
    expect(state.savingSessionIds.value.size).toBe(0)
    expect(state.sessions.value[0]?.device_name).toBe('Server name')
  })

  it('keeps the previous name and allows retry when the service declines a rename', async () => {
    state.sessions.value = [currentDevice]
    mocks.updateDeviceName.mockResolvedValueOnce({ success: false })

    expect(await state.updateDeviceName(currentDevice.id, 'New name')).toBe(false)

    expect(state.sessions.value).toEqual([currentDevice])
    expect(state.savingSessionIds.value.size).toBe(0)
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('devices.error.updateNameFailed')
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
    expect(mocks.getDevices).not.toHaveBeenCalled()
  })

  it('allows another name update after a request failure', async () => {
    mocks.updateDeviceName.mockRejectedValueOnce(new Error('Request failed'))
    mocks.updateDeviceName.mockResolvedValueOnce({ success: true })
    mocks.getDevices.mockResolvedValueOnce({ items: [currentDevice] })

    expect(await state.updateDeviceName(currentDevice.id, 'New name')).toBe(false)
    expect(state.savingSessionIds.value.size).toBe(0)
    expect(mocks.getDevices).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('devices.error.updateNameFailed')

    expect(await state.updateDeviceName(currentDevice.id, 'Retried name')).toBe(true)
    expect(mocks.updateDeviceName).toHaveBeenCalledTimes(2)
    expect(state.savingSessionIds.value.size).toBe(0)
  })

  it('does not block another device while a name update is pending', async () => {
    const first = Promise.withResolvers<{ success: boolean }>()
    const second = Promise.withResolvers<{ success: boolean }>()
    mocks.updateDeviceName.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    mocks.getDevices.mockResolvedValue({ items: [currentDevice, otherDevice] })

    const firstResponse = state.updateDeviceName(currentDevice.id, 'First name')
    const secondResponse = state.updateDeviceName(otherDevice.id, 'Second name')
    expect(mocks.updateDeviceName).toHaveBeenCalledTimes(2)
    expect(state.savingSessionIds.value.size).toBe(2)

    first.resolve({ success: true })
    await firstResponse
    expect(state.savingSessionIds.value.has(currentDevice.id)).toBe(false)
    expect(state.savingSessionIds.value.has(otherDevice.id)).toBe(true)
    second.resolve({ success: true })
    await secondResponse
    expect(state.savingSessionIds.value.size).toBe(0)
  })

  it('rejects an empty name without locking the device', async () => {
    expect(await state.updateDeviceName(currentDevice.id, '   ')).toBe(false)
    expect(state.savingSessionIds.value.size).toBe(0)
    expect(mocks.updateDeviceName).not.toHaveBeenCalled()
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith('devices.error.emptyName')
  })

  it.each(mutations)('ignores a successful $name after disposal', async ({ prepare, run }) => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const pending = Promise.withResolvers<void>()
    prepare(pending.promise)
    const response = run(state)

    scope.stop()
    pending.resolve()
    const result = await response

    expect(result).not.toBe(true)
    expect(mocks.getDevices).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it.each(mutations)('ignores a failed $name after disposal', async ({ prepare, run }) => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const pending = Promise.withResolvers<void>()
    prepare(pending.promise)
    const response = run(state)

    scope.stop()
    pending.reject(new Error('Request failed'))
    await response

    expect(mocks.getDevices).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it.each(mutations)(
    'refreshes and reports a successful $name while active',
    async ({ prepare, run }) => {
      vi.spyOn(window, 'confirm').mockReturnValue(true)
      prepare(Promise.resolve())
      mocks.getDevices.mockResolvedValueOnce({ items: [currentDevice] })

      await run(state)

      expect(mocks.getDevices).toHaveBeenCalledOnce()
      expect(state.sessions.value).toEqual([currentDevice])
      expect(mocks.toastSuccess).toHaveBeenCalledOnce()
      expect(mocks.toastError).not.toHaveBeenCalled()
    }
  )

  it('does not report a rename as active when disposal happens during its refresh', async () => {
    mocks.updateDeviceName.mockResolvedValueOnce({ success: true })
    const refresh = Promise.withResolvers<DeviceListResponse>()
    mocks.getDevices.mockReturnValueOnce(refresh.promise)
    const response = state.updateDeviceName(currentDevice.id, 'New name')
    await vi.waitFor(() => expect(mocks.getDevices).toHaveBeenCalledOnce())

    scope.stop()
    refresh.resolve({ items: [currentDevice] })

    expect(await response).toBe(false)
    expect(state.sessions.value).toEqual([])
    expect(mocks.toastSuccess).toHaveBeenCalledOnce()
    expect(mocks.toastError).not.toHaveBeenCalled()
  })

  it.each(['replacement', 'logout'] as const)(
    'does not report a rename as active when %s happens during its refresh',
    async (resetMode) => {
      mocks.updateDeviceName.mockResolvedValueOnce({ success: true })
      const refresh = Promise.withResolvers<DeviceListResponse>()
      mocks.getDevices.mockReturnValueOnce(refresh.promise)
      const response = state.updateDeviceName(currentDevice.id, 'New name')
      await vi.waitFor(() => expect(mocks.getDevices).toHaveBeenCalledOnce())

      transitionAuthSessionScope(resetMode === 'replacement' ? 'alice' : null)
      resetPrivateSessionState()
      refresh.resolve({ items: [currentDevice] })

      expect(await response).toBe(false)
      expect(state.sessions.value).toEqual([])
      expect(state.savingSessionIds.value.size).toBe(0)
      expect(mocks.toastSuccess).toHaveBeenCalledOnce()
      expect(mocks.toastError).not.toHaveBeenCalled()
    }
  )

  it('does not start reads or mutations after disposal', async () => {
    const confirmation = vi.spyOn(window, 'confirm').mockReturnValue(true)
    scope.stop()

    await state.fetchSessions()
    for (const { run } of mutations) await run(state)

    expect(confirmation).not.toHaveBeenCalled()
    expect(mocks.getDevices).not.toHaveBeenCalled()
    expect(mocks.getCurrentDevice).not.toHaveBeenCalled()
    expect(mocks.revokeDevice).not.toHaveBeenCalled()
    expect(mocks.revokeAllDevices).not.toHaveBeenCalled()
    expect(mocks.trustDevice).not.toHaveBeenCalled()
    expect(mocks.untrustDevice).not.toHaveBeenCalled()
    expect(mocks.updateDeviceName).not.toHaveBeenCalled()
    expect(mocks.toastError).not.toHaveBeenCalled()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })
})
