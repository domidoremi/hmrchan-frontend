// @vitest-environment node

import { setImmediate } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const connectionMocks = vi.hoisted(() => ({ openCacheDatabase: vi.fn() }))
vi.mock('../../utils/cache/idbConnection', () => connectionMocks)

type Handler = ((event: Event) => unknown) | null
type Stats = { count: number; totalSize: number } | null
type Observation = { status: 'pending' | 'fulfilled' | 'rejected'; value?: Stats; reason?: unknown }

function observe(promise: Promise<Stats>): Observation {
  const state: Observation = { status: 'pending' }
  void promise.then(
    (value) => {
      state.status = 'fulfilled'
      state.value = value
    },
    (reason: unknown) => {
      state.status = 'rejected'
      state.reason = reason
    }
  )
  return state
}

async function nextTurn(): Promise<void> {
  await Promise.resolve()
  await setImmediate()
}

class ControlledEvents extends EventTarget {
  emit(type: string, handler: Handler, source: EventTarget = this): Event {
    const event = new Event(type, { bubbles: type === 'error', cancelable: type === 'error' })
    Object.defineProperty(event, 'target', { value: source })
    this.dispatchEvent(event)
    handler?.call(this, event)
    return event
  }
}

class ControlledRequest extends ControlledEvents {
  result: unknown
  error: DOMException | null = null
  onsuccess: Handler = null
  onerror: Handler = null

  succeed(result: unknown): void {
    this.result = result
    this.emit('success', this.onsuccess)
  }

  fail(error: DOMException | null): Event {
    this.error = error
    return this.emit('error', this.onerror)
  }
}

class ControlledTransaction extends ControlledEvents {
  error: DOMException | null = null
  oncomplete: Handler = null
  onabort: Handler = null
  onerror: Handler = null
  terminal = false
  readonly cursor = new ControlledRequest()
  readonly store = { openCursor: vi.fn(() => this.cursor) }
  readonly objectStore = vi.fn<(name: string) => ControlledTransaction['store']>(() => this.store)
  readonly abort = vi.fn()

  signalError(error: DOMException | null, source: EventTarget = this): Event {
    this.error = error
    return this.emit('error', this.onerror, source)
  }

  complete(): void {
    this.terminal = true
    this.emit('complete', this.oncomplete)
  }

  finishAbort(error: DOMException | null): void {
    this.error = error
    this.terminal = true
    this.emit('abort', this.onabort)
  }
}

let tx: ControlledTransaction
const db = {
  close: vi.fn(),
  onversionchange: null,
  onclose: null,
  transaction: vi.fn<(store: string, mode: IDBTransactionMode) => ControlledTransaction>(() => tx),
}

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  tx = new ControlledTransaction()
  db.transaction.mockImplementation(() => tx)
  connectionMocks.openCacheDatabase.mockResolvedValue(db)
})

afterEach(async () => {
  if (!tx.terminal) tx.complete()
  await nextTurn()
  vi.restoreAllMocks()
})

async function start() {
  const { getMediaMetaStats } = await import('../idb')
  const state = observe(getMediaMetaStats())
  await nextTurn()
  return state
}

describe('media metadata statistics transaction settlement', () => {
  it('counts cursor records but keeps EOF pending until complete', async () => {
    const state = await start()
    expect(db.transaction).toHaveBeenCalledWith('media-meta', 'readonly')
    expect(tx.objectStore).toHaveBeenCalledWith('media-meta')
    const first = { value: { size: 12 }, continue: vi.fn() }
    const second = { value: undefined, continue: vi.fn() }
    tx.cursor.succeed(first)
    tx.cursor.succeed(second)
    tx.cursor.succeed(null)
    await nextTurn()
    expect(first.continue).toHaveBeenCalledOnce()
    expect(second.continue).toHaveBeenCalledOnce()
    expect(state.status).toBe('pending')
    tx.complete()
    await nextTurn()
    expect(state).toEqual({ status: 'fulfilled', value: { count: 2, totalSize: 12 } })
  })

  it.each([null, new DOMException('scan rolled back', 'AbortError')])(
    'returns null only after an EOF-following abort with error %j',
    async (error) => {
      const state = await start()
      tx.cursor.succeed(null)
      await nextTurn()
      expect(state.status).toBe('pending')
      tx.finishAbort(error)
      await nextTurn()
      expect(state).toEqual({ status: 'fulfilled', value: null })
    }
  )

  it.each([
    ['cursor', 'complete'],
    ['cursor', 'abort'],
    ['transaction', 'complete'],
    ['transaction', 'abort'],
  ] as const)('defers null after %s error until %s', async (source, terminal) => {
    const state = await start()
    const failure = new DOMException('scan failed', 'UnknownError')
    const events: Event[] = []
    if (source === 'cursor') {
      events.push(tx.cursor.fail(failure), tx.signalError(null, tx.cursor))
    } else events.push(tx.signalError(failure))
    expect(events.map((event) => event.defaultPrevented)).toEqual(events.map(() => false))
    await nextTurn()
    expect(state.status).toBe('pending')
    if (terminal === 'complete') tx.complete()
    else tx.finishAbort(null)
    await nextTurn()
    expect(state).toEqual({ status: 'fulfilled', value: null })
  })

  it('treats an error event without an error object as a failed scan', async () => {
    const state = await start()
    tx.cursor.fail(null)
    await nextTurn()
    expect(state.status).toBe('pending')
    tx.complete()
    await nextTurn()
    expect(state).toEqual({ status: 'fulfilled', value: null })
  })

  it.each(['objectStore', 'openCursor', 'continue'] as const)(
    'requests abort after synchronous %s failure and waits for its terminal event',
    async (stage) => {
      const fail = () => {
        throw new DOMException('scan setup failed', 'DataError')
      }
      if (stage === 'objectStore') tx.objectStore.mockImplementationOnce(fail)
      else if (stage === 'openCursor') tx.store.openCursor.mockImplementationOnce(fail)
      const state = await start()
      if (stage === 'continue') tx.cursor.succeed({ value: { size: 1 }, continue: fail })
      await nextTurn()
      expect(tx.abort).toHaveBeenCalledOnce()
      expect(state.status).toBe('pending')
      tx.finishAbort(null)
      await nextTurn()
      expect(state).toEqual({ status: 'fulfilled', value: null })
    }
  )

  it('remembers thrown undefined if abort throws and complete follows', async () => {
    tx.store.openCursor.mockImplementationOnce(() => {
      throw undefined
    })
    tx.abort.mockImplementationOnce(() => {
      throw new DOMException('committing', 'InvalidStateError')
    })
    const state = await start()
    expect(tx.abort).toHaveBeenCalledOnce()
    expect(state.status).toBe('pending')
    tx.complete()
    await nextTurn()
    expect(state).toEqual({ status: 'fulfilled', value: null })
  })

  it.each(['connection', 'transaction'] as const)(
    'returns null on %s failure without a live transaction',
    async (stage) => {
      const failure = new Error('database unavailable')
      if (stage === 'connection') connectionMocks.openCacheDatabase.mockRejectedValue(failure)
      else {
        db.transaction.mockImplementationOnce(() => {
          throw failure
        })
      }
      const state = await start()
      expect(state).toEqual({ status: 'fulfilled', value: null })
      expect(tx.abort).not.toHaveBeenCalled()
    }
  )
})
