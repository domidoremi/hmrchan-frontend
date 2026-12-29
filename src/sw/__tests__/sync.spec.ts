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
    vi.stubGlobal('MessageChannel', MockMessageChannel)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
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
