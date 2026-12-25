import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { withHistoryViewTracking } from '@/services/historyViewTracking'
import { captureViewRecordScope } from '@/utils/cache/viewRecords'

const clientMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../client', () => ({
  apiClient: {
    get: clientMocks.get,
    post: clientMocks.post,
    delete: clientMocks.delete,
  },
}))

vi.mock('@/utils/cache/idb', () => ({
  STORES: { META: 'meta' },
  idbGetAllKeys: async () => [],
  idbDeleteMany: async () => {},
}))

import { historyService } from '../historyService'

describe('historyService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('records browsing with the existing arguments and suppresses error toasts by default', async () => {
    await historyService.recordBrowsing('post', 'post-1')

    expect(clientMocks.post).toHaveBeenCalledWith(
      '/history/browsing',
      { content_type: 'post', content_uuid: 'post-1' },
      { skipErrorToast: true }
    )
  })

  it('forwards browsing cancellation without changing the recorded content options', async () => {
    const signal = new AbortController().signal

    await historyService.recordBrowsing(
      'post',
      'post-1',
      { source: 'explore', duration_seconds: 0 },
      { signal }
    )

    expect(clientMocks.post).toHaveBeenCalledWith(
      '/history/browsing',
      {
        content_type: 'post',
        content_uuid: 'post-1',
        source: 'explore',
        duration_seconds: 0,
      },
      { skipErrorToast: true, signal }
    )
  })

  it('builds cursor-based browsing history queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    await historyService.getBrowsingHistory(
      {
        limit: 18,
        cursor: 'history-cursor-1',
        content_type: 'post',
        include_preview: true,
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/history/browsing?limit=18&cursor=history-cursor-1&content_type=post&include_preview=true',
      { skipErrorToast: true }
    )
  })

  it('forwards component-owned error handling when clearing browsing history', async () => {
    await historyService.clearBrowsingHistory({ skipErrorToast: true })

    expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/history/browsing', {
      skipErrorToast: true,
    })
  })

  it('releases new view tracking when a waiting browsing history clear is cancelled', async () => {
    transitionAuthSessionScope('user-a')
    const tracking = Promise.withResolvers<void>()
    const activeTrack = withHistoryViewTracking('user-a', () => tracking.promise)
    const controller = new AbortController()
    clientMocks.delete.mockImplementationOnce(
      (_endpoint: string, config?: { signal?: AbortSignal }) => {
        config?.signal?.throwIfAborted()
        return Promise.resolve()
      }
    )
    let clearError: unknown
    const activeClear = historyService
      .clearBrowsingHistory({ signal: controller.signal, skipErrorToast: true })
      .catch((error: unknown) => {
        clearError = error
      })
    const nextTrackStarted = vi.fn(async () => {})
    const nextTrack = withHistoryViewTracking('user-a', nextTrackStarted)

    try {
      expect(nextTrackStarted).not.toHaveBeenCalled()
      controller.abort()
      await flushPromises()

      expect(clearError).toMatchObject({ name: 'AbortError' })
      expect(clientMocks.delete).not.toHaveBeenCalled()
      expect(nextTrackStarted).toHaveBeenCalledOnce()
    } finally {
      tracking.resolve()
      await Promise.allSettled([activeTrack, activeClear, nextTrack])
      transitionAuthSessionScope(null)
      clientMocks.delete.mockReset()
    }
  })

  it('builds cursor-based profile history queries', async () => {
    vi.mocked(clientMocks.get)
      .mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })
      .mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })
      .mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })

    await historyService.getMyComments(
      {
        limit: 11,
        cursor: 'comments-cursor-1',
      },
      { skipErrorToast: true }
    )
    await historyService.getMyLikes(
      {
        limit: 12,
        cursor: 'likes-cursor-1',
      },
      { skipErrorToast: true }
    )
    await historyService.getMyCommentFavorites(
      {
        limit: 13,
        cursor: 'favorites-cursor-1',
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenNthCalledWith(
      1,
      '/history/my-comments?limit=11&cursor=comments-cursor-1',
      { skipErrorToast: true }
    )
    expect(clientMocks.get).toHaveBeenNthCalledWith(
      2,
      '/history/my-likes?limit=12&cursor=likes-cursor-1',
      { skipErrorToast: true }
    )
    expect(clientMocks.get).toHaveBeenNthCalledWith(
      3,
      '/history/my-comment-favorites?limit=13&cursor=favorites-cursor-1',
      { skipErrorToast: true }
    )
  })

  it('forwards search recording cancellation without changing the payload or error handling', async () => {
    const signal = new AbortController().signal
    await historyService.recordSearch('editorial', 'posts', 0, { tab: 'posts' }, { signal })

    expect(clientMocks.post).toHaveBeenCalledExactlyOnceWith(
      '/history/search',
      { query: 'editorial', search_type: 'posts', result_count: 0, filters: { tab: 'posts' } },
      { skipErrorToast: true, signal }
    )
  })

  it.each(['search', 'all'] as const)(
    'clears %s history after pending searches and before later searches',
    async (scope) => {
      transitionAuthSessionScope('user-a')
      const viewScope = captureViewRecordScope('user-a')
      const firstWrite = Promise.withResolvers<void>()
      const deletion = Promise.withResolvers<void>()
      const saved: string[] = []
      clientMocks.post.mockImplementation(async (_url: string, body: { query: string }) => {
        if (body.query === 'before') await firstWrite.promise
        saved.push(body.query)
      })
      clientMocks.delete.mockImplementationOnce(async () => {
        await deletion.promise
        saved.length = 0
      })
      const before = historyService.recordSearch('before')
      const clear =
        scope === 'all' ? historyService.clearAllHistory() : historyService.clearSearchHistory()
      const after = historyService.recordSearch('after')
      const trackView = vi.fn(async () => {})
      const view = withHistoryViewTracking('user-a', trackView)
      try {
        await flushPromises()
        expect.soft(clientMocks.delete).not.toHaveBeenCalled()
        expect.soft(trackView).toHaveBeenCalledTimes(scope === 'all' ? 0 : 1)
        firstWrite.resolve()
        await before
        await flushPromises()
        expect(clientMocks.delete).toHaveBeenCalledOnce()
        expect(clientMocks.delete.mock.calls[0]?.[0]).toBe('/history/' + scope)
        expect.soft(clientMocks.post).toHaveBeenCalledTimes(1)
        deletion.resolve()
        await Promise.all([clear, after, view])
        expect(trackView).toHaveBeenCalledOnce()
        expect(saved).toEqual(['after'])
        expect(captureViewRecordScope('user-a').generation).toBe(
          viewScope.generation + (scope === 'all' ? 1 : 0)
        )
      } finally {
        firstWrite.resolve()
        deletion.resolve()
        await Promise.allSettled([before, clear, after, view])
        transitionAuthSessionScope(null)
        clientMocks.post.mockReset()
        clientMocks.delete.mockReset()
      }
    }
  )

  it('drops queued searches on cancellation or session change without blocking another account', async () => {
    transitionAuthSessionScope('user-a')
    const deletion = Promise.withResolvers<void>()
    clientMocks.delete.mockReturnValueOnce(deletion.promise)
    const clearing = historyService.clearSearchHistory()
    const caller = new AbortController()
    const cancelled = historyService.recordSearch('cancelled', 'posts', 0, undefined, {
      signal: caller.signal,
    })
    const stale = historyService.recordSearch('stale')
    const settled = Promise.allSettled([cancelled, stale])
    try {
      const reason = new Error('Search cancelled by caller')
      caller.abort(reason)
      transitionAuthSessionScope('user-b')
      await historyService.recordSearch('current')
      expect(clientMocks.post).toHaveBeenCalledExactlyOnceWith(
        '/history/search',
        { query: 'current', search_type: 'posts' },
        expect.objectContaining({ skipErrorToast: true })
      )
      deletion.resolve()
      await clearing
      expect(await settled).toEqual([
        { status: 'rejected', reason },
        { status: 'rejected', reason: expect.objectContaining({ name: 'AbortError' }) },
      ])
      expect(clientMocks.post).toHaveBeenCalledOnce()
    } finally {
      deletion.resolve()
      await Promise.allSettled([clearing, settled])
      transitionAuthSessionScope(null)
    }
  })

  it('forwards cancellation and error handling options for search history reads and writes', async () => {
    const config = { signal: new AbortController().signal, skipErrorToast: true }
    clientMocks.get
      .mockResolvedValueOnce({ items: null, next_cursor: null, has_more: false })
      .mockResolvedValueOnce({ top_searches: [] })

    const history = await historyService.getSearchHistory(
      { limit: 12, cursor: 'search-cursor', searchType: 'posts' },
      config
    )
    await historyService.getStats(config)
    await historyService.deleteSearchHistory('history-1', config)
    await historyService.clearSearchHistory(config)

    expect(clientMocks.get).toHaveBeenNthCalledWith(
      1,
      '/history/search?limit=12&cursor=search-cursor&search_type=posts',
      config
    )
    expect(history).toEqual({ items: [], next_cursor: null, has_more: false, suggestions: [] })
    expect(clientMocks.get).toHaveBeenNthCalledWith(2, '/history/stats', config)
    expect(clientMocks.delete).toHaveBeenNthCalledWith(1, '/history/search/history-1', config)
    expect(clientMocks.delete).toHaveBeenNthCalledWith(2, '/history/search', config)
  })
})
