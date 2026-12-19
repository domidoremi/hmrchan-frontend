import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { withHistoryViewClear, withHistoryViewTracking } from '../historyViewTracking'

describe('historyViewTracking', () => {
  it('waits for active tracking and holds new tracking until the clear finishes', async () => {
    const tracking = Promise.withResolvers<void>()
    const clear = Promise.withResolvers<void>()
    const trackingStarted = Promise.withResolvers<void>()
    const clearStarted = Promise.withResolvers<void>()
    const events: string[] = []

    const activeTrack = withHistoryViewTracking('user-a', async () => {
      events.push('track:start')
      trackingStarted.resolve()
      await tracking.promise
      events.push('track:end')
    })
    await trackingStarted.promise

    const activeClear = withHistoryViewClear(
      'user-a',
      async () => {
        events.push('clear:start')
        clearStarted.resolve()
        await clear.promise
        events.push('clear:end')
      },
      null
    )
    const queuedTrack = withHistoryViewTracking('user-a', async () => {
      events.push('queued-track')
    })

    tracking.resolve()
    await clearStarted.promise
    expect(events).toEqual(['track:start', 'track:end', 'clear:start'])

    clear.resolve()
    await Promise.all([activeTrack, activeClear, queuedTrack])
    expect(events).toEqual(['track:start', 'track:end', 'clear:start', 'clear:end', 'queued-track'])
  })

  it('cancels a clear waiting for tracking and releases new tracking before the old track finishes', async () => {
    const tracking = Promise.withResolvers<void>()
    const controller = new AbortController()
    const clearOperation = vi.fn(async () => {})
    const queuedTrackOperation = vi.fn(async () => {})
    const onClearRejected = vi.fn()
    const activeTrack = withHistoryViewTracking('cancel-waiting-track', () => tracking.promise)
    const activeClear = withHistoryViewClear(
      'cancel-waiting-track',
      clearOperation,
      controller.signal
    )
    const clearSettled = activeClear.catch(onClearRejected)
    const queuedTrack = withHistoryViewTracking('cancel-waiting-track', queuedTrackOperation)

    try {
      controller.abort()
      await flushPromises()

      expect
        .soft(onClearRejected)
        .toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }))
      expect.soft(clearOperation).not.toHaveBeenCalled()
      expect.soft(queuedTrackOperation).toHaveBeenCalledTimes(1)
    } finally {
      tracking.resolve()
      await Promise.allSettled([activeTrack, activeClear, clearSettled, queuedTrack])
    }

    expect(clearOperation).not.toHaveBeenCalled()
  })

  it('cancels a clear waiting for another clear without blocking tracking after that clear finishes', async () => {
    const clear = Promise.withResolvers<void>()
    const cancelledClear = Promise.withResolvers<void>()
    const controller = new AbortController()
    const reason = new Error('Clear cancelled while another clear was active')
    const cancelledOperation = vi.fn(() => cancelledClear.promise)
    const queuedTrackOperation = vi.fn(async () => {})
    const onClearRejected = vi.fn()
    const activeClear = withHistoryViewClear('cancel-waiting-clear', () => clear.promise)
    const queuedClear = withHistoryViewClear(
      'cancel-waiting-clear',
      cancelledOperation,
      controller.signal
    )
    const queuedClearSettled = queuedClear.catch(onClearRejected)
    const queuedTrack = withHistoryViewTracking('cancel-waiting-clear', queuedTrackOperation)

    try {
      controller.abort(reason)
      await flushPromises()

      expect.soft(onClearRejected.mock.calls[0]?.[0]).toBe(reason)
      expect.soft(cancelledOperation).not.toHaveBeenCalled()
      expect.soft(queuedTrackOperation).not.toHaveBeenCalled()

      clear.resolve()
      await activeClear
      await flushPromises()

      expect.soft(cancelledOperation).not.toHaveBeenCalled()
      expect.soft(queuedTrackOperation).toHaveBeenCalledTimes(1)
    } finally {
      clear.resolve()
      cancelledClear.resolve()
      await Promise.allSettled([activeClear, queuedClear, queuedClearSettled, queuedTrack])
    }
  })

  it('keeps old tracking registered for a later clear after cancelling a waiting clear', async () => {
    const tracking = Promise.withResolvers<void>()
    const controller = new AbortController()
    const onClearRejected = vi.fn()
    const laterClearOperation = vi.fn(async () => {})
    const activeTrack = withHistoryViewTracking('cancel-keeps-old-track', () => tracking.promise)
    const cancelledClear = withHistoryViewClear(
      'cancel-keeps-old-track',
      async () => {},
      controller.signal
    )
    const cancelledClearSettled = cancelledClear.catch(onClearRejected)
    let laterClear: Promise<void> | undefined

    try {
      controller.abort()
      await flushPromises()
      expect
        .soft(onClearRejected)
        .toHaveBeenCalledWith(expect.objectContaining({ name: 'AbortError' }))

      laterClear = withHistoryViewClear('cancel-keeps-old-track', laterClearOperation)
      await flushPromises()
      expect.soft(laterClearOperation).not.toHaveBeenCalled()

      tracking.resolve()
      await flushPromises()
      expect.soft(laterClearOperation).toHaveBeenCalledTimes(1)
    } finally {
      tracking.resolve()
      await Promise.allSettled([activeTrack, cancelledClear, cancelledClearSettled, laterClear])
    }
  })

  it('keeps tracking blocked after cancellation until an already started clear operation settles', async () => {
    const clear = Promise.withResolvers<void>()
    const clearStarted = Promise.withResolvers<void>()
    const controller = new AbortController()
    const onClearSettled = vi.fn()
    const queuedTrackOperation = vi.fn(async () => {})
    const activeClear = withHistoryViewClear(
      'cancel-active-clear',
      async () => {
        clearStarted.resolve()
        await clear.promise
      },
      controller.signal
    )
    const clearSettled = activeClear.then(onClearSettled, onClearSettled)
    const queuedTrack = withHistoryViewTracking('cancel-active-clear', queuedTrackOperation)

    try {
      await clearStarted.promise
      controller.abort()
      await flushPromises()

      expect.soft(onClearSettled).not.toHaveBeenCalled()
      expect.soft(queuedTrackOperation).not.toHaveBeenCalled()

      clear.resolve()
      await flushPromises()

      expect.soft(onClearSettled).toHaveBeenCalledTimes(1)
      expect.soft(queuedTrackOperation).toHaveBeenCalledTimes(1)
    } finally {
      clear.resolve()
      await Promise.allSettled([activeClear, clearSettled, queuedTrack])
    }
  })

  it('rejects an already cancelled clear without calling its operation', async () => {
    const controller = new AbortController()
    const clearOperation = vi.fn(async () => {})
    const reason = new Error('Clear was cancelled before it started')
    controller.abort(reason)

    const clear = withHistoryViewClear('cancelled-before-clear', clearOperation, controller.signal)

    try {
      await expect(clear).rejects.toBe(reason)
    } finally {
      await Promise.allSettled([clear])
    }

    expect(clearOperation).not.toHaveBeenCalled()
  })

  it('releases queued tracking after a failed clear and leaves other users independent', async () => {
    const clear = Promise.withResolvers<void>()
    const clearStarted = Promise.withResolvers<void>()
    const events: string[] = []
    const failure = new Error('Clear failed')

    const activeClear = withHistoryViewClear('user-a', async () => {
      clearStarted.resolve()
      await clear.promise
      throw failure
    })
    const queuedTrack = withHistoryViewTracking('user-a', async () => {
      events.push('user-a')
    })
    await clearStarted.promise
    await withHistoryViewTracking('user-b', async () => {
      events.push('user-b')
    })

    clear.resolve()
    await expect(activeClear).rejects.toBe(failure)
    await queuedTrack
    expect(events).toEqual(['user-b', 'user-a'])
  })
})
