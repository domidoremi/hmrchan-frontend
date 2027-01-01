import { beforeEach, describe, expect, it, vi } from 'vitest'

const clientMocks = vi.hoisted(() => ({
  get: vi.fn(),
}))

vi.mock('../client', () => ({
  apiClient: {
    get: clientMocks.get,
  },
}))

import { searchService } from '../searchService'

describe('searchService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each(['searchPosts', 'searchAuthors'] as const)(
    'rejects ambiguous %s pages but keeps first-page results for cursor recovery',
    async (method) => {
      const first = { items: [{ id: 'first' }], has_more: true, next_cursor: null }
      clientMocks.get
        .mockResolvedValueOnce(first)
        .mockResolvedValueOnce({ items: [], next_cursor: 'next' })

      await expect(searchService[method]({ q: 'idol' })).resolves.toEqual(first)
      await expect(searchService[method]({ q: 'idol' })).rejects.toThrow('Invalid feed page')
    }
  )

  it('rejects malformed post card fields in search results', async () => {
    clientMocks.get.mockResolvedValueOnce({ items: [{ id: 'one', tags: 'one' }] })
    await expect(searchService.searchPosts({ q: 'idol' })).rejects.toThrow('Invalid post item')
  })

  it('builds cursor-based post search queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: 'cursor-2',
      has_more: true,
    })

    await searchService.searchPosts(
      {
        q: 'idol',
        cursor: 'cursor-1',
        limit: 24,
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith('/search/posts?q=idol&limit=24&cursor=cursor-1', {
      skipErrorToast: true,
    })
  })

  it('encodes the search term and cursor with the platform but omits feed sorting', async () => {
    clientMocks.get.mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })
    const filters = { q: 'Stage & photos', cursor: 'p+/=', platform: 'x', sort_by: 'like_count' }

    await searchService.searchPosts(filters)

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/search/posts?q=Stage+%26+photos&limit=20&cursor=p%2B%2F%3D&platform=x',
      undefined
    )
  })

  it.each([{ avatar_url: 12 }, { is_verified: 'false' }, { username: [] }])(
    'rejects malformed fields on sparse author search results: %j',
    async (fields) => {
      clientMocks.get.mockResolvedValueOnce({
        items: [{ id: 'author', ...fields }],
        has_more: false,
      })
      await expect(searchService.searchAuthors({ q: 'reader' })).rejects.toThrow(
        'Invalid author item'
      )
    }
  )

  it('builds cursor-based author search queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    await searchService.searchAuthors(
      {
        q: 'momo',
        cursor: 'author-cursor-1',
        limit: 12,
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/search/authors?q=momo&limit=12&cursor=author-cursor-1',
      { skipErrorToast: true }
    )
  })

  it.each(['direct', 'wrapped'])(
    'skips broken labels without losing valid %s suggestions',
    async (format) => {
      const first = { id: 'post-id', type: 'post', label: 'Northern lights', text: 'Aurora' }
      const last = { id: 'author-id', type: 'author', label: 'Northern' }
      const results = [first, null, { label: 42 }, {}, { label: '  ' }, last]
      clientMocks.get.mockResolvedValueOnce(
        format === 'direct' ? results : { query: 'nor', results }
      )
      await expect(searchService.getSuggestions('nor')).resolves.toEqual([first, last])
    }
  )

  it.each([false, 42, {}, '   '])(
    'falls back to the label for invalid suggestion text %j',
    async (text) => {
      const item = Object.freeze({ id: 'p', type: 'post', label: 'Northern lights', text })
      clientMocks.get.mockResolvedValueOnce([item])
      await expect(searchService.getSuggestions('nor')).resolves.toEqual([
        { ...item, text: item.label },
      ])
    }
  )

  it('requests suggestions with query, optional limit, and request config', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce([])

    await searchService.getSuggestions('idol', { limit: 8, skipErrorToast: true })

    expect(clientMocks.get).toHaveBeenCalledWith('/search/suggestions?q=idol&limit=8', {
      skipErrorToast: true,
    })
  })

  it.each(['array', 'wrapped'])(
    'keeps valid %s suggestions around malformed entries',
    async (shape) => {
      const post = { type: 'post', id: '1', label: 'Ocean', text: 'Ocean waves' }
      const author = { type: 'author', id: '1', label: 'Ocean' }
      const results = [
        post,
        null,
        { type: 'post', id: '2', label: 4 },
        { type: 'author', id: '3', label: '  ' },
        { type: 'post', id: '4' },
        { type: 'post', label: 'Missing ID' },
        { id: '5', label: 'Missing type' },
        author,
        { ...post },
      ]
      clientMocks.get.mockResolvedValueOnce(shape === 'array' ? results : { query: 'oc', results })

      await expect(searchService.getSuggestions('oc')).resolves.toEqual([post, author])
    }
  )
})
