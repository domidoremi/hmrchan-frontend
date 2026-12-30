import { historyService } from '@/api'
import {
  captureAuthSessionSnapshot,
  createAuthSessionOperation,
  isAuthSessionSnapshotCurrent,
} from '@/services/authSessionScope'
import { withHistoryViewTracking } from '@/services/historyViewTracking'
import { publicIdKey } from '@/types/publicId'
import {
  captureViewRecordScope,
  hasViewedPost,
  isViewRecordScopeCurrent,
  markPostAsViewed,
} from '@/utils/cache/viewRecords'

export {
  cleanupViewRecords,
  invalidateViewRecords as clearViewRecords,
} from '@/utils/cache/viewRecords'

const inFlightViews = new Set<string>()

export async function trackPostView(postId: string, isAuthenticated: boolean): Promise<void> {
  if (!isAuthenticated) return

  const session = captureAuthSessionSnapshot()
  const { principalId } = session
  if (!principalId) return

  await withHistoryViewTracking(principalId, async () => {
    if (!isAuthSessionSnapshotCurrent(session)) return

    const scope = captureViewRecordScope(principalId)
    const inFlightKey = `${session.epoch}:${scope.generation}:${principalId}:${publicIdKey(postId)}`
    if (inFlightViews.has(inFlightKey)) return

    const operation = createAuthSessionOperation(principalId)
    inFlightViews.add(inFlightKey)

    try {
      const viewed = await hasViewedPost(scope, postId)
      if (viewed || !operation.isCurrent() || !isViewRecordScopeCurrent(scope)) return

      await historyService.recordBrowsing('post', postId, undefined, { signal: operation.signal })
      if (!operation.isCurrent() || !isViewRecordScopeCurrent(scope)) return

      await markPostAsViewed(scope, postId, operation.isCurrent)
    } catch {
      // A later visit can retry an upload that did not complete.
    } finally {
      operation.dispose()
      inFlightViews.delete(inFlightKey)
    }
  })
}
