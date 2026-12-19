import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AppUpdateCoordinator, type AppUpdateCoordinatorMessage } from '../coordinator'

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

class QueuedBroadcastChannel extends EventTarget {
  static instances: QueuedBroadcastChannel[] = []
  static messages: Array<{ peer: QueuedBroadcastChannel; data: unknown }> = []

  readonly name: string
  closed = false

  constructor(name: string) {
    super()
    this.name = name
    QueuedBroadcastChannel.instances.push(this)
  }

  postMessage(data: unknown): void {
    for (const peer of QueuedBroadcastChannel.instances) {
      if (peer !== this && !peer.closed && peer.name === this.name) {
        QueuedBroadcastChannel.messages.push({ peer, data })
      }
    }
  }

  close(): void {
    this.closed = true
  }

  static flushMessages(): void {
    while (QueuedBroadcastChannel.messages.length > 0) {
      const messages = QueuedBroadcastChannel.messages.splice(0)
      for (const { peer, data } of messages) {
        if (!peer.closed) {
          peer.dispatchEvent(new MessageEvent('message', { data }))
        }
      }
    }
  }
}

describe('app update coordinator', () => {
  beforeEach(() => {
    localStorage.clear()
    configureVisibility('visible')
    MockBroadcastChannel.instances = []
    QueuedBroadcastChannel.instances = []
    QueuedBroadcastChannel.messages = []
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

  it('ignores unknown or malformed storage bus messages', () => {
    const onMessage = vi.fn()
    const coordinator = new AppUpdateCoordinator({ onMessage })
    coordinator.start()

    for (const payload of [
      { type: 'unknown', senderTabId: 'peer-tab', timestamp: 1 },
      { type: 'update-available', senderTabId: 'peer-tab', timestamp: 1 },
      {
        type: 'activation-start',
        senderTabId: 'peer-tab',
        timestamp: 1,
        scriptUrl: 'https://momichan.com/sw-v2.js',
        mode: 'automatic',
      },
      { type: 'toast-release', senderTabId: 'peer-tab', timestamp: Number.NaN, reason: 'stop' },
    ]) {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: '__hmrchan_app_update_message__',
          newValue: JSON.stringify({ id: 'peer:1', payload }),
        })
      )
    }

    expect(onMessage).not.toHaveBeenCalled()
    coordinator.stop()
  })

  it('processes a message only once when broadcast and storage both deliver it', () => {
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel)
    const onMessage = vi.fn()
    const sender = new AppUpdateCoordinator({ channelName: 'deduplicated-update' })
    const receiver = new AppUpdateCoordinator({
      channelName: 'deduplicated-update',
      onMessage,
    })
    sender.start()
    receiver.start()

    const message: AppUpdateCoordinatorMessage = {
      type: 'activation-start',
      senderTabId: sender.tabId,
      timestamp: 1,
      scriptUrl: 'https://momichan.com/sw-v2.js',
      mode: 'manual',
    }
    sender.publish(message)

    const stored = localStorage.getItem('__hmrchan_app_update_message__')
    expect(stored).not.toBeNull()
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: '__hmrchan_app_update_message__',
        newValue: stored,
      })
    )

    expect(onMessage).toHaveBeenCalledExactlyOnceWith(message)

    sender.stop()
    receiver.stop()
  })

  it('does not deduplicate distinct messages with identical payloads', () => {
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel)
    const onMessage = vi.fn()
    const sender = new AppUpdateCoordinator({ channelName: 'distinct-update-messages' })
    const receiver = new AppUpdateCoordinator({
      channelName: 'distinct-update-messages',
      onMessage,
    })
    sender.start()
    receiver.start()

    const message: AppUpdateCoordinatorMessage = {
      type: 'activation-start',
      senderTabId: sender.tabId,
      timestamp: 1,
      scriptUrl: 'https://momichan.com/sw-v2.js',
      mode: 'manual',
    }
    sender.publish(message)
    sender.publish(message)

    expect(onMessage).toHaveBeenCalledTimes(2)
    expect(onMessage).toHaveBeenNthCalledWith(1, message)
    expect(onMessage).toHaveBeenNthCalledWith(2, message)

    sender.stop()
    receiver.stop()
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
    vi.useFakeTimers()
    vi.stubGlobal('BroadcastChannel', QueuedBroadcastChannel)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage is blocked', 'SecurityError')
    })

    const firstMessages = vi.fn()
    const secondMessages = vi.fn()
    const first = new AppUpdateCoordinator({ onMessage: firstMessages })
    const second = new AppUpdateCoordinator({ onMessage: secondMessages })

    expect(() => first.start()).not.toThrow()
    expect(() => second.start()).not.toThrow()
    expect(first.isLeader()).toBe(false)
    expect(second.isLeader()).toBe(false)

    QueuedBroadcastChannel.flushMessages()
    vi.advanceTimersByTime(250)
    QueuedBroadcastChannel.flushMessages()

    const leader = first.isLeader() ? first : second
    const follower = first.isLeader() ? second : first
    const followerMessages = first.isLeader() ? secondMessages : firstMessages
    expect(leader.isLeader()).toBe(true)
    expect(follower.isLeader()).toBe(false)

    leader.publish({
      type: 'update-available',
      senderTabId: leader.tabId,
      timestamp: 1,
      scriptUrl: 'https://momichan.com/sw-v2.js',
    })
    QueuedBroadcastChannel.flushMessages()

    expect(followerMessages).toHaveBeenCalledWith({
      type: 'update-available',
      senderTabId: leader.tabId,
      timestamp: 1,
      scriptUrl: 'https://momichan.com/sw-v2.js',
    })

    first.stop()
    second.stop()
    expect(QueuedBroadcastChannel.instances.every((channel) => channel.closed)).toBe(true)
  })

  it('waits for asynchronous fallback election before notifying a leader', () => {
    vi.useFakeTimers()
    vi.stubGlobal('BroadcastChannel', QueuedBroadcastChannel)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage is blocked', 'SecurityError')
    })

    const firstLeadershipChanges = vi.fn()
    const secondLeadershipChanges = vi.fn()
    const first = new AppUpdateCoordinator({ onLeadershipChange: firstLeadershipChanges })
    const second = new AppUpdateCoordinator({ onLeadershipChange: secondLeadershipChanges })

    first.start()
    second.start()

    expect(first.isLeader()).toBe(false)
    expect(second.isLeader()).toBe(false)
    expect(firstLeadershipChanges).not.toHaveBeenCalledWith(true)
    expect(secondLeadershipChanges).not.toHaveBeenCalledWith(true)

    QueuedBroadcastChannel.flushMessages()
    vi.advanceTimersByTime(250)
    QueuedBroadcastChannel.flushMessages()

    expect([first, second].filter((coordinator) => coordinator.isLeader())).toHaveLength(1)
    expect(
      [...firstLeadershipChanges.mock.calls, ...secondLeadershipChanges.mock.calls].filter(
        ([isLeader]) => isLeader
      )
    ).toHaveLength(1)

    first.stop()
    second.stop()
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
