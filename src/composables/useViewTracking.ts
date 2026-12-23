import {
  idbDeleteExpired,
  idbDeleteMany,
  idbGet,
  idbGetAllKeys,
  idbMutate,
  STORES,
} from '@/utils/cache/idb'
import { historyService } from '@/api'
import {
  captureAuthSessionSnapshot,
  createAuthSessionOperation,
  type AuthSessionOperation,
} from '@/services/authSessionScope'

const VIEW_RECORD_TTL = 7 * 24 * 60 * 60 * 1000
const pendingViews = new Map<string, AuthSessionOperation>()
const pendingClears = new Map<string, Promise<void>>()

interface ViewRecord {
  key: string
  postId: string
  viewedAt: number
}

function viewRecordPrefix(principalId: string): string {
  return `viewed:${encodeURIComponent(principalId)}:`
}

async function deleteViewRecords(principalId: string): Promise<void> {
  const prefix = viewRecordPrefix(principalId)
  const keys = await idbGetAllKeys(STORES.META)
  await idbDeleteMany(
    STORES.META,
    keys.filter((key) => typeof key === 'string' && key.startsWith(prefix))
  )
}

export async function clearViewRecords(principalId: string): Promise<void> {
  for (const operation of pendingViews.values()) {
    if (operation.snapshot.principalId === principalId) operation.abort()
  }

  const pending = pendingClears.get(principalId)
  if (pending) return pending

  const clearing = deleteViewRecords(principalId)
  pendingClears.set(principalId, clearing)
  try {
    await clearing
  } finally {
    pendingClears.delete(principalId)
  }
}

async function hasViewed(key: string): Promise<boolean> {
  const record = await idbGet<ViewRecord>(STORES.META, key)
  if (!record || !Number.isFinite(record.viewedAt)) return false
  const elapsed = Date.now() - record.viewedAt
  return elapsed >= 0 && elapsed <= VIEW_RECORD_TTL
}

async function markAsViewed(
  key: string,
  postId: string,
  operation: AuthSessionOperation
): Promise<void> {
  const record: ViewRecord = {
    key,
    postId,
    viewedAt: Date.now(),
  }
  await idbMutate<ViewRecord>(STORES.META, key, () => (operation.isCurrent() ? record : undefined))
}

export async function trackPostView(postId: string, isAuthenticated: boolean): Promise<void> {
  if (!isAuthenticated) return
  const { principalId } = captureAuthSessionSnapshot()
  if (!principalId) return

  const key = viewRecordPrefix(principalId) + postId
  if (pendingViews.get(key)?.isCurrent()) return

  const operation = createAuthSessionOperation(principalId)
  pendingViews.set(key, operation)
  try {
    const clearing = pendingClears.get(principalId)
    if (clearing) {
      await clearing
      if (!operation.isCurrent()) return
    }
    if ((await hasViewed(key)) || !operation.isCurrent()) return

    await historyService.recordBrowsing('post', postId, undefined, { signal: operation.signal })
    if (operation.isCurrent()) await markAsViewed(key, postId, operation)
  } catch {
    // Leave the visit unmarked so the next visit can retry.
  } finally {
    if (pendingViews.get(key) === operation) pendingViews.delete(key)
    operation.dispose()
  }
}

export async function cleanupViewRecords(): Promise<number> {
  // hasViewed still accepts a marker at exactly seven days.
  return idbDeleteExpired(STORES.META, 'viewedAt', VIEW_RECORD_TTL, 'viewed:', 'exclusive')
}
