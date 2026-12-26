import { idbGet, idbMutate, type STORES } from './idb'
import { memoryCache } from './memoryCache'

type CacheStore = typeof STORES.POSTS | typeof STORES.POST_LISTS | typeof STORES.META

export function readMemoryRecord<T>(key: string, isValid: (record: T) => boolean): T | undefined {
  const cached = memoryCache.get<T>(key)
  if (!cached || isValid(cached)) return cached
  memoryCache.delete(key)
  return undefined
}

export async function readStoredRecord<T>(
  store: CacheStore,
  key: string,
  isValid: (record: T) => boolean,
  options: { memoryKey?: string; memoryTtl?: number; isActive?: () => boolean } = {}
): Promise<T | undefined> {
  const memoryKey = options.memoryKey ?? key
  const stored = await idbGet<T>(store, key)
  const current = readMemoryRecord(memoryKey, isValid)
  if (current || !stored || options.isActive?.() === false) return current

  if (!isValid(stored)) {
    // Another tab may have replaced this entry since the read. Check inside the write transaction.
    await idbMutate<T>(store, key, (record) => (record && !isValid(record) ? null : undefined))
    return undefined
  }
  if (options.memoryTtl !== undefined) memoryCache.set(memoryKey, stored, options.memoryTtl)
  return stored
}
