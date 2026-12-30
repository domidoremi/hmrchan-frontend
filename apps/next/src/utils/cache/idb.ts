import { STORES } from './idbSchema'
import { openCacheDatabase } from './idbConnection'

export { STORES } from './idbSchema'

type StoreName = (typeof STORES)[keyof typeof STORES]
let dbPromise: Promise<IDBDatabase> | null = null
let activeDb: IDBDatabase | null = null
const warnedMessages = new Set<string>()
type StoreFallback<T> = T | (() => T)
interface IDBReadOptions {
  throwOnError?: boolean
}

function resolveFallback<T>(fallback: StoreFallback<T>): T {
  return typeof fallback === 'function' ? (fallback as () => T)() : fallback
}

function warnIdbOnce(key: string, message: string, error?: unknown): void {
  if (warnedMessages.has(key)) return
  warnedMessages.add(key)
  console.warn(message, error)
}

function closeDatabase(): void {
  activeDb?.close()
  activeDb = null
  dbPromise = null
}

async function withStoreRecovery<T>(
  store: StoreName,
  action: string,
  fallback: StoreFallback<T>,
  operation: (db: IDBDatabase) => Promise<T>,
  options: IDBReadOptions = {},
  allowRecovery = true
): Promise<T> {
  try {
    return await operation(await getDB())
  } catch (error) {
    if (allowRecovery && error instanceof DOMException && error.name === 'NotFoundError') {
      closeDatabase()
      return withStoreRecovery(store, action, fallback, operation, options, false)
    }
    if (options.throwOnError) throw error
    warnIdbOnce(`action:${action}`, `[IDB] ${action}:`, error)
    return resolveFallback(fallback)
  }
}

function getDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  const opening = openCacheDatabase()
    .then((db) => {
      activeDb = db
      const invalidate = () => {
        db.close()
        if (activeDb === db) {
          activeDb = null
          dbPromise = null
        }
      }
      db.onversionchange = invalidate
      db.onclose = invalidate
      return db
    })
    .catch((error: unknown) => {
      if (dbPromise === opening) dbPromise = null
      throw error
    })
  dbPromise = opening
  return opening
}

function writeStore<T>(
  db: IDBDatabase,
  store: StoreName,
  enqueue: (objectStore: IDBObjectStore) => IDBRequest<T>
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite')
    let failure: { reason: unknown } | undefined
    const rememberFailure = (reason: unknown) => {
      failure ??= { reason }
    }

    // Request events precede commit or rollback; wait for the transaction to finish.
    tx.oncomplete = () => {
      if (failure) reject(failure.reason)
      else resolve()
    }
    tx.onabort = () => {
      reject(
        failure
          ? failure.reason
          : (tx.error ?? new DOMException('IndexedDB write transaction aborted', 'AbortError'))
      )
    }
    tx.onerror = () => {
      if (tx.error) rememberFailure(tx.error)
    }

    try {
      const request = enqueue(tx.objectStore(store))
      request.onerror = () => {
        rememberFailure(
          request.error ?? new DOMException('IndexedDB write request failed', 'UnknownError')
        )
      }
    } catch (error) {
      rememberFailure(error)
      try {
        tx.abort()
      } catch {
        // A failed abort attempt still requires the transaction's terminal event.
      }
    }
  })
}

/** Rejects on storage failure; resolves only when the insertion commits. */
export async function idbAddDurable<T>(
  store: StoreName,
  value: T,
  sequenceKey?: keyof T & string
): Promise<void> {
  const db = await getDB()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite', { durability: 'strict' })
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () =>
      reject(tx.error ?? new DOMException('IndexedDB transaction aborted', 'AbortError'))
    const objectStore = tx.objectStore(store)
    const insert = (record: T) => {
      try {
        const request = objectStore.add(record)
        request.onerror = () => reject(request.error ?? new Error('IndexedDB insertion failed'))
      } catch (error) {
        tx.abort()
        reject(error)
      }
    }
    if (!sequenceKey) return insert(value)

    // Read and advance the sequence in this write transaction, even across tabs
    // with identical timestamps or a clock that moved backwards.
    const tail = objectStore.index(sequenceKey).openKeyCursor(null, 'prev')
    tail.onerror = () => reject(tail.error)
    tail.onsuccess = () => {
      const last = tail.result?.key
      const proposed = value[sequenceKey]
      if (typeof last === 'number' && typeof proposed === 'number' && proposed <= last) {
        insert({ ...value, [sequenceKey]: last + 1 })
      } else {
        insert(value)
      }
    }
  })
}

export async function idbCount(store: StoreName): Promise<number> {
  return withStoreRecovery<number>(store, `Failed to count ${store}`, 0, async (db) => {
    return new Promise<number>((resolve, reject) => {
      const tx = db.transaction(store, 'readonly')
      const request = tx.objectStore(store).count()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  })
}

export async function idbGetAllKeys(store: StoreName): Promise<IDBValidKey[]> {
  return withStoreRecovery<IDBValidKey[]>(
    store,
    `Failed to get keys from ${store}`,
    () => [],
    async (db) => {
      return new Promise<IDBValidKey[]>((resolve, reject) => {
        const tx = db.transaction(store, 'readonly')
        const request = tx.objectStore(store).getAllKeys()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    }
  )
}

export async function idbPutMany<T>(store: StoreName, values: T[]): Promise<void> {
  if (values.length === 0) return
  return withStoreRecovery<void>(store, `Failed to putMany in ${store}`, undefined, async (db) => {
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite')
      const objectStore = tx.objectStore(store)
      values.forEach((value) => {
        objectStore.put(value)
      })
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () =>
        reject(tx.error ?? new DOMException('IndexedDB transaction aborted', 'AbortError'))
    })
  })
}

export async function idbDeleteMany(store: StoreName, keys: IDBValidKey[]): Promise<void> {
  if (keys.length === 0) return
  return withStoreRecovery<void>(
    store,
    `Failed to deleteMany from ${store}`,
    undefined,
    async (db) => {
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite')
        const objectStore = tx.objectStore(store)
        keys.forEach((key) => {
          objectStore.delete(key)
        })
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
        tx.onabort = () =>
          reject(tx.error ?? new DOMException('IndexedDB transaction aborted', 'AbortError'))
      })
    }
  )
}

export async function idbPruneByIndex(
  store: StoreName,
  indexName: string,
  maxEntries: number
): Promise<number> {
  return withStoreRecovery<number>(store, `Failed to prune ${store}`, 0, async (db) => {
    return new Promise<number>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite')
      const objectStore = tx.objectStore(store)
      let deleted = 0
      tx.oncomplete = () => resolve(deleted)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)

      if (!objectStore.indexNames.contains(indexName)) return

      // Shared stores also contain records outside this index, such as view markers.
      const index = objectStore.index(indexName)
      const count = index.count()
      count.onerror = () => reject(count.error)
      count.onsuccess = () => {
        const toDelete = count.result - maxEntries
        if (toDelete <= 0) return

        const request = index.openKeyCursor()
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const cursor = request.result
          if (!cursor) return
          objectStore.delete(cursor.primaryKey)
          deleted++
          if (deleted < toDelete) cursor.continue()
        }
      }
    })
  })
}

export async function idbGet<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined> {
  return withStoreRecovery<T | undefined>(
    store,
    `Failed to get from ${store}`,
    undefined,
    async (db) => {
      return new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(store, 'readonly')
        const request = tx.objectStore(store).get(key)
        request.onsuccess = () => resolve(request.result as T | undefined)
        request.onerror = () => reject(request.error)
      })
    }
  )
}

export async function idbSet<T>(store: StoreName, value: T): Promise<void> {
  return withStoreRecovery<void>(store, `Failed to set in ${store}`, undefined, (db) =>
    writeStore(db, store, (objectStore) => objectStore.put(value))
  )
}

function getDBWithTimeout(openTimeoutMs: number): Promise<IDBDatabase> {
  // A tab holding an older schema can block opening indefinitely. Only race the
  // connection: a late open must never start a deletion after another login.
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new DOMException('IndexedDB open timed out', 'TimeoutError'))
    }, openTimeoutMs)
  })
  return Promise.race([getDB(), timeout]).finally(() => clearTimeout(timer))
}

/** A read failure must not look like an empty queue. Stop as soon as a match is found. */
export async function idbFindLast<T>(
  store: StoreName,
  indexName: string,
  predicate: (value: T) => boolean,
  openTimeoutMs: number
): Promise<T | undefined> {
  const db = await getDBWithTimeout(openTimeoutMs)
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readonly')
    const request = tx.objectStore(store).index(indexName).openCursor(null, 'prev')
    let match: T | undefined
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return
      const item = cursor.value as T
      if (predicate(item)) match = item
      else cursor.continue()
    }
    request.onerror = () => reject(request.error)
    tx.oncomplete = () => resolve(match)
    tx.onabort = () =>
      reject(tx.error ?? new DOMException('IndexedDB transaction aborted', 'AbortError'))
  })
}

/** Match and delete in one transaction; a failed commit must not look like a successful cleanup. */
export async function idbDeleteByField(
  store: StoreName,
  field: string,
  value: string,
  openTimeoutMs: number
): Promise<void> {
  const db = await getDBWithTimeout(openTimeoutMs)
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite', { durability: 'strict' })
    const objectStore = tx.objectStore(store)
    // A repaired database may have the queue order index but no owner index.
    const request = objectStore.indexNames.contains(field)
      ? objectStore.index(field).openCursor(value)
      : objectStore.openCursor()
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return
      const record = cursor.value as Record<string, unknown> | null
      if (record?.[field] === value) cursor.delete()
      cursor.continue()
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () =>
      reject(tx.error ?? new DOMException('IndexedDB transaction aborted', 'AbortError'))
  })
}

/** Atomically updates the first record matching a synchronous predicate. */
export async function idbUpdateFirst<T>(
  store: StoreName,
  predicate: (value: T) => boolean,
  update: (value: T) => T,
  indexName?: string
): Promise<T | undefined> {
  // A failed queue claim must not be reported as a successful empty replay.
  return withStoreRecovery<T | undefined>(
    store,
    `Failed to update first record in ${store}`,
    undefined,
    async (db) => {
      return new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite')
        const objectStore = tx.objectStore(store)
        const source = indexName ? objectStore.index(indexName) : objectStore
        const request = source.openCursor()
        let updatedValue: T | undefined

        request.onsuccess = () => {
          const cursor = request.result
          if (!cursor) return

          const value = cursor.value as T
          if (!predicate(value)) {
            cursor.continue()
            return
          }

          updatedValue = update(value)
          cursor.update(updatedValue)
        }
        request.onerror = () => reject(request.error)
        tx.oncomplete = () => resolve(updatedValue)
        tx.onerror = () => reject(tx.error)
        tx.onabort = () =>
          reject(tx.error ?? new DOMException('IndexedDB transaction aborted', 'AbortError'))
      })
    },
    { throwOnError: true }
  )
}

/** Atomically mutates or deletes a keyed record after checking its current value. */
export async function idbMutate<T>(
  store: StoreName,
  key: IDBValidKey,
  mutate: (value: T | undefined) => T | null | undefined
): Promise<boolean> {
  return withStoreRecovery<boolean>(
    store,
    `Failed to mutate record in ${store}`,
    false,
    async (db) => {
      return new Promise<boolean>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite')
        const objectStore = tx.objectStore(store)
        const request = objectStore.get(key)
        let changed = false

        request.onsuccess = () => {
          try {
            const nextValue = mutate(request.result as T | undefined)
            if (nextValue === undefined) return

            changed = true
            if (nextValue === null) {
              objectStore.delete(key)
            } else {
              objectStore.put(nextValue)
            }
          } catch (error) {
            tx.abort()
            reject(error)
          }
        }
        request.onerror = () => reject(request.error)
        tx.oncomplete = () => resolve(changed)
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)
      })
    }
  )
}

export async function idbDelete(store: StoreName, key: IDBValidKey): Promise<void> {
  return withStoreRecovery<void>(store, `Failed to delete from ${store}`, undefined, (db) =>
    writeStore(db, store, (objectStore) => objectStore.delete(key))
  )
}

export async function idbGetAll<T>(store: StoreName, options: IDBReadOptions = {}): Promise<T[]> {
  return withStoreRecovery<T[]>(
    store,
    `Failed to get all from ${store}`,
    () => [],
    async (db) => {
      return new Promise<T[]>((resolve, reject) => {
        const tx = db.transaction(store, 'readonly')
        const request = tx.objectStore(store).getAll()
        request.onsuccess = () => {
          if (!options.throwOnError) resolve(request.result as T[])
        }
        request.onerror = () => reject(request.error)
        tx.oncomplete = () => resolve(request.result as T[])
        tx.onerror = () => reject(tx.error)
        tx.onabort = () =>
          reject(tx.error ?? new DOMException('IndexedDB transaction aborted', 'AbortError'))
      })
    },
    options
  )
}

export interface IDBPDatabase {
  get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined>
  put<T>(store: StoreName, value: T): Promise<void>
  delete(store: StoreName, key: IDBValidKey): Promise<void>
  getAll<T>(store: StoreName): Promise<T[]>
  count(store: StoreName): Promise<number>
  getAllKeys(store: StoreName): Promise<IDBValidKey[]>
  putMany<T>(store: StoreName, values: T[]): Promise<void>
  deleteMany(store: StoreName, keys: IDBValidKey[]): Promise<void>
  pruneByIndex(store: StoreName, indexName: string, maxEntries: number): Promise<number>
}

export async function openDB(): Promise<IDBPDatabase> {
  await getDB()
  return {
    get: idbGet,
    put: idbSet,
    delete: idbDelete,
    getAll: idbGetAll,
    count: idbCount,
    getAllKeys: idbGetAllKeys,
    putMany: idbPutMany,
    deleteMany: idbDeleteMany,
    pruneByIndex: idbPruneByIndex,
  }
}

export async function idbClear(store: StoreName): Promise<void> {
  return withStoreRecovery<void>(store, `Failed to clear ${store}`, undefined, (db) =>
    writeStore(db, store, (objectStore) => objectStore.clear())
  )
}

export async function idbDeleteExpired(
  store: StoreName,
  indexName: string,
  maxAge: number,
  keyPrefix?: string,
  boundary: 'inclusive' | 'exclusive' = 'inclusive'
): Promise<number> {
  const expireTime = Date.now() - maxAge
  const exclusive = boundary === 'exclusive'

  return withStoreRecovery<number>(
    store,
    `Failed to delete expired from ${store}`,
    0,
    async (db) => {
      return new Promise<number>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite')
        const objectStore = tx.objectStore(store)
        let deleted = 0
        tx.oncomplete = () => resolve(deleted)
        tx.onerror = () => reject(tx.error)
        tx.onabort = () => reject(tx.error)

        const indexed = objectStore.indexNames.contains(indexName)
        function visit(cursor: IDBCursor, timestamp: unknown) {
          const key = cursor.primaryKey
          const matches =
            keyPrefix === undefined || (typeof key === 'string' && key.startsWith(keyPrefix))
          // Only primary-key order keeps all keys with this prefix together.
          if (!indexed && !matches) return
          if (
            matches &&
            typeof timestamp === 'number' &&
            (exclusive ? timestamp < expireTime : timestamp <= expireTime)
          ) {
            objectStore.delete(key)
            deleted++
          }
          cursor.continue()
        }

        if (indexed) {
          const index = objectStore.index(indexName)
          const request = index.openKeyCursor(IDBKeyRange.upperBound(expireTime, exclusive))
          request.onsuccess = () => {
            const cursor = request.result
            if (cursor) visit(cursor, cursor.key)
          }
          request.onerror = () => reject(request.error)
          return
        }

        const range = keyPrefix === undefined ? undefined : IDBKeyRange.lowerBound(keyPrefix)
        const request = objectStore.openCursor(range)
        request.onsuccess = () => {
          const cursor = request.result
          if (cursor) {
            const value = cursor.value as Record<string, unknown>
            visit(cursor, value[indexName])
          }
        }
        request.onerror = () => reject(request.error)
      })
    }
  )
}
