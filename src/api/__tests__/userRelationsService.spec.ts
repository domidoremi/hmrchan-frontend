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

import {
  userRelationsService,
  type UserPublicProfile,
  type UserRelation,
} from '../userRelationsService'

const relationResponse = {
  is_following: true,
  is_followed_by: false,
  is_blocking: false,
  is_blocked_by: false,
} satisfies UserRelation

const profileResponse = {
  id: 'target-user',
  username: 'alice',
  follower_count: 3,
  following_count: 4,
  created_at: '2026-04-01T00:00:00Z',
  ...relationResponse,
} satisfies UserPublicProfile

const userRequests = [
  {
    method: 'getUserProfile',
    clientMethod: 'get',
    path: '/users/target-user/public-profile',
    response: profileResponse,
  },
  {
    method: 'getRelation',
    clientMethod: 'get',
    path: '/relations/status/target-user',
    response: relationResponse,
  },
  {
    method: 'followUser',
    clientMethod: 'post',
    path: '/relations/follow/target-user',
    response: undefined,
  },
  {
    method: 'unfollowUser',
    clientMethod: 'delete',
    path: '/relations/follow/target-user',
    response: undefined,
  },
  {
    method: 'blockUser',
    clientMethod: 'post',
    path: '/relations/block/target-user',
    response: undefined,
  },
  {
    method: 'unblockUser',
    clientMethod: 'delete',
    path: '/relations/block/target-user',
    response: undefined,
  },
] as const

describe('userRelationsService', () => {
  beforeEach(() => {
    clientMocks.get.mockReset()
    clientMocks.post.mockReset()
    clientMocks.delete.mockReset()
  })

  it.each(userRequests)(
    'forwards cancellation, error handling, and response for $method',
    async ({ method, clientMethod, path, response }) => {
      const config = { signal: new AbortController().signal, skipErrorToast: true }
      const requestMock = clientMocks[clientMethod]
      requestMock.mockResolvedValue(response)

      const result = await userRelationsService[method]('target-user', config)

      expect(result).toBe(response)
      const requestArgs = clientMethod === 'post' ? [path, undefined, config] : [path, config]
      expect(requestMock).toHaveBeenCalledExactlyOnceWith(...requestArgs)
    }
  )

  it.each(userRequests)(
    'preserves calls without request config for $method',
    async ({ method, clientMethod, path, response }) => {
      const requestMock = clientMocks[clientMethod]
      requestMock.mockResolvedValue(response)

      expect(await userRelationsService[method]('target-user')).toBe(response)
      expect(requestMock).toHaveBeenCalledOnce()
      const [url, bodyOrConfig, postConfig] = requestMock.mock.calls[0] ?? []
      expect(url).toBe(path)
      expect(bodyOrConfig).toBeUndefined()
      expect(postConfig).toBeUndefined()
    }
  )

  it('builds cursor-based relation list queries', async () => {
    vi.mocked(clientMocks.get)
      .mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })
      .mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })
      .mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })

    await userRelationsService.getFollowers({ limit: 9, cursor: 'followers-cursor-1' })
    await userRelationsService.getFollowing({ limit: 10, cursor: 'following-cursor-1' })
    await userRelationsService.getBlockedUsers({ limit: 11, cursor: 'blocked-cursor-1' })

    expect(clientMocks.get.mock.calls.map(([url]) => url)).toEqual([
      '/relations/followers?limit=9&cursor=followers-cursor-1',
      '/relations/following?limit=10&cursor=following-cursor-1',
      '/relations/blocked?limit=11&cursor=blocked-cursor-1',
    ])
  })

  it.each([
    { method: 'getFollowers', path: 'followers' },
    { method: 'getFollowing', path: 'following' },
    { method: 'getBlockedUsers', path: 'blocked' },
  ] as const)('forwards cancellation and error handling for $method', async ({ method, path }) => {
    const config = { signal: new AbortController().signal, skipErrorToast: true }
    const response = { items: [], has_more: false, next_cursor: null }
    clientMocks.get.mockResolvedValue(response)

    const result = await userRelationsService[method]({ limit: 12, cursor: 'next-page' }, config)

    expect(result).toBe(response)
    expect(clientMocks.get).toHaveBeenCalledExactlyOnceWith(
      `/relations/${path}?limit=12&cursor=next-page`,
      config
    )
  })

  it('forwards cancellation and error handling for relation summaries', async () => {
    const config = { signal: new AbortController().signal, skipErrorToast: true }
    const response = { followers_count: 12, following_count: 9, blocked_count: 1 }
    clientMocks.get.mockResolvedValue(response)

    expect(await userRelationsService.getSummary(config)).toBe(response)
    expect(clientMocks.get).toHaveBeenCalledExactlyOnceWith('/relations/summary', config)
  })
})
