import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prefetchPopularContent, recordAccess } from '../smartPrefetch'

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

function recentPost(resourceId: string) {
  return {
    id: `post-${resourceId}`,
    type: 'post',
    resourceId,
    accessCount: 3,
    lastAccess: Date.now(),
  }
}

beforeEach(() => {
  vi.resetAllMocks()
})

describe('access history', () => {
  it('counts concurrent visits and averages their durations separately for each resource', async () => {
    const records = new Map<string, unknown>()
    mocks.mutate.mockImplementation(
      async (_store: string, key: string, update: (record: unknown) => unknown) => {
        records.set(key, update(records.get(key)))
        return true
      }
    )

    await Promise.all([
      recordAccess('post', 'a', 100),
      recordAccess('author', 'a'),
      recordAccess('post', 'a', 200),
      recordAccess('post', 'a', 600),
    ])

    expect(records.get('post-a')).toEqual({
      id: 'post-a',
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

  it('does not prune history when the access write fails', async () => {
    mocks.mutate.mockResolvedValue(false)
    await recordAccess('post', 'a')
    expect(mocks.prune).not.toHaveBeenCalled()
  })
})

describe('popular content prefetch', () => {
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
    mocks.readHistory.mockResolvedValue([recentPost('first'), recentPost('second')])
    mocks.prefetchDetail.mockImplementationOnce(async () => {
      current = false
    })

    await prefetchPopularContent(() => current)

    expect(mocks.prefetchDetail.mock.calls.map(([postId]) => postId)).toEqual(['first'])
  })
})
