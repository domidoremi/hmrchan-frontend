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

  it('matches public UUIDs regardless of case and still accepts legacy detail IDs', async () => {
    const uuid = '01941ae0-1b8f-7000-8000-00000000000a'
    clientMocks.get.mockResolvedValueOnce({ uuid, id: 42 }).mockResolvedValueOnce({ id: 42 })

    await expect(discussionService.get(uuid.toUpperCase())).resolves.toMatchObject({ id: uuid })
    await expect(discussionService.get('42')).resolves.toMatchObject({ id: '42' })
  })

  it.each([{ id: 'another' }, { id: 'requested', uuid: 'another' }, { id: 'REQUESTED' }])(
    'rejects a different discussion in a detail response: %o',
    async (data) => {
      clientMocks.get.mockResolvedValueOnce(data)

      await expect(discussionService.get('requested')).rejects.toThrow('Invalid discussion item')
    }
  )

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

  it.each([false, true])(
    'normalizes a created discussion with optional request config (%s)',
    async (withConfig) => {
      const request = {
        title: 'Discussion title',
        content: 'Complete body',
        category: 'general' as const,
      }
      const config = withConfig
        ? { signal: new AbortController().signal, skipErrorToast: true }
        : undefined
      clientMocks.post.mockResolvedValueOnce({
        uuid: 'discussion-1',
        ...request,
        user: { user_id: 'reader-1', name: 'Reader' },
        like_count: '3',
      })

      const result = await (withConfig
        ? discussionService.create(request, config)
        : discussionService.create(request))

      expect(clientMocks.post).toHaveBeenCalledExactlyOnceWith('/discussions', request, config)
      expect(result).toMatchObject({
        id: 'discussion-1',
        ...request,
        author: { id: 'reader-1', username: 'Reader' },
        like_count: 3,
      })
    }
  )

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

  it.each([
    ['empty comment', null],
    ['missing ID', { content: 'missing' }],
    ['blank ID', { uuid: '  ' }],
    ['non-scalar ID', { id: ['comment-1'] }],
    ['different discussion', { id: 'other', discussion_id: 'discussion-2' }],
    ['invalid owner', { id: 'other', discussion_id: ['discussion-1'] }],
    ['unrelated reply', { id: 'root', replies: [{ id: 'child', discussion_id: 'discussion-2' }] }],
  ])('rejects a comment page with %s instead of accepting its cursor', async (_case, item) => {
    clientMocks.get.mockResolvedValueOnce({
      items: [{ id: 'valid' }, item],
      has_more: true,
      next_cursor: 'later',
    })

    await expect(discussionService.getComments('discussion-1')).rejects.toThrow(
      'Invalid discussion page'
    )
  })

  it('keeps legacy comment IDs and inherits omitted discussion IDs from the request', async () => {
    const id = '01941ae0-1b8f-7000-8000-00000000000a'
    clientMocks.get.mockResolvedValueOnce({
      items: [{ id: 23, discussion_id: id.toUpperCase(), replies: [{ uuid: 'child' }] }],
      has_more: false,
    })

    await expect(discussionService.getComments(id)).resolves.toMatchObject({
      items: [{ id: '23', replies: [{ id: 'child', discussion_id: id }] }],
    })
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

  describe('addComment', () => {
    const request = { content: 'A reply', parent_id: 'parent-1' }
    const response = {
      uuid: 'comment-1',
      discussion_id: 'discussion-1',
      content: request.content,
      author: { user_id: 'reader-1', name: 'Reader' },
      likes_count: '3',
      replies_count: '2',
    }
    const normalized = {
      id: 'comment-1',
      discussion_id: 'discussion-1',
      content: request.content,
      user: { id: 'reader-1', username: 'Reader' },
      like_count: 3,
      reply_count: 2,
    }

    it.each([
      null,
      { id: '', content: 'A reply' },
      { ...response, discussion_id: 'discussion-2' },
      { ...response, discussion_id: null },
      { id: 'created' },
      { ...response, content: ' \n ' },
      { ...response, content: { text: 'A reply' } },
      { ...response, parent_id: 'another' },
      { ...response, parent_id: null },
      { ...response, parent_id: ['parent-1'] },
      { ...response, uuid: request.parent_id },
    ])('does not report a successful submission for an invalid response: %o', async (data) => {
      clientMocks.post.mockResolvedValueOnce(data)

      await expect(discussionService.addComment('discussion-1', request)).rejects.toThrow(
        'Invalid discussion comment'
      )
    })

    it('rejects a nested reply returned for a new top-level comment', async () => {
      clientMocks.post.mockResolvedValueOnce({ ...response, parent_id: 'parent-1' })

      await expect(
        discussionService.addComment('discussion-1', { content: 'A reply' })
      ).rejects.toThrow('Invalid discussion comment')
    })

    it.each([
      ['01941ae0-1b8f-7000-8000-00000000000A', '01941ae0-1b8f-7000-8000-00000000000a'],
      ['42', 42],
    ] as const)(
      'matches reply receipts to %s and accepts server formatting',
      async (parent, returned) => {
        clientMocks.post.mockResolvedValueOnce({
          ...response,
          parent_id: returned,
          content: 'A reply!',
        })

        await expect(
          discussionService.addComment('discussion-1', { ...request, parent_id: parent })
        ).resolves.toMatchObject({
          ...normalized,
          parent_id: String(returned),
          content: 'A reply!',
        })
      }
    )

    it('passes through errors from the request itself', async () => {
      const failure = new Error('Request failed')
      clientMocks.post.mockRejectedValueOnce(failure)

      await expect(discussionService.addComment('discussion-1', request)).rejects.toBe(failure)
    })

    it('preserves two-argument calls and normalizes the created comment', async () => {
      clientMocks.post.mockResolvedValueOnce(response)

      const comment = await discussionService.addComment('discussion-1', request)

      expect(clientMocks.post).toHaveBeenCalledExactlyOnceWith(
        '/discussions/discussion-1/comments',
        request,
        undefined
      )
      expect(comment).toMatchObject({ ...normalized, parent_id: request.parent_id })
    })

    it('forwards request cancellation and error feedback options while normalizing the comment', async () => {
      const config = { signal: new AbortController().signal, skipErrorToast: true }
      clientMocks.post.mockResolvedValueOnce(response)

      const comment = await discussionService.addComment('discussion-1', request, config)

      expect(clientMocks.post).toHaveBeenCalledExactlyOnceWith(
        '/discussions/discussion-1/comments',
        request,
        config
      )
      expect(comment).toMatchObject(normalized)
    })
  })

  it.each([false, true])(
    'forwards optional comment like and unlike configuration (%s)',
    async (withConfig) => {
      const config = withConfig
        ? { signal: new AbortController().signal, skipErrorToast: true }
        : undefined
      await discussionService.likeComment('comment-1', config)
      await discussionService.unlikeComment('comment-1', config)
      const endpoint = '/discussions/comments/comment-1/like'
      expect(clientMocks.post).toHaveBeenCalledExactlyOnceWith(endpoint, null, config)
      expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith(endpoint, config)
    }
  )

  it('leaves discussion delete errors to the detail page while keeping content verification', async () => {
    await discussionService.delete('discussion-1')
    expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/discussions/discussion-1', {
      verificationAction: 'delete_content',
      skipErrorToast: true,
    })
  })

  it('leaves delete errors to the comment card while keeping content verification', async () => {
    await discussionService.deleteComment('comment-1')
    expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/discussions/comments/comment-1', {
      verificationAction: 'delete_content',
      skipErrorToast: true,
    })
  })

  it.each([undefined, 'existing_action'])(
    'forwards delete cancellation while retaining content verification with %s',
    async (verificationAction) => {
      const controller = new AbortController()
      const config = {
        signal: controller.signal,
        skipErrorToast: true,
        ...(verificationAction === undefined ? {} : { verificationAction }),
      }

      await discussionService.deleteComment('comment-2', config)

      expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith(
        '/discussions/comments/comment-2',
        {
          signal: controller.signal,
          skipErrorToast: true,
          verificationAction: 'delete_content',
        }
      )
      expect(config.verificationAction).toBe(verificationAction)
    }
  )

  it.each([false, true])(
    'forwards optional report request configuration (%s)',
    async (withConfig) => {
      const config = { signal: new AbortController().signal, skipErrorToast: true }
      clientMocks.post.mockResolvedValueOnce(undefined)

      await (withConfig
        ? discussionService.reportComment('comment-1', 'other', 'Report details', config)
        : discussionService.reportComment('comment-1', 'other', 'Report details'))

      expect(clientMocks.post).toHaveBeenCalledExactlyOnceWith(
        '/discussions/comments/comment-1/report',
        { reason: 'other', description: 'Report details' },
        withConfig ? config : { skipErrorToast: true }
      )
    }
  )

  it('checks the reply discussion without adding it to the wire query', async () => {
    clientMocks.get.mockResolvedValueOnce({
      items: [{ id: 'child', discussion_id: 'discussion-2' }],
      has_more: false,
    })

    await expect(
      discussionService.getCommentReplies('root', { discussionId: 'discussion-1' })
    ).rejects.toThrow('Invalid discussion page')
    expect(clientMocks.get).toHaveBeenCalledExactlyOnceWith(
      '/discussions/comments/root/replies?limit=20',
      undefined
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
})
