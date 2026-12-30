import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { matchAll } = vi.hoisted(() => ({ matchAll: vi.fn() }))

vi.mock('../types', () => ({
  sw: {
    clients: { matchAll },
  },
}))

import { triggerClientSync } from '../sync'

const channels: MockMessageChannel[] = []

class MockMessageChannel {
  static instances = channels
  constructor() {
    channels.push(this)
  }
  port1 = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    onmessageerror: null as (() => void) | null,
    close: vi.fn(),
  }
  port2 = {
    close: vi.fn(),
    reply: (data: unknown) => {
      this.port1.onmessage?.({ data } as MessageEvent)
    },
  }
}

describe('triggerClientSync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    channels.length = 0
    vi.useFakeTimers()
    vi.stubGlobal('MessageChannel', MockMessageChannel)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps successful acknowledgements when another window rejects message delivery', async () => {
    matchAll.mockResolvedValue([
      {
        postMessage: () => {
          throw new DOMException('Window closed', 'InvalidStateError')
        },
      },
      {
        postMessage: (_message: unknown, ports: Array<MockMessageChannel['port2']>) => {
          ports[0]?.reply({ ok: true })
        },
      },
    ])

    await expect(triggerClientSync()).resolves.toBeUndefined()
    expect(vi.getTimerCount()).toBe(0)
    for (const channel of MockMessageChannel.instances) {
      expect(channel.port1.onmessage).toBeNull()
      expect(channel.port1.close).toHaveBeenCalledOnce()
      expect(channel.port2.close).toHaveBeenCalledOnce()
    }
  })

  it('waits for every contacted window or its deadline before accepting a success', async () => {
    const silent = vi.fn()
    const acknowledged = vi.fn((_message: unknown, ports: Array<MockMessageChannel['port2']>) => {
      ports[0]?.reply({ ok: true })
    })
    matchAll.mockResolvedValue([{ postMessage: acknowledged }, { postMessage: silent }])

    const done = vi.fn()
    const sync = triggerClientSync().then(done)
    await vi.advanceTimersByTimeAsync(0)

    expect(acknowledged).toHaveBeenCalledOnce()
    expect(silent).toHaveBeenCalledOnce()
    expect(done).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(done).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
    for (const channel of MockMessageChannel.instances) {
      expect(channel.port1.onmessage).toBeNull()
      expect(channel.port1.close).toHaveBeenCalledOnce()
      expect(channel.port2.close).toHaveBeenCalledOnce()
    }
    await sync
  })

  it('preserves a real synchronization refusal when another window acknowledges', async () => {
    matchAll.mockResolvedValue([{ postMessage: vi.fn() }, { postMessage: vi.fn() }])
    const sync = triggerClientSync().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(0)
    const [first, second] = MockMessageChannel.instances
    first?.port2.reply({ ok: false, error: 'queue busy' })
    await vi.advanceTimersByTimeAsync(500)
    expect(first?.port1.close).toHaveBeenCalledOnce()
    expect(second?.port1.close).not.toHaveBeenCalled()

    second?.port2.reply({ ok: true })
    expect(await sync).toMatchObject({ message: expect.stringContaining('queue busy') })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('closes timed-out message channels and releases their handlers', async () => {
    matchAll.mockResolvedValue([{ postMessage: vi.fn() }])
    const sync = triggerClientSync().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(15000)
    expect(await sync).toMatchObject({ message: expect.stringContaining('timeout') })

    expect(vi.getTimerCount()).toBe(0)
    const channel = MockMessageChannel.instances[0]!
    expect(channel.port1.onmessage).toBeNull()
    expect(channel.port1.close).toHaveBeenCalledOnce()
    expect(channel.port2.close).toHaveBeenCalledOnce()
  })

  it('rejects when no controlled window can perform authenticated synchronization', async () => {
    matchAll.mockResolvedValue([])

    await expect(triggerClientSync()).rejects.toThrow('No window client')
  })

  it('rejects when every client reports a synchronization failure', async () => {
    matchAll.mockResolvedValue([
      {
        postMessage: (_message: unknown, ports: Array<MockMessageChannel['port2']>) => {
          ports[0]?.reply({ ok: false, error: 'queue failed' })
        },
      },
    ])

    await expect(triggerClientSync()).rejects.toThrow('queue failed')
  })

  it.each([
    { ok: false, error: 'queue failed' },
    { ok: true, result: { failed: 1 } },
  ])(
    'does not let an empty queue acknowledgement hide a later actual failure: %j',
    async (failure) => {
      matchAll.mockResolvedValue([{ postMessage: vi.fn() }, { postMessage: vi.fn() }])
      const result = triggerClientSync().catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(0)
      channels[0]?.port2.reply({ ok: true, result: { failed: 0 } })
      await vi.advanceTimersByTimeAsync(500)
      channels[1]?.port2.reply(failure)
      expect(await result).toMatchObject({ message: expect.stringContaining('failed') })
      expect(vi.getTimerCount()).toBe(0)
      for (const channel of channels) {
        expect(channel.port1.onmessage).toBeNull()
        expect(channel.port1.onmessageerror).toBeNull()
        expect(channel.port1.close).toHaveBeenCalledOnce()
        expect(channel.port2.close).toHaveBeenCalledOnce()
      }
    }
  )

  it('resolves only after at least one client acknowledges successful synchronization', async () => {
    matchAll.mockResolvedValue([
      {
        postMessage: (_message: unknown, ports: Array<MockMessageChannel['port2']>) => {
          ports[0]?.reply({ ok: true })
        },
      },
    ])

    await expect(triggerClientSync()).resolves.toBeUndefined()
  })

  it('accepts a working tab even when a different tab closed before delivery', async () => {
    vi.useFakeTimers()
    matchAll.mockResolvedValue([
      {
        postMessage() {
          throw new DOMException('Window closed', 'InvalidStateError')
        },
      },
      {
        postMessage: (_message: unknown, ports: Array<MockMessageChannel['port2']>) => {
          ports[0]?.reply({ ok: true })
        },
      },
    ])

    await expect(triggerClientSync()).resolves.toBeUndefined()
    expect(channels).toHaveLength(2)
    for (const channel of channels) expect(channel.port1.close).toHaveBeenCalledOnce()
    expect(channels[0]?.port2.close).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('rejects delivery failure without leaving a timeout or an open port', async () => {
    vi.useFakeTimers()
    matchAll.mockResolvedValue([
      {
        postMessage() {
          throw new DOMException('Window closed', 'InvalidStateError')
        },
      },
    ])

    await expect(triggerClientSync()).rejects.toThrow('not acknowledged')
    expect(channels[0]?.port1.close).toHaveBeenCalledOnce()
    expect(channels[0]?.port2.close).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('closes a channel when the worker cannot read the reply', async () => {
    vi.useFakeTimers()
    matchAll.mockResolvedValue([{ postMessage: () => channels[0]?.port1.onmessageerror?.() }])

    const result = triggerClientSync().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.getTimerCount()).toBe(0)
    expect(await result).toEqual(
      new Error(
        'Offline action synchronization was not acknowledged: invalid synchronization acknowledgement'
      )
    )
    expect(channels[0]?.port1.close).toHaveBeenCalledOnce()
  })

  it('stops listening after a timeout and ignores late acknowledgements', async () => {
    vi.useFakeTimers()
    matchAll.mockResolvedValue([{ postMessage: vi.fn() }])

    const result = triggerClientSync().catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(15000)
    expect(await result).toEqual(
      new Error('Offline action synchronization was not acknowledged: timeout')
    )
    expect(vi.getTimerCount()).toBe(0)
    const channel = channels[0]
    if (!channel) throw new Error('Missing synchronization channel')
    expect(channel.port1.onmessage).toBeNull()
    expect(channel.port1.onmessageerror).toBeNull()
    channel.port2.reply({ ok: true })
    expect(channel.port1.close).toHaveBeenCalledOnce()
  })

  it.each([undefined, null, {}, { ok: 'true' }, { error: 'incomplete' }])(
    'rejects a malformed synchronization acknowledgement: %j',
    async (reply) => {
      matchAll.mockResolvedValue([
        {
          postMessage: (_message: unknown, ports: Array<MockMessageChannel['port2']>) => {
            ports[0]?.reply(reply)
          },
        },
      ])

      await expect(triggerClientSync()).rejects.toThrow('not acknowledged')
    }
  )
})
