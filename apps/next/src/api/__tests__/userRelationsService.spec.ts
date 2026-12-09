import { beforeEach, describe, expect, it, vi } from 'vitest'

const clientMocks = vi.hoisted(() => ({
  get: vi.fn(),
}))

vi.mock('../client', () => ({
  apiClient: {
    get: clientMocks.get,
  },
}))

import { userRelationsService } from '../userRelationsService'

describe('userRelationsService', () => {
  beforeEach(() => {
    clientMocks.get.mockReset()
  })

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
