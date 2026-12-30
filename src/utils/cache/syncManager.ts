import { assertUuidV7String } from '@/types/publicId'
import {
  claimNextOfflineAction,
  completeClaimedAction,
  failClaimedAction,
  releaseClaimedAction,
  cleanupFailedActions,
  getQueueStats,
  setOfflineSyncFallback,
} from './offlineQueue'
import { favoriteService } from '@/api/favoriteService'
import { commentService } from '@/api/commentService'
import { postService } from '@/api/postService'
import { getSyncWorker, requestOfflineSync } from './swRegister'
import {
  publishOfflineFavoriteChange,
  type OfflineFavoriteChange,
} from '@/services/favoriteChanges'
import {
  captureAuthSessionSnapshot,
  createAuthSessionOperation,
  isAuthSessionSnapshotCurrent,
  subscribeAuthSessionScope,
} from '@/services/authSessionScope'
// ==================== Listener state ====================
let autoSyncAttached = false
let autoSyncHandler: (() => void) | null = null
let authSessionUnsubscribe: (() => void) | null = null
let removeSwSyncListener: (() => void) | null = null
const directSyncs = new Map<string, Promise<void>>()

async function triggerDirectSync(ownerId: string): Promise<void> {
  const previousSync = directSyncs.get(ownerId) ?? Promise.resolve()
  const currentSync = previousSync
    .catch(() => undefined)
    .then(() => syncOfflineActions(ownerId))
    .then(() => undefined)
  directSyncs.set(ownerId, currentSync)
  try {
    await currentSync
  } finally {
    if (directSyncs.get(ownerId) === currentSync) directSyncs.delete(ownerId)
  }
}

export async function syncOfflineActions(ownerId: string | null | undefined): Promise<{
  success: number
  failed: number
  errors: Array<{ id: string; error: string }>
}> {
  const results = {
    success: 0,
    failed: 0,
    errors: [] as Array<{ id: string; error: string }>,
  }
  if (!ownerId) return results

  const operation = createAuthSessionOperation(ownerId)
  const canReplay = () => operation.isCurrent() && navigator.onLine !== false
  try {
    const attemptedIds = new Set<string>()
    let scanFinished = false
    while (canReplay()) {
      const action = await claimNextOfflineAction(ownerId, { excludeIds: attemptedIds })
      if (!canReplay()) {
        if (action?.leaseId) await releaseClaimedAction(action.id, action.leaseId)
        break
      }
      if (!action) {
        scanFinished = true
        break
      }
      attemptedIds.add(action.id)
      const leaseId = action.leaseId
      if (!leaseId) throw new Error('Offline action claim is missing its lease')
      let favoriteChange: OfflineFavoriteChange | undefined
      try {
        switch (action.type) {
          case 'like': {
            await postService.likePost(action.resourceId, { signal: operation.signal })
            break
          }
          case 'unlike': {
            await postService.unlikePost(action.resourceId, { signal: operation.signal })
            break
          }
          case 'favorite': {
            const id = assertUuidV7String(action.resourceId, 'favorite post id')
            const item = await favoriteService.create(
              id,
              {},
              { idempotencyKey: action.idempotencyKey, signal: operation.signal }
            )
            favoriteChange = { id, saved: true, item }
            break
          }
          case 'unfavorite': {
            const id = assertUuidV7String(action.resourceId, 'favorite post id')
            const removed = await favoriteService.removeByPostId(id, { signal: operation.signal })
            favoriteChange = { id, saved: false, removed: removed !== undefined }
            break
          }
          case 'comment': {
            const rawContent = action.data?.['content']
            const content = typeof rawContent === 'string' ? rawContent.trim() : ''
            if (!content) throw new Error('[comment] Missing content')
            await commentService.createComment(
              action.resourceId,
              { content },
              { idempotencyKey: action.idempotencyKey, signal: operation.signal }
            )
            break
          }
        }
      } catch (error) {
        if (!canReplay()) {
          await releaseClaimedAction(action.id, leaseId)
          break
        }

        await failClaimedAction(action.id, leaseId)
        results.failed++
        results.errors.push({
          id: action.id,
          error:
            error instanceof Error || error instanceof DOMException
              ? error.message
              : 'Unknown error',
        })
        continue
      }

      // A confirmed write must still be committed locally if the network drops.
      if (!operation.isCurrent()) {
        await releaseClaimedAction(action.id, leaseId)
        break
      }
      const completed = await completeClaimedAction(action.id, leaseId)
      if (!completed) {
        results.failed++
        results.errors.push({
          id: action.id,
          error: 'Offline action lease was lost before completion',
        })
        continue
      }
      if (operation.isCurrent() && favoriteChange) publishOfflineFavoriteChange(favoriteChange)
      results.success++
    }

    if (scanFinished) {
      await cleanupFailedActions(ownerId)
    }
    if (!operation.isCurrent()) {
      results.failed++
      results.errors.push({ id: 'session', error: 'Authentication session changed during sync' })
    } else if (!scanFinished) {
      results.failed++
      results.errors.push({ id: 'network', error: 'Network unavailable during sync' })
    }

    return results
  } finally {
    operation.dispose()
  }
}

export function disposeAutoSync(): void {
  if (typeof window === 'undefined') return
  if (!autoSyncAttached) return

  if (autoSyncHandler) {
    window.removeEventListener('online', autoSyncHandler)
    autoSyncHandler = null
  }
  authSessionUnsubscribe?.()
  authSessionUnsubscribe = null
  setOfflineSyncFallback(null)

  autoSyncAttached = false
}

export function disposeSwSyncListener(): void {
  removeSwSyncListener?.()
  removeSwSyncListener = null
}

export async function triggerSync(ownerId: string | null | undefined): Promise<void> {
  const session = captureAuthSessionSnapshot()
  if (!ownerId || session.principalId !== ownerId) return

  const isCurrent = () => isAuthSessionSnapshotCurrent(session)
  const registered = await requestOfflineSync(isCurrent)
  if (!registered && isCurrent() && navigator.onLine !== false) {
    await triggerDirectSync(ownerId)
  }
}

export function setupAutoSync(getOwnerId: () => string | null | undefined): void {
  if (typeof window === 'undefined') return
  if (autoSyncAttached) return

  autoSyncHandler = () => {
    console.log('[Sync] Network restored, triggering sync...')
    triggerSync(getOwnerId()).catch((error: unknown) => {
      console.error('[Sync] Auto sync failed:', error)
    })
  }

  window.addEventListener('online', autoSyncHandler)
  setOfflineSyncFallback(async (ownerId) => {
    if (navigator.onLine !== false && ownerId === getOwnerId()) {
      await triggerDirectSync(ownerId)
    }
  })
  authSessionUnsubscribe = subscribeAuthSessionScope((snapshot) => {
    if (!snapshot.principalId || navigator.onLine === false) return
    void triggerSync(snapshot.principalId).catch((error: unknown) => {
      console.error('[Sync] Session startup sync failed:', error)
    })
  })
  autoSyncAttached = true

  if (navigator.onLine !== false && getOwnerId()) {
    autoSyncHandler()
  }
}

export function setupSwSyncListener(getOwnerId: () => string | null | undefined): void {
  if (typeof window === 'undefined' || removeSwSyncListener) return
  const worker = getSyncWorker()
  if (!worker) return
  const swSyncHandler = async (event: MessageEvent) => {
    const data = event.data as { type?: string } | undefined
    if (data?.type !== 'SYNC_OFFLINE_ACTIONS') return

    const replyPort = event.ports?.[0]

    try {
      const ownerId = getOwnerId()
      const session = captureAuthSessionSnapshot()
      const result = await syncOfflineActions(ownerId)
      const drained = ownerId && result.failed === 0 && (await getQueueStats(ownerId)).total === 0
      replyPort?.postMessage({
        ok: Boolean(drained) && isAuthSessionSnapshotCurrent(session),
        result,
      })
    } catch (error) {
      const message =
        error instanceof Error || error instanceof DOMException ? error.message : 'Unknown error'
      replyPort?.postMessage({ ok: false, error: message })
    }
  }

  worker.addEventListener('message', swSyncHandler)
  removeSwSyncListener = () => worker.removeEventListener('message', swSyncHandler)
}
