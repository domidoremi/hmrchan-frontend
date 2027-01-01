import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { withHistoryViewTracking } from '@/services/historyViewTracking'
import * as viewRecords from '@/utils/cache/viewRecords'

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

  it('uses a receipt only when it identifies the requested visit', async () => {
    const postId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
    const id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    const receipt = { id, content_type: 'post', content_uuid: postId }
    for (const mismatch of [
      { id: 'invalid' },
      { content_type: 'author' },
      { content_uuid: 'another-post' },
    ]) {
      clientMocks.post.mockResolvedValueOnce({ ...receipt, ...mismatch })
      await expect(historyService.recordBrowsing('post', postId)).resolves.toBeUndefined()
    }
    clientMocks.post.mockResolvedValueOnce(receipt)
    await expect(historyService.recordBrowsing('post', postId.toUpperCase())).resolves.toBe(id)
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

  it('lets the caller handle errors when clearing only browsing history', async () => {
    await historyService.clearBrowsingHistory({ skipErrorToast: true })

    expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/history/browsing', {
      skipErrorToast: true,
    })
  })

  describe('single browsing history removal', () => {
    const historyId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    const post = { id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a337', latest: true }

    beforeEach(() => {
      transitionAuthSessionScope('reader')
      vi.spyOn(viewRecords, 'invalidateViewRecord').mockResolvedValue(undefined)
      vi.spyOn(viewRecords, 'invalidateViewRecords').mockResolvedValue(undefined)
    })
    afterEach(() => {
      transitionAuthSessionScope(null)
      vi.restoreAllMocks()
    })

    it('deletes only the row and leaves post markers intact for an author', async () => {
      await historyService.deleteBrowsingHistory(historyId, { skipErrorToast: true })
      expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/history/browsing/' + historyId, {
        skipErrorToast: true,
        signal: expect.any(AbortSignal),
      })
      expect(viewRecords.invalidateViewRecord).not.toHaveBeenCalled()
      expect(viewRecords.invalidateViewRecords).not.toHaveBeenCalled()
    })

    it('rejects invalid row IDs before sending the request', async () => {
      await expect(historyService.deleteBrowsingHistory('123', undefined, post)).rejects.toThrow(
        TypeError
      )
      expect(clientMocks.delete).not.toHaveBeenCalled()
    })

    it.each([{ status: 404 }, new Error('Offline')])(
      'propagates a failed deletion without changing markers: %j',
      async (failure) => {
        clientMocks.delete.mockRejectedValueOnce(failure)
        await expect(historyService.deleteBrowsingHistory(historyId, undefined, post)).rejects.toBe(
          failure
        )
        expect(viewRecords.invalidateViewRecord).not.toHaveBeenCalled()
        expect(viewRecords.invalidateViewRecords).not.toHaveBeenCalled()
      }
    )

    it('cancels a queued deletion when the same account signs in again', async () => {
      const visit = Promise.withResolvers<void>()
      const tracking = withHistoryViewTracking('reader', () => visit.promise)
      const removal = historyService.deleteBrowsingHistory(historyId, undefined, post)
      transitionAuthSessionScope('reader')
      visit.resolve()
      await tracking
      await expect(removal).rejects.toMatchObject({ name: 'AbortError' })
      expect(clientMocks.delete).not.toHaveBeenCalled()
    })

    it('ignores a late response after caller cancellation', async () => {
      const controller = new AbortController()
      const response = Promise.withResolvers<void>()
      clientMocks.delete.mockReturnValueOnce(response.promise)
      const removal = historyService.deleteBrowsingHistory(
        historyId,
        { signal: controller.signal },
        post
      )
      controller.abort()
      expect(clientMocks.delete.mock.calls[0]?.[1].signal.aborted).toBe(true)
      response.resolve()
      await expect(removal).rejects.toMatchObject({ name: 'AbortError' })
      expect(viewRecords.invalidateViewRecord).not.toHaveBeenCalled()
    })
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
