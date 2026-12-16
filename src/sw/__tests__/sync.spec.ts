import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { matchAll } = vi.hoisted(() => ({ matchAll: vi.fn() }))

vi.mock('../types', () => ({
  sw: {
    clients: { matchAll },
  },
}))

import { triggerClientSync } from '../sync'

function respondingClient(reply: unknown) {
  return {
    postMessage: (_message: unknown, ports: Array<MockMessageChannel['port2']>) => {
      ports[0]?.reply(reply)
    },
  }
}

const closePort = vi.fn()

class MockMessageChannel {
  port1 = { onmessage: null as ((event: MessageEvent) => void) | null, close: closePort }
  port2 = {
    reply: (data: unknown) => {
      this.port1.onmessage?.({ data } as MessageEvent)
    },
  }
}

describe('triggerClientSync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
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
    matchAll.mockResolvedValue([respondingClient({ ok: false, error: 'queue failed' })])

    await expect(triggerClientSync()).rejects.toThrow('queue failed')
  })

  it('resolves only after at least one client acknowledges successful synchronization', async () => {
    vi.useFakeTimers()
    matchAll.mockResolvedValue([respondingClient({ ok: true })])

    await expect(triggerClientSync()).resolves.toBeUndefined()
    expect(closePort).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('closes the port after timeout without overriding another successful window', async () => {
    vi.useFakeTimers()
    matchAll.mockResolvedValue([{ postMessage: vi.fn() }, respondingClient({ ok: true })])

    const sync = triggerClientSync()
    await vi.advanceTimersByTimeAsync(15000)
    await expect(sync).resolves.toBeUndefined()
    expect(closePort).toHaveBeenCalledTimes(2)
  })

  it('clears the timeout and closes the port if sending throws', async () => {
    vi.useFakeTimers()
    matchAll.mockResolvedValue([
      {
        postMessage: () => {
          throw new Error('window closed')
        },
      },
    ])

    await expect(triggerClientSync()).rejects.toThrow('window closed')
    expect(vi.getTimerCount()).toBe(0)
    expect(closePort).toHaveBeenCalledTimes(1)
  })

  it.each([
    [
      {
        ok: false,
        result: { success: 0, failed: 1, errors: [{ id: 'action-1', error: 'offline' }] },
      },
      'not acknowledged',
    ],
    [{ ok: false, error: 'queue failed' }, 'queue failed'],
    [{ ok: false, error: '' }, 'client sync failed'],
  ] as const)(
    'rejects a client failure despite another empty queue: %j',
    async (reply, message) => {
      matchAll.mockResolvedValue([
        respondingClient({ ok: true, result: { success: 0, failed: 0, errors: [] } }),
        respondingClient(null),
        respondingClient(reply),
      ])

      await expect(triggerClientSync()).rejects.toThrow(message)
    }
  )

  it('accepts successful sync alongside a signed-out window and an invalid reply', async () => {
    matchAll.mockResolvedValue([
      respondingClient({ ok: false, result: { success: 0, failed: 0, errors: [] } }),
      respondingClient({ error: 'incomplete' }),
      respondingClient({ ok: true }),
    ])

    await expect(triggerClientSync()).resolves.toBeUndefined()
  })

  it.each([undefined, null, {}, { ok: 'true' }, { error: 'incomplete' }])(
    'rejects a malformed synchronization acknowledgement: %j',
    async (reply) => {
      matchAll.mockResolvedValue([respondingClient(reply)])

      await expect(triggerClientSync()).rejects.toThrow('not acknowledged')
    }
  )
})
