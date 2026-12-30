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

  it.each([{ id: 'another' }, { id: 'requested', uuid: 'another' }, { id: 'REQUESTED' }])(
    'rejects a different discussion in a detail response: %o',
    async (data) => {
      clientMocks.get.mockResolvedValueOnce(data)

      await expect(discussionService.get('requested')).rejects.toThrow(
        'Unexpected discussion detail'
      )
    }
  )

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

  describe('addComment', () => {
    const request = { content: 'A reply', parent_id: 'parent-1' }
    it.each([null, { id: '' }, { id: 'created', discussion_id: 'discussion-2' }])(
      'does not report a successful submission for an invalid response: %o',
      async (data) => {
        clientMocks.post.mockResolvedValueOnce(data)

        await expect(discussionService.addComment('discussion-1', request)).rejects.toThrow(
          'Invalid discussion comment'
        )
      }
    )
  })

  it('leaves delete errors to the comment card while keeping content verification', async () => {
    await discussionService.deleteComment('comment-1')
    expect(clientMocks.delete).toHaveBeenCalledExactlyOnceWith('/discussions/comments/comment-1', {
      verificationAction: 'delete_content',
      skipErrorToast: true,
    })
  })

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
})
