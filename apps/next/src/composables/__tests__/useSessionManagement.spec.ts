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
  isVerificationCancelledError: vi.fn<(error: unknown) => boolean>(),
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
  isVerificationCancelledError: sessionMocks.isVerificationCancelledError,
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
  const perDeviceMutationCases = mutationCases.filter(
    ({ request }) => request !== sessionMocks.revokeAllDevices
  )
  const deviceActionCases = perDeviceMutationCases.filter(
    ({ request }) => request !== sessionMocks.updateDeviceName
  )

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
    sessionMocks.isVerificationCancelledError.mockReturnValue(false)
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

  describe('revoke-all response handling', () => {
    it('reports an unsuccessful revoke-all response and allows a retry', async () => {
      session.sessions.value = [currentDevice, otherDevice]
      sessionMocks.revokeAllDevices
        .mockResolvedValueOnce({ success: false, revoked_count: 0 })
        .mockResolvedValueOnce({ success: true, revoked_count: 1 })

      const pending = session.revokeAllOthers()
      expect(session.isRevoking.value).toBe(true)
      await pending

      expect(sessionMocks.revokeAllDevices).toHaveBeenCalledOnce()
      expect(sessionMocks.error).toHaveBeenCalledExactlyOnceWith('devices.error.revokeAllFailed')
      expect(sessionMocks.success).not.toHaveBeenCalled()
      expect(sessionMocks.getDevices).not.toHaveBeenCalled()
      expect(session.sessions.value).toEqual([currentDevice, otherDevice])
      expect(session.isRevoking.value).toBe(false)

      const retry = session.revokeAllOthers()
      expect(session.isRevoking.value).toBe(true)
      await retry

      expect(sessionMocks.revokeAllDevices).toHaveBeenCalledTimes(2)
      expect(sessionMocks.error).toHaveBeenCalledOnce()
      expect(sessionMocks.success).toHaveBeenCalledExactlyOnceWith('devices.success.revokedAll')
      expect(sessionMocks.getDevices).toHaveBeenCalledOnce()
      expect(session.sessions.value).toEqual([currentDevice])
      expect(session.isRevoking.value).toBe(false)
    })

    it.each([0, 2])(
      'refreshes when the revoke-all success flag is omitted with revoked_count %s',
      async (revokedCount) => {
        session.sessions.value = [currentDevice, otherDevice]
        sessionMocks.revokeAllDevices.mockResolvedValueOnce({ revoked_count: revokedCount })

        await session.revokeAllOthers()

        expect(sessionMocks.revokeAllDevices).toHaveBeenCalledOnce()
        expect(sessionMocks.error).not.toHaveBeenCalled()
        expect(sessionMocks.success).toHaveBeenCalledExactlyOnceWith('devices.success.revokedAll')
        expect(sessionMocks.getDevices).toHaveBeenCalledOnce()
        expect(session.sessions.value).toEqual([currentDevice])
        expect(session.isRevoking.value).toBe(false)
      }
    )

    it.each(['reset', 'dispose'])(
      'ignores an unsuccessful revoke-all response after %s',
      async (invalidation) => {
        const write = Promise.withResolvers<{ success: boolean }>()
        session.sessions.value = [currentDevice, otherDevice]
        sessionMocks.revokeAllDevices.mockReturnValueOnce(write.promise)
        const pending = session.revokeAllOthers()

        if (invalidation === 'reset') session.resetSessionState()
        else scope.stop()
        write.resolve({ success: false })
        await pending

        expect(sessionMocks.error).not.toHaveBeenCalled()
        expect(sessionMocks.success).not.toHaveBeenCalled()
        expect(sessionMocks.getDevices).not.toHaveBeenCalled()
        expect(session.sessions.value).toEqual(
          invalidation === 'reset' ? [] : [currentDevice, otherDevice]
        )
      }
    )
  })

  describe.each([
    { action: 'trust', isTrusted: false },
    { action: 'untrust', isTrusted: true },
  ])('$action response handling', ({ isTrusted }) => {
    it('reports an unsuccessful trust toggle response and allows a retry', async () => {
      const request = isTrusted ? sessionMocks.untrustDevice : sessionMocks.trustDevice
      const device = { ...currentDevice, is_trusted: isTrusted }
      session.sessions.value = [device, otherDevice]
      request.mockResolvedValueOnce({ success: false })

      await session.toggleTrust(device)

      expect(request).toHaveBeenCalledOnce()
      expect(sessionMocks.error).toHaveBeenCalledExactlyOnceWith('devices.error.trustFailed')
      expect(sessionMocks.success).not.toHaveBeenCalled()
      expect(sessionMocks.getDevices).not.toHaveBeenCalled()
      expect(session.sessions.value).toEqual([
        { ...currentDevice, is_trusted: isTrusted },
        otherDevice,
      ])

      await session.toggleTrust(device)

      expect(request).toHaveBeenCalledTimes(2)
      expect(sessionMocks.error).toHaveBeenCalledOnce()
      expect(sessionMocks.success).toHaveBeenCalledExactlyOnceWith(
        isTrusted ? 'devices.success.untrusted' : 'devices.success.trusted'
      )
      expect(sessionMocks.getDevices).toHaveBeenCalledOnce()
    })

    it.each(['reset', 'dispose'])(
      'ignores an unsuccessful trust toggle response after %s',
      async (invalidation) => {
        const request = isTrusted ? sessionMocks.untrustDevice : sessionMocks.trustDevice
        const write = Promise.withResolvers<{ success: boolean }>()
        request.mockReturnValueOnce(write.promise)
        const pending = session.toggleTrust({ ...currentDevice, is_trusted: isTrusted })

        if (invalidation === 'reset') session.resetSessionState()
        else scope.stop()
        write.resolve({ success: false })
        await pending

        expect(sessionMocks.error).not.toHaveBeenCalled()
        expect(sessionMocks.success).not.toHaveBeenCalled()
        expect(sessionMocks.getDevices).not.toHaveBeenCalled()
      }
    )
  })

  it('reports an unsuccessful rename response and allows a retry', async () => {
    sessionMocks.updateDeviceName.mockResolvedValueOnce({ success: false })

    expect(await session.updateDeviceName(otherDevice.id, 'Renamed browser')).toBe(false)
    expect(sessionMocks.error).toHaveBeenCalledExactlyOnceWith('devices.error.updateNameFailed')
    expect(sessionMocks.success).not.toHaveBeenCalled()
    expect(sessionMocks.getDevices).not.toHaveBeenCalled()

    expect(await session.updateDeviceName(otherDevice.id, 'Retry name')).toBe(true)
    expect(sessionMocks.updateDeviceName).toHaveBeenCalledTimes(2)
    expect(sessionMocks.error).toHaveBeenCalledOnce()
    expect(sessionMocks.success).toHaveBeenCalledExactlyOnceWith('devices.success.nameUpdated')
    expect(sessionMocks.getDevices).toHaveBeenCalledOnce()
  })

  it.each(['reset', 'dispose'])(
    'ignores an unsuccessful rename response after %s',
    async (invalidation) => {
      const write = Promise.withResolvers<{ success: boolean }>()
      sessionMocks.updateDeviceName.mockReturnValueOnce(write.promise)
      const pending = session.updateDeviceName(otherDevice.id, 'Renamed browser')

      if (invalidation === 'reset') session.resetSessionState()
      else scope.stop()
      write.resolve({ success: false })

      expect(await pending).toBe(false)
      expect(sessionMocks.error).not.toHaveBeenCalled()
      expect(sessionMocks.success).not.toHaveBeenCalled()
      expect(sessionMocks.getDevices).not.toHaveBeenCalled()
    }
  )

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

  it.each(perDeviceMutationCases)(
    'ignores a duplicate $name until its refresh finishes and allows a later attempt',
    async (operation) => {
      const write = Promise.withResolvers<void>()
      const refresh = Promise.withResolvers<{ items: Device[] }>()
      deferMutations(write.promise)
      sessionMocks.getDevices.mockReturnValueOnce(refresh.promise)
      const pending = [operation.run()]
      const confirmationsPerAttempt = operation.request === sessionMocks.revokeDevice ? 1 : 0

      try {
        pending.push(operation.run())
        expect(operation.request).toHaveBeenCalledOnce()
        expect(window.confirm).toHaveBeenCalledTimes(confirmationsPerAttempt)
        await pending[1]

        write.resolve()
        await flushPromises()
        expect(sessionMocks.getDevices).toHaveBeenCalledOnce()

        pending.push(operation.run())
        expect(operation.request).toHaveBeenCalledOnce()
        expect(window.confirm).toHaveBeenCalledTimes(confirmationsPerAttempt)
        await pending[2]

        refresh.resolve({ items: [currentDevice] })
        await pending[0]
        await operation.run()

        expect(operation.request).toHaveBeenCalledTimes(2)
        expect(window.confirm).toHaveBeenCalledTimes(confirmationsPerAttempt * 2)
        expect(sessionMocks.getDevices).toHaveBeenCalledTimes(2)
        expect(sessionMocks.success).toHaveBeenCalledTimes(2)
        expect(sessionMocks.error).not.toHaveBeenCalled()
      } finally {
        write.resolve()
        refresh.resolve({ items: [currentDevice] })
        await Promise.all(pending)
      }
    }
  )

  it.each(mutationCases)(
    'keeps $name locked through superseded refreshes until the latest list settles',
    async (operation) => {
      const first = Promise.withResolvers<{ items: Device[] }>()
      const second = Promise.withResolvers<{ items: Device[] }>()
      const latest = Promise.withResolvers<{ items: Device[] }>()
      sessionMocks.getDevices
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)
        .mockReturnValueOnce(latest.promise)
      let finished = false
      const pending = [
        operation.run().then((result) => {
          finished = true
          return result
        }),
      ]
      const confirmationsPerAttempt =
        operation.request === sessionMocks.revokeDevice ||
        operation.request === sessionMocks.revokeAllDevices
          ? 1
          : 0
      const latestDevice = { ...currentDevice, device_name: 'Latest snapshot' }

      try {
        await flushPromises()
        pending.push(session.fetchSessions(), session.fetchSessions())
        expect(sessionMocks.getDevices.mock.calls[0]?.[0]?.signal?.aborted).toBe(true)
        expect(sessionMocks.getDevices.mock.calls[1]?.[0]?.signal?.aborted).toBe(true)
        first.reject(new DOMException('Superseded device lookup', 'AbortError'))
        await flushPromises()

        expect(finished).toBe(false)
        await operation.run()
        expect(operation.request).toHaveBeenCalledOnce()
        expect(window.confirm).toHaveBeenCalledTimes(confirmationsPerAttempt)

        latest.resolve({ items: [latestDevice] })
        await flushPromises()
        expect(finished).toBe(true)
        await Promise.all(pending)
        expect(session.sessions.value).toEqual([latestDevice])
        expect(session.isLoading.value).toBe(false)
        expect(session.isRevoking.value).toBe(false)
        expect(sessionMocks.error).not.toHaveBeenCalled()

        second.resolve({ items: [otherDevice] })
        await flushPromises()
        expect(session.sessions.value).toEqual([latestDevice])
        await operation.run()
        expect(operation.request).toHaveBeenCalledTimes(2)
        expect(window.confirm).toHaveBeenCalledTimes(confirmationsPerAttempt * 2)
        expect(sessionMocks.getDevices).toHaveBeenCalledTimes(4)
      } finally {
        first.resolve({ items: [currentDevice] })
        second.resolve({ items: [currentDevice] })
        latest.resolve({ items: [currentDevice] })
        await Promise.all(pending)
      }
    }
  )

  it('releases independent writes after the latest replacement refresh fails', async () => {
    const first = Promise.withResolvers<{ items: Device[] }>()
    const second = Promise.withResolvers<{ items: Device[] }>()
    const latest = Promise.withResolvers<{ items: Device[] }>()
    session.sessions.value = [currentDevice, otherDevice]
    sessionMocks.getDevices
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockReturnValueOnce(latest.promise)
    let renameResult: boolean | undefined
    const pending = [
      session.updateDeviceName(otherDevice.id, 'New name').then((result) => {
        renameResult = result
      }),
      session.revokeAllOthers(),
    ]

    try {
      await flushPromises()
      pending.push(session.fetchSessions())
      first.reject(new DOMException('Superseded device lookup', 'AbortError'))
      second.reject(new DOMException('Superseded device lookup', 'AbortError'))
      await flushPromises()

      expect(renameResult).toBeUndefined()
      expect(session.isRevoking.value).toBe(true)
      expect(await session.updateDeviceName(otherDevice.id, 'Duplicate name')).toBe(false)
      await session.revokeAllOthers()
      expect(sessionMocks.updateDeviceName).toHaveBeenCalledOnce()
      expect(sessionMocks.revokeAllDevices).toHaveBeenCalledOnce()
      expect(window.confirm).toHaveBeenCalledOnce()

      latest.reject(new Error('Latest list unavailable'))
      await flushPromises()
      expect(renameResult).toBe(true)
      expect(session.isRevoking.value).toBe(false)
      await Promise.all(pending)
      expect(session.sessions.value).toEqual([currentDevice, otherDevice])
      expect(session.fetchFailed.value).toBe(true)
      expect(session.isLoading.value).toBe(false)
      expect(sessionMocks.error).toHaveBeenCalledExactlyOnceWith('devices.error.fetchFailed')

      await session.updateDeviceName(otherDevice.id, 'Retry name')
      await session.revokeAllOthers()
      expect(sessionMocks.updateDeviceName).toHaveBeenCalledTimes(2)
      expect(sessionMocks.revokeAllDevices).toHaveBeenCalledTimes(2)
    } finally {
      first.resolve({ items: [currentDevice] })
      second.resolve({ items: [currentDevice] })
      latest.resolve({ items: [currentDevice] })
      await Promise.all(pending)
    }
  })

  it.each(['reset', 'dispose'] as const)(
    'finishes an invalidated rename without waiting for aborted refreshes after %s',
    async (invalidate) => {
      const first = Promise.withResolvers<{ items: Device[] }>()
      const replacement = Promise.withResolvers<{ items: Device[] }>()
      const nextSession = Promise.withResolvers<{ items: Device[] }>()
      sessionMocks.getDevices
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(replacement.promise)
        .mockReturnValueOnce(nextSession.promise)
      let result: boolean | undefined
      const pending = [
        session.updateDeviceName(otherDevice.id, 'New name').then((value) => {
          result = value
        }),
      ]

      try {
        await flushPromises()
        pending.push(session.fetchSessions())
        if (invalidate === 'reset') {
          session.resetSessionState()
          pending.push(session.fetchSessions())
        } else {
          scope.stop()
        }
        await flushPromises()

        expect(result).toBe(false)
        expect(sessionMocks.getDevices.mock.calls[1]?.[0]?.signal?.aborted).toBe(true)
        first.resolve({ items: [otherDevice] })
        replacement.resolve({ items: [otherDevice] })
        await flushPromises()
        expect(session.sessions.value).toEqual([])
        expect(session.isLoading.value).toBe(true)
        expect(sessionMocks.error).not.toHaveBeenCalled()

        nextSession.resolve({ items: [currentDevice] })
        await Promise.all(pending)
        expect(session.sessions.value).toEqual(invalidate === 'reset' ? [currentDevice] : [])
      } finally {
        first.resolve({ items: [currentDevice] })
        replacement.resolve({ items: [currentDevice] })
        nextSession.resolve({ items: [currentDevice] })
        await Promise.all(pending)
      }
    }
  )

  it('keeps revoke-all pending when its current-device lookup is replaced', async () => {
    const currentLookup = Promise.withResolvers<Device>()
    const replacement = Promise.withResolvers<{ items: Device[] }>()
    sessionMocks.getDevices
      .mockResolvedValueOnce({ items: [otherDevice] })
      .mockReturnValueOnce(replacement.promise)
    sessionMocks.getCurrentDevice.mockReturnValueOnce(currentLookup.promise)
    const pending = [session.revokeAllOthers()]

    try {
      await flushPromises()
      pending.push(session.fetchSessions())
      expect(sessionMocks.getCurrentDevice.mock.calls[0]?.[0]?.signal?.aborted).toBe(true)
      currentLookup.reject(new DOMException('Superseded current lookup', 'AbortError'))
      await flushPromises()
      expect(session.isRevoking.value).toBe(true)
      await session.revokeAllOthers()
      expect(sessionMocks.revokeAllDevices).toHaveBeenCalledOnce()
      expect(window.confirm).toHaveBeenCalledOnce()

      replacement.resolve({ items: [currentDevice] })
      await flushPromises()
      expect(session.isRevoking.value).toBe(false)
      await Promise.all(pending)
      expect(session.sessions.value).toEqual([currentDevice])
      expect(sessionMocks.error).not.toHaveBeenCalled()
    } finally {
      currentLookup.resolve(currentDevice)
      replacement.resolve({ items: [currentDevice] })
      await Promise.all(pending)
    }
  })

  it('shares a device action lock between trust, untrust, and revoke requests', async () => {
    const write = Promise.withResolvers<void>()
    const refresh = Promise.withResolvers<{ items: Device[] }>()
    deferMutations(write.promise)
    sessionMocks.getDevices.mockReturnValueOnce(refresh.promise)
    const pending = [session.toggleTrust({ ...currentDevice, is_trusted: false })]

    try {
      pending.push(session.toggleTrust(currentDevice), session.revokeSession(currentDevice.id))
      expect(sessionMocks.trustDevice).toHaveBeenCalledOnce()
      expect(sessionMocks.untrustDevice).not.toHaveBeenCalled()
      expect(sessionMocks.revokeDevice).not.toHaveBeenCalled()
      expect(window.confirm).not.toHaveBeenCalled()

      write.resolve()
      await flushPromises()
      expect(sessionMocks.getDevices).toHaveBeenCalledOnce()
      pending.push(session.toggleTrust(currentDevice), session.revokeSession(currentDevice.id))
      expect(sessionMocks.untrustDevice).not.toHaveBeenCalled()
      expect(sessionMocks.revokeDevice).not.toHaveBeenCalled()
      expect(window.confirm).not.toHaveBeenCalled()

      refresh.resolve({ items: [currentDevice] })
      await Promise.all(pending)
      await session.toggleTrust(currentDevice)
      expect(sessionMocks.untrustDevice).toHaveBeenCalledOnce()
      expect(sessionMocks.getDevices).toHaveBeenCalledTimes(2)
      expect(sessionMocks.error).not.toHaveBeenCalled()
    } finally {
      write.resolve()
      refresh.resolve({ items: [currentDevice] })
      await Promise.all(pending)
    }
  })

  it('keeps other devices, name writes, device actions, and revoke-all independent', async () => {
    const write = Promise.withResolvers<void>()
    deferMutations(write.promise)
    const pending = [
      session.updateDeviceName(currentDevice.id, 'Current name'),
      session.updateDeviceName(otherDevice.id, 'Other name'),
      session.toggleTrust({ ...currentDevice, is_trusted: false }),
      session.revokeSession(otherDevice.id),
      session.revokeAllOthers(),
    ]

    try {
      expect(sessionMocks.updateDeviceName).toHaveBeenCalledTimes(2)
      expect(sessionMocks.trustDevice).toHaveBeenCalledOnce()
      expect(sessionMocks.revokeDevice).toHaveBeenCalledOnce()
      expect(sessionMocks.revokeAllDevices).toHaveBeenCalledOnce()
      expect(window.confirm).toHaveBeenCalledTimes(2)
    } finally {
      write.resolve()
      await Promise.all(pending)
    }
  })

  it.each(perDeviceMutationCases)(
    'allows another $name after the write fails',
    async (operation) => {
      operation.request.mockRejectedValueOnce(new Error('Device update failed'))

      await operation.run()
      await operation.run()

      expect(operation.request).toHaveBeenCalledTimes(2)
      expect(sessionMocks.getDevices).toHaveBeenCalledOnce()
      expect(sessionMocks.success).toHaveBeenCalledExactlyOnceWith(operation.success)
      expect(sessionMocks.error).toHaveBeenCalledExactlyOnceWith(operation.error)
    }
  )

  it.each(deviceActionCases)(
    'allows another $name after verification is cancelled',
    async (operation) => {
      sessionMocks.isVerificationCancelledError.mockReturnValue(true)
      operation.request.mockRejectedValueOnce(new Error('Verification cancelled'))

      await operation.run()
      await operation.run()

      expect(operation.request).toHaveBeenCalledTimes(2)
      expect(sessionMocks.getDevices).toHaveBeenCalledOnce()
      expect(sessionMocks.success).toHaveBeenCalledExactlyOnceWith(operation.success)
      expect(sessionMocks.error).not.toHaveBeenCalled()
    }
  )

  it('keeps the current device and latest other activity across repeated IDs and fingerprints', async () => {
    const current = { ...currentDevice, fingerprint: 'current' }
    const other = { ...otherDevice, fingerprint: 'phone', last_used_at: '2026-04-01' }
    const latest = {
      ...other,
      id: assertUuidV7String(other.id.toUpperCase()),
      last_active_at: '2026-04-03',
    }
    const previous = {
      ...other,
      id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a003'),
      last_active_at: '2026-04-02',
    }
    sessionMocks.getDevices.mockResolvedValueOnce({
      items: [
        current,
        {
          ...previous,
          id: assertUuidV7String('0195fe30-6f9d-7f31-9e6f-c9a5c478a004'),
          fingerprint: current.fingerprint,
        },
        other,
        previous,
        latest,
      ],
    })

    await session.fetchSessions()

    expect(session.sessions.value).toEqual([current, latest])
    expect(session.otherSessionsCount.value).toBe(1)
  })

  it('does not request revocation of the known current device via a UUID alias', async () => {
    await session.fetchSessions()
    await session.revokeSession(assertUuidV7String(currentDevice.id.toUpperCase()))

    expect(window.confirm).not.toHaveBeenCalled()
    expect(sessionMocks.revokeDevice).not.toHaveBeenCalled()
  })

  it('does not reserve a device action when revocation is not confirmed', async () => {
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    await session.revokeSession(otherDevice.id)
    expect(sessionMocks.revokeDevice).not.toHaveBeenCalled()
    expect(sessionMocks.getDevices).not.toHaveBeenCalled()

    await session.revokeSession(otherDevice.id)

    expect(window.confirm).toHaveBeenCalledTimes(2)
    expect(sessionMocks.revokeDevice).toHaveBeenCalledOnce()
    expect(sessionMocks.getDevices).toHaveBeenCalledOnce()
  })

  it.each(perDeviceMutationCases)(
    'keeps a new $name locked when the previous session write completes',
    async (operation) => {
      const previousWrite = Promise.withResolvers<void>()
      const currentWrite = Promise.withResolvers<void>()
      deferMutations(previousWrite.promise)
      const pending = [operation.run()]

      try {
        expect(operation.request).toHaveBeenCalledOnce()
        session.resetSessionState()
        deferMutations(currentWrite.promise)
        pending.push(operation.run())
        expect(operation.request).toHaveBeenCalledTimes(2)

        previousWrite.resolve()
        await pending[0]
        expect(sessionMocks.success).not.toHaveBeenCalled()
        expect(sessionMocks.getDevices).not.toHaveBeenCalled()

        pending.push(operation.run())
        expect(operation.request).toHaveBeenCalledTimes(2)
        await pending[2]

        currentWrite.resolve()
        await pending[1]
        await operation.run()

        expect(operation.request).toHaveBeenCalledTimes(3)
        expect(sessionMocks.getDevices).toHaveBeenCalledTimes(2)
        expect(sessionMocks.success).toHaveBeenCalledTimes(2)
        expect(sessionMocks.error).not.toHaveBeenCalled()
      } finally {
        previousWrite.resolve()
        currentWrite.resolve()
        await Promise.all(pending)
      }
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
