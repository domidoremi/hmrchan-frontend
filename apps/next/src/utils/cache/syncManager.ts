import { assertUuidV7String } from '@/types/publicId'
import {
  claimNextOfflineAction,
  completeClaimedAction,
  failClaimedAction,
  releaseClaimedAction,
  cleanupFailedActions,
  setOfflineSyncFallback,
} from './offlineQueue'
import { requestOfflineSync } from './swRegister'
import { favoriteService } from '@/api/favoriteService'
import { commentService } from '@/api/commentService'
import { postService } from '@/api/postService'
import {
  publishOfflineFavoriteChange,
  type OfflineFavoriteChange,
} from '@/services/favoriteChanges'
import { createAuthSessionOperation, subscribeAuthSessionScope } from '@/services/authSessionScope'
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
      if (!action) {
        scanFinished = true
        break
      }
      if (!canReplay()) {
        if (action.leaseId) await releaseClaimedAction(action.id, action.leaseId)
        break
      }
      attemptedIds.add(action.id)
      try {
        const leaseId = action.leaseId
        if (!leaseId) throw new Error('Offline action claim is missing its lease')
        let handledAsFailure = false
        let favoriteChange: OfflineFavoriteChange | undefined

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
              {
                idempotencyKey: action.idempotencyKey,
                signal: operation.signal,
              }
            )
            favoriteChange = { id, saved: true, item }
            break
          }
          case 'unfavorite': {
            const id = assertUuidV7String(action.resourceId, 'favorite post id')
            const removed = await favoriteService.removeByPostId(id, { signal: operation.signal })
            favoriteChange = { id, saved: false, removed }
            break
          }
          case 'comment':
            {
              const rawContent = action.data?.['content']
              const content = typeof rawContent === 'string' ? rawContent.trim() : ''
              if (!content) {
                await failClaimedAction(action.id, leaseId)
                handledAsFailure = true
                results.failed++
                results.errors.push({
                  id: action.id,
                  error: '[comment] Missing content',
                })
                break
              }
              await commentService.createComment(
                action.resourceId,
                { content },
                { idempotencyKey: action.idempotencyKey, signal: operation.signal }
              )
            }
            break
        }

        if (!handledAsFailure) {
          // A confirmed write must be committed even if the network has since dropped.
          if (!operation.isCurrent()) {
            await releaseClaimedAction(action.id, leaseId)
            break
          }
          const completed = await completeClaimedAction(action.id, leaseId)
          if (!completed) throw new Error('Offline action lease was lost before completion')
          results.success++
          if (favoriteChange && operation.isCurrent()) publishOfflineFavoriteChange(favoriteChange)
        }
      } catch (error) {
        if (!canReplay()) {
          if (action.leaseId) await releaseClaimedAction(action.id, action.leaseId)
          break
        }

        if (action.leaseId) {
          await failClaimedAction(action.id, action.leaseId)
        }
        results.failed++
        results.errors.push({
          id: action.id,
          error: error instanceof Error ? error.message : 'Unknown error',
        })
      }
    }

    if (!operation.isCurrent()) {
      results.failed++
      results.errors.push({ id: 'session', error: 'Authentication session changed during sync' })
    } else if (!scanFinished) {
      results.failed++
      results.errors.push({ id: 'network', error: 'Network unavailable during sync' })
    } else {
      await cleanupFailedActions(ownerId)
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
  if (!ownerId) return
  if (!(await requestOfflineSync())) await triggerDirectSync(ownerId)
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
    if (navigator.onLine && ownerId === getOwnerId()) await triggerDirectSync(ownerId)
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
  const swSyncHandler = async (event: MessageEvent) => {
    const data = event.data as { type?: string } | undefined
    if (data?.type !== 'SYNC_OFFLINE_ACTIONS') return

    const replyPort = event.ports?.[0]

    try {
      const ownerId = getOwnerId()
      const result = await syncOfflineActions(ownerId)
      replyPort?.postMessage({ ok: Boolean(ownerId) && result.failed === 0, result })
    } catch (error) {
      const message =
        error instanceof Error || error instanceof DOMException ? error.message : 'Unknown error'
      replyPort?.postMessage({ ok: false, error: message })
    }
  }

  try {
    const worker = navigator.serviceWorker
    if (!worker) return
    worker.addEventListener('message', swSyncHandler)
    removeSwSyncListener = () => worker.removeEventListener('message', swSyncHandler)
  } catch (error) {
    console.warn('[Sync] Service worker listener unavailable:', error)
  }
}
