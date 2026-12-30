import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref, type EffectScope } from 'vue'
import { getUserAvatarUrl, refreshAvatarCache, useUserAvatar } from '../useUserAvatar'

const authMocks = vi.hoisted(() => ({ useAuthSurface: vi.fn() }))

vi.mock('@/services/authSurface', () => ({
  useAuthSurface: authMocks.useAuthSurface,
}))

const INITIAL_TIME = 1_700_000_000_000
const REFRESH_TIME = INITIAL_TIME + 1_000
const BASE_URL = 'https://app.example/'
const DEFAULT_AVATAR = '/images/expressions/sitting-sm.webp'

function getRequestUrl(url: URL): string {
  const requestUrl = new URL(url)
  requestUrl.hash = ''
  return requestUrl.href
}

describe('user avatar cache versions', () => {
  let scope: EffectScope

  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(INITIAL_TIME)
    refreshAvatarCache()
    scope = effectScope()
  })

  afterEach(() => {
    scope.stop()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it.each([
    ['a plain relative URL', '/avatars/user.png'],
    ['an HTTPS URL with a query', 'https://cdn.example/avatars/user.png?size=96&crop=square'],
    ['a relative URL with a fragment', '/avatars/user.png#portrait'],
    ['a relative URL with a query and fragment', '/avatars/user.png?size=96&crop=square#portrait'],
    ['an HTTPS URL with a fragment', 'https://cdn.example/avatars/user.png#portrait'],
    [
      'an HTTPS URL with a query and fragment',
      'https://cdn.example/avatars/user.png?size=96&crop=square#portrait',
    ],
    [
      'a relative URL with a question mark in its fragment',
      '/avatars/user.png#portrait?mode=light',
    ],
    [
      'a relative URL with a query and question mark in its fragment',
      '/avatars/user.png?size=96&crop=square#portrait?mode=light',
    ],
    [
      'an HTTPS URL with a question mark in its fragment',
      'https://cdn.example/avatars/user.png#portrait?mode=light',
    ],
    [
      'an HTTPS URL with a query and question mark in its fragment',
      'https://cdn.example/avatars/user.png?size=96&crop=square#portrait?mode=light',
    ],
  ])('refreshes %s while preserving its query and fragment', (_name, input) => {
    authMocks.useAuthSurface.mockReturnValue({ user: ref({ avatar_url: input }) })

    scope.run(() => {
      const { avatarUrl } = useUserAvatar()
      const original = new URL(input, BASE_URL)
      const before = new URL(avatarUrl.value, BASE_URL)

      vi.mocked(Date.now).mockReturnValue(REFRESH_TIME)
      refreshAvatarCache()
      const after = new URL(avatarUrl.value, BASE_URL)

      expect(after.searchParams.get('v')).toBe(String(REFRESH_TIME))
      expect(before.searchParams.get('v')).toBe(String(INITIAL_TIME))
      expect(before.hash).toBe(original.hash)
      expect(after.hash).toBe(original.hash)
      expect([...before.searchParams].filter(([key]) => key !== 'v')).toEqual([
        ...original.searchParams,
      ])
      expect([...after.searchParams].filter(([key]) => key !== 'v')).toEqual([
        ...original.searchParams,
      ])
      expect(getRequestUrl(after)).not.toBe(getRequestUrl(before))
    })
  })

  it('keeps the default avatar unversioned across refreshes', () => {
    for (const input of [null, undefined, '']) {
      expect(getUserAvatarUrl(input)).toBe(DEFAULT_AVATAR)
    }

    vi.mocked(Date.now).mockReturnValue(REFRESH_TIME)
    refreshAvatarCache()

    for (const input of [null, undefined, '']) {
      expect(getUserAvatarUrl(input)).toBe(DEFAULT_AVATAR)
    }
  })
})
