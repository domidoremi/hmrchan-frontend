import { idbDelete, idbGet, idbSet, STORES } from '@/utils/cache/idb'
import { historyService } from '@/api'
import { captureAuthSessionSnapshot, createAuthSessionOperation } from '@/services/authSessionScope'

const VIEW_RECORD_TTL = 7 * 24 * 60 * 60 * 1000
const pendingViews = new Set<string>()

interface ViewRecord {
  key: string
  postId: string
  viewedAt: number
}

async function hasViewed(key: string): Promise<boolean> {
  const record = await idbGet<ViewRecord>(STORES.META, key)

  if (!record) return false

  if (Date.now() - record.viewedAt > VIEW_RECORD_TTL) {
    await idbDelete(STORES.META, key)
    return false
  }

  return true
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
  const { principalId, epoch } = captureAuthSessionSnapshot()
  if (!principalId) return

  const pendingKey = `${epoch}:${postId}`
  if (pendingViews.has(pendingKey)) return

  const key = `viewed:${principalId}:${postId}`
  const operation = createAuthSessionOperation(principalId)
  pendingViews.add(pendingKey)
  try {
    if ((await hasViewed(key)) || !operation.isCurrent()) return

    await historyService.recordBrowsing('post', postId, undefined, { signal: operation.signal })
    if (operation.isCurrent()) await markAsViewed(key, postId)
  } catch {
    // Leave the visit unmarked so the next visit can retry.
  } finally {
    pendingViews.delete(pendingKey)
    operation.dispose()
  }
}

export async function cleanupViewRecords(): Promise<number> {
  try {
    const { idbGetAll: getAllRecords, idbDelete: deleteRecord } = await import('@/utils/cache/idb')
    const allRecords = await getAllRecords<ViewRecord>(STORES.META)
    const expireTime = Date.now() - VIEW_RECORD_TTL
    let cleaned = 0

    for (const record of allRecords) {
      if (record.key?.startsWith('viewed:') && record.viewedAt < expireTime) {
        await deleteRecord(STORES.META, record.key)
        cleaned++
      }
    }

    return cleaned
  } catch {
    return 0
  }
}
