import { userRelationsService } from '@/api'
import { captureAuthSessionSnapshot } from '@/services/authSessionScope'

// A list may remount while its previous removal is still in flight.
const pendingRemovals = new Map<string, Promise<void>>()

export function removeProfileRelation(mode: 'following' | 'blocked', targetId: string) {
  const key = `${captureAuthSessionSnapshot().epoch}:${mode}:${targetId}`
  const pending = pendingRemovals.get(key)
  if (pending) return pending

  const config = { skipErrorToast: true }
  const request =
    mode === 'following'
      ? userRelationsService.unfollowUser(targetId, config)
      : userRelationsService.unblockUser(targetId, config)
  const removal = request.finally(() => {
    pendingRemovals.delete(key)
  })
  pendingRemovals.set(key, removal)
  return removal
}
