import { beforeEach, describe, expect, it, vi } from 'vitest'

const clientMocks = vi.hoisted(() => ({
  get: vi.fn(),
  patch: vi.fn(),
  post: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../client', () => ({
  apiClient: {
    get: clientMocks.get,
    patch: clientMocks.patch,
    post: clientMocks.post,
    delete: clientMocks.delete,
  },
}))

import { discussionService } from '../discussionService'

describe('discussionService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('leaves deletion feedback to the current page without dropping verification', async () => {
    await discussionService.delete('discussion-1')
    expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/discussions/discussion-1', {
      verificationAction: 'delete_content',
      skipErrorToast: true,
    })
  })

  it.each([{}, { id: 'other' }, { uuid: 'other', id: 'target' }, { id: ['target'] }])(
    'rejects a discussion detail without the requested identity (%j)',
    async (data) => {
      clientMocks.get.mockResolvedValueOnce(data)
      await expect(discussionService.get('target')).rejects.toThrow()
    }
  )

  it('matches UUIDs independently of route case and keeps legacy numeric detail IDs', async () => {
    const id = '019ab001-0000-7000-8000-000000000001'
    clientMocks.get.mockResolvedValueOnce({ uuid: id, id: 42 }).mockResolvedValueOnce({ id: 42 })

    await expect(discussionService.get(id.toUpperCase())).resolves.toMatchObject({ id })
    await expect(discussionService.get('42')).resolves.toMatchObject({ id: '42' })
  })

  it('builds cursor-based discussion list queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: 'cursor-1',
      has_more: true,
    })

    await discussionService.list(
      {
        limit: 24,
        cursor: 'discussion-cursor-1',
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/discussions?limit=24&cursor=discussion-cursor-1',
      { skipErrorToast: true }
    )
  })

  it.each([
    ['missing items', { has_more: false }],
    ['missing has_more', { items: [] }],
    ['non-array items', { items: {}, has_more: false }],
    ['null item', { items: [null], has_more: false }],
    ['missing id', { items: [{ title: 'Missing ID' }], has_more: false }],
    ['blank uuid', { items: [{ uuid: '  ' }], has_more: false }],
    ['non-boolean has_more', { items: [], has_more: 'false' }],
    ['invalid next_cursor', { items: [], has_more: false, next_cursor: 1 }],
    ['non-object response', null],
  ])('rejects discussion pages with %s', async (_failure, page) => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce(page)

    await expect(discussionService.list()).rejects.toThrow('Invalid discussion page')
  })

  it.each([
    ['search', () => discussionService.search('query')],
    ['my discussions', () => discussionService.getMyDiscussions()],
    ['my comments', () => discussionService.getMyComments()],
    ['comments', () => discussionService.getComments('discussion-1')],
    ['replies', () => discussionService.getCommentReplies('comment-1')],
  ] as const)('rejects incomplete pages from %s', async (_name, load) => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({ items: [] })

    await expect(load()).rejects.toThrow('Invalid discussion page')
  })

  it('accepts empty discussion pages and normalizes legacy aliases', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({ items: [], has_more: false })

    await expect(discussionService.list()).resolves.toEqual({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [{ uuid: 'discussion-1', author: { user_id: 'user-1', username: 'reader' } }],
      has_more: false,
    })

    await expect(discussionService.list()).resolves.toMatchObject({
      items: [{ id: 'discussion-1', author: { id: 'user-1', username: 'reader' } }],
      next_cursor: null,
      has_more: false,
    })
  })

  it('builds cursor-based discussion search queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    await discussionService.search(
      'idol',
      {
        limit: 12,
        cursor: 'search-cursor-1',
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/discussions/search?limit=12&cursor=search-cursor-1&q=idol',
      { skipErrorToast: true }
    )
  })

  it('builds cursor-based my discussions queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    await discussionService.getMyDiscussions(
      {
        limit: 15,
        cursor: 'mine-cursor-1',
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith('/discussions/my?limit=15&cursor=mine-cursor-1', {
      skipErrorToast: true,
    })
  })

  it('builds cursor-based my discussion comments queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    await discussionService.getMyComments(
      {
        limit: 16,
        cursor: 'my-comments-cursor-1',
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/discussions/my-comments?limit=16&cursor=my-comments-cursor-1',
      { skipErrorToast: true }
    )
  })

  it('builds cursor-based discussion comments queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: 'cursor-1',
      has_more: true,
    })

    await discussionService.getComments(
      'discussion-1',
      {
        limit: 30,
        cursor: 'comment-cursor-1',
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/discussions/discussion-1/comments?limit=30&cursor=comment-cursor-1',
      { skipErrorToast: true }
    )
  })

  it('defaults discussion comments queries to cursor limit without page params', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    await discussionService.getComments('discussion-2')

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/discussions/discussion-2/comments?limit=20',
      undefined
    )
  })

  it('leaves reply error feedback to the submitting form and propagates the failure', async () => {
    const error = new Error('offline')
    clientMocks.post.mockRejectedValueOnce(error)
    const data = { content: 'Message', parent_id: 'parent' }

    await expect(discussionService.addComment('discussion-1', data)).rejects.toBe(error)
    expect(clientMocks.post).toHaveBeenCalledExactlyOnceWith(
      '/discussions/discussion-1/comments',
      data,
      { skipErrorToast: true }
    )
  })

  it('builds cursor-based discussion comment replies queries', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: 'cursor-2',
      has_more: true,
    })

    await discussionService.getCommentReplies(
      'comment-1',
      {
        limit: 10,
        cursor: 'reply-cursor-1',
      },
      { skipErrorToast: true }
    )

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/discussions/comments/comment-1/replies?limit=10&cursor=reply-cursor-1',
      { skipErrorToast: true }
    )
  })

  it('defaults discussion comment replies to cursor limit without page params', async () => {
    vi.mocked(clientMocks.get).mockResolvedValueOnce({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    await discussionService.getCommentReplies('comment-2')

    expect(clientMocks.get).toHaveBeenCalledWith(
      '/discussions/comments/comment-2/replies?limit=20',
      undefined
    )
  })

  it('forwards thread request options and normalizes the discussion root and replies', async () => {
    clientMocks.get.mockResolvedValueOnce({
      discussion_id: 'discussion-1',
      depth: 1,
      root_comment: { uuid: 'root', author: { name: 'Alice' }, replies_count: 3 },
      thread: [{ uuid: 'reply', parent_id: 'root', likes_count: 2 }],
    })
    const config = { signal: new AbortController().signal, skipErrorToast: true }

    const result = await discussionService.getCommentThread('discussion-1', 'reply', config)

    expect(clientMocks.get).toHaveBeenCalledExactlyOnceWith(
      '/discussions/comments/reply/thread',
      config
    )
    expect(result).toMatchObject({
      discussion_id: 'discussion-1',
      depth: 1,
      root_comment: { id: 'root', user: { username: 'Alice' }, reply_count: 3 },
      thread: [{ id: 'reply', parent_id: 'root', like_count: 2 }],
    })
  })

  it('reads a discussion thread without a separate root or request config', async () => {
    clientMocks.get.mockResolvedValueOnce({
      discussion_id: 'discussion-1',
      depth: 0,
      thread: [{ uuid: 'root' }],
    })

    const result = await discussionService.getCommentThread('discussion-1', 'root')

    expect(clientMocks.get).toHaveBeenCalledExactlyOnceWith(
      '/discussions/comments/root/thread',
      undefined
    )
    expect(result).not.toHaveProperty('root_comment')
    expect(result.thread).toMatchObject([{ id: 'root' }])
  })

  const topic = { title: 'New topic', content: 'Discussion body', category: 'general' } as const

  it('forwards cancellation and toast preferences when publishing a discussion', async () => {
    clientMocks.post.mockResolvedValueOnce({ ...topic, uuid: 'discussion-1' })
    const config = { signal: new AbortController().signal, skipErrorToast: true }
    const result = await discussionService.create(topic, config)
    expect(clientMocks.post).toHaveBeenCalledExactlyOnceWith('/discussions', topic, config)
    expect(result).toMatchObject({ ...topic, id: 'discussion-1' })
  })

  it('forwards request config when adding a discussion comment', async () => {
    vi.mocked(clientMocks.post).mockResolvedValueOnce({
      id: 'comment-1',
      content: 'reply',
    })
    const config = { signal: new AbortController().signal, skipErrorToast: true }

    await discussionService.addComment('discussion-1', { content: 'reply' }, config)

    expect(clientMocks.post).toHaveBeenCalledWith(
      '/discussions/discussion-1/comments',
      { content: 'reply' },
      config
    )
  })

  it.each([
    undefined,
    null,
    { success: true },
    { success: false },
    { id: '  ' },
    { uuid: {} },
    { id: true },
    { id: ['unexpected'] },
    { uuid: 1.5 },
  ])('rejects creation without a usable resource ID (%j)', async (response) => {
    clientMocks.post.mockResolvedValueOnce(response)
    await expect(discussionService.create(topic)).rejects.toThrow()

    clientMocks.post.mockResolvedValueOnce(response)
    await expect(discussionService.addComment('thread', { content: 'reply' })).rejects.toThrow()
    expect(clientMocks.post).toHaveBeenCalledTimes(2)
  })

  it.each([
    [{ id: 'comment-id', uuid: 'discussion-id' }, 'discussion-id', 'comment-id'],
    [{ uuid: '  uuid-only  ' }, 'uuid-only', 'uuid-only'],
    [{ id: 42 }, '42', '42'],
  ] as const)('keeps creation ID aliases and precedence (%j)', async (response, id, replyId) => {
    clientMocks.post.mockResolvedValueOnce(response)
    await expect(discussionService.create(topic)).resolves.toMatchObject({ id })

    clientMocks.post.mockResolvedValueOnce(response)
    const reply = await discussionService.addComment('thread', { content: 'reply' })
    expect(reply.id).toBe(replyId)
  })

  it('forwards deletion cancellation while retaining content verification', async () => {
    const config = { signal: new AbortController().signal, skipErrorToast: true }
    await discussionService.delete('discussion-1', config)
    expect(clientMocks.delete).toHaveBeenCalledWith('/discussions/discussion-1', {
      ...config,
      verificationAction: 'delete_content',
    })
  })

  it('forwards request config when liking and unliking a discussion comment', async () => {
    const config = { signal: new AbortController().signal, skipErrorToast: true }
    await discussionService.likeComment('comment-1', config)
    await discussionService.unlikeComment('comment-1', config)

    expect(clientMocks.post).toHaveBeenCalledWith(
      '/discussions/comments/comment-1/like',
      null,
      config
    )
    expect(clientMocks.delete).toHaveBeenCalledWith('/discussions/comments/comment-1/like', config)
  })

  it('forwards comment deletion config without overriding content verification', async () => {
    const config = { signal: new AbortController().signal, skipErrorToast: true }
    await discussionService.deleteComment('comment-1', { ...config, verificationAction: 'other' })

    expect(clientMocks.delete).toHaveBeenCalledWith('/discussions/comments/comment-1', {
      ...config,
      verificationAction: 'delete_content',
    })
  })

  it('forwards report cancellation and keeps errors owned by the reporting form', async () => {
    const signal = new AbortController().signal
    await discussionService.reportComment('comment-1', 'spam', 'duplicate', {
      signal,
      skipErrorToast: false,
    })
    expect(clientMocks.post).toHaveBeenCalledWith(
      '/discussions/comments/comment-1/report',
      { reason: 'spam', description: 'duplicate' },
      { signal, skipErrorToast: true }
    )
  })
})
