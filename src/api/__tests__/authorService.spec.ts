import { beforeEach, describe, expect, it, vi } from 'vitest'

const clientMocks = vi.hoisted(() => ({
  get: vi.fn(),
}))

vi.mock('../client', () => ({
  apiClient: {
    get: clientMocks.get,
  },
}))

import { authorService } from '../authorService'

describe('authorService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([null, {}, { id: 'author-two' }, { id: 'AUTHOR-ONE' }])(
    'rejects detail responses that do not identify the requested author: %j',
    async (response) => {
      clientMocks.get.mockResolvedValueOnce(response)
      await expect(authorService.getAuthor('author-one')).rejects.toThrow('Invalid author item')
    }
  )

  it('keeps the requested UUID spelling for avatar lookups without mutating the response', async () => {
    const id = '018f7d9f-7a22-7c8d-9b11-2d8c0e8c7a10'
    const response = { id: id.toUpperCase(), username: 'writer' }
    const config = { signal: new AbortController().signal }
    clientMocks.get.mockResolvedValueOnce(response)

    await expect(authorService.getAuthor(id, config)).resolves.toEqual({ ...response, id })
    expect(clientMocks.get).toHaveBeenCalledExactlyOnceWith(`/authors/${id}`, config)
    expect(response.id).toBe(id.toUpperCase())
  })

  it('does not silently turn invalid author pages into empty or complete lists', async () => {
    clientMocks.get
      .mockResolvedValueOnce({ items: null, has_more: false })
      .mockResolvedValueOnce({ items: [], has_more: 'false', next_cursor: 'next' })

    await expect(authorService.listAuthors()).rejects.toThrow('Invalid feed page')
    await expect(authorService.listAuthorPosts('author-1')).rejects.toThrow('Invalid feed page')
  })

  const author = { id: 'first', username: 'reader', platform: 'youtube', is_verified: false }

  it.each([
    { username: null },
    { platform: 1 },
    { is_verified: 'false' },
    { is_verified: undefined },
    { avatar_url: { path: '/image' } },
    { display_name: [] },
    { name: true },
    { description: 5 },
  ])(
    'rejects the entire continuation when an author card has invalid fields: %j',
    async (fields) => {
      clientMocks.get.mockResolvedValueOnce({
        items: [author, { ...author, id: 'second', ...fields }],
        has_more: false,
      })
      await expect(authorService.listAuthors({ cursor: 'next' })).rejects.toThrow(
        'Invalid author item'
      )
    }
  )

  it('keeps a legacy first page with nullable author presentation fields', async () => {
    const items = [{ ...author, display_name: null, avatar_url: null, description: null }]
    clientMocks.get.mockResolvedValueOnce({ items })
    await expect(authorService.listAuthors()).resolves.toEqual({
      items,
      next_cursor: null,
      has_more: false,
    })
  })

  it('builds cursor-based author list queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: 'cursor-2',
      has_more: true,
    })

    await authorService.listAuthors(
      {
        cursor: 'cursor-1',
        limit: 24,
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith('/authors?limit=24&cursor=cursor-1', {
      skipErrorToast: true,
    })
  })

  it('rejects malformed post card fields on an author page', async () => {
    clientMocks.get.mockResolvedValueOnce({ items: [{ id: 'one', platform: 42 }] })
    await expect(authorService.listAuthorPosts('author-1')).rejects.toThrow('Invalid post item')
  })

  it('builds cursor-based author post queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    await authorService.listAuthorPosts(
      'author-1',
      {
        cursor: 'post-cursor-1',
        limit: 18,
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/authors/author-1/posts?cursor=post-cursor-1&limit=18',
      { skipErrorToast: true }
    )
  })
})
