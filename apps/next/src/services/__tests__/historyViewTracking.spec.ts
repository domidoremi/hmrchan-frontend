import { describe, expect, it } from 'vitest'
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

    const activeClear = withHistoryViewClear('user-a', async () => {
      events.push('clear:start')
      clearStarted.resolve()
      await clear.promise
      events.push('clear:end')
    })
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
