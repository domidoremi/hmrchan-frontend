import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getPopularResources, prefetchPopularContent, recordAccess } from '../smartPrefetch'

interface HistoryRecord {
  id: string
  type: 'post' | 'author' | 'tag'
  resourceId: string
  accessCount: number
  lastAccess: number
  avgTimeSpent: number
}

const records = new Map<string, HistoryRecord>()
const prefetchDetail = vi.fn()

vi.mock('../idb', () => ({
  STORES: { ACCESS_HISTORY: 'access-history' },
  idbGet: vi.fn(async (_store: string, key: string) => structuredClone(records.get(key))),
  idbSet: vi.fn(async (_store: string, value: HistoryRecord) => {
    records.set(value.id, structuredClone(value))
  }),
  idbGetAll: vi.fn(async () => Array.from(records.values(), (value) => structuredClone(value))),
  idbCount: vi.fn(async () => records.size),
  idbMutate: vi.fn(
    async (
      _store: string,
      key: string,
      mutate: (value: HistoryRecord | undefined) => HistoryRecord | null | undefined
    ) => {
      const next = mutate(structuredClone(records.get(key)))
      if (next === undefined) return false
      if (next === null) records.delete(key)
      else records.set(key, structuredClone(next))
      return true
    }
  ),
}))
vi.mock('../../prefetch', () => ({
  prefetchPostDetail: (...args: unknown[]) => prefetchDetail(...args),
}))

describe('access history updates', () => {
  beforeEach(() => {
    records.clear()
    prefetchDetail.mockReset()
    vi.useFakeTimers()
  })

  afterEach(() => vi.useRealTimers())

  it.each(['new', 'existing'])('preserves concurrent visits for %s resources', async (kind) => {
    const existing = kind === 'existing'
    if (existing) {
      records.set('post-one', {
        id: 'post-one',
        type: 'post',
        resourceId: 'one',
        accessCount: 1,
        lastAccess: Date.now(),
        avgTimeSpent: 30,
      })
    }

    await Promise.all([recordAccess('post', 'one', 10), recordAccess('post', 'one', 70)])

    const history = await getPopularResources('post')
    expect(history).toHaveLength(1)
    expect(history[0]).toMatchObject({
      id: 'post-one',
      resourceId: 'one',
      accessCount: existing ? 3 : 2,
      lastAccess: Date.now(),
    })
    expect(history[0]?.avgTimeSpent).toBeCloseTo(existing ? 110 / 3 : 40)

    const prefetch = prefetchPopularContent(() => true)
    await vi.runAllTimersAsync()

    await expect(prefetch).resolves.toEqual({
      prefetched: existing ? 1 : 0,
      skipped: existing ? 0 : 1,
    })
    expect(prefetchDetail.mock.calls.map(([id]) => id)).toEqual(existing ? ['one'] : [])
  })
})
