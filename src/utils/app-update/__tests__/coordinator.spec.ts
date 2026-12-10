import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppUpdateCoordinator } from '../coordinator'

function configureVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  })
}

class MockBroadcastChannel extends EventTarget {
  static instances: MockBroadcastChannel[] = []

  readonly name: string
  closed = false

  constructor(name: string) {
    super()
    this.name = name
    MockBroadcastChannel.instances.push(this)
  }

  postMessage(message: unknown): void {
    for (const peer of MockBroadcastChannel.instances) {
      if (peer !== this && !peer.closed && peer.name === this.name) {
        peer.dispatchEvent(new MessageEvent('message', { data: message }))
      }
    }
  }

  close(): void {
    this.closed = true
  }
}

describe('app update coordinator', () => {
  beforeEach(() => {
    localStorage.clear()
    configureVisibility('visible')
    MockBroadcastChannel.instances = []
  })

  afterEach(() => {
    localStorage.clear()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    vi.useRealTimers()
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

  it('replaces a malformed lease when storage is available', () => {
    localStorage.setItem('__hmrchan_app_update_leader__', '{invalid json')
    vi.stubGlobal('BroadcastChannel', undefined)

    const coordinator = new AppUpdateCoordinator()

    coordinator.start()

    expect(coordinator.isLeader()).toBe(true)

    coordinator.stop()
  })

  it('does not create duplicate resources when started more than once', () => {
    vi.useFakeTimers()
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel)

    const coordinator = new AppUpdateCoordinator()

    coordinator.start()
    coordinator.start()

    expect(MockBroadcastChannel.instances).toHaveLength(1)
    expect(vi.getTimerCount()).toBe(1)

    coordinator.stop()

    expect(MockBroadcastChannel.instances[0]?.closed).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('closes a channel when listener setup fails', () => {
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel)
    vi.spyOn(MockBroadcastChannel.prototype, 'addEventListener').mockImplementation(() => {
      throw new Error('Listener setup failed')
    })

    const coordinator = new AppUpdateCoordinator()

    expect(() => coordinator.start()).not.toThrow()
    expect(MockBroadcastChannel.instances[0]?.closed).toBe(true)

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

  it('keeps update coordination available when lease storage is blocked', () => {
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage is blocked', 'SecurityError')
    })

    const firstMessages = vi.fn()
    const secondMessages = vi.fn()
    const first = new AppUpdateCoordinator({ onMessage: firstMessages })
    const second = new AppUpdateCoordinator({ onMessage: secondMessages })

    expect(() => first.start()).not.toThrow()
    expect(() => second.start()).not.toThrow()
    expect(first.isLeader()).not.toBe(second.isLeader())

    first.publish({
      type: 'update-available',
      senderTabId: first.tabId,
      timestamp: 1,
      scriptUrl: 'https://momichan.com/sw-v2.js',
    })

    expect(secondMessages).toHaveBeenCalledWith({
      type: 'update-available',
      senderTabId: first.tabId,
      timestamp: 1,
      scriptUrl: 'https://momichan.com/sw-v2.js',
    })

    first.stop()
    second.stop()
    expect(MockBroadcastChannel.instances.every((channel) => channel.closed)).toBe(true)
  })

  it('closes the broadcast channel when removing the lease fails', () => {
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel)
    const coordinator = new AppUpdateCoordinator()
    coordinator.start()
    const [channel] = MockBroadcastChannel.instances
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('Storage is blocked', 'SecurityError')
    })

    expect(() => coordinator.stop()).not.toThrow()
    expect(channel?.closed).toBe(true)
  })
})
