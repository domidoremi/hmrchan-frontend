import { flushPromises } from '@vue/test-utils'
import { effectScope, type EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Device, deviceService } from '@/api/deviceService'
import { assertUuidV7String } from '@/types/publicId'
import { useSessionManagement } from '../useSessionManagement'

const sessionMocks = vi.hoisted(() => ({
  getDevices: vi.fn<typeof deviceService.getDevices>(),
  getCurrentDevice: vi.fn<typeof deviceService.getCurrentDevice>(),
  revokeDevice: vi.fn<typeof deviceService.revokeDevice>(),
  revokeAllDevices: vi.fn<typeof deviceService.revokeAllDevices>(),
  trustDevice: vi.fn<typeof deviceService.trustDevice>(),
  untrustDevice: vi.fn<typeof deviceService.untrustDevice>(),
  updateDeviceName: vi.fn<typeof deviceService.updateDeviceName>(),
  error: vi.fn(),
  success: vi.fn(),
}))

vi.mock('@/api', () => ({
  deviceService: {
    getDevices: sessionMocks.getDevices,
    getCurrentDevice: sessionMocks.getCurrentDevice,
    revokeDevice: sessionMocks.revokeDevice,
    revokeAllDevices: sessionMocks.revokeAllDevices,
    trustDevice: sessionMocks.trustDevice,
    untrustDevice: sessionMocks.untrustDevice,
    updateDeviceName: sessionMocks.updateDeviceName,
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

  const mutationCases = [
    {
      name: 'revoke one session',
      run: () => session.revokeSession(otherDevice.id),
      request: sessionMocks.revokeDevice,
      success: 'devices.success.revoked',
      error: 'devices.error.revokeFailed',
    },
    {
      name: 'revoke other sessions',
      run: () => session.revokeAllOthers(),
      request: sessionMocks.revokeAllDevices,
      success: 'devices.success.revokedAll',
      error: 'devices.error.revokeAllFailed',
    },
    {
      name: 'trust the current device',
      run: () => session.toggleTrust({ ...currentDevice, is_trusted: false }),
      request: sessionMocks.trustDevice,
      success: 'devices.success.trusted',
      error: 'devices.error.trustFailed',
    },
    {
      name: 'untrust the current device',
      run: () => session.toggleTrust(currentDevice),
      request: sessionMocks.untrustDevice,
      success: 'devices.success.untrusted',
      error: 'devices.error.trustFailed',
    },
    {
      name: 'rename a device',
      run: () => session.updateDeviceName(otherDevice.id, 'Renamed browser'),
      request: sessionMocks.updateDeviceName,
      success: 'devices.success.nameUpdated',
      error: 'devices.error.updateNameFailed',
    },
  ]

  function deferMutations(pending: Promise<void>) {
    const completeWrite = async () => {
      await pending
      return { success: true }
    }
    sessionMocks.revokeDevice.mockImplementation(() => pending)
    sessionMocks.revokeAllDevices.mockImplementation(completeWrite)
    sessionMocks.trustDevice.mockImplementation(completeWrite)
    sessionMocks.untrustDevice.mockImplementation(completeWrite)
    sessionMocks.updateDeviceName.mockImplementation(completeWrite)
  }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    sessionMocks.getDevices.mockResolvedValue({ items: [currentDevice] })
    deferMutations(Promise.resolve())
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

  it('tracks a failed list until retry or session reset and ignores a superseded failure', async () => {
    const previous = Promise.withResolvers<{ items: Device[] }>()
    sessionMocks.getDevices.mockReturnValueOnce(previous.promise).mockRejectedValueOnce(new Error())
    const stale = session.fetchSessions()
    await session.fetchSessions()
    expect(session.fetchFailed.value).toBe(true)
    expect(session.isLoading.value).toBe(false)

    const retry = session.fetchSessions()
    expect(session.fetchFailed.value).toBe(false)
    expect(session.isLoading.value).toBe(true)
    await retry
    previous.reject(new Error())
    await stale
    expect(session.fetchFailed.value).toBe(false)
    expect(session.sessions.value).toEqual([currentDevice])
    expect(sessionMocks.error).toHaveBeenCalledExactlyOnceWith('devices.error.fetchFailed')

    sessionMocks.getDevices.mockRejectedValueOnce(new Error())
    await session.fetchSessions()
    expect(session.fetchFailed.value).toBe(true)
    session.resetSessionState()
    expect(session.fetchFailed.value).toBe(false)
  })

  it('clears and ignores an in-flight device list after the session is reset', async () => {
    const list = Promise.withResolvers<{ items: Device[] }>()
    sessionMocks.getDevices.mockReturnValueOnce(list.promise)

    const pending = session.fetchSessions()
    await flushPromises()
    const signal = sessionMocks.getDevices.mock.calls[0]?.[0]?.signal
    expect(signal?.aborted).toBe(false)

    session.resetSessionState()
    expect(signal?.aborted).toBe(true)
    expect(session.sessions.value).toEqual([])
    expect(session.isLoading.value).toBe(false)

    list.resolve({ items: [otherDevice] })
    await pending

    expect(session.sessions.value).toEqual([])
    expect(session.otherSessionsCount.value).toBe(0)
    expect(sessionMocks.error).not.toHaveBeenCalled()
  })

  it('does not start device operations while logging out', async () => {
    let sessionActive = true
    scope.stop()
    scope = effectScope()
    const instance = scope.run(() => useSessionManagement({ isSessionActive: () => sessionActive }))
    if (!instance) throw new Error('Expected a session management instance')
    session = instance

    sessionActive = false
    session.resetSessionState()
    await session.fetchSessions()
    for (const operation of mutationCases) {
      await operation.run()
      expect(operation.request).not.toHaveBeenCalled()
    }

    expect(window.confirm).not.toHaveBeenCalled()
    expect(sessionMocks.getDevices).not.toHaveBeenCalled()
    expect(sessionMocks.success).not.toHaveBeenCalled()
    expect(sessionMocks.error).not.toHaveBeenCalled()
    expect(session.sessions.value).toEqual([])
    expect(session.isRevoking.value).toBe(false)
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

  it.each(mutationCases)('refreshes after $name while the scope is active', async (operation) => {
    await operation.run()

    expect(operation.request).toHaveBeenCalledOnce()
    expect(sessionMocks.success).toHaveBeenCalledExactlyOnceWith(operation.success)
    expect(sessionMocks.getDevices).toHaveBeenCalledOnce()
    expect(session.sessions.value).toEqual([currentDevice])
    expect(session.isLoading.value).toBe(false)
    expect(session.isRevoking.value).toBe(false)
    expect(sessionMocks.error).not.toHaveBeenCalled()
  })

  it.each(mutationCases)('reports a failed $name while the scope is active', async (operation) => {
    const write = Promise.withResolvers<void>()
    deferMutations(write.promise)
    const pending = operation.run()

    write.reject(new Error('Device update failed'))
    await pending

    expect(sessionMocks.error).toHaveBeenCalledExactlyOnceWith(operation.error)
    expect(sessionMocks.success).not.toHaveBeenCalled()
    expect(sessionMocks.getDevices).not.toHaveBeenCalled()
    expect(session.isRevoking.value).toBe(false)
  })

  it.each(mutationCases)(
    'ignores a completed $name after the session is reset',
    async (operation) => {
      const write = Promise.withResolvers<void>()
      deferMutations(write.promise)
      const pending = operation.run()
      expect(operation.request).toHaveBeenCalledOnce()

      session.resetSessionState()
      write.resolve()
      const result = await pending

      expect(sessionMocks.success).not.toHaveBeenCalled()
      expect(sessionMocks.error).not.toHaveBeenCalled()
      expect(sessionMocks.getDevices).not.toHaveBeenCalled()
      expect(session.sessions.value).toEqual([])
      expect(session.isLoading.value).toBe(false)
      expect(session.isRevoking.value).toBe(false)
      expect(result).toBe(operation.request === sessionMocks.updateDeviceName ? false : undefined)
    }
  )

  it.each(mutationCases)(
    'ignores a rejected $name after the session is reset',
    async (operation) => {
      const write = Promise.withResolvers<void>()
      deferMutations(write.promise)
      const pending = operation.run()
      expect(operation.request).toHaveBeenCalledOnce()

      session.resetSessionState()
      write.reject(new Error('Device update failed'))
      const result = await pending

      expect(sessionMocks.success).not.toHaveBeenCalled()
      expect(sessionMocks.error).not.toHaveBeenCalled()
      expect(sessionMocks.getDevices).not.toHaveBeenCalled()
      expect(session.sessions.value).toEqual([])
      expect(session.isLoading.value).toBe(false)
      expect(session.isRevoking.value).toBe(false)
      expect(result).toBe(operation.request === sessionMocks.updateDeviceName ? false : undefined)
    }
  )

  it('ignores duplicate revoke-all requests until the refresh finishes and allows a later attempt', async () => {
    const write = Promise.withResolvers<{ success: boolean }>()
    const refresh = Promise.withResolvers<{ items: Device[] }>()
    sessionMocks.revokeAllDevices.mockReturnValueOnce(write.promise)
    sessionMocks.getDevices.mockReturnValueOnce(refresh.promise)

    const pending = session.revokeAllOthers()
    const duplicate = session.revokeAllOthers()

    expect(window.confirm).toHaveBeenCalledOnce()
    expect(sessionMocks.revokeAllDevices).toHaveBeenCalledOnce()
    expect(session.isRevoking.value).toBe(true)
    await duplicate

    write.resolve({ success: true })
    await flushPromises()
    expect(sessionMocks.getDevices).toHaveBeenCalledOnce()
    expect(session.isRevoking.value).toBe(true)

    await session.revokeAllOthers()
    expect(window.confirm).toHaveBeenCalledOnce()
    expect(sessionMocks.revokeAllDevices).toHaveBeenCalledOnce()

    refresh.resolve({ items: [currentDevice] })
    await pending
    expect(session.isRevoking.value).toBe(false)

    await session.revokeAllOthers()
    expect(window.confirm).toHaveBeenCalledTimes(2)
    expect(sessionMocks.revokeAllDevices).toHaveBeenCalledTimes(2)
    expect(sessionMocks.getDevices).toHaveBeenCalledTimes(2)
    expect(sessionMocks.success).toHaveBeenCalledTimes(2)
    expect(sessionMocks.error).not.toHaveBeenCalled()
    expect(session.isRevoking.value).toBe(false)
  })

  it('keeps a new revoke-all operation pending when the previous session write completes', async () => {
    const previousWrite = Promise.withResolvers<{ success: boolean }>()
    const currentWrite = Promise.withResolvers<{ success: boolean }>()
    sessionMocks.revokeAllDevices
      .mockReturnValueOnce(previousWrite.promise)
      .mockReturnValueOnce(currentWrite.promise)

    const previousPending = session.revokeAllOthers()
    expect(session.isRevoking.value).toBe(true)
    session.resetSessionState()
    expect(session.isRevoking.value).toBe(false)

    const currentPending = session.revokeAllOthers()
    expect(sessionMocks.revokeAllDevices).toHaveBeenCalledTimes(2)
    expect(session.isRevoking.value).toBe(true)

    previousWrite.resolve({ success: true })
    await previousPending

    expect(session.isRevoking.value).toBe(true)
    expect(sessionMocks.success).not.toHaveBeenCalled()
    expect(sessionMocks.error).not.toHaveBeenCalled()
    expect(sessionMocks.getDevices).not.toHaveBeenCalled()

    currentWrite.resolve({ success: true })
    await currentPending

    expect(session.isRevoking.value).toBe(false)
    expect(sessionMocks.success).toHaveBeenCalledExactlyOnceWith('devices.success.revokedAll')
    expect(sessionMocks.getDevices).toHaveBeenCalledOnce()
    expect(session.sessions.value).toEqual([currentDevice])
  })

  it.each(mutationCases)('ignores a completed $name after its scope stops', async (operation) => {
    const write = Promise.withResolvers<void>()
    deferMutations(write.promise)
    const pending = operation.run()
    expect(operation.request).toHaveBeenCalledOnce()
    const wasRevoking = session.isRevoking.value

    scope.stop()
    write.resolve()
    const result = await pending

    expect(sessionMocks.success).not.toHaveBeenCalled()
    expect(sessionMocks.error).not.toHaveBeenCalled()
    expect(sessionMocks.getDevices).not.toHaveBeenCalled()
    expect(session.sessions.value).toEqual([])
    expect(session.isLoading.value).toBe(true)
    expect(session.isRevoking.value).toBe(wasRevoking)
    expect(result).toBe(operation.request === sessionMocks.updateDeviceName ? false : undefined)
  })

  it.each(mutationCases)('ignores a rejected $name after its scope stops', async (operation) => {
    const write = Promise.withResolvers<void>()
    deferMutations(write.promise)
    const pending = operation.run()
    const wasRevoking = session.isRevoking.value

    scope.stop()
    write.reject(new Error('Device update failed'))
    await pending

    expect(sessionMocks.success).not.toHaveBeenCalled()
    expect(sessionMocks.error).not.toHaveBeenCalled()
    expect(sessionMocks.getDevices).not.toHaveBeenCalled()
    expect(session.isRevoking.value).toBe(wasRevoking)
  })

  it('does not finish editing when its scope stops during the rename refresh', async () => {
    const list = Promise.withResolvers<{ items: Device[] }>()
    sessionMocks.getDevices.mockReturnValueOnce(list.promise)

    const pending = session.updateDeviceName(otherDevice.id, 'Renamed browser')
    await flushPromises()
    expect(sessionMocks.getDevices).toHaveBeenCalledOnce()

    scope.stop()
    expect(sessionMocks.getDevices.mock.calls[0]?.[0]?.signal?.aborted).toBe(true)
    list.resolve({ items: [currentDevice] })

    expect(await pending).toBe(false)
    expect(session.sessions.value).toEqual([])
    expect(session.isLoading.value).toBe(true)
  })

  it('does not finish editing when the session is reset during the rename refresh', async () => {
    const list = Promise.withResolvers<{ items: Device[] }>()
    sessionMocks.getDevices.mockReturnValueOnce(list.promise)

    const pending = session.updateDeviceName(otherDevice.id, 'Renamed browser')
    await flushPromises()
    expect(sessionMocks.getDevices).toHaveBeenCalledOnce()

    session.resetSessionState()
    expect(sessionMocks.getDevices.mock.calls[0]?.[0]?.signal?.aborted).toBe(true)
    await session.fetchSessions()
    expect(session.sessions.value).toEqual([currentDevice])

    list.resolve({ items: [otherDevice] })

    expect(await pending).toBe(false)
    expect(session.sessions.value).toEqual([currentDevice])
    expect(session.isLoading.value).toBe(false)
    expect(sessionMocks.getDevices).toHaveBeenCalledTimes(2)
    expect(sessionMocks.success).toHaveBeenCalledExactlyOnceWith('devices.success.nameUpdated')
    expect(sessionMocks.error).not.toHaveBeenCalled()
  })

  it('does not start new operations after its scope stops', async () => {
    scope.stop()

    await session.fetchSessions()
    for (const operation of mutationCases) {
      await operation.run()
      expect(operation.request).not.toHaveBeenCalled()
    }

    expect(window.confirm).not.toHaveBeenCalled()
    expect(sessionMocks.getDevices).not.toHaveBeenCalled()
    expect(sessionMocks.success).not.toHaveBeenCalled()
    expect(sessionMocks.error).not.toHaveBeenCalled()
  })
})
