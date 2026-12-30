// @vitest-environment node

import { setImmediate } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const idbMocks = vi.hoisted(() => ({ getMediaMetaStats: vi.fn(), openDatabase: vi.fn() }))
vi.mock('../idb', () => ({ MEDIA_META_STORE: 'media-meta', ...idbMocks }))
vi.mock('../runtime', () => ({ MEDIA_CACHE_CONFIG: { maxItems: 2, maxSize: 20 } }))

type Handler = ((event: Event) => unknown) | null
type Observation = { status: 'pending' | 'fulfilled' | 'rejected'; reason?: unknown }

function observe(promise: Promise<void>): Observation {
  const state: Observation = { status: 'pending' }
  void promise.then(
    () => {
      state.status = 'fulfilled'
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
  readonly deletionRequests: ControlledRequest[] = []
  readonly index = { openCursor: vi.fn(() => this.cursor) }
  readonly store = {
    indexNames: { contains: vi.fn(() => true) },
    index: vi.fn(() => this.index),
    openCursor: vi.fn(() => this.cursor),
    delete: vi.fn<(key: IDBValidKey) => ControlledRequest>(() => {
      const request = new ControlledRequest()
      this.deletionRequests.push(request)
      return request
    }),
  }
  readonly objectStore = vi.fn<(name: string) => ControlledTransaction['store']>(() => this.store)
  // Requesting abort is separate from receiving its terminal event.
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

function cursor(id: number, size = 4) {
  const url = `https://momichan.com/media/${id}.webp`
  return { value: { url, size }, primaryKey: url, continue: vi.fn() }
}

const cache = { delete: vi.fn<Cache['delete']>() }
const db = {
  transaction: vi.fn<(store: string, mode: IDBTransactionMode) => ControlledTransaction>(() => tx),
}
const gates: PromiseWithResolvers<boolean>[] = []
const unhandled: unknown[] = []
const onUnhandled = (reason: unknown) => unhandled.push(reason)
let tx: ControlledTransaction

function deletionGate() {
  const gate = Promise.withResolvers<boolean>()
  gates.push(gate)
  return gate
}

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  tx = new ControlledTransaction()
  db.transaction.mockImplementation(() => tx)
  idbMocks.getMediaMetaStats.mockResolvedValue({ count: 4, totalSize: 16 })
  idbMocks.openDatabase.mockResolvedValue(db)
  cache.delete.mockResolvedValue(true)
  gates.length = 0
  unhandled.length = 0
  process.on('unhandledRejection', onUnhandled)
})

async function start() {
  const { enforceMediaLimits } = await import('../mediaCacheLimits')
  const state = observe(enforceMediaLimits(cache as unknown as Cache))
  await nextTurn()
  return state
}

async function settlePending(): Promise<void> {
  for (const gate of gates) gate.resolve(false)
  if (!tx.terminal) tx.complete()
  await nextTurn()
}

describe('media eviction settlement', () => {
  afterEach(async () => {
    try {
      await settlePending()
    } finally {
      process.off('unhandledRejection', onUnhandled)
      vi.restoreAllMocks()
    }
  })

  it.each([null, { count: 2, totalSize: 20 }])('skips eviction for stats %j', async (stats) => {
    idbMocks.getMediaMetaStats.mockResolvedValue(stats)
    const state = await start()
    expect(state.status).toBe('fulfilled')
    expect(idbMocks.openDatabase).not.toHaveBeenCalled()
    expect(cache.delete).not.toHaveBeenCalled()
    await settlePending()
    expect(unhandled).toEqual([])
  })

  it('waits for stats before opening an eviction transaction', async () => {
    const stats = Promise.withResolvers<{ count: number; totalSize: number }>()
    idbMocks.getMediaMetaStats.mockReturnValue(stats.promise)
    const state = await start()
    expect(state.status).toBe('pending')
    expect(db.transaction).not.toHaveBeenCalled()
    stats.resolve({ count: 2, totalSize: 20 })
    await nextTurn()
    expect(state.status).toBe('fulfilled')
    expect(db.transaction).not.toHaveBeenCalled()
    await settlePending()
    expect(unhandled).toEqual([])
  })

  it.each(['complete', 'abort'] as const)(
    'observes early delete rejection and waits for every delete after %s',
    async (terminal) => {
      const first = deletionGate()
      const second = deletionGate()
      cache.delete.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      const state = await start()
      expect(db.transaction).toHaveBeenCalledWith('media-meta', 'readwrite')
      expect(tx.store.index).toHaveBeenCalledWith('lastAccess')
      tx.cursor.succeed(cursor(1))
      tx.cursor.succeed(cursor(2))
      tx.cursor.succeed(null)
      first.reject(new Error('cache delete failed'))
      await nextTurn()
      expect(unhandled).toEqual([])
      expect(state.status).toBe('pending')
      if (terminal === 'complete') tx.complete()
      else tx.finishAbort(null)
      await nextTurn()
      expect(state.status).toBe('pending')
      second.resolve(false)
      await nextTurn()
      const expected = {
        complete: { status: 'fulfilled' },
        abort: { status: 'rejected', reason: expect.objectContaining({ name: 'AbortError' }) },
      }
      expect(state).toEqual(expected[terminal])
      await settlePending()
      expect(unhandled).toEqual([])
    }
  )

  it('keeps settled deletes pending until the transaction completes', async () => {
    const state = await start()
    tx.cursor.succeed(cursor(1))
    tx.cursor.succeed(null)
    await nextTurn()
    expect(state.status).toBe('pending')
    tx.complete()
    await nextTurn()
    expect(state.status).toBe('fulfilled')
    await settlePending()
    expect(unhandled).toEqual([])
  })

  it.each([
    ['cursor', 'complete'],
    ['cursor', 'abort'],
    ['metadata', 'abort'],
    ['transaction', 'complete'],
  ] as const)(
    'remembers %s error until %s without preventing rollback',
    async (source, terminal) => {
      const state = await start()
      const failure = new DOMException('eviction failed', 'ConstraintError')
      const events: Event[] = []
      if (source === 'transaction') events.push(tx.signalError(failure))
      else {
        if (source === 'metadata') tx.cursor.succeed(cursor(1))
        const request = source === 'cursor' ? tx.cursor : tx.deletionRequests[0]!
        events.push(request.fail(failure), tx.signalError(null, request))
      }
      await nextTurn()
      expect(state.status).toBe('pending')
      expect(events.map((event) => event.defaultPrevented)).toEqual(events.map(() => false))
      if (terminal === 'complete') tx.complete()
      else tx.finishAbort(new DOMException('rolled back', 'AbortError'))
      await nextTurn()
      expect(state).toEqual({ status: 'rejected', reason: failure })
      await settlePending()
      expect(unhandled).toEqual([])
    }
  )

  it.each(['objectStore', 'index', 'openCursor'] as const)(
    'waits for abort after synchronous %s setup failure',
    async (stage) => {
      const failure = new DOMException('setup failed', 'InvalidStateError')
      const fail = () => {
        throw failure
      }
      if (stage === 'objectStore') tx.objectStore.mockImplementationOnce(fail)
      else if (stage === 'index') tx.store.index.mockImplementationOnce(fail)
      else tx.index.openCursor.mockImplementationOnce(fail)
      const state = await start()
      expect(tx.abort).toHaveBeenCalledOnce()
      expect(state.status).toBe('pending')
      tx.finishAbort(null)
      await nextTurn()
      expect(state).toEqual({ status: 'rejected', reason: failure })
      await settlePending()
      expect(unhandled).toEqual([])
    }
  )

  it.each(['store.delete', 'cache.delete', 'cursor.continue'] as const)(
    'drains earlier deletes after synchronous %s handler failure',
    async (stage) => {
      const pending = deletionGate()
      cache.delete.mockReturnValueOnce(pending.promise)
      const state = await start()
      tx.cursor.succeed(cursor(1))
      const failure = new DOMException('handler failed', 'DataError')
      const fail = () => {
        throw failure
      }
      const next = cursor(2)
      if (stage === 'store.delete') tx.store.delete.mockImplementationOnce(fail)
      else if (stage === 'cache.delete') cache.delete.mockImplementationOnce(fail)
      else next.continue.mockImplementationOnce(fail)
      tx.cursor.succeed(next)
      await nextTurn()
      expect(tx.abort).toHaveBeenCalledOnce()
      expect(state.status).toBe('pending')
      tx.finishAbort(null)
      await nextTurn()
      expect(state.status).toBe('pending')
      pending.resolve(true)
      await nextTurn()
      expect(state).toEqual({ status: 'rejected', reason: failure })
      await settlePending()
      expect(unhandled).toEqual([])
    }
  )

  it('retains thrown undefined when abort also throws and complete follows', async () => {
    tx.index.openCursor.mockImplementationOnce(() => {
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
    expect(state).toEqual({ status: 'rejected', reason: undefined })
    await settlePending()
    expect(unhandled).toEqual([])
  })

  it.each(['connection', 'transaction'] as const)(
    'rejects %s failure without a live transaction',
    async (stage) => {
      const failure = new Error('database unavailable')
      if (stage === 'connection') idbMocks.openDatabase.mockRejectedValue(failure)
      else {
        db.transaction.mockImplementationOnce(() => {
          throw failure
        })
      }
      const state = await start()
      expect(state).toEqual({ status: 'rejected', reason: failure })
      expect(tx.abort).not.toHaveBeenCalled()
      await settlePending()
      expect(unhandled).toEqual([])
    }
  )

  it('uses the fallback cursor and stops once both configured limits are satisfied', async () => {
    idbMocks.getMediaMetaStats.mockResolvedValue({ count: 3, totalSize: 24 })
    tx.store.indexNames.contains.mockReturnValue(false)
    cache.delete.mockResolvedValue(false)
    const state = await start()
    const first = cursor(1, 8)
    const next = cursor(2, 8)
    tx.cursor.succeed(first)
    tx.cursor.succeed(next)
    expect(tx.store.openCursor).toHaveBeenCalledOnce()
    expect(tx.store.index).not.toHaveBeenCalled()
    expect(first.continue).toHaveBeenCalledOnce()
    expect(next.continue).not.toHaveBeenCalled()
    expect(tx.store.delete).toHaveBeenCalledWith(first.primaryKey)
    expect(cache.delete).toHaveBeenCalledExactlyOnceWith(first.value.url)
    tx.complete()
    await nextTurn()
    expect(state.status).toBe('fulfilled')
    await settlePending()
    expect(unhandled).toEqual([])
  })

  it('attempts at most 50 evictions without requiring a successful cache deletion', async () => {
    idbMocks.getMediaMetaStats.mockResolvedValue({ count: 100, totalSize: 400 })
    cache.delete.mockResolvedValue(false)
    const state = await start()
    for (let index = 0; index <= 50; index += 1) {
      const entry = cursor(index)
      tx.cursor.succeed(entry)
      expect(entry.continue).toHaveBeenCalledTimes(index < 50 ? 1 : 0)
    }
    expect(tx.store.delete).toHaveBeenCalledTimes(50)
    expect(cache.delete).toHaveBeenCalledTimes(50)
    tx.complete()
    await nextTurn()
    expect(state.status).toBe('fulfilled')
    await settlePending()
    expect(unhandled).toEqual([])
  })
})
