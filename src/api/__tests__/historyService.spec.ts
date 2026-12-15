import { beforeEach, describe, expect, it, vi } from 'vitest'

const clientMocks = vi.hoisted(() => ({
  get: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../client', () => ({
  apiClient: {
    get: clientMocks.get,
    delete: clientMocks.delete,
  },
}))

import { historyService } from '../historyService'

describe('historyService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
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

  it('forwards cancellation config for search history and stats', async () => {
    const config = { signal: new AbortController().signal, skipErrorToast: true }
    vi.mocked(clientMocks.get)
      .mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false, suggestions: [] })
      .mockResolvedValueOnce({ top_searches: [] })

    await historyService.getSearchHistory({ limit: 12 }, config)
    await historyService.getStats(config)

    expect(clientMocks.get).toHaveBeenNthCalledWith(1, '/history/search?limit=12', config)
    expect(clientMocks.get).toHaveBeenNthCalledWith(2, '/history/stats', config)
  })

  it('forwards cancellation and error handling for search history changes', async () => {
    const config = { signal: new AbortController().signal, skipErrorToast: true }
    await historyService.deleteSearchHistory('item-1', config)
    await historyService.clearSearchHistory(config)

    expect(clientMocks.delete).toHaveBeenNthCalledWith(1, '/history/search/item-1', config)
    expect(clientMocks.delete).toHaveBeenNthCalledWith(2, '/history/search', config)
  })
})
