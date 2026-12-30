import { idbClear, idbGetAll, idbMutate, idbPruneByIndex, STORES } from './idb'
import { getRandomHex } from '../crypto'
import { prefetchPostDetail } from '../prefetch'

interface AccessRecord {
  id: string
  generation?: string
  type: 'post' | 'author' | 'tag'
  resourceId: string
  accessCount: number
  lastAccess: number
  avgTimeSpent: number
}

const ACCESS_STORE = STORES.ACCESS_HISTORY
const MAX_RECORDS = 500
const PREFETCH_THRESHOLD = 3
const RECENT_DAYS = 7

export async function recordAccess(
  type: AccessRecord['type'],
  resourceId: string,
  timeSpent: number = 0
): Promise<void> {
  await saveAccess(type, resourceId, timeSpent)
}

async function saveAccess(
  type: AccessRecord['type'],
  resourceId: string,
  timeSpent: number
): Promise<{ id: string; generation: string } | undefined> {
  const id = `${type}-${resourceId}`

  let generation: string | undefined
  const saved = await idbMutate<AccessRecord>(ACCESS_STORE, id, (existing) => {
    const count = existing?.accessCount ?? 0
    generation = existing?.generation ?? getRandomHex(16)
    return {
      id,
      generation,
      type,
      resourceId,
      accessCount: count + 1,
      lastAccess: Date.now(),
      avgTimeSpent: ((existing?.avgTimeSpent ?? 0) * count + timeSpent) / (count + 1),
    }
  })

  if (!saved || !generation) return undefined
  await idbPruneByIndex(ACCESS_STORE, 'lastAccess', MAX_RECORDS)
  return { id, generation }
}

export async function startPostVisit(resourceId: string) {
  const visit = await saveAccess('post', resourceId, 0)
  if (!visit) return undefined

  return async (elapsed: number) => {
    await idbMutate<AccessRecord>(ACCESS_STORE, visit.id, (current) => {
      // Clearing or evicting history can recreate the same key during a visit.
      if (current?.generation !== visit.generation) return undefined
      // The visit was counted with zero duration on entry.
      return { ...current, avgTimeSpent: current.avgTimeSpent + elapsed / current.accessCount }
    })
  }
}

export async function getPopularResources(
  type?: AccessRecord['type'],
  limit: number = 10
): Promise<AccessRecord[]> {
  let records = await idbGetAll<AccessRecord>(ACCESS_STORE)

  if (type) {
    records = records.filter((r) => r.type === type)
  }

  const now = Date.now()
  const cutoffTime = now - RECENT_DAYS * 24 * 60 * 60 * 1000
  records = records.filter((r) => r.lastAccess > cutoffTime)

  records.sort((a, b) => {
    const scoreA = a.accessCount * 0.7 + (a.lastAccess / now) * 0.3
    const scoreB = b.accessCount * 0.7 + (b.lastAccess / now) * 0.3
    return scoreB - scoreA
  })

  return records.slice(0, limit)
}

export async function prefetchPopularContent(isCurrent: () => boolean): Promise<{
  prefetched: number
  skipped: number
}> {
  let prefetched = 0
  let skipped = 0
  if (!isCurrent()) return { prefetched, skipped }

  const popularPosts = await getPopularResources('post', 20)

  for (const record of popularPosts) {
    if (!isCurrent()) break
    if (record.accessCount >= PREFETCH_THRESHOLD) {
      try {
        const completed = await prefetchPostDetail(record.resourceId, { canStart: isCurrent })
        if (completed) prefetched++
        else skipped++

        if (!isCurrent()) break
        await new Promise((resolve) => setTimeout(resolve, 100))
      } catch {
        skipped++
      }
    } else {
      skipped++
    }
  }

  return { prefetched, skipped }
}

export async function prefetchRelatedContent(
  currentResourceId: string,
  type: AccessRecord['type'] = 'post'
): Promise<void> {
  const history = await getPopularResources(type, 50)

  const related = history.filter((r) => r.resourceId !== currentResourceId).slice(0, 5)

  for (const record of related) {
    if (record.type === 'post') {
      try {
        await prefetchPostDetail(record.resourceId)
        await new Promise((resolve) => setTimeout(resolve, 200))
      } catch {}
    }
  }
}

export async function getAccessStats(): Promise<{
  totalRecords: number
  postAccess: number
  authorAccess: number
  avgAccessCount: number
}> {
  const records = await idbGetAll<AccessRecord>(ACCESS_STORE)

  const postRecords = records.filter((r) => r.type === 'post')
  const authorRecords = records.filter((r) => r.type === 'author')
  const totalAccessCount = records.reduce((sum, r) => sum + r.accessCount, 0)

  return {
    totalRecords: records.length,
    postAccess: postRecords.reduce((sum, r) => sum + r.accessCount, 0),
    authorAccess: authorRecords.reduce((sum, r) => sum + r.accessCount, 0),
    avgAccessCount: records.length > 0 ? totalAccessCount / records.length : 0,
  }
}

export async function clearAccessHistory(): Promise<void> {
  await idbClear(ACCESS_STORE)
}
