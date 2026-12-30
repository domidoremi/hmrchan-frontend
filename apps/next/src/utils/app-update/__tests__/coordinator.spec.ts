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
  const channels: EventTarget[] = []
  vi.stubGlobal(
    'BroadcastChannel',
    class extends EventTarget {
      constructor() {
        super()
        channels.push(this)
      }

      postMessage = postMessage
      close = close
    }
  )
  return {
    postMessage,
    close,
    deliver(data: unknown) {
      for (const channel of channels) {
        channel.dispatchEvent(new MessageEvent('message', { data }))
      }
    },
  }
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

  it.each(['setItem', 'removeItem'] as const)(
    'keeps update coordination usable when storage %s fails',
    (method) => {
      mockBroadcastChannel()
      const failure = vi.spyOn(Storage.prototype, method).mockImplementation(() => {
        throw new DOMException('Storage is unavailable', 'QuotaExceededError')
      })
      const coordinator = new AppUpdateCoordinator()
      try {
        expect(() => coordinator.start()).not.toThrow()
        expect(coordinator.isLeader()).toBe(method === 'removeItem')
        vi.advanceTimersByTime(250)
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
    mockBroadcastChannel()
    const failure = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Storage access denied', 'SecurityError')
    })
    const coordinator = new AppUpdateCoordinator()
    try {
      expect(() => coordinator.start()).not.toThrow()
      expect(coordinator.isLeader()).toBe(false)
      vi.advanceTimersByTime(250)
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
    mockBroadcastChannel()
    const failure = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Storage is unavailable', 'QuotaExceededError')
    })
    const coordinator = new AppUpdateCoordinator()
    const peer = new AppUpdateCoordinator()
    try {
      coordinator.start()
      expect(coordinator.isLeader()).toBe(false)
      vi.advanceTimersByTime(250)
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

  it('starts only one heartbeat and closes all state even if the channel close fails', () => {
    const channel = mockBroadcastChannel()
    const coordinator = new AppUpdateCoordinator()
    coordinator.start()
    coordinator.start()
    expect(vi.getTimerCount()).toBe(1)
    channel.close.mockImplementation(() => {
      throw new Error('Already closed')
    })
    expect(() => coordinator.stop()).not.toThrow()
    expect(coordinator.isLeader()).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each(['constructor', 'listener'] as const)(
    'keeps the storage lease when BroadcastChannel %s fails',
    (failure) => {
      const close = vi.fn()
      vi.stubGlobal(
        'BroadcastChannel',
        class {
          constructor() {
            if (failure === 'constructor') throw new Error('Unavailable')
          }
          addEventListener() {
            throw new Error('Unavailable')
          }
          close = close
        }
      )
      const coordinator = new AppUpdateCoordinator()
      expect(() => coordinator.start()).not.toThrow()
      expect(coordinator.isLeader()).toBe(true)
      expect(close).toHaveBeenCalledTimes(failure === 'listener' ? 1 : 0)
      coordinator.stop()
      expect(vi.getTimerCount()).toBe(0)
    }
  )

  it('does not claim uncoordinated leadership when both transports are unavailable', () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    const failure = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('Denied', 'SecurityError')
    })
    const coordinator = new AppUpdateCoordinator()
    try {
      coordinator.start()
      vi.advanceTimersByTime(20_000)
      expect(coordinator.isLeader()).toBe(false)
      coordinator.stop()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      failure.mockRestore()
    }
  })

  it.each(['{', 'null', '{"tabId":"","expiresAt":123}', '{"tabId":"peer","expiresAt":"later"}'])(
    'replaces a malformed lease without treating writable storage as unavailable: %s',
    (lease) => {
      localStorage.setItem('__hmrchan_app_update_leader__', lease)
      const coordinator = new AppUpdateCoordinator()
      coordinator.start()
      expect(coordinator.isLeader()).toBe(true)
      expect(JSON.parse(localStorage.getItem('__hmrchan_app_update_leader__')!)).toMatchObject({
        tabId: coordinator.tabId,
      })
      coordinator.stop()
    }
  )

  it('rejects malformed messages without poisoning publication deduplication', () => {
    const channel = mockBroadcastChannel()
    const onMessage = vi.fn()
    const coordinator = new AppUpdateCoordinator({ onMessage })
    coordinator.start()
    const valid = {
      type: 'update-available',
      senderTabId: 'peer',
      timestamp: Date.now(),
      scriptUrl: '/sw.js',
      messageId: 'one',
    }
    for (const invalid of [
      null,
      {},
      { ...valid, timestamp: Infinity },
      { ...valid, senderTabId: '' },
      { ...valid, scriptUrl: '' },
      { ...valid, type: 'unknown' },
      { ...valid, type: 'activation-start', mode: 'unknown' },
    ])
      channel.deliver(invalid)
    expect(onMessage).not.toHaveBeenCalled()
    channel.deliver(valid)
    expect(onMessage).toHaveBeenCalledOnce()
    channel.deliver({ ...valid, senderTabId: 'another-peer' })
    expect(onMessage).toHaveBeenCalledTimes(2)
    coordinator.stop()
  })

  it('elects one fallback leader across asynchronous tabs and transfers a released lease', async () => {
    const channels = new Set<EventTarget>()
    vi.stubGlobal(
      'BroadcastChannel',
      class extends EventTarget {
        constructor() {
          super()
          channels.add(this)
        }
        postMessage(data: unknown) {
          for (const channel of channels)
            if (channel !== this)
              queueMicrotask(() => {
                if (channels.has(channel))
                  channel.dispatchEvent(new MessageEvent('message', { data }))
              })
        }
        close() {
          channels.delete(this)
        }
      }
    )
    const failure = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError')
    })
    let firstVisible = true
    let secondVisible = true
    const first = new AppUpdateCoordinator({ isDocumentVisible: () => firstVisible })
    const second = new AppUpdateCoordinator({ isDocumentVisible: () => secondVisible })
    try {
      first.start()
      second.start()
      expect(first.isLeader()).toBe(false)
      expect(second.isLeader()).toBe(false)
      await vi.advanceTimersByTimeAsync(250)
      expect([first, second].filter((tab) => tab.isLeader())).toHaveLength(1)
      const leader = first.isLeader() ? first : second
      const follower = leader === first ? second : first
      if (leader === first) firstVisible = false
      else secondVisible = false
      leader.releaseLeadership('hidden')
      await vi.advanceTimersByTimeAsync(250)
      expect(follower.isLeader()).toBe(true)
      expect(leader.isLeader()).toBe(false)
    } finally {
      first.stop()
      second.stop()
      failure.mockRestore()
    }
    expect(vi.getTimerCount()).toBe(0)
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
      expect(coordinator.isLeader()).toBe(false)
      vi.advanceTimersByTime(250)
      expect(coordinator.isLeader()).toBe(true)
      expect(leadershipChanges).toHaveBeenLastCalledWith(true)
      expect(channel.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'leader-heartbeat',
          senderTabId: coordinator.tabId,
          messageId: expect.any(String),
        })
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
    expect(channel.postMessage).toHaveBeenLastCalledWith({
      ...message,
      messageId: expect.any(String),
    })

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

  it('accepts legacy broadcast messages without publication IDs', () => {
    const channel = mockBroadcastChannel()
    const onMessage = vi.fn()
    const coordinator = new AppUpdateCoordinator({ onMessage })
    coordinator.start()
    const message = {
      type: 'update-available',
      senderTabId: 'legacy-peer',
      timestamp: Date.now(),
      scriptUrl: 'https://momichan.com/sw-v2.js',
    } as const

    channel.deliver(message)

    expect(onMessage).toHaveBeenCalledExactlyOnceWith(message)
    coordinator.stop()
  })

  it.each(['broadcast-first', 'storage-first'] as const)(
    'delivers each publication once when both transports arrive %s',
    (delivery) => {
      const channel = mockBroadcastChannel()
      const onMessage = vi.fn()
      const publisher = new AppUpdateCoordinator()
      const receiver = new AppUpdateCoordinator({ onMessage })
      publisher.start()
      receiver.start()
      const message = {
        type: 'update-available',
        senderTabId: publisher.tabId,
        timestamp: Date.now(),
        scriptUrl: 'https://momichan.com/sw-v2.js',
      } as const

      try {
        for (let publication = 1; publication <= 2; publication++) {
          publisher.publish(message)
          const broadcastPayload: unknown = channel.postMessage.mock.lastCall?.[0]
          const storagePayload = localStorage.getItem('__hmrchan_app_update_message__')
          const deliverStorage = () =>
            window.dispatchEvent(
              new StorageEvent('storage', {
                key: '__hmrchan_app_update_message__',
                newValue: storagePayload,
              })
            )
          const deliverBroadcast = () => channel.deliver(broadcastPayload)
          const deliveries =
            delivery === 'broadcast-first'
              ? [deliverBroadcast, deliverStorage]
              : [deliverStorage, deliverBroadcast]

          for (const deliver of deliveries) {
            deliver()
            expect(onMessage).toHaveBeenCalledTimes(publication)
          }
          expect(onMessage).toHaveBeenLastCalledWith(message)
        }
      } finally {
        receiver.stop()
        publisher.stop()
      }
    }
  )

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
