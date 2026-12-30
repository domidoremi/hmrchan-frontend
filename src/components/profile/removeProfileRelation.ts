import { createEventHook } from '@vueuse/core'
import { userRelationsService } from '@/api'
import { publicIdKey } from '@/types/publicId'
import {
  captureAuthSessionSnapshot,
  isAuthSessionSnapshotCurrent,
} from '@/services/authSessionScope'

type RemovalMode = 'following' | 'blocked'

// A list may remount while its previous removal is still in flight.
const pendingRemovals = new Map<string, Promise<void>>()
const removed = createEventHook<[mode: RemovalMode, targetId: string]>()
export const onProfileRelationRemoved = removed.on

export function removeProfileRelation(mode: RemovalMode, targetId: string) {
  const session = captureAuthSessionSnapshot()
  const key = `${session.epoch}:${mode}:${publicIdKey(targetId)}`
  const pending = pendingRemovals.get(key)
  if (pending) return pending

  const config = { skipErrorToast: true }
  const request =
    mode === 'following'
      ? userRelationsService.unfollowUser(targetId, config)
      : userRelationsService.unblockUser(targetId, config)
  const removal = request
    .then(() => {
      if (isAuthSessionSnapshotCurrent(session)) void removed.trigger(mode, targetId)
    })
    .finally(() => {
      pendingRemovals.delete(key)
    })
  pendingRemovals.set(key, removal)
  return removal
}
