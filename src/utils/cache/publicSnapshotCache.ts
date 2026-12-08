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

let publicSnapshotPruneTimer: ReturnType<typeof setTimeout> | null = null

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

export async function getPublicSnapshot<T>(
  scope: string,
  params: object = {},
  ttl = CACHE_TTL.PUBLIC_SNAPSHOT
): Promise<T | undefined> {
  const key = buildSnapshotKey(scope, params)
  const memCached = memoryCache.get<PublicSnapshotRecord<T>>(key)
  if (memCached) {
    return Date.now() - memCached.cached_at >= ttl ? undefined : cloneSnapshotData(memCached.data)
  }

  const idbCached = await idbGet<PublicSnapshotRecord<T>>(STORES.META, key)
  const currentMemCached = memoryCache.get<PublicSnapshotRecord<T>>(key)
  const cached = currentMemCached ?? idbCached
  if (!cached || Date.now() - cached.cached_at >= ttl) return undefined

  if (!currentMemCached) {
    memoryCache.set(key, cached, CACHE_TTL.MEMORY_EXTENDED)
  }
  return cloneSnapshotData(cached.data)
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

  memoryCache.set(key, record, CACHE_TTL.MEMORY_EXTENDED)
  await idbSet(STORES.META, record)
  schedulePublicSnapshotPrune()
}

export async function deletePublicSnapshot(scope: string, params: object = {}): Promise<void> {
  const key = buildSnapshotKey(scope, params)
  memoryCache.delete(key)
  await idbDelete(STORES.META, key)
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    if (publicSnapshotPruneTimer) {
      clearTimeout(publicSnapshotPruneTimer)
      publicSnapshotPruneTimer = null
    }
  })
}
