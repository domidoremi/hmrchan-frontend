import { idbDeleteExpired, idbGet, idbSet, STORES } from '@/utils/cache/idb'
import { historyService } from '@/api'
import { captureAuthSessionSnapshot, createAuthSessionOperation } from '@/services/authSessionScope'

const VIEW_RECORD_PREFIX = 'viewed:'
const VIEW_RECORD_TTL = 7 * 24 * 60 * 60 * 1000
const inFlightViews = new Set<string>()

interface ViewRecord {
  key: string
  postId: string
  viewedAt: number
}

async function hasViewed(key: string): Promise<boolean> {
  const record = await idbGet<ViewRecord>(STORES.META, key)
  return Boolean(record && Date.now() - record.viewedAt <= VIEW_RECORD_TTL)
}

async function markAsViewed(key: string, postId: string): Promise<void> {
  const record: ViewRecord = {
    key,
    postId,
    viewedAt: Date.now(),
  }
  await idbSet(STORES.META, record)
}

export async function trackPostView(postId: string, isAuthenticated: boolean): Promise<void> {
  if (!isAuthenticated) return

  const session = captureAuthSessionSnapshot()
  if (!session.principalId) return

  const key = `${VIEW_RECORD_PREFIX}${session.principalId}:${postId}`
  const inFlightKey = `${session.epoch}:${key}`
  if (inFlightViews.has(inFlightKey)) return

  const operation = createAuthSessionOperation(session.principalId)
  inFlightViews.add(inFlightKey)

  try {
    const viewed = await hasViewed(key)
    if (viewed || !operation.isCurrent()) return

    await historyService.recordBrowsing('post', postId, undefined, { signal: operation.signal })
    if (!operation.isCurrent()) return

    await markAsViewed(key, postId)
  } catch {
    // A later visit can retry an upload that did not complete.
  } finally {
    operation.dispose()
    inFlightViews.delete(inFlightKey)
  }
}

export function cleanupViewRecords(): Promise<number> {
  // hasViewed includes the seven-day boundary; timestamps are integer milliseconds.
  return idbDeleteExpired(STORES.META, 'viewedAt', { [VIEW_RECORD_PREFIX]: VIEW_RECORD_TTL + 1 })
}
