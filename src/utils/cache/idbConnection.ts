import {
  CACHE_DB_NAME,
  CACHE_DB_VERSION,
  QUEUE_ORDER_INDEX,
  STORES,
  upgradeCacheDatabase,
} from './idbSchema'

const CACHE_DB_OPEN_TIMEOUT_MS = 5000

function openVersion(version: number | undefined): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request =
      version === undefined ? indexedDB.open(CACHE_DB_NAME) : indexedDB.open(CACHE_DB_NAME, version)
    let settled = false
    const timeout = setTimeout(() => {
      failOpen(new DOMException('IndexedDB open timed out', 'TimeoutError'))
      abortUpgrade()
    }, CACHE_DB_OPEN_TIMEOUT_MS)

    function failOpen(error: unknown): void {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      reject(error)
    }

    function abortUpgrade(): void {
      const transaction = request.transaction
      if (!transaction) return
      try {
        transaction.abort()
      } catch {
        // A finishing transaction can still deliver success; that handler closes its connection.
      }
      transaction.db.close()
    }

    request.onupgradeneeded = (event) => {
      if (settled) {
        abortUpgrade()
        return
      }
      upgradeCacheDatabase(request.result, request.transaction, event.oldVersion)
    }
    request.onsuccess = () => {
      const db = request.result
      if (settled) {
        db.close()
        return
      }
      settled = true
      clearTimeout(timeout)
      db.onversionchange = () => db.close()
      resolve(db)
    }
    request.onerror = () => failOpen(request.error ?? new Error('IndexedDB open failed'))
    request.onblocked = () => {
      if (settled) return
      console.warn('[IDB] Schema upgrade blocked; close older tabs to continue')
      failOpen(new DOMException('IndexedDB schema upgrade blocked', 'InvalidStateError'))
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
