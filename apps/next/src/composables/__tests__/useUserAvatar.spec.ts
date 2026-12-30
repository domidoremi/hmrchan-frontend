import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getUserAvatarUrl, refreshAvatarCache } from '../useUserAvatar'

const version = 1700000000000
const origin = 'https://example.test'

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(version)
  refreshAvatarCache()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('user avatar cache version', () => {
  it.each([
    '/images/avatar.webp',
    '/images/avatar.webp?size=96',
    '/images/avatar.svg#portrait',
    'https://example.test/avatar.svg?size=96#portrait',
    '/api/avatar.svg#portrait?crop=square',
  ])('adds the version to the request query while preserving %s', (source) => {
    const original = new URL(source, origin)
    const avatar = new URL(getUserAvatarUrl(source), origin)

    expect(avatar.origin).toBe(original.origin)
    expect(avatar.pathname).toBe(original.pathname)
    expect(avatar.hash).toBe(original.hash)
    expect(avatar.searchParams.get('v')).toBe(String(version))
    for (const [key, value] of original.searchParams) {
      expect(avatar.searchParams.get(key)).toBe(value)
    }
  })

  it('changes the network resource after refreshing an avatar with a fragment', () => {
    const source = '/images/avatar.svg#portrait'
    const first = new URL(getUserAvatarUrl(source), origin)
    vi.mocked(Date.now).mockReturnValue(version + 1)
    refreshAvatarCache()
    const refreshed = new URL(getUserAvatarUrl(source), origin)

    first.hash = ''
    refreshed.hash = ''
    expect(refreshed.href).not.toBe(first.href)
  })
})
