// @vitest-environment node

import { setImmediate } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STORES } from '../idbSchema'

const connectionMocks = vi.hoisted(() => ({ openCacheDatabase: vi.fn() }))
vi.mock('../idbConnection', () => connectionMocks)

type Handler = ((event: Event) => unknown) | null
type Operation = 'set' | 'delete' | 'clear'
type Observation = {
  status: 'pending' | 'fulfilled' | 'rejected'
  value?: unknown
  reason?: unknown
}

const warn = vi.fn<(message: unknown, reason?: unknown) => void>()
const databases: Array<ReturnType<typeof makeDatabase>> = []
const methods = { set: 'put', delete: 'delete', clear: 'clear' } as const
const fulfilled = { status: 'fulfilled', value: undefined } as const

function emit(type: string, handler: Handler, target: unknown): Event {
  const event = new Event(type, { cancelable: type === 'error' })
  Object.defineProperty(event, 'target', { value: target })
  handler?.(event)
  return event
}

function makeDatabase() {
  const request = {
    error: null as DOMException | null,
    onsuccess: null as Handler,
    onerror: null as Handler,
    succeed: () => emit('success', request.onsuccess, request),
    fail: (error: DOMException) => {
      request.error = error
      return emit('error', request.onerror, request)
    },
  }
  const store = {
    put: vi.fn(() => request),
    delete: vi.fn(() => request),
    clear: vi.fn(() => request),
  }
  const tx = {
    error: null as DOMException | null,
    oncomplete: null as Handler,
    onabort: null as Handler,
    onerror: null as Handler,
    objectStore: vi.fn(() => store),
    abort: vi.fn(),
    terminal: false,
    complete: (): void => {
      tx.terminal = true
      emit('complete', tx.oncomplete, tx)
    },
    finishAbort: (error: DOMException | null = null): void => {
      tx.error = error
      tx.terminal = true
      emit('abort', tx.onabort, tx)
    },
    signalError: (error: DOMException | null, target?: unknown): Event => {
      tx.error = error
      return emit('error', tx.onerror, target === undefined ? tx : target)
    },
  }
  const db = {
    close: vi.fn(),
    onversionchange: null,
    onclose: null,
    transaction: vi.fn(() => tx),
  }
  return { db, tx, request, store }
}

function createDatabase() {
  const database = makeDatabase()
  databases.push(database)
  return database
}

async function nextTurn() {
  await Promise.resolve()
  await setImmediate()
}

async function startWrite(operation: Operation) {
  const { idbSet, idbDelete, idbClear } = await import('../idb')
  const write =
    operation === 'set'
      ? idbSet(STORES.META, { key: 'cache-key', value: 'cached' })
      : operation === 'delete'
        ? idbDelete(STORES.META, 'cache-key')
        : idbClear(STORES.META)
  const state: Observation = { status: 'pending' }
  void write.then(
    (value) => {
      state.status = 'fulfilled'
      state.value = value
    },
    (reason: unknown) => {
      state.status = 'rejected'
      state.reason = reason
    }
  )
  await nextTurn()
  return state
}

function expectPending(state: Observation) {
  expect(state.status).toBe('pending')
  expect(warn).not.toHaveBeenCalled()
}

function expectFallback(state: Observation, reason: unknown) {
  expect(state).toEqual(fulfilled)
  expect(warn).toHaveBeenCalledOnce()
  expect(warn.mock.calls[0]?.[1]).toBe(reason)
}

beforeEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
  databases.length = 0
  vi.spyOn(console, 'warn').mockImplementation(warn)
})

afterEach(async () => {
  for (const { tx } of databases) {
    if (!tx.terminal) tx.finishAbort()
  }
  await nextTurn()
  vi.restoreAllMocks()
})

describe.each(['set', 'delete', 'clear'] as const)(
  'idb%s best-effort write recovery',
  (operation) => {
    let database: ReturnType<typeof makeDatabase>

    beforeEach(() => {
      database = createDatabase()
      connectionMocks.openCacheDatabase.mockResolvedValue(database.db)
    })

    it('waits for commit after request success', async () => {
      const state = await startWrite(operation)
      expect(database.db.transaction).toHaveBeenCalledWith(STORES.META, 'readwrite')
      expect(database.tx.objectStore).toHaveBeenCalledWith(STORES.META)
      expect(database.store[methods[operation]]).toHaveBeenCalledOnce()
      database.request.succeed()
      await nextTurn()
      expectPending(state)

      database.tx.complete()
      await nextTurn()
      expect(state).toEqual(fulfilled)
      expect(warn).not.toHaveBeenCalled()
    })

    it('settles a manual abort after request success with an AbortError fallback', async () => {
      const state = await startWrite(operation)
      database.request.succeed()
      await nextTurn()
      expectPending(state)

      database.tx.finishAbort()
      await nextTurn()
      expect(state).toEqual(fulfilled)
      expect(warn).toHaveBeenCalledOnce()
      expect(warn.mock.calls[0]?.[1]).toMatchObject({ name: 'AbortError' })
    })

    it('retains request failure through bubbled errors and rollback without settling early', async () => {
      const state = await startWrite(operation)
      const failure = new DOMException('Request failed', 'QuotaExceededError')
      const requestEvent = database.request.fail(failure)
      const transactionEvent = database.tx.signalError(null, database.request)
      await nextTurn()
      expectPending(state)
      expect(requestEvent.defaultPrevented).toBe(false)
      expect(transactionEvent.defaultPrevented).toBe(false)

      database.tx.finishAbort(new DOMException('Rolled back', 'AbortError'))
      await nextTurn()
      expectFallback(state, failure)
    })

    it('records a transaction error and waits for abort', async () => {
      const state = await startWrite(operation)
      const failure = new DOMException('Transaction failed', 'UnknownError')
      database.tx.signalError(failure)
      await nextTurn()
      expect(state.status).toBe('pending')
      expect(warn).not.toHaveBeenCalled()

      database.tx.finishAbort(failure)
      await nextTurn()
      expectFallback(state, failure)
    })

    it('retains request failure if the transaction subsequently completes', async () => {
      const state = await startWrite(operation)
      const failure = new DOMException('Request failed', 'ConstraintError')
      database.request.fail(failure)
      await nextTurn()
      expect(state.status).toBe('pending')
      expect(warn).not.toHaveBeenCalled()

      database.tx.complete()
      await nextTurn()
      expectFallback(state, failure)
    })

    it.each(['objectStore', 'enqueue'] as const)(
      'aborts a synchronous %s failure and waits for termination',
      async (stage) => {
        const failure = new DOMException('Cannot enqueue', 'DataError')
        const target =
          stage === 'objectStore' ? database.tx.objectStore : database.store[methods[operation]]
        target.mockImplementationOnce(() => {
          throw failure
        })
        const state = await startWrite(operation)
        expect(database.tx.abort).toHaveBeenCalledOnce()
        expectPending(state)

        database.tx.finishAbort(new DOMException('Rolled back', 'AbortError'))
        await nextTurn()
        expectFallback(state, failure)
      }
    )

    it.each(['complete', 'abort'] as const)(
      'retains the enqueue failure when abort throws and waits for %s',
      async (terminal) => {
        const failure = new DOMException('Cannot enqueue', 'DataCloneError')
        database.store[methods[operation]].mockImplementationOnce(() => {
          throw failure
        })
        database.tx.abort.mockImplementationOnce(() => {
          throw new DOMException('Already committing', 'InvalidStateError')
        })
        const state = await startWrite(operation)
        expect(database.tx.abort).toHaveBeenCalledOnce()
        expectPending(state)

        if (terminal === 'complete') database.tx.complete()
        else database.tx.finishAbort()
        await nextTurn()
        expectFallback(state, failure)
      }
    )

    it('remembers an undefined enqueue failure until termination', async () => {
      database.store[methods[operation]].mockImplementationOnce(() => {
        throw undefined
      })
      const state = await startWrite(operation)
      expect(database.tx.abort).toHaveBeenCalledOnce()
      expectPending(state)

      database.tx.complete()
      await nextTurn()
      expectFallback(state, undefined)
    })

    it('reopens immediately when transaction creation throws NotFoundError', async () => {
      const recovered = createDatabase()
      database.db.transaction.mockImplementationOnce(() => {
        throw new DOMException('Store missing', 'NotFoundError')
      })
      connectionMocks.openCacheDatabase
        .mockResolvedValueOnce(database.db)
        .mockResolvedValueOnce(recovered.db)
      const state = await startWrite(operation)
      expect(database.db.close).toHaveBeenCalledOnce()
      expect(connectionMocks.openCacheDatabase).toHaveBeenCalledTimes(2)
      expect(recovered.store[methods[operation]]).toHaveBeenCalledOnce()
      expectPending(state)

      recovered.tx.complete()
      await nextTurn()
      expect(state).toEqual(fulfilled)
      expect(warn).not.toHaveBeenCalled()
    })

    it('stops after one reopen when transaction creation still throws NotFoundError', async () => {
      const recovered = createDatabase()
      const failure = new DOMException('Still missing', 'NotFoundError')
      database.db.transaction.mockImplementationOnce(() => {
        throw new DOMException('Store missing', 'NotFoundError')
      })
      recovered.db.transaction.mockImplementationOnce(() => {
        throw failure
      })
      connectionMocks.openCacheDatabase
        .mockResolvedValueOnce(database.db)
        .mockResolvedValueOnce(recovered.db)
      const state = await startWrite(operation)

      expectFallback(state, failure)
      expect(connectionMocks.openCacheDatabase).toHaveBeenCalledTimes(2)
      expect(database.db.close).toHaveBeenCalledOnce()
      expect(recovered.db.close).not.toHaveBeenCalled()
    })

    it('waits for rollback before reopening after an objectStore NotFoundError', async () => {
      const recovered = createDatabase()
      database.tx.objectStore.mockImplementationOnce(() => {
        throw new DOMException('Store missing', 'NotFoundError')
      })
      connectionMocks.openCacheDatabase
        .mockResolvedValueOnce(database.db)
        .mockResolvedValueOnce(recovered.db)
      const state = await startWrite(operation)
      expect(database.tx.abort).toHaveBeenCalledOnce()
      expect(database.db.close).not.toHaveBeenCalled()
      expect(connectionMocks.openCacheDatabase).toHaveBeenCalledOnce()
      expectPending(state)

      database.tx.finishAbort()
      await nextTurn()
      expect(database.db.close).toHaveBeenCalledOnce()
      expect(connectionMocks.openCacheDatabase).toHaveBeenCalledTimes(2)
      expect(recovered.store[methods[operation]]).toHaveBeenCalledOnce()
      expectPending(state)

      recovered.tx.complete()
      await nextTurn()
      expect(state).toEqual(fulfilled)
      expect(warn).not.toHaveBeenCalled()
    })

    it('waits for both rollbacks and does not reopen twice after repeated store failures', async () => {
      const recovered = createDatabase()
      const failure = new DOMException('Still missing', 'NotFoundError')
      database.tx.objectStore.mockImplementationOnce(() => {
        throw new DOMException('Store missing', 'NotFoundError')
      })
      recovered.tx.objectStore.mockImplementationOnce(() => {
        throw failure
      })
      connectionMocks.openCacheDatabase
        .mockResolvedValueOnce(database.db)
        .mockResolvedValueOnce(recovered.db)
      const state = await startWrite(operation)
      expectPending(state)
      database.tx.finishAbort()
      await nextTurn()
      expect(recovered.tx.abort).toHaveBeenCalledOnce()
      expectPending(state)

      recovered.tx.finishAbort(new DOMException('Rolled back', 'AbortError'))
      await nextTurn()
      expectFallback(state, failure)
      expect(connectionMocks.openCacheDatabase).toHaveBeenCalledTimes(2)
      expect(database.db.close).toHaveBeenCalledOnce()
      expect(recovered.db.close).not.toHaveBeenCalled()
    })
  }
)
