import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getPopularResources,
  prefetchPopularContent,
  recordAccess,
  startPostVisit,
} from '../smartPrefetch'

const mocks = vi.hoisted(() => ({
  readHistory: vi.fn(),
  prefetchDetail: vi.fn(),
  mutate: vi.fn(),
  prune: vi.fn(),
}))

vi.mock('../idb', () => ({
  idbGetAll: mocks.readHistory,
  idbMutate: mocks.mutate,
  idbPruneByIndex: mocks.prune,
  STORES: { ACCESS_HISTORY: 'history' },
}))
vi.mock('../../prefetch', () => ({ prefetchPostDetail: mocks.prefetchDetail }))

function recentPost(resourceId: string, lastAccess = Date.now()) {
  return {
    id: `post-${resourceId}`,
    type: 'post',
    resourceId,
    accessCount: 3,
    lastAccess,
  }
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('access history', () => {
  const records = new Map<string, unknown>()

  beforeEach(() => {
    records.clear()
    mocks.mutate.mockImplementation(
      async (_store: string, key: string, update: (record: unknown) => unknown) => {
        const next = update(records.get(key))
        if (next === undefined) return false
        records.set(key, next)
        return true
      }
    )
  })

  it('counts concurrent visits and averages their durations separately for each resource', async () => {
    await Promise.all([
      recordAccess('post', 'a', 100),
      recordAccess('author', 'a'),
      recordAccess('post', 'a', 200),
      recordAccess('post', 'a', 600),
    ])

    expect(records.get('post-a')).toEqual({
      id: 'post-a',
      generation: expect.any(String),
      type: 'post',
      resourceId: 'a',
      accessCount: 3,
      avgTimeSpent: 300,
      lastAccess: expect.any(Number),
    })
    expect(records.get('author-a')).toMatchObject({ accessCount: 1, avgTimeSpent: 0 })
    expect(mocks.prune).toHaveBeenCalledWith('history', 'lastAccess', 500)
    expect(mocks.readHistory).not.toHaveBeenCalled()
  })

  it('adds elapsed time without counting a visit twice when two visits finish out of order', async () => {
    const first = await startPostVisit('a')
    const second = await startPostVisit('a')
    expect(records.get('post-a')).toMatchObject({ accessCount: 2, avgTimeSpent: 0 })
    await second?.(2000)
    await first?.(10_000)

    expect(records.get('post-a')).toMatchObject({ accessCount: 2, avgTimeSpent: 6000 })
    expect(mocks.prune).toHaveBeenCalledTimes(2)
  })

  it('keeps earlier visits when adding elapsed time to a legacy record', async () => {
    records.set('post-a', { ...recentPost('a'), avgTimeSpent: 1000 })
    const finish = await startPostVisit('a')
    await finish?.(5000)

    expect(records.get('post-a')).toMatchObject({ accessCount: 4, avgTimeSpent: 2000 })
  })

  it('does not restore cleared history when leaving a post', async () => {
    const finish = await startPostVisit('a')
    records.clear()
    await finish?.(1000)
    expect(records.size).toBe(0)
  })

  it('does not apply an old duration to a visit recorded after clearing history', async () => {
    const finish = await startPostVisit('a')
    records.clear()
    const finishCurrent = await startPostVisit('a')

    await finish?.(10_000)
    await finishCurrent?.(2000)

    expect(records.get('post-a')).toMatchObject({ accessCount: 1, avgTimeSpent: 2000 })
  })

  it('does not prune history when the access write fails', async () => {
    mocks.mutate.mockResolvedValue(false)
    expect(await startPostVisit('a')).toBeUndefined()
    expect(mocks.prune).not.toHaveBeenCalled()
  })
})

describe('popular content prefetch', () => {
  it('keeps equally popular posts in order when the clock advances during ranking', async () => {
    let now = Date.now()
    mocks.readHistory.mockResolvedValue([recentPost('a', now), recentPost('b', now)])
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now++)
    try {
      const posts = await getPopularResources('post')
      expect(posts.map((post) => post.resourceId)).toEqual(['a', 'b'])
    } finally {
      clock.mockRestore()
    }
  })

  it('counts only completed detail loads as prefetched', async () => {
    mocks.readHistory.mockResolvedValue([
      recentPost('skipped'),
      recentPost('ready'),
      { ...recentPost('infrequent'), accessCount: 1 },
    ])
    mocks.prefetchDetail.mockResolvedValueOnce(false).mockResolvedValueOnce(true)

    expect(await prefetchPopularContent(() => true)).toEqual({ prefetched: 1, skipped: 2 })
    expect(mocks.prefetchDetail).toHaveBeenCalledTimes(2)
  })

  it('does not read browsing history for stale work', async () => {
    mocks.readHistory.mockResolvedValue([])

    await prefetchPopularContent(() => false)

    expect(mocks.readHistory).not.toHaveBeenCalled()
    expect(mocks.prefetchDetail).not.toHaveBeenCalled()
  })

  it('does not start a detail prefetch when its session changes during the history read', async () => {
    let current = true
    mocks.readHistory.mockImplementation(async () => {
      current = false
      return [recentPost('first')]
    })

    await prefetchPopularContent(() => current)

    expect(mocks.readHistory).toHaveBeenCalledTimes(1)
    expect(mocks.prefetchDetail).not.toHaveBeenCalled()
  })

  it('does not queue a second post when the session changes while the first is running', async () => {
    let current = true
    mocks.readHistory.mockResolvedValue([
      recentPost('second'),
      { ...recentPost('first'), accessCount: 4 },
    ])
    mocks.prefetchDetail.mockImplementationOnce(async () => {
      current = false
    })

    await prefetchPopularContent(() => current)

    expect(mocks.prefetchDetail.mock.calls.map(([postId]) => postId)).toEqual(['first'])
  })
})
