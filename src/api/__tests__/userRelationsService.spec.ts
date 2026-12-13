import { beforeEach, describe, expect, it, vi } from 'vitest'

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

import { userRelationsService } from '../userRelationsService'

describe('userRelationsService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('builds cursor-based relation list queries', async () => {
    vi.mocked(clientMocks.get)
      .mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })
      .mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })
      .mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })

    await userRelationsService.getFollowers({ limit: 9, cursor: 'followers-cursor-1' })
    await userRelationsService.getFollowing({ limit: 10, cursor: 'following-cursor-1' })
    await userRelationsService.getBlockedUsers({ limit: 11, cursor: 'blocked-cursor-1' })

    expect(clientMocks.get).toHaveBeenNthCalledWith(
      1,
      '/relations/followers?limit=9&cursor=followers-cursor-1',
      undefined
    )
    expect(clientMocks.get).toHaveBeenNthCalledWith(
      2,
      '/relations/following?limit=10&cursor=following-cursor-1',
      undefined
    )
    expect(clientMocks.get).toHaveBeenNthCalledWith(
      3,
      '/relations/blocked?limit=11&cursor=blocked-cursor-1',
      undefined
    )
  })

  it.each([
    { method: 'getFollowers', path: '/relations/followers?limit=20' },
    { method: 'getFollowing', path: '/relations/following?limit=20' },
    { method: 'getBlockedUsers', path: '/relations/blocked?limit=20' },
  ] as const)('forwards cancellation and error ownership for $method', async ({ method, path }) => {
    const config = { signal: new AbortController().signal, skipErrorToast: true }

    await userRelationsService[method]({}, config)

    expect(clientMocks.get).toHaveBeenCalledExactlyOnceWith(path, config)
  })

  it('forwards summary cancellation and error ownership', async () => {
    const config = { signal: new AbortController().signal, skipErrorToast: true }

    await userRelationsService.getSummary(config)

    expect(clientMocks.get).toHaveBeenCalledExactlyOnceWith('/relations/summary', config)
  })

  it.each([
    { method: 'followUser', path: '/relations/follow/target-user' },
    { method: 'blockUser', path: '/relations/block/target-user' },
  ] as const)(
    'forwards $method options without adding a request body',
    async ({ method, path }) => {
      const config = { skipErrorToast: true }

      await userRelationsService[method]('target-user')
      await userRelationsService[method]('target-user', config)

      expect(clientMocks.post).toHaveBeenNthCalledWith(1, path, undefined, undefined)
      expect(clientMocks.post).toHaveBeenNthCalledWith(2, path, undefined, config)
    }
  )

  it.each([
    { method: 'unfollowUser', path: '/relations/follow/target-user' },
    { method: 'unblockUser', path: '/relations/block/target-user' },
  ] as const)(
    'preserves default and caller-owned error handling for $method',
    async ({ method, path }) => {
      const config = { skipErrorToast: true }

      await userRelationsService[method]('target-user')
      await userRelationsService[method]('target-user', config)

      expect(clientMocks.delete).toHaveBeenNthCalledWith(1, path, undefined)
      expect(clientMocks.delete).toHaveBeenNthCalledWith(2, path, config)
    }
  )
})
