import { idbDeleteExpired, STORES } from '@/utils/cache/idb'
import { publicIdKey } from '@/types/publicId'
import { withHistoryViewTracking } from '@/services/historyViewTracking'
import {
  captureViewRecordScope,
  hasViewedPost,
  invalidateViewRecords,
  isViewRecordScopeCurrent,
  markPostAsViewedAtomically,
} from '@/utils/cache/viewRecords'
import { historyService } from '@/api'
import {
  captureAuthSessionSnapshot,
  createAuthSessionOperation,
  isAuthSessionSnapshotCurrent,
  type AuthSessionOperation,
} from '@/services/authSessionScope'

const VIEW_RECORD_TTL = 7 * 24 * 60 * 60 * 1000
const pendingViews = new Map<string, AuthSessionOperation>()
const pendingClears = new Map<string, Promise<void>>()

export async function clearViewRecords(principalId: string): Promise<void> {
  for (const operation of pendingViews.values()) {
    if (operation.snapshot.principalId === principalId) operation.abort()
  }

  const pending = pendingClears.get(principalId)
  if (pending) return pending

  const clearing = invalidateViewRecords(principalId)
  pendingClears.set(principalId, clearing)
  try {
    await clearing
  } finally {
    pendingClears.delete(principalId)
  }
}

export async function trackPostView(postId: string, isAuthenticated: boolean): Promise<void> {
  if (!isAuthenticated) return
  const session = captureAuthSessionSnapshot()
  const { principalId } = session
  if (!principalId) return

  const scope = captureViewRecordScope(principalId)
  try {
    await withHistoryViewTracking(principalId, async () => {
      if (!isAuthSessionSnapshotCurrent(session) || !isViewRecordScopeCurrent(scope)) return
      // Join concurrent visits only after any intervening removal has finished.
      const key = `${session.epoch}:${scope.generation}:${principalId}:${publicIdKey(postId)}`
      if (pendingViews.get(key)?.isCurrent()) return

      const operation = createAuthSessionOperation(principalId)
      pendingViews.set(key, operation)
      try {
        const clearing = pendingClears.get(principalId)
        if (clearing) {
          await clearing
          if (!operation.isCurrent()) return
        }
        if (
          (await hasViewedPost(scope, postId)) ||
          !operation.isCurrent() ||
          !isViewRecordScopeCurrent(scope)
        )
          return
        const historyId = await historyService.recordBrowsing('post', postId, undefined, {
          signal: operation.signal,
        })
        if (operation.isCurrent() && isViewRecordScopeCurrent(scope)) {
          await markPostAsViewedAtomically(scope, postId, operation.isCurrent, historyId)
        }
      } finally {
        if (pendingViews.get(key) === operation) pendingViews.delete(key)
        operation.dispose()
      }
    })
  } catch {
    // Leave the visit unmarked so the next visit can retry.
  }
}

export async function cleanupViewRecords(): Promise<number> {
  // hasViewed still accepts a marker at exactly seven days.
  return idbDeleteExpired(STORES.META, 'viewedAt', VIEW_RECORD_TTL, 'viewed:', 'exclusive')
}
