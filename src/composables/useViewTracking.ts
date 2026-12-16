import { historyService } from '@/api'
import { captureAuthSessionSnapshot, createAuthSessionOperation } from '@/services/authSessionScope'
import {
  captureViewRecordScope,
  hasViewedPost,
  isViewRecordScopeCurrent,
  markPostAsViewed,
} from '@/utils/cache/viewRecords'

export { cleanupViewRecords } from '@/utils/cache/viewRecords'

const inFlightViews = new Set<string>()

export async function trackPostView(postId: string, isAuthenticated: boolean): Promise<void> {
  if (!isAuthenticated) return

  const session = captureAuthSessionSnapshot()
  if (!session.principalId) return

  const scope = captureViewRecordScope(session.principalId)
  const inFlightKey = `${session.epoch}:${scope.generation}:${session.principalId}:${postId}`
  if (inFlightViews.has(inFlightKey)) return

  const operation = createAuthSessionOperation(session.principalId)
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
}
