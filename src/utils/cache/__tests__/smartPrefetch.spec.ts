import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prefetchPopularContent } from '../smartPrefetch'

const mocks = vi.hoisted(() => ({ readHistory: vi.fn(), prefetchDetail: vi.fn() }))

vi.mock('../idb', () => ({ idbGetAll: mocks.readHistory, STORES: { ACCESS_HISTORY: 'history' } }))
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
  mocks.readHistory.mockReset()
  mocks.prefetchDetail.mockReset()
})

describe('popular content prefetch', () => {
  it('counts only available details when some tasks skip or fail', async () => {
    mocks.readHistory.mockResolvedValue(['ready', 'skipped', 'failed'].map(recentPost))
    mocks.prefetchDetail
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockRejectedValueOnce(new Error('Unavailable'))

    const result = await prefetchPopularContent(() => true)

    expect(mocks.prefetchDetail).toHaveBeenCalledTimes(3)
    expect(result).toEqual({ prefetched: 1, skipped: 2 })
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

  it.each([false, true])(
    'stops after a session change during a detail request (failed: %s)',
    async (failed) => {
      let current = true
      mocks.readHistory.mockResolvedValue([
        { ...recentPost('first'), accessCount: 4, lastAccess: Date.now() - 1000 },
        recentPost('second'),
      ])
      mocks.prefetchDetail.mockImplementationOnce(async () => {
        current = false
        if (failed) throw new Error('Expired')
        return true
      })

      const result = await prefetchPopularContent(() => current)

      expect(result).toEqual({ prefetched: 0, skipped: 0 })
      expect(mocks.prefetchDetail.mock.calls.map(([postId]) => postId)).toEqual(['first'])
    }
  )
})
