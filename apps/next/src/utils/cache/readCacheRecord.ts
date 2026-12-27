import { idbGet, idbMutate, type STORES } from './idb'
import { memoryCache } from './memoryCache'

type CacheStore = typeof STORES.POSTS | typeof STORES.POST_LISTS | typeof STORES.META

interface RecordActivity {
  reads: number
  revision: number
  write: Promise<void> | null
}

const pending = new Map<string, RecordActivity>()

function activityFor(key: string): RecordActivity {
  let state = pending.get(key)
  if (!state) {
    state = { reads: 0, revision: 0, write: null }
    pending.set(key, state)
  }
  return state
}

function releaseIfIdle(key: string, state: RecordActivity) {
  if (!state.reads && !state.write) pending.delete(key)
}

// Memory changes immediately. Serialize persistence and invalidate earlier disk reads by memory key.
export function enqueueCacheWrite(key: string, write: () => Promise<void>): Promise<void> {
  const state = activityFor(key)
  state.revision += 1
  const current = state.write ? state.write.then(write, write) : write()
  state.write = current
  const cleanup = () => {
    if (state.write === current) {
      state.write = null
      releaseIfIdle(key, state)
    }
  }
  void current.then(cleanup, cleanup)
  return current
}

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
  options: { memoryKey?: string; memoryTtl?: number } = {}
): Promise<T | undefined> {
  const memoryKey = options.memoryKey ?? key
  const state = activityFor(memoryKey)
  if (state.write) return readMemoryRecord(memoryKey, isValid)
  const revision = state.revision
  state.reads += 1
  try {
    const stored = await idbGet<T>(store, key)
    const current = readMemoryRecord(memoryKey, isValid)
    if (current || !stored || state.revision !== revision) return current

    if (!isValid(stored)) {
      // Another tab may have replaced this entry since the read. Check inside the write transaction.
      await idbMutate<T>(store, key, (record) => (record && !isValid(record) ? null : undefined))
      return undefined
    }
    if (options.memoryTtl !== undefined) memoryCache.set(memoryKey, stored, options.memoryTtl)
    return stored
  } finally {
    state.reads -= 1
    releaseIfIdle(memoryKey, state)
  }
}
