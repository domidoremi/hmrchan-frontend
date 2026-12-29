import { publicIdKey } from '@/types/publicId'
import { QUEUE_ORDER_INDEX } from './idbSchema'
import { registerOfflineSync } from './swRegister'
import {
  idbAddDurable,
  idbDelete,
  idbDeleteByField,
  idbFindLast,
  idbGet,
  idbGetAll,
  idbMutate,
  idbSet,
  idbUpdateFirst,
  STORES,
} from './idb'

export interface OfflineAction {
  id: string
  idempotencyKey: string
  ownerId: string
  type: 'like' | 'unlike' | 'favorite' | 'unfavorite' | 'comment'
  resourceId: string
  data?: Record<string, unknown>
  timestamp: number
  retryCount: number
  status: 'pending' | 'syncing' | 'failed'
  leaseId?: string
  leaseExpiresAt?: number
}

const QUEUE_STORE = STORES.OFFLINE_QUEUE
const MAX_RETRY = 3
export const OFFLINE_ACTION_LEASE_MS = 2 * 60 * 1000
let fallbackIdSequence = 0

function createOfflineActionId(type: OfflineAction['type'], resourceId: string): string {
  const timestamp = Date.now()
  const suffix =
    globalThis.crypto?.randomUUID?.() ??
    `${timestamp}-${(fallbackIdSequence = (fallbackIdSequence + 1) % Number.MAX_SAFE_INTEGER)}`

  return `${type}-${resourceId}-${timestamp}-${suffix}`
}

export async function addOfflineAction(
  type: OfflineAction['type'],
  resourceId: string,
  ownerId: string,
  data?: Record<string, unknown>,
  idempotencyKey?: string
): Promise<string> {
  if (!ownerId.trim()) {
    throw new Error('Offline actions require an authenticated owner')
  }

  const id = createOfflineActionId(type, resourceId)

  const action: OfflineAction = {
    id,
    idempotencyKey: idempotencyKey?.trim() || id,
    ownerId,
    type,
    resourceId,
    ...(data && { data }), // Only include data if defined
    timestamp: Date.now(),
    retryCount: 0,
    status: 'pending',
  }

  await idbAddDurable(QUEUE_STORE, action, QUEUE_ORDER_INDEX)
  void registerOfflineSync()

  return id
}

function isReady(action: OfflineAction, now: number): boolean {
  return (
    action.status === 'pending' ||
    action.status === 'failed' ||
    (action.status === 'syncing' &&
      (typeof action.leaseExpiresAt !== 'number' || action.leaseExpiresAt <= now))
  )
}

function getMutationGroup(action: OfflineAction): string | undefined {
  if (action.type === 'comment') return undefined
  const kind = action.type === 'like' || action.type === 'unlike' ? 'like' : 'favorite'
  return `${kind}:${publicIdKey(action.resourceId)}`
}

/** Include in-flight changes: a live lease is not a confirmation from the server. */
export async function getQueuedFavoriteChange(
  ownerId: string,
  postId: string
): Promise<'favorite' | 'unfavorite' | undefined> {
  if (typeof indexedDB === 'undefined')
    throw new DOMException('IndexedDB unavailable', 'NotSupportedError')
  const group = 'favorite:' + publicIdKey(postId)
  const latest = await idbFindLast<OfflineAction>(
    QUEUE_STORE,
    QUEUE_ORDER_INDEX,
    (action) =>
      action.ownerId === ownerId &&
      action.retryCount < MAX_RETRY &&
      getMutationGroup(action) === group,
    5000
  )
  return latest?.type === 'favorite' || latest?.type === 'unfavorite' ? latest.type : undefined
}

export async function getPendingActions(
  ownerId: string,
  now = Date.now()
): Promise<OfflineAction[]> {
  const actions = await idbGetAll<OfflineAction>(QUEUE_STORE)
  return actions
    .filter(
      (action) =>
        action.ownerId === ownerId && action.retryCount < MAX_RETRY && isReady(action, now)
    )
    .sort((a, b) => a.timestamp - b.timestamp)
}

export async function claimNextOfflineAction(
  ownerId: string,
  options: { now?: number; excludeIds?: ReadonlySet<string> } = {}
): Promise<OfflineAction | undefined> {
  if (!ownerId.trim()) return undefined

  const now = options.now ?? Date.now()
  const blockedGroups = new Set<string>()
  const leaseId = createOfflineActionId('lease' as OfflineAction['type'], ownerId)

  return idbUpdateFirst<OfflineAction>(
    QUEUE_STORE,
    (action) => {
      if (action.ownerId !== ownerId || action.retryCount >= MAX_RETRY) return false

      // A live lease or a change deferred until the next sync must not be
      // overtaken by a later change to the same post and setting.
      const group = getMutationGroup(action)
      if (!isReady(action, now) || options.excludeIds?.has(action.id)) {
        if (group) blockedGroups.add(group)
        return false
      }
      return !group || !blockedGroups.has(group)
    },
    (action) => ({
      ...action,
      status: 'syncing',
      leaseId,
      leaseExpiresAt: now + OFFLINE_ACTION_LEASE_MS,
    }),
    QUEUE_ORDER_INDEX
  )
}

export async function completeClaimedAction(id: string, leaseId: string): Promise<boolean> {
  return idbMutate<OfflineAction>(QUEUE_STORE, id, (action) => {
    if (!action || action.status !== 'syncing' || action.leaseId !== leaseId) return undefined
    return null
  })
}

export async function failClaimedAction(id: string, leaseId: string): Promise<boolean> {
  return idbMutate<OfflineAction>(QUEUE_STORE, id, (action) => {
    if (!action || action.status !== 'syncing' || action.leaseId !== leaseId) return undefined

    const nextAction = { ...action }
    delete nextAction.leaseId
    delete nextAction.leaseExpiresAt
    nextAction.status = 'failed'
    nextAction.retryCount += 1
    return nextAction
  })
}

export async function releaseClaimedAction(id: string, leaseId: string): Promise<boolean> {
  return idbMutate<OfflineAction>(QUEUE_STORE, id, (action) => {
    if (!action || action.status !== 'syncing' || action.leaseId !== leaseId) return undefined

    const nextAction = { ...action }
    delete nextAction.leaseId
    delete nextAction.leaseExpiresAt
    nextAction.status = 'pending'
    return nextAction
  })
}

export async function clearOfflineActions(ownerId: string): Promise<void> {
  if (!ownerId.trim()) return
  await idbDeleteByField(QUEUE_STORE, 'ownerId', ownerId, 5000)
}

export async function updateActionStatus(
  id: string,
  status: OfflineAction['status'],
  incrementRetry = false
): Promise<void> {
  const action = await idbGet<OfflineAction>(QUEUE_STORE, id)

  if (action) {
    action.status = status
    if (incrementRetry) {
      action.retryCount++
    }
    await idbSet(QUEUE_STORE, action)
  }
}

export async function removeAction(id: string): Promise<void> {
  await idbDelete(QUEUE_STORE, id)
}

export async function cleanupFailedActions(ownerId?: string): Promise<number> {
  const actions = await idbGetAll<OfflineAction>(QUEUE_STORE)
  let cleaned = 0

  const deletePromises = actions
    .filter((action) => action.retryCount >= MAX_RETRY && (!ownerId || action.ownerId === ownerId))
    .map((action) => idbDelete(QUEUE_STORE, action.id))

  await Promise.all(deletePromises)
  cleaned = deletePromises.length

  return cleaned
}

export async function getQueueStats(): Promise<{
  total: number
  pending: number
  failed: number
}> {
  const actions = await idbGetAll<OfflineAction>(QUEUE_STORE)

  return {
    total: actions.length,
    pending: actions.filter((a) => a.status === 'pending').length,
    failed: actions.filter((a) => a.status === 'failed').length,
  }
}

export async function hasPendingActions(): Promise<boolean> {
  const stats = await getQueueStats()
  return stats.pending > 0 || stats.failed > 0
}
