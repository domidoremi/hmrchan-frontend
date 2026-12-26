import { idbDelete, idbGet, idbPruneByIndex, idbSet, STORES } from './idb'
import { CACHE_LIMITS, CACHE_TTL, UUIDV7_CUTOVER_EPOCH, generateCacheKey } from './config'
import { memoryCache } from './memoryCache'
import { deepClone } from '@/utils/modernAPIs'

export interface PublicSnapshotRecord<T> {
  key: string
  scope: string
  params: object
  data: T
  cached_at: number
}

interface SnapshotActivity {
  revision: number
  reads: number
  deletes: number
}

const pending = new Map<string, SnapshotActivity>()
let publicSnapshotPruneTimer: ReturnType<typeof setTimeout> | null = null

function getActivity(key: string): SnapshotActivity {
  let state = pending.get(key)
  if (!state) {
    state = { revision: 0, reads: 0, deletes: 0 }
    pending.set(key, state)
  }
  return state
}

function releaseIfIdle(key: string, state: SnapshotActivity): void {
  if (!state.reads && !state.deletes) pending.delete(key)
}

function schedulePublicSnapshotPrune(): void {
  if (publicSnapshotPruneTimer) return
  publicSnapshotPruneTimer = setTimeout(() => {
    publicSnapshotPruneTimer = null
    void idbPruneByIndex(STORES.META, 'cached_at', CACHE_LIMITS.IDB_META_MAX_SIZE)
  }, 500)
}

function buildSnapshotKey(scope: string, params: object = {}): string {
  return generateCacheKey(`public_snapshot:${UUIDV7_CUTOVER_EPOCH}:${scope}`, params)
}

function cloneSnapshotData<T>(value: T): T {
  return deepClone(value)
}

function isFreshSnapshot(cachedAt: number, ttl: number): boolean {
  if (!Number.isFinite(cachedAt)) return false
  const age = Date.now() - cachedAt
  return age >= 0 && age < ttl
}

export async function getPublicSnapshot<T>(
  scope: string,
  params: object = {},
  ttl = CACHE_TTL.PUBLIC_SNAPSHOT
): Promise<T | undefined> {
  const key = buildSnapshotKey(scope, params)
  const memCached = memoryCache.get<PublicSnapshotRecord<T>>(key)
  if (memCached) {
    return isFreshSnapshot(memCached.cached_at, ttl) ? cloneSnapshotData(memCached.data) : undefined
  }

  const state = getActivity(key)
  if (state.deletes) return undefined

  const readRevision = state.revision
  state.reads += 1
  try {
    const idbCached = await idbGet<PublicSnapshotRecord<T>>(STORES.META, key)
    const currentMemCached = memoryCache.get<PublicSnapshotRecord<T>>(key)
    // A newer write can already have been evicted, or the key explicitly deleted.
    const cached = currentMemCached ?? (state.revision === readRevision ? idbCached : undefined)
    if (!cached || !isFreshSnapshot(cached.cached_at, ttl)) return undefined

    if (!currentMemCached) {
      memoryCache.set(key, cached, CACHE_TTL.MEMORY_EXTENDED)
    }
    return cloneSnapshotData(cached.data)
  } finally {
    state.reads -= 1
    releaseIfIdle(key, state)
  }
}

export async function setPublicSnapshot<T>(
  scope: string,
  params: object = {},
  data: T
): Promise<void> {
  const key = buildSnapshotKey(scope, params)
  const record: PublicSnapshotRecord<T> = {
    key,
    scope,
    params: cloneSnapshotData(params),
    data: cloneSnapshotData(data),
    cached_at: Date.now(),
  }

  const state = pending.get(key)
  if (state) state.revision += 1
  memoryCache.set(key, record, CACHE_TTL.MEMORY_EXTENDED)
  await idbSet(STORES.META, record)
  schedulePublicSnapshotPrune()
}

export async function deletePublicSnapshot(scope: string, params: object = {}): Promise<void> {
  const key = buildSnapshotKey(scope, params)
  const state = getActivity(key)
  state.revision += 1
  state.deletes += 1
  try {
    memoryCache.delete(key)
    await idbDelete(STORES.META, key)
  } finally {
    state.deletes -= 1
    releaseIfIdle(key, state)
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    if (publicSnapshotPruneTimer) {
      clearTimeout(publicSnapshotPruneTimer)
      publicSnapshotPruneTimer = null
    }
  })
}
