import { publicIdKey } from '@/types/publicId'
import { idbDeleteMany, idbGet, idbGetAllKeys, idbSet, STORES } from './idb'

const VIEW_RECORD_TTL = 7 * 24 * 60 * 60 * 1000
const generations = new Map<string, number>()
const pendingOperations = new Map<string, Promise<void>>()

interface ViewRecord {
  key: string
  postId: string
  viewedAt: number
}

export interface ViewRecordScope {
  readonly principalId: string
  readonly generation: number
}

function enqueue<T>(principalId: string, operation: () => Promise<T>): Promise<T> {
  const previous = pendingOperations.get(principalId) ?? Promise.resolve()
  const pending = previous.then(operation)
  const settled = pending.then(
    () => undefined,
    () => undefined
  )
  pendingOperations.set(principalId, settled)
  void settled.then(() => {
    if (pendingOperations.get(principalId) === settled) {
      pendingOperations.delete(principalId)
    }
  })
  return pending
}

export function captureViewRecordScope(principalId: string): ViewRecordScope {
  return { principalId, generation: generations.get(principalId) ?? 0 }
}

export function isViewRecordScopeCurrent(scope: ViewRecordScope): boolean {
  return (generations.get(scope.principalId) ?? 0) === scope.generation
}

function viewRecordKey(scope: ViewRecordScope, postId: string): string {
  return `viewed:${scope.principalId}:${publicIdKey(postId)}`
}

export function hasViewedPost(scope: ViewRecordScope, postId: string): Promise<boolean> {
  return enqueue(scope.principalId, async () => {
    if (!isViewRecordScopeCurrent(scope)) return false
    const record = await idbGet<ViewRecord>(STORES.META, viewRecordKey(scope, postId))
    return (
      isViewRecordScopeCurrent(scope) &&
      Boolean(record && Date.now() - record.viewedAt <= VIEW_RECORD_TTL)
    )
  })
}

export function markPostAsViewed(
  scope: ViewRecordScope,
  postId: string,
  isCurrent: () => boolean
): Promise<void> {
  return enqueue(scope.principalId, async () => {
    if (!isViewRecordScopeCurrent(scope) || !isCurrent()) return
    const record: ViewRecord = {
      key: viewRecordKey(scope, postId),
      postId,
      viewedAt: Date.now(),
    }
    await idbSet(STORES.META, record)
  })
}

export function invalidateViewRecords(principalId: string): Promise<void> {
  generations.set(principalId, (generations.get(principalId) ?? 0) + 1)
  return enqueue(principalId, async () => {
    const prefix = `viewed:${principalId}:`
    const keys = await idbGetAllKeys(STORES.META)
    await idbDeleteMany(
      STORES.META,
      keys.filter((key) => typeof key === 'string' && key.startsWith(prefix))
    )
  })
}

export async function cleanupViewRecords(): Promise<number> {
  try {
    const { idbGetAll: getAllRecords, idbMutate: mutateRecord } = await import('./idb')
    const allRecords = await getAllRecords<ViewRecord>(STORES.META)
    const expireTime = Date.now() - VIEW_RECORD_TTL
    let cleaned = 0

    for (const record of allRecords) {
      if (record.key?.startsWith('viewed:') && record.viewedAt < expireTime) {
        const deleted = await mutateRecord<ViewRecord>(STORES.META, record.key, (currentRecord) =>
          currentRecord?.key?.startsWith('viewed:') && currentRecord.viewedAt < expireTime
            ? null
            : undefined
        )
        if (deleted) cleaned++
      }
    }

    return cleaned
  } catch {
    return 0
  }
}
