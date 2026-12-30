import { setImmediate } from 'node:timers/promises'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { STORES, upgradeCacheDatabase } from '../idbSchema'

const mocks = vi.hoisted(() => ({ openDatabase: vi.fn() }))
vi.mock('../idbConnection', () => ({ openCacheDatabase: mocks.openDatabase }))

type CacheRecord = { uuid: string; title: string }
type CacheHelpers = typeof import('../idb')

const originalA = { uuid: 'post-a', title: 'Original A' }
const originalB = { uuid: 'post-b', title: 'Original B' }
const untouched = { uuid: 'untouched', title: 'Keep this record' }
const initialRecords = [originalA, originalB, untouched]
const updatedA = { uuid: 'post-a', title: 'Updated A' }
const insertedC = { uuid: 'post-c', title: 'Inserted C' }
const writes: Array<{
  name: string
  requestCount: number
  run: (helpers: CacheHelpers) => Promise<void>
  expected: CacheRecord[]
}> = [
  {
    name: 'idbSet',
    requestCount: 1,
    run: (helpers) => helpers.idbSet(STORES.POSTS, updatedA),
    expected: [updatedA, originalB, untouched],
  },
  {
    name: 'idbDelete',
    requestCount: 1,
    run: (helpers) => helpers.idbDelete(STORES.POSTS, originalA.uuid),
    expected: [originalB, untouched],
  },
  {
    name: 'idbClear',
    requestCount: 1,
    run: (helpers) => helpers.idbClear(STORES.POSTS),
    expected: [],
  },
  {
    name: 'idbPutMany',
    requestCount: 2,
    run: (helpers) => helpers.idbPutMany(STORES.POSTS, [updatedA, insertedC]),
    expected: [updatedA, originalB, insertedC, untouched],
  },
  {
    name: 'idbDeleteMany',
    requestCount: 2,
    run: (helpers) => helpers.idbDeleteMany(STORES.POSTS, [originalA.uuid, originalB.uuid]),
    expected: [untouched],
  },
]

function observeWriteSuccess(onSuccess: (transaction: IDBTransaction | null) => void) {
  function observe<T>(request: IDBRequest<T>): IDBRequest<T> {
    request.addEventListener('success', () => onSuccess(request.transaction), { once: true })
    return request
  }

  const put = IDBObjectStore.prototype.put
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    return observe(put.apply(this, args))
  })
  const deleteRecord = IDBObjectStore.prototype.delete
  vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
    this: IDBObjectStore,
    ...args
  ) {
    return observe(deleteRecord.apply(this, args))
  })
  const clear = IDBObjectStore.prototype.clear
  vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(function (this: IDBObjectStore) {
    return observe(clear.call(this))
  })
}

describe('transaction completion for best-effort IndexedDB writes', () => {
  let database: IDBDatabase
  let idb: CacheHelpers

  beforeEach(async () => {
    vi.resetModules()
    mocks.openDatabase.mockReset()
    const factory = new IDBFactory()
    database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open('write-test', 5)
      request.onupgradeneeded = () => {
        upgradeCacheDatabase(request.result, request.transaction, 0)
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction(STORES.POSTS, 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
      const store = tx.objectStore(STORES.POSTS)
      initialRecords.forEach((record) => store.put(record))
    })
    mocks.openDatabase.mockResolvedValue(database)
    idb = await import('../idb')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    database.close()
  })

  function readRecords() {
    return new Promise<CacheRecord[]>((resolve, reject) => {
      const request = database
        .transaction(STORES.POSTS, 'readonly')
        .objectStore(STORES.POSTS)
        .getAll()
      request.onsuccess = () => resolve(request.result as CacheRecord[])
      request.onerror = () => reject(request.error)
    })
  }

  it.each(writes)('$name resolves only after all writes commit', async (write) => {
    const events: string[] = []
    const transaction = database.transaction.bind(database)
    vi.spyOn(database, 'transaction').mockImplementation((...args) => {
      const tx = transaction(...args)
      tx.addEventListener('complete', () => events.push('complete'), { once: true })
      return tx
    })
    observeWriteSuccess(() => events.push('success'))

    const result = await write.run(idb).then((value) => {
      events.push('settled')
      return value
    })

    expect(result).toBeUndefined()
    expect(events).toEqual([
      ...Array.from({ length: write.requestCount }, () => 'success'),
      'complete',
      'settled',
    ])
    expect(await readRecords()).toEqual(write.expected)
  })

  it.each(writes)(
    '$name settles and rolls back when aborted after its last request succeeds',
    async (write) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const transaction = database.transaction.bind(database)
      const finished = new Promise<'complete' | 'abort'>((resolve) => {
        vi.spyOn(database, 'transaction').mockImplementation((...args) => {
          const tx = transaction(...args)
          tx.addEventListener('complete', () => resolve('complete'), { once: true })
          tx.addEventListener('abort', () => resolve('abort'), { once: true })
          return tx
        })
      })
      let successes = 0
      observeWriteSuccess((tx) => {
        successes++
        if (successes === write.requestCount) tx?.abort()
      })
      const outcome: {
        status: 'pending' | 'fulfilled' | 'rejected'
        value?: unknown
      } = { status: 'pending' }
      void write.run(idb).then(
        (value) => {
          outcome.status = 'fulfilled'
          outcome.value = value
        },
        (error: unknown) => {
          outcome.status = 'rejected'
          outcome.value = error
        }
      )

      expect(await finished).toBe('abort')
      for (let turn = 0; turn < 2; turn++) await setImmediate()

      expect(successes).toBe(write.requestCount)
      expect(await readRecords()).toEqual(initialRecords)
      expect(outcome).toEqual({ status: 'fulfilled', value: undefined })
      expect(warn).toHaveBeenCalledOnce()
    }
  )

  it.each(['idbPutMany', 'idbDeleteMany'] as const)(
    '%s skips transactions for an empty batch',
    async (name) => {
      const transaction = vi.spyOn(database, 'transaction')

      await expect(idb[name](STORES.POSTS, [])).resolves.toBeUndefined()

      expect(transaction).not.toHaveBeenCalled()
      expect(mocks.openDatabase).not.toHaveBeenCalled()
    }
  )
})
