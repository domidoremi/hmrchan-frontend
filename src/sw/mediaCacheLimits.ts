import { MEDIA_CACHE_CONFIG } from './runtime'
import { MEDIA_META_STORE, getMediaMetaStats, type MediaMetaRecord, openDatabase } from './idb'

export async function enforceMediaLimits(cache: Cache): Promise<void> {
  const stats = await getMediaMetaStats()
  if (!stats) return

  let currentCount = stats.count
  let currentSize = stats.totalSize
  if (currentCount <= MEDIA_CACHE_CONFIG.maxItems && currentSize <= MEDIA_CACHE_CONFIG.maxSize) {
    return
  }

  const db = await openDatabase()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(MEDIA_META_STORE, 'readwrite')
    const deletions: Promise<void>[] = []
    let failure: { reason: unknown } | undefined
    let terminal = false
    const rememberFailure = (reason: unknown) => {
      failure ??= { reason }
    }
    const settleAfterDeletions = () => {
      if (terminal) return
      terminal = true
      // A terminal IDB event closes the list; every delete is already observed.
      void Promise.all(deletions).then(() => {
        if (failure) reject(failure.reason)
        else resolve()
      })
    }
    const abortAfterFailure = (reason: unknown) => {
      rememberFailure(reason)
      try {
        tx.abort()
      } catch {
        // A failed abort attempt still waits for the actual complete/abort event.
      }
    }

    // Error events can precede rollback. Only terminal events begin settlement.
    tx.oncomplete = settleAfterDeletions
    tx.onabort = () => {
      rememberFailure(
        tx.error ?? new DOMException('Media eviction transaction aborted', 'AbortError')
      )
      settleAfterDeletions()
    }
    tx.onerror = (event) => {
      const request = event.target as IDBRequest<unknown> | null
      rememberFailure(
        request?.error ??
          tx.error ??
          new DOMException('Media eviction transaction failed', 'UnknownError')
      )
    }

    try {
      const store = tx.objectStore(MEDIA_META_STORE)
      const cursorRequest = store.indexNames.contains('lastAccess')
        ? store.index('lastAccess').openCursor()
        : store.openCursor()
      let evicted = 0
      const maxEvictions = 50

      cursorRequest.onerror = () => {
        rememberFailure(
          cursorRequest.error ?? new DOMException('Media eviction cursor failed', 'UnknownError')
        )
      }
      cursorRequest.onsuccess = (event) => {
        try {
          const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result
          if (!cursor) return
          if (
            currentCount <= MEDIA_CACHE_CONFIG.maxItems &&
            currentSize <= MEDIA_CACHE_CONFIG.maxSize
          ) {
            return
          }
          if (evicted >= maxEvictions) return

          const value = cursor.value as Partial<MediaMetaRecord> | undefined
          if (value?.url) {
            const deletionRequest = store.delete(cursor.primaryKey)
            deletionRequest.onerror = () => {
              rememberFailure(
                deletionRequest.error ??
                  new DOMException('Media metadata deletion failed', 'UnknownError')
              )
            }
            // Metadata may commit before Cache Storage settles. Delete failures
            // remain best-effort, but every started operation must finish.
            deletions.push(
              cache.delete(value.url).then(
                () => undefined,
                () => undefined
              )
            )
            currentCount -= 1
            currentSize -= value.size || 0
            evicted += 1
          }

          cursor.continue()
        } catch (error) {
          abortAfterFailure(error)
        }
      }
      // At most 50 entries are attempted per pass; this is not an atomic
      // cross-store size guarantee or a repair of orphaned cache entries.
    } catch (error) {
      abortAfterFailure(error)
    }
  })
}
