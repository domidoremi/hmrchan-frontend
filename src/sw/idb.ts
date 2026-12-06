import { STORES } from '../utils/cache/idbSchema'
import { openCacheDatabase } from '../utils/cache/idbConnection'

export const MEDIA_META_STORE = STORES.MEDIA_META
let databasePromise: Promise<IDBDatabase> | null = null

export interface MediaMetaRecord {
  url: string
  size: number
  cachedAt: number
  lastAccess: number
}

export async function getMediaMetaStats(): Promise<{ count: number; totalSize: number } | null> {
  try {
    const db = await openDatabase()
    return await new Promise<{ count: number; totalSize: number }>((resolve, reject) => {
      const tx = db.transaction(MEDIA_META_STORE, 'readonly')
      let count = 0
      let totalSize = 0
      let failure: { reason: unknown } | undefined
      const rememberFailure = (reason: unknown) => {
        failure ??= { reason }
      }
      const abortAfterFailure = (reason: unknown) => {
        rememberFailure(reason)
        try {
          tx.abort()
        } catch {
          // Even a failed abort attempt must wait for the actual terminal event.
        }
      }

      // EOF and request errors can precede the readonly transaction's terminal event.
      tx.oncomplete = () => {
        if (failure) reject(failure.reason)
        else resolve({ count, totalSize })
      }
      tx.onabort = () => {
        reject(
          failure
            ? failure.reason
            : (tx.error ?? new DOMException('Media metadata scan aborted', 'AbortError'))
        )
      }
      tx.onerror = (event) => {
        const request = event.target as IDBRequest<unknown> | null
        rememberFailure(
          request?.error ??
            tx.error ??
            new DOMException('Media metadata scan failed', 'UnknownError')
        )
      }

      try {
        const request = tx.objectStore(MEDIA_META_STORE).openCursor()
        request.onsuccess = (event) => {
          try {
            const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result
            if (!cursor) return

            const value = cursor.value as Partial<MediaMetaRecord> | undefined
            count += 1
            totalSize += value?.size || 0
            cursor.continue()
          } catch (error) {
            abortAfterFailure(error)
          }
        }
        request.onerror = () => {
          rememberFailure(
            request.error ?? new DOMException('Media metadata cursor failed', 'UnknownError')
          )
        }
      } catch (error) {
        abortAfterFailure(error)
      }
    })
  } catch {
    return null
  }
}

export function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise

  databasePromise = openCacheDatabase()
    .then((db) => {
      const invalidate = () => {
        db.close()
        databasePromise = null
      }
      db.onversionchange = invalidate
      db.onclose = invalidate
      return db
    })
    .catch((error: unknown) => {
      databasePromise = null
      throw error
    })

  return databasePromise
}

export function idbGet<T = unknown>(store: string, key: IDBValidKey): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    openDatabase()
      .then((db) => {
        const tx = db.transaction(store, 'readonly')
        const request = tx.objectStore(store).get(key)
        request.onsuccess = () => resolve(request.result as T | undefined)
        request.onerror = () => reject(request.error)
      })
      .catch(reject)
  })
}

function idbWrite<T>(
  store: string,
  enqueue: (objectStore: IDBObjectStore) => IDBRequest<T>
): Promise<void> {
  return openDatabase().then((db) => {
    return new Promise<void>((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite')
      let failure: { reason: unknown } | undefined
      const rememberFailure = (reason: unknown) => {
        failure ??= { reason }
      }

      // Request events can precede rollback; only transaction terminal events settle the write.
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
          // Even a failed abort attempt must wait for the actual transaction terminal event.
        }
      }
    })
  })
}

export function idbPut(store: string, value: unknown): Promise<void> {
  return idbWrite(store, (objectStore) => objectStore.put(value))
}

export function idbDelete(store: string, key: IDBValidKey): Promise<void> {
  return idbWrite(store, (objectStore) => objectStore.delete(key))
}

export function idbGetAll<T = unknown>(store: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    openDatabase()
      .then((db) => {
        const tx = db.transaction(store, 'readonly')
        const request = tx.objectStore(store).getAll()
        request.onsuccess = () => resolve((request.result || []) as T[])
        request.onerror = () => reject(request.error)
      })
      .catch(reject)
  })
}
