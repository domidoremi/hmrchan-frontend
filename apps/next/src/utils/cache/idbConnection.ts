import {
  CACHE_DB_NAME,
  CACHE_DB_VERSION,
  QUEUE_ORDER_INDEX,
  STORES,
  upgradeCacheDatabase,
} from './idbSchema'

const OPEN_TIMEOUT_MS = 5000
const abandonedOpens = new Set<Error>()

function openVersion(version: number | undefined): Promise<IDBDatabase> {
  const [unavailable] = abandonedOpens
  if (unavailable) return Promise.reject(unavailable)

  return new Promise((resolve, reject) => {
    const request =
      version === undefined ? indexedDB.open(CACHE_DB_NAME) : indexedDB.open(CACHE_DB_NAME, version)
    let abandoned: Error | null = null
    const abortUpgrade = () => {
      const transaction = request.transaction
      if (!transaction) return
      try {
        transaction.abort()
      } catch {
        // A finishing upgrade may still succeed; its late connection is closed below.
      }
      transaction.db.close()
    }
    const abandon = (error: Error) => {
      if (abandoned) return
      abandoned = error
      abandonedOpens.add(abandoned)
      clearTimeout(timer)
      reject(abandoned)
      abortUpgrade()
    }
    const finish = () => {
      clearTimeout(timer)
      if (abandoned) abandonedOpens.delete(abandoned)
    }
    // Queued opens may not emit 'blocked' until an older request finishes.
    const timer = setTimeout(
      () => abandon(new DOMException('IndexedDB open timed out', 'TimeoutError')),
      OPEN_TIMEOUT_MS
    )
    request.onupgradeneeded = (event) => {
      if (abandoned) {
        abortUpgrade()
        return
      }
      upgradeCacheDatabase(request.result, request.transaction, event.oldVersion)
    }
    request.onsuccess = () => {
      finish()
      const db = request.result
      // IDBOpenDBRequest cannot be canceled when its consumer stops waiting.
      if (abandoned) {
        db.close()
        return
      }
      db.onversionchange = () => db.close()
      resolve(db)
    }
    request.onerror = () => {
      finish()
      reject(request.error ?? new Error('IndexedDB open failed'))
    }
    request.onblocked = () => {
      abandon(
        new DOMException(
          'IndexedDB schema upgrade blocked; close older tabs to continue',
          'InvalidStateError'
        )
      )
    }
  })
}

/**
 * Repair missing cache stores through an additive version upgrade, never database
 * deletion. The offline queue shares this database and is not disposable cache.
 * Repair versions may exceed the minimum schema version; both the page and SW
 * must accept them. Legacy pre-v5 ownership migration remains in idbSchema.
 */
export async function openCacheDatabase(): Promise<IDBDatabase> {
  let version: number | undefined = CACHE_DB_VERSION
  for (let attempt = 0; attempt < 4; attempt += 1) {
    let db: IDBDatabase
    try {
      db = await openVersion(version)
    } catch (error) {
      if (error instanceof DOMException && error.name === 'VersionError') {
        // Another tab may have repaired the schema at a newer version.
        version = undefined
        continue
      }
      throw error
    }
    const complete = Object.values(STORES).every((store) => db.objectStoreNames.contains(store))
    if (complete && db.version >= CACHE_DB_VERSION) {
      const queue = db.transaction(STORES.OFFLINE_QUEUE).objectStore(STORES.OFFLINE_QUEUE)
      if (queue.indexNames.contains(QUEUE_ORDER_INDEX)) return db
    }
    version = Math.max(CACHE_DB_VERSION, db.version + 1)
    db.close()
  }
  throw new Error('IndexedDB schema recovery did not converge')
}
