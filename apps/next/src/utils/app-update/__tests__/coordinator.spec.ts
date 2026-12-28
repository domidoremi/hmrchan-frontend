import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppUpdateCoordinator } from '../coordinator'

function configureVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  })
}

describe('app update coordinator', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    configureVisibility('visible')
  })

  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
    vi.clearAllTimers()
    vi.useRealTimers()
  })

  it.each(['setItem', 'removeItem'] as const)(
    'keeps update coordination usable when storage %s fails',
    (method) => {
      const failure = vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException('Storage is unavailable', 'QuotaExceededError')
      })
      const coordinator = new AppUpdateCoordinator()
      try {
        expect(() => coordinator.start()).not.toThrow()
        expect(coordinator.isLeader()).toBe(true)
        expect(() => vi.advanceTimersByTime(4_000)).not.toThrow()
        expect(() => coordinator.stop()).not.toThrow()
        expect(coordinator.isLeader()).toBe(false)
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        failure.mockRestore()
        coordinator.stop()
      }
    }
  )

  it('keeps the visible tab usable when the localStorage getter is blocked', () => {
    const failure = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage access denied', 'SecurityError')
    })
    const coordinator = new AppUpdateCoordinator()
    try {
      expect(() => coordinator.start()).not.toThrow()
      expect(coordinator.isLeader()).toBe(true)
      expect(() => vi.advanceTimersByTime(4_000)).not.toThrow()
      expect(() => coordinator.stop()).not.toThrow()
      expect(coordinator.isLeader()).toBe(false)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      failure.mockRestore()
      coordinator.stop()
    }
  })

  it('rejoins shared leadership after storage writes recover', () => {
    const failure = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage is unavailable', 'QuotaExceededError')
    })
    const coordinator = new AppUpdateCoordinator()
    const peer = new AppUpdateCoordinator()
    try {
      coordinator.start()
      expect(coordinator.isLeader()).toBe(true)

      failure.mockRestore()
      vi.advanceTimersByTime(4_000)
      peer.start()
      expect(peer.isLeader()).toBe(false)

      coordinator.stop()
      vi.advanceTimersByTime(4_000)
      expect(peer.isLeader()).toBe(true)
    } finally {
      failure.mockRestore()
      coordinator.stop()
      peer.stop()
    }
    expect(vi.getTimerCount()).toBe(0)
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
