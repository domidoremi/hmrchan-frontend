import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { matchAll } = vi.hoisted(() => ({ matchAll: vi.fn() }))

vi.mock('../types', () => ({
  sw: {
    clients: { matchAll },
  },
}))

import { triggerClientSync } from '../sync'

class MockMessageChannel {
  static instances: MockMessageChannel[] = []
  constructor() {
    MockMessageChannel.instances.push(this)
  }
  port1: { onmessage: ((event: MessageEvent) => void) | null; close: () => void } = {
    onmessage: null,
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
    MockMessageChannel.instances = []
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

  it('finishes on the first success and closes silent windows without waiting for the timeout', async () => {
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
    expect(done).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
    for (const channel of MockMessageChannel.instances) {
      expect(channel.port1.onmessage).toBeNull()
      expect(channel.port1.close).toHaveBeenCalledOnce()
      expect(channel.port2.close).toHaveBeenCalledOnce()
    }
    await sync
  })

  it('keeps waiting after a refusal until the remaining window acknowledges', async () => {
    matchAll.mockResolvedValue([{ postMessage: vi.fn() }, { postMessage: vi.fn() }])
    const sync = triggerClientSync()
    await vi.advanceTimersByTimeAsync(0)
    const [first, second] = MockMessageChannel.instances
    first?.port2.reply({ ok: false, error: 'queue busy' })
    await vi.advanceTimersByTimeAsync(500)
    expect(first?.port1.close).toHaveBeenCalledOnce()
    expect(second?.port1.close).not.toHaveBeenCalled()

    second?.port2.reply({ ok: true })
    await expect(sync).resolves.toBeUndefined()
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
