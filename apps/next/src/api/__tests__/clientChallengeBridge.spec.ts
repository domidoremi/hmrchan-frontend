import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/utils/clientReporter', () => ({
  reportClientEvent: vi.fn(),
}))

import { reportClientEvent } from '@/utils/clientReporter'
import {
  clientChallengeState,
  dismissClientChallenge,
  requestClientChallenge,
  resolveClientChallenge,
  setClientChallengeSiteKey,
} from '../clientChallengeBridge'

describe('clientChallengeBridge', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setClientChallengeSiteKey('initial-site-key')
  })

  afterEach(() => {
    dismissClientChallenge()
    vi.restoreAllMocks()
  })

  it.each(['resolve', 'dismiss'] as const)(
    'settles all callers on %s and closes the dialog',
    async (settlement) => {
      const first = requestClientChallenge('  shared-site-key  ')
      const second = requestClientChallenge()

      expect(clientChallengeState.isOpen.value).toBe(true)
      expect(clientChallengeState.turnstileSiteKey.value).toBe('shared-site-key')

      if (settlement === 'resolve') {
        resolveClientChallenge()
      } else {
        dismissClientChallenge()
      }

      await expect(Promise.all([first, second])).resolves.toEqual(
        settlement === 'resolve' ? [true, true] : [false, false]
      )
      expect(clientChallengeState.isOpen.value).toBe(false)
    }
  )

  it.each([null, undefined])('accepts an optional signal of %s', async (signal) => {
    const pending = requestClientChallenge('site-key', { signal })

    resolveClientChallenge()

    await expect(pending).resolves.toBe(true)
  })

  it('rejects an already cancelled caller without opening or changing the dialog', async () => {
    const controller = new AbortController()
    controller.abort(new Error('request cancelled'))
    const addListener = vi.spyOn(controller.signal, 'addEventListener')

    await expect(
      requestClientChallenge('unused-site-key', { signal: controller.signal })
    ).rejects.toBe(controller.signal.reason)

    expect(clientChallengeState.isOpen.value).toBe(false)
    expect(clientChallengeState.turnstileSiteKey.value).toBe('initial-site-key')
    expect(addListener).not.toHaveBeenCalled()
    expect(reportClientEvent).not.toHaveBeenCalled()
  })

  it('closes the dialog when its only caller cancels', async () => {
    const controller = new AbortController()
    const removeListener = vi.spyOn(controller.signal, 'removeEventListener')
    const pending = requestClientChallenge('site-key', { signal: controller.signal })
    const outcome = pending.catch((error: unknown) => error)

    expect(clientChallengeState.isOpen.value).toBe(true)
    controller.abort(new Error('page closed'))

    expect(clientChallengeState.isOpen.value).toBe(false)
    await expect(outcome).resolves.toBe(controller.signal.reason)
    expect(removeListener).toHaveBeenCalledExactlyOnceWith('abort', expect.any(Function))

    const next = requestClientChallenge('next-site-key')
    expect(clientChallengeState.isOpen.value).toBe(true)
    expect(clientChallengeState.turnstileSiteKey.value).toBe('next-site-key')
    dismissClientChallenge()
    await expect(next).resolves.toBe(false)
  })

  it('keeps another cancellable caller waiting when one caller cancels', async () => {
    const firstController = new AbortController()
    const secondController = new AbortController()
    const cancelled = requestClientChallenge('site-key', { signal: firstController.signal })
    const cancelledOutcome = cancelled.catch((error: unknown) => error)
    const surviving = requestClientChallenge('site-key', { signal: secondController.signal })
    const onSurvivingSettled = vi.fn()
    void surviving.then(onSurvivingSettled)

    firstController.abort()
    await expect(cancelledOutcome).resolves.toBe(firstController.signal.reason)

    expect(clientChallengeState.isOpen.value).toBe(true)
    expect(onSurvivingSettled).not.toHaveBeenCalled()
    resolveClientChallenge()
    await expect(surviving).resolves.toBe(true)
    expect(clientChallengeState.isOpen.value).toBe(false)
  })

  it('closes the dialog after the last shared caller cancels', async () => {
    const firstController = new AbortController()
    const secondController = new AbortController()
    const first = requestClientChallenge('site-key', { signal: firstController.signal }).catch(
      (error: unknown) => error
    )
    const second = requestClientChallenge('site-key', { signal: secondController.signal }).catch(
      (error: unknown) => error
    )

    firstController.abort()
    expect(clientChallengeState.isOpen.value).toBe(true)
    secondController.abort()
    expect(clientChallengeState.isOpen.value).toBe(false)

    await expect(first).resolves.toBe(firstController.signal.reason)
    await expect(second).resolves.toBe(secondController.signal.reason)
  })

  it.each(['global-first', 'global-last'] as const)(
    'preserves an unsignaled global caller when another cancels (%s)',
    async (order) => {
      const controller = new AbortController()
      let global: Promise<boolean>
      let cancellable: Promise<boolean>
      if (order === 'global-first') {
        global = requestClientChallenge('site-key')
        cancellable = requestClientChallenge('site-key', { signal: controller.signal })
      } else {
        cancellable = requestClientChallenge('site-key', { signal: controller.signal })
        global = requestClientChallenge('site-key')
      }
      const cancelledOutcome = cancellable.catch((error: unknown) => error)
      const onGlobalSettled = vi.fn()
      void global.then(onGlobalSettled)

      controller.abort()
      await expect(cancelledOutcome).resolves.toBe(controller.signal.reason)

      expect(clientChallengeState.isOpen.value).toBe(true)
      expect(onGlobalSettled).not.toHaveBeenCalled()
      resolveClientChallenge()
      await expect(global).resolves.toBe(true)
      expect(clientChallengeState.isOpen.value).toBe(false)
    }
  )

  it.each(['resolve', 'dismiss'] as const)(
    'removes all caller listeners after %s',
    async (settlement) => {
      const controllers = [new AbortController(), new AbortController()]
      const listeners = controllers.map((controller) => ({
        add: vi.spyOn(controller.signal, 'addEventListener'),
        remove: vi.spyOn(controller.signal, 'removeEventListener'),
      }))
      const pending = controllers.map((controller) =>
        requestClientChallenge('site-key', { signal: controller.signal })
      )

      if (settlement === 'resolve') {
        resolveClientChallenge()
      } else {
        dismissClientChallenge()
      }

      await expect(Promise.all(pending)).resolves.toEqual(
        settlement === 'resolve' ? [true, true] : [false, false]
      )
      for (const listener of listeners) {
        expect(listener.add).toHaveBeenCalledExactlyOnceWith('abort', expect.any(Function), {
          once: true,
        })
        expect(listener.remove).toHaveBeenCalledExactlyOnceWith(
          'abort',
          listener.add.mock.calls[0]?.[1]
        )
      }

      const next = requestClientChallenge('next-site-key')
      controllers.forEach((controller) => controller.abort())
      expect(clientChallengeState.isOpen.value).toBe(true)
      dismissClientChallenge()
      await expect(next).resolves.toBe(false)
    }
  )

  it('ignores a late result after all callers have cancelled', async () => {
    const controller = new AbortController()
    const pending = requestClientChallenge('site-key', { signal: controller.signal }).catch(
      (error: unknown) => error
    )

    controller.abort()
    resolveClientChallenge()

    await expect(pending).resolves.toBe(controller.signal.reason)
    expect(clientChallengeState.isOpen.value).toBe(false)
    expect(reportClientEvent).not.toHaveBeenCalledWith('client.challenge.resolved')

    const next = requestClientChallenge('next-site-key')
    const onNextSettled = vi.fn()
    void next.then(onNextSettled)
    await Promise.resolve()
    expect(clientChallengeState.isOpen.value).toBe(true)
    expect(onNextSettled).not.toHaveBeenCalled()
    resolveClientChallenge()
    await expect(next).resolves.toBe(true)
  })
})
