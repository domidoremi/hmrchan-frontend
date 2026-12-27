import { STORES } from './idbSchema'
import { openCacheDatabase } from './idbConnection'

export { STORES } from './idbSchema'

type StoreName = (typeof STORES)[keyof typeof STORES]
let dbPromise: Promise<IDBDatabase> | null = null
let activeDb: IDBDatabase | null = null
const warnedMessages = new Set<string>()
type StoreFallback<T> = T | ((error: unknown) => T)

function resolveFallback<T>(fallback: StoreFallback<T>, error: unknown): T {
  return typeof fallback === 'function' ? (fallback as (error: unknown) => T)(error) : fallback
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
  allowRecovery = true
): Promise<T> {
  try {
    return await operation(await getDB())
  } catch (error) {
    if (allowRecovery && error instanceof DOMException && error.name === 'NotFoundError') {
      closeDatabase()
      return withStoreRecovery(store, action, fallback, operation, false)
    }
    warnIdbOnce(`action:${action}`, `[IDB] ${action}:`, error)
    return resolveFallback(fallback, error)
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

/** Commit an insert, optionally advancing a numeric field beyond its last indexed key. */
export async function idbAddDurable<T>(
  store: StoreName,
  value: T,
  orderBy?: keyof T & string
): Promise<void> {
  const db = await getDB()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite', { durability: 'strict' })
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () =>
      reject(tx.error ?? new DOMException('IndexedDB transaction aborted', 'AbortError'))
    const objectStore = tx.objectStore(store)
    const insert = (row: T) => {
      try {
        const request = objectStore.add(row)
        request.onerror = () => reject(request.error ?? new Error('IndexedDB insertion failed'))
      } catch (error) {
        tx.abort()
        reject(error)
      }
    }
    if (orderBy === undefined) return insert(value)

    // Read the tail in the same write transaction so other tabs cannot claim the same position.
    const tail = objectStore.index(orderBy).openKeyCursor(null, 'prev')
    tail.onerror = () => reject(tail.error ?? new Error('IndexedDB index lookup failed'))
    tail.onsuccess = () => {
      const previous = tail.result?.key
      const current = value[orderBy]
      insert(
        typeof previous === 'number' && typeof current === 'number' && previous >= current
          ? { ...value, [orderBy]: previous + 1 }
          : value
      )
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

export async function idbDeleteByIndex(
  store: StoreName,
  indexName: string,
  key: IDBValidKey
): Promise<void> {
  return withStoreRecovery<void>(
    store,
    `Failed to delete by ${indexName} from ${store}`,
    (error: unknown) => {
      throw error
    },
    (db) =>
      writeStore(db, store, (objectStore) => {
        const request = objectStore.index(indexName).openKeyCursor(IDBKeyRange.only(key))
        request.onsuccess = () => {
          const cursor = request.result
          if (!cursor) return
          objectStore.delete(cursor.primaryKey)
          cursor.continue()
        }
        return request
      })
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

      if (!objectStore.indexNames.contains(indexName)) {
        return
      }

      const index = objectStore.index(indexName)
      const countRequest = objectStore.count()
      countRequest.onsuccess = () => {
        const toDelete = countRequest.result - maxEntries
        if (toDelete <= 0) return

        const request = index.openCursor()
        request.onsuccess = () => {
          const cursor = request.result
          if (!cursor) return
          objectStore.delete(cursor.primaryKey)
          deleted++
          if (deleted < toDelete) cursor.continue()
        }
        request.onerror = () => reject(request.error)
      }
      countRequest.onerror = () => reject(countRequest.error)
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

/** Atomically updates the first match in primary-key order, or index order when provided. */
export async function idbUpdateFirst<T>(
  store: StoreName,
  predicate: (value: T) => boolean,
  update: (value: T) => T,
  indexName?: string
): Promise<T | undefined> {
  return withStoreRecovery<T | undefined>(
    store,
    `Failed to update first record in ${store}`,
    // Only a completed scan can establish that there is no matching record.
    (error: unknown) => {
      throw error
    },
    async (db) => {
      return new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite')
        const objectStore = tx.objectStore(store)
        const source = indexName === undefined ? objectStore : objectStore.index(indexName)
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
        request.onerror = () => reject(request.error ?? new Error('IndexedDB cursor failed'))
        tx.oncomplete = () => resolve(updatedValue)
        tx.onabort = () =>
          reject(tx.error ?? new DOMException('IndexedDB update transaction aborted', 'AbortError'))
      })
    }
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

export async function idbGetAll<T>(store: StoreName): Promise<T[]> {
  return withStoreRecovery<T[]>(
    store,
    `Failed to get all from ${store}`,
    () => [],
    async (db) => {
      return new Promise<T[]>((resolve, reject) => {
        const tx = db.transaction(store, 'readonly')
        const request = tx.objectStore(store).getAll()
        request.onsuccess = () => resolve(request.result as T[])
        request.onerror = () => reject(request.error)
      })
    }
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
  keyPrefix?: string
): Promise<number> {
  const expireTime = Date.now() - maxAge
  const matchesKey = (key: IDBValidKey) =>
    keyPrefix === undefined || (typeof key === 'string' && key.startsWith(keyPrefix))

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

        if (objectStore.indexNames.contains(indexName)) {
          const index = objectStore.index(indexName)
          const range = IDBKeyRange.upperBound(expireTime)
          const request = index.openCursor(range)

          request.onsuccess = (event) => {
            const cursor = (event.target as IDBRequest<IDBCursorWithValue>).result
            if (cursor) {
              if (matchesKey(cursor.primaryKey)) {
                objectStore.delete(cursor.primaryKey)
                deleted++
              }
              cursor.continue()
            }
          }

          request.onerror = () => reject(request.error)
          return
        }

        // Fallback: full scan when index is missing
        const request = objectStore.openCursor()
        request.onsuccess = (event) => {
          const cursor = (event.target as IDBRequest<IDBCursorWithValue>).result
          if (cursor) {
            const value = cursor.value as Record<string, unknown>
            const timestamp = value[indexName]
            if (
              typeof timestamp === 'number' &&
              timestamp <= expireTime &&
              matchesKey(cursor.primaryKey)
            ) {
              objectStore.delete(cursor.primaryKey)
              deleted++
            }
            cursor.continue()
          }
        }
        request.onerror = () => reject(request.error)
      })
    }
  )
}
