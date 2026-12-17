import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppUpdateCoordinator } from '../coordinator'

function configureVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  })
}

function mockBroadcastChannel() {
  const postMessage = vi.fn()
  const close = vi.fn()
  vi.stubGlobal(
    'BroadcastChannel',
    class extends EventTarget {
      postMessage = postMessage
      close = close
    }
  )
  return { postMessage, close }
}

describe('app update coordinator', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    configureVisibility('visible')
  })

  afterEach(() => {
    vi.clearAllTimers()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    localStorage.clear()
  })

  it('acquires leadership for the visible tab', () => {
    const leadershipChanges = vi.fn()
    const coordinator = new AppUpdateCoordinator({
      onLeadershipChange: leadershipChanges,
    })

    coordinator.start()

    expect(coordinator.isLeader()).toBe(true)
    expect(leadershipChanges).toHaveBeenCalledWith(true)

    coordinator.stop()
  })

  it.each(['denied access', 'exhausted quota'] as const)(
    'keeps coordination usable with %s',
    (failure) => {
      const channel = mockBroadcastChannel()
      const leadershipChanges = vi.fn()
      const coordinator = new AppUpdateCoordinator({
        onLeadershipChange: leadershipChanges,
      })
      if (failure === 'denied access') {
        vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
          throw new DOMException('Storage denied', 'SecurityError')
        })
      } else {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
          throw new DOMException('Storage full', 'QuotaExceededError')
        })
      }

      expect(() => coordinator.start()).not.toThrow()
      expect(coordinator.isLeader()).toBe(true)
      expect(leadershipChanges).toHaveBeenLastCalledWith(true)
      expect(channel.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'leader-heartbeat', senderTabId: coordinator.tabId })
      )
      expect(() => vi.advanceTimersByTime(4_000)).not.toThrow()
      expect(coordinator.isLeader()).toBe(true)

      expect(() => coordinator.stop()).not.toThrow()
      expect(coordinator.isLeader()).toBe(false)
      expect(leadershipChanges).toHaveBeenLastCalledWith(false)
      expect(channel.close).toHaveBeenCalledExactlyOnceWith()
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it('continues broadcasting when the storage message bus cannot write', () => {
    const channel = mockBroadcastChannel()
    const coordinator = new AppUpdateCoordinator()
    coordinator.start()
    const message = {
      type: 'update-available',
      senderTabId: coordinator.tabId,
      timestamp: Date.now(),
      scriptUrl: 'https://momichan.com/sw-v2.js',
    } as const
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage full', 'QuotaExceededError')
    })

    expect(() => coordinator.publish(message)).not.toThrow()
    expect(channel.postMessage).toHaveBeenLastCalledWith(message)

    coordinator.stop()
    expect(channel.close).toHaveBeenCalledExactlyOnceWith()
  })

  it('releases leadership and closes the channel when removing the lease fails', () => {
    const channel = mockBroadcastChannel()
    const leadershipChanges = vi.fn()
    const coordinator = new AppUpdateCoordinator({ onLeadershipChange: leadershipChanges })
    coordinator.start()
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })

    expect(() => coordinator.stop()).not.toThrow()
    expect(coordinator.isLeader()).toBe(false)
    expect(leadershipChanges).toHaveBeenLastCalledWith(false)
    expect(channel.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'toast-release', reason: 'stop' })
    )
    expect(channel.close).toHaveBeenCalledExactlyOnceWith()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('processes storage fallback messages when BroadcastChannel is unavailable', () => {
    const onMessage = vi.fn()
    const coordinator = new AppUpdateCoordinator({
      onMessage,
    })

    coordinator.start()

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: '__hmrchan_app_update_message__',
        newValue: JSON.stringify({
          id: 'peer:1',
          payload: {
            type: 'update-available',
            senderTabId: 'peer-tab',
            timestamp: 1,
            scriptUrl: 'https://momichan.com/sw-v2.js',
          },
        }),
      })
    )

    expect(onMessage).toHaveBeenCalledWith({
      type: 'update-available',
      senderTabId: 'peer-tab',
      timestamp: 1,
      scriptUrl: 'https://momichan.com/sw-v2.js',
    })

    coordinator.stop()
  })

  it('drops leadership when another visible tab owns the lease', () => {
    const leadershipChanges = vi.fn()
    const coordinator = new AppUpdateCoordinator({
      onLeadershipChange: leadershipChanges,
    })

    coordinator.start()
    expect(coordinator.isLeader()).toBe(true)

    localStorage.setItem(
      '__hmrchan_app_update_leader__',
      JSON.stringify({
        tabId: 'other-tab',
        expiresAt: Date.now() + 30_000,
      })
    )

    window.dispatchEvent(
      new StorageEvent('storage', {
        key: '__hmrchan_app_update_leader__',
        newValue: localStorage.getItem('__hmrchan_app_update_leader__'),
      })
    )

    expect(coordinator.isLeader()).toBe(false)
    expect(leadershipChanges).toHaveBeenLastCalledWith(false)

    coordinator.stop()
  })
})
