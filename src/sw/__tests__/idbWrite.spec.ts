// @vitest-environment node

import { setImmediate } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MediaMetaRecord } from '../idb'
import type { FetchEventLike } from '../types'

const connectionMocks = vi.hoisted(() => ({ openCacheDatabase: vi.fn() }))
vi.mock('../../utils/cache/idbConnection', () => connectionMocks)

type Handler = ((event: Event) => unknown) | null
type WriteOperation = 'put' | 'delete'
type Observation<T> = {
  status: 'pending' | 'fulfilled' | 'rejected'
  value?: T
  reason?: unknown
}

function observe<T>(promise: PromiseLike<T>): Observation<T> {
  const state: Observation<T> = { status: 'pending' }
  void Promise.resolve(promise).then(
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

// Flush promise work and observe the next turn without a wall-clock race.
async function nextTurn(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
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
  readyState: IDBRequestReadyState = 'pending'
  onsuccess: Handler = null
  onerror: Handler = null

  succeed(result?: unknown): void {
    this.result = result
    this.readyState = 'done'
    this.emit('success', this.onsuccess)
  }

  fail(error: DOMException): Event {
    this.error = error
    this.readyState = 'done'
    return this.emit('error', this.onerror)
  }
}

class ControlledTransaction extends ControlledEvents {
  error: DOMException | null = null
  oncomplete: Handler = null
  onabort: Handler = null
  onerror: Handler = null
  terminal = false
  readonly requests: ControlledRequest[] = []
  readonly store = {
    get: vi.fn<(key: IDBValidKey) => ControlledRequest>(() => this.enqueue()),
    put: vi.fn<(value: unknown) => ControlledRequest>(() => this.enqueue()),
    delete: vi.fn<(key: IDBValidKey) => ControlledRequest>(() => this.enqueue()),
  }
  readonly objectStore = vi.fn<(name: string) => ControlledTransaction['store']>(() => this.store)
  // Calling abort requests termination; only finishAbort emits the terminal event.
  readonly abort = vi.fn()

  private enqueue(): ControlledRequest {
    const request = new ControlledRequest()
    this.requests.push(request)
    return request
  }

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

function createConnection() {
  const transactions: ControlledTransaction[] = []
  let prepare: ((tx: ControlledTransaction) => void) | undefined
  return {
    transactions,
    close: vi.fn(),
    onversionchange: null,
    onclose: null,
    prepareNext(callback: (tx: ControlledTransaction) => void) {
      prepare = callback
    },
    transaction: vi.fn<(store: string, mode: IDBTransactionMode) => ControlledTransaction>(() => {
      const tx = new ControlledTransaction()
      transactions.push(tx)
      const setup = prepare
      prepare = undefined
      setup?.(tx)
      return tx
    }),
  }
}

const origin = 'https://momichan.com/'
const storeName = 'media-meta'
const key = `${origin}media/write.webp`
const value: MediaMetaRecord = { url: key, size: 12, cachedAt: 1, lastAccess: 2 }
const cache = { match: vi.fn(), put: vi.fn(), delete: vi.fn(), keys: vi.fn() }
const openCache = vi.fn()
const fetchMock = vi.fn()
const unhandled: unknown[] = []
const onUnhandled = (reason: unknown) => unhandled.push(reason)
let connection: ReturnType<typeof createConnection>

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  connection = createConnection()
  connectionMocks.openCacheDatabase.mockResolvedValue(connection)
  cache.match.mockResolvedValue(undefined)
  cache.put.mockResolvedValue(undefined)
  cache.delete.mockResolvedValue(true)
  cache.keys.mockResolvedValue([])
  openCache.mockResolvedValue(cache)
  fetchMock.mockRejectedValue(new Error('unexpected network request'))
  vi.stubGlobal('self', { location: new URL(origin) })
  vi.stubGlobal('__SW_CACHE_VERSION__', 'idb-write-test')
  vi.stubGlobal('__SW_STARTUP_ASSETS__', [])
  vi.stubGlobal('caches', { open: openCache })
  vi.stubGlobal('fetch', fetchMock)
  unhandled.length = 0
  process.on('unhandledRejection', onUnhandled)
})

afterEach(async () => {
  // Also release gates after a failed assertion; a read can enqueue a later write.
  for (let pass = 0; pass < 2; pass += 1) {
    for (const tx of connection.transactions) {
      if (tx.terminal) continue
      for (const request of tx.requests) {
        if (request.readyState === 'pending') request.succeed()
      }
      tx.complete()
    }
    await nextTurn()
  }
  process.off('unhandledRejection', onUnhandled)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function observeWrite(operation: WriteOperation): Promise<Observation<void>> {
  const { idbPut, idbDelete } = await import('../idb')
  return observe(operation === 'put' ? idbPut(storeName, value) : idbDelete(storeName, key))
}

async function startWrite(operation: WriteOperation) {
  const state = await observeWrite(operation)
  await nextTurn()
  expect(connection.transaction).toHaveBeenCalledWith(storeName, 'readwrite')
  const tx = connection.transactions[0]!
  expect(tx.objectStore).toHaveBeenCalledWith(storeName)
  expect(tx.store[operation]).toHaveBeenCalledWith(operation === 'put' ? value : key)
  return { state, tx, request: tx.requests[0]! }
}

describe.each(['put', 'delete'] as const)('idb%s transaction settlement', (operation) => {
  it('keeps request success pending until complete', async () => {
    const { state, tx, request } = await startWrite(operation)
    request.succeed()
    await nextTurn()
    expect(state.status).toBe('pending')
    tx.complete()
    await nextTurn()
    expect(state).toEqual({ status: 'fulfilled', value: undefined })
  })

  it('rejects an abort after request success with the transaction failure', async () => {
    const { state, tx, request } = await startWrite(operation)
    const failure = new DOMException('commit failed', 'QuotaExceededError')
    request.succeed()
    tx.finishAbort(failure)
    await nextTurn()
    expect(state).toEqual({ status: 'rejected', reason: failure })
  })

  it('provides a real error when a manual abort has no transaction error', async () => {
    const { state, tx, request } = await startWrite(operation)
    request.succeed()
    tx.finishAbort(null)
    await nextTurn()
    expect(state.status).toBe('rejected')
    expect(state.reason).toBeInstanceOf(Error)
    expect(state.reason).toHaveProperty('name', 'AbortError')
  })

  it('records request and bubbled errors without settling before abort', async () => {
    const { state, tx, request } = await startWrite(operation)
    const failure = new DOMException('request failed', 'ConstraintError')
    const requestEvent = request.fail(failure)
    const transactionEvent = tx.signalError(null, request)
    await nextTurn()
    expect(state.status).toBe('pending')
    expect(requestEvent.defaultPrevented).toBe(false)
    expect(transactionEvent.defaultPrevented).toBe(false)
    tx.finishAbort(new DOMException('rolled back', 'AbortError'))
    await nextTurn()
    expect(state).toEqual({ status: 'rejected', reason: failure })
  })

  it('rejects a remembered request failure even if the transaction completes', async () => {
    const { state, tx, request } = await startWrite(operation)
    const failure = new DOMException('request failed', 'ConstraintError')
    request.fail(failure)
    await nextTurn()
    expect(state.status).toBe('pending')
    tx.complete()
    await nextTurn()
    expect(state).toEqual({ status: 'rejected', reason: failure })
  })

  it('records a transaction error and waits for its terminal event', async () => {
    const { state, tx } = await startWrite(operation)
    const failure = new DOMException('transaction failed', 'UnknownError')
    tx.signalError(failure)
    await nextTurn()
    expect(state.status).toBe('pending')
    tx.finishAbort(failure)
    await nextTurn()
    expect(state).toEqual({ status: 'rejected', reason: failure })
  })

  it('rejects a connection failure without creating a transaction', async () => {
    const failure = new Error('database unavailable')
    connectionMocks.openCacheDatabase.mockRejectedValue(failure)
    const state = await observeWrite(operation)
    await nextTurn()
    expect(state).toEqual({ status: 'rejected', reason: failure })
    expect(connection.transaction).not.toHaveBeenCalled()
  })

  it('rejects immediately when transaction creation itself throws', async () => {
    const failure = new DOMException('connection closed', 'InvalidStateError')
    connection.transaction.mockImplementationOnce(() => {
      throw failure
    })
    const state = await observeWrite(operation)
    await nextTurn()
    expect(state).toEqual({ status: 'rejected', reason: failure })
    expect(connection.transactions).toHaveLength(0)
  })

  it.each(['objectStore', 'enqueue'] as const)(
    'aborts after a synchronous %s failure and waits for abort',
    async (stage) => {
      const failure = new DOMException('cannot enqueue write', 'DataError')
      connection.prepareNext((tx) => {
        const fail = () => {
          throw failure
        }
        if (stage === 'objectStore') tx.objectStore.mockImplementationOnce(fail)
        else tx.store[operation].mockImplementationOnce(fail)
      })
      const state = await observeWrite(operation)
      await nextTurn()
      const tx = connection.transactions[0]!
      expect(tx.abort).toHaveBeenCalledTimes(1)
      expect(state.status).toBe('pending')
      tx.finishAbort(new DOMException('setup rollback', 'AbortError'))
      await nextTurn()
      expect(state).toEqual({ status: 'rejected', reason: failure })
    }
  )

  it.each(['complete', 'abort'] as const)(
    'retains the setup error if abort throws and still waits for %s',
    async (terminal) => {
      const failure = new DOMException('cannot enqueue write', 'DataError')
      connection.prepareNext((tx) => {
        tx.store[operation].mockImplementationOnce(() => {
          throw failure
        })
        tx.abort.mockImplementationOnce(() => {
          throw new DOMException('already committing', 'InvalidStateError')
        })
      })
      const state = await observeWrite(operation)
      await nextTurn()
      const tx = connection.transactions[0]!
      expect(tx.abort).toHaveBeenCalledTimes(1)
      expect(state.status).toBe('pending')
      if (terminal === 'complete') tx.complete()
      else tx.finishAbort(new DOMException('rolled back', 'AbortError'))
      await nextTurn()
      expect(state).toEqual({ status: 'rejected', reason: failure })
    }
  )

  it('remembers a thrown undefined setup failure until the transaction completes', async () => {
    connection.prepareNext((tx) => {
      tx.store[operation].mockImplementationOnce(() => {
        throw undefined
      })
    })
    const state = await observeWrite(operation)
    await nextTurn()
    const tx = connection.transactions[0]!
    expect(tx.abort).toHaveBeenCalledTimes(1)
    expect(state.status).toBe('pending')
    tx.complete()
    await nextTurn()
    expect(state).toEqual({ status: 'rejected', reason: undefined })
  })
})

function createFetchEvent(request: Request) {
  const result = Promise.withResolvers<Response>()
  const lifetimes: Observation<unknown>[] = []
  const waitUntil = vi.fn(function (this: FetchEventLike, promise: Promise<unknown>) {
    if (this !== event) throw new TypeError('waitUntil lost its event receiver')
    lifetimes.push(observe(promise))
  })
  const event = {
    request,
    preloadResponse: Promise.resolve(undefined),
    waitUntil,
    respondWith: vi.fn((response: Response | Promise<Response>) => result.resolve(response)),
  } as unknown as FetchEventLike
  return { event, waitUntil, lifetimes, response: observe(result.promise) }
}

describe('cached media lifetime with the real IndexedDB write helper', () => {
  it.each(['complete', 'abort', 'request-error'] as const)(
    'holds the touch slot until %s and retries a URL skipped while busy',
    async (outcome) => {
      vi.spyOn(Date, 'now').mockReturnValue(10000)
      const { handleFetch } = await import('../fetch')
      const first = new Request(`${origin}media/${outcome}-first.webp`)
      const busy = new Request(`${origin}media/${outcome}-busy.webp`)
      const cached = new Response('cached-media', {
        headers: {
          'Content-Type': 'image/webp',
          'X-Cached-At': new Date(Date.now()).toISOString(),
        },
      })
      cache.match.mockResolvedValue(cached)
      const firstEvent = createFetchEvent(first)
      handleFetch(firstEvent.event)
      expect(firstEvent.waitUntil).toHaveBeenCalledTimes(1)
      await nextTurn()
      expect(firstEvent.response).toEqual({ status: 'fulfilled', value: cached })
      expect(firstEvent.lifetimes[0]?.status).toBe('pending')
      const read = connection.transactions[0]!
      expect(read.store.get).toHaveBeenCalledWith(first.url)
      read.requests[0]!.succeed({ ...value, url: first.url })
      read.complete()
      await nextTurn()
      const write = connection.transactions[1]!
      expect(connection.transaction).toHaveBeenNthCalledWith(2, storeName, 'readwrite')
      expect(write.store.put).toHaveBeenCalledWith(
        expect.objectContaining({ url: first.url, lastAccess: expect.any(Number) })
      )
      if (outcome === 'request-error') {
        write.requests[0]!.fail(new DOMException('write failed', 'QuotaExceededError'))
        write.signalError(null, write.requests[0]!)
      } else {
        write.requests[0]!.succeed()
      }
      await nextTurn()
      expect(firstEvent.lifetimes[0]?.status).toBe('pending')

      const busyEvent = createFetchEvent(busy)
      handleFetch(busyEvent.event)
      await nextTurn()
      expect(busyEvent.response.value).toBe(cached)
      expect(busyEvent.lifetimes[0]?.status).toBe('fulfilled')
      expect(connection.transaction).toHaveBeenCalledTimes(2)
      if (outcome === 'complete') write.complete()
      else write.finishAbort(new DOMException('write rolled back', 'AbortError'))
      await nextTurn()
      expect(firstEvent.lifetimes[0]?.status).toBe('fulfilled')

      // A skipped touch must not advance this URL's five-second throttle.
      const retry = createFetchEvent(busy)
      handleFetch(retry.event)
      await nextTurn()
      expect(retry.response.value).toBe(cached)
      expect(connection.transaction).toHaveBeenCalledTimes(3)
      expect(connection.transaction).toHaveBeenNthCalledWith(3, storeName, 'readonly')
      const retryRead = connection.transactions[2]!
      expect(retryRead.store.get).toHaveBeenCalledWith(busy.url)
      retryRead.requests[0]!.succeed({ ...value, url: busy.url })
      retryRead.complete()
      await nextTurn()
      const retryWrite = connection.transactions[3]!
      retryWrite.requests[0]!.succeed()
      await nextTurn()
      expect(retry.lifetimes[0]?.status).toBe('pending')
      retryWrite.complete()
      await nextTurn()
      expect(retry.lifetimes[0]?.status).toBe('fulfilled')
      expect(connection.transaction).toHaveBeenCalledTimes(4)
      expect(fetchMock).not.toHaveBeenCalled()
      expect(cache.put).not.toHaveBeenCalled()
      expect(unhandled).toEqual([])
    }
  )
})
