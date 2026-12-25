import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { reactive, toRefs } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'
import { handleErrorResponse } from '@/api/client/error-mapping'
import { userRelationsService as realRelationsService } from '@/api/userRelationsService'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

enableAutoUnmount(afterEach)

const transport = vi.hoisted(() => ({
  get: vi.fn<(endpoint: string, config?: RequestConfig) => Promise<unknown>>(),
  post: vi.fn<(endpoint: string, data?: unknown, config?: RequestConfig) => Promise<unknown>>(),
  delete: vi.fn<(endpoint: string, config?: RequestConfig) => Promise<unknown>>(),
}))

const state = vi.hoisted(() => ({
  route: {
    name: 'user-public-profile',
    params: { id: 'user-2' },
    fullPath: '/users/user-2',
  },
  router: {
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
  },
  authStore: {
    user: null as null | { id: string },
    isAuthenticated: false,
  },
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
  userRelationsService: {
    getUserProfile: vi.fn(),
    getRelation: vi.fn(),
    followUser: vi.fn(),
    unfollowUser: vi.fn(),
    blockUser: vi.fn(),
    unblockUser: vi.fn(),
  },
}))

vi.mock('vue-router', () => ({
  useRoute: () => state.route,
  useRouter: () => state.router,
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('pinia', () => ({
  storeToRefs: <T extends object>(store: T) => toRefs(reactive(store)),
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => state.authStore,
  useToastStore: () => state.toastStore,
}))

vi.mock('@/api/client', () => ({ apiClient: transport }))

vi.mock('@/api', async () => ({
  ApiError: (await import('@/api/client/error-mapping')).ApiError,
  userRelationsService: state.userRelationsService,
}))

vi.mock('@/i18n', () => ({ default: { global: { t: (key: string) => key } } }))

vi.mock('@/stores/toast', () => ({ useToastStore: () => state.toastStore }))

vi.mock('@/utils/avatarPresentation', () => ({
  getAvatarFallbackLabel: vi.fn(() => 'A'),
  resolveAvatarSrc: vi.fn(() => '/avatar.png'),
}))

vi.mock('@/components/ui/Avatar.vue', () => ({
  default: {
    props: ['src', 'alt'],
    template: '<img class="avatar-stub" :src="src" :alt="alt" />',
  },
}))

vi.mock('@/components/ui/Button.vue', () => ({
  default: {
    props: ['loading', 'disabled', 'variant', 'size', 'type'],
    emits: ['click'],
    template:
      '<button :disabled="disabled" :data-loading="loading" :type="type || \'button\'" @click="$emit(\'click\')"><slot /></button>',
  },
}))

vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: {
    template: '<div class="skeleton-stub" />',
  },
}))

vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: {
    name: 'StateIndicator',
    props: ['description'],
    emits: ['action'],
    template: '<div class="state-indicator-stub">{{ description }}</div>',
  },
}))

import UserPublicProfilePage from '../UserPublicProfilePage.vue'

function mountPage() {
  return mount(UserPublicProfilePage, {
    global: {
      mocks: {
        $t: (key: string) => key,
      },
    },
  })
}

function relationButton(wrapper: VueWrapper, action: 'follow' | 'block') {
  return wrapper.get(
    action === 'follow' ? '.action-list button:first-child' : '.action-list button:last-child'
  )
}

describe('UserPublicProfilePage', () => {
  beforeEach(() => {
    state.route = reactive({
      ...state.route,
      name: 'user-public-profile',
      params: { id: 'user-2' },
    })
    state.route.params.id = 'user-2'
    state.route.fullPath = '/users/user-2'
    state.router.push.mockReset()
    state.router.replace.mockReset()
    state.router.back.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
    state.authStore = reactive({ user: { id: 'viewer-1' }, isAuthenticated: true })
    transitionAuthSessionScope('viewer-1')
    state.userRelationsService.getUserProfile.mockReset().mockResolvedValue({
      id: 'user-2',
      username: 'alice',
      avatar_url: null,
      bio: 'hello',
      follower_count: 3,
      following_count: 4,
      is_following: false,
      is_followed_by: false,
      is_blocking: false,
      is_blocked_by: false,
      created_at: '2026-04-01T00:00:00Z',
    })
    state.userRelationsService.getRelation.mockReset().mockResolvedValue({
      is_following: false,
      is_followed_by: false,
      is_blocking: false,
      is_blocked_by: false,
    })
    state.userRelationsService.followUser.mockReset().mockResolvedValue(undefined)
    state.userRelationsService.unfollowUser.mockReset().mockResolvedValue(undefined)
    state.userRelationsService.blockUser.mockReset().mockResolvedValue(undefined)
    state.userRelationsService.unblockUser.mockReset().mockResolvedValue(undefined)
  })

  it('loads authenticated relation-domain profile data with relation state', async () => {
    const wrapper = mountPage()
    await flushPromises()

    expect(state.userRelationsService.getUserProfile).toHaveBeenCalledWith('user-2', {
      skipErrorToast: true,
      signal: expect.any(AbortSignal),
    })
    expect(state.userRelationsService.getRelation).toHaveBeenCalledWith('user-2', {
      skipErrorToast: true,
      signal: expect.any(AbortSignal),
    })
    expect(wrapper.text()).toContain('alice')
  })

  it('shows a reverse block and prevents following that user', async () => {
    state.userRelationsService.getRelation.mockResolvedValueOnce({
      is_following: false,
      is_followed_by: false,
      is_blocking: false,
      is_blocked_by: true,
    })
    const wrapper = mountPage()
    await flushPromises()

    expect(wrapper.text()).toContain('profile.relationBlockedYou')
    const followButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('profile.followAction'))
    expect(followButton?.attributes('disabled')).toBeDefined()
    await followButton!.trigger('click')
    expect(state.userRelationsService.followUser).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('does not request another route id as a public user while cached', async () => {
    state.route = reactive(state.route)
    const wrapper = mountPage()
    await flushPromises()
    state.userRelationsService.getUserProfile.mockClear()
    state.userRelationsService.getRelation.mockClear()
    state.route.name = 'discussion-detail'
    state.route.params.id = 'discussion-one'
    await flushPromises()
    expect(state.userRelationsService.getUserProfile).not.toHaveBeenCalled()
    expect(state.userRelationsService.getRelation).not.toHaveBeenCalled()
    expect(state.router.replace).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('redirects self-profile visits and allows authenticated follow actions', async () => {
    state.route.params.id = 'viewer-1'
    const selfWrapper = mountPage()
    await flushPromises()

    expect(state.router.replace).toHaveBeenCalledWith('/profile')
    selfWrapper.unmount()

    state.route.params.id = 'user-2'
    state.route.fullPath = '/users/user-2'
    state.router.replace.mockReset()

    const authWrapper = mountPage()
    await flushPromises()

    const authFollowButton = authWrapper
      .findAll('button')
      .find((button) => button.text().includes('profile.followAction'))
    await authFollowButton!.trigger('click')
    await flushPromises()

    expect(state.userRelationsService.followUser).toHaveBeenCalledWith('user-2', {
      skipErrorToast: true,
    })
  })

  it.each(['success', 'failure'] as const)(
    'reloads relations for a new viewer and ignores an older profile %s',
    async (settle) => {
      const pending = Promise.withResolvers<object>()
      state.userRelationsService.getUserProfile.mockReturnValueOnce(pending.promise)
      const wrapper = mountPage()
      await flushPromises()
      state.userRelationsService.getRelation.mockResolvedValueOnce({
        is_following: true,
        is_followed_by: false,
        is_blocking: false,
        is_blocked_by: false,
      })
      state.authStore.user = { id: 'viewer-2' }
      await flushPromises()
      expect(state.userRelationsService.getUserProfile).toHaveBeenCalledTimes(2)
      expect(relationButton(wrapper, 'follow').text()).toBe('profile.unfollowAction')

      if (settle === 'success') pending.resolve({ id: 'user-2', username: 'Old profile' })
      else pending.reject(new Error('Previous viewer request failed'))
      await flushPromises()
      expect(wrapper.text()).toContain('alice')
      expect(wrapper.text()).not.toContain('Old profile')
      expect(relationButton(wrapper, 'follow').text()).toBe('profile.unfollowAction')
      expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    }
  )

  it('clears private relation data on sign-out without starting another read', async () => {
    const wrapper = mountPage()
    await flushPromises()
    state.authStore.user = null
    state.authStore.isAuthenticated = false
    await flushPromises()
    expect(wrapper.text()).not.toContain('alice')
    expect(wrapper.find('.action-list').exists()).toBe(false)
    expect(state.userRelationsService.getUserProfile).toHaveBeenCalledTimes(1)
  })

  it.each([
    { action: 'follow', method: 'unfollowUser', active: true, message: 'profile.unfollowSuccess' },
    { action: 'block', method: 'blockUser', active: false, message: 'profile.blockSuccess' },
    { action: 'block', method: 'unblockUser', active: true, message: 'profile.unblockSuccess' },
  ] as const)(
    'keeps the current $method action working',
    async ({ action, method, active, message }) => {
      state.userRelationsService.getRelation.mockResolvedValueOnce({
        is_following: action === 'follow' && active,
        is_followed_by: false,
        is_blocking: action === 'block' && active,
        is_blocked_by: false,
      })
      const wrapper = mountPage()
      await flushPromises()
      await relationButton(wrapper, action).trigger('click')
      await flushPromises()
      expect(state.userRelationsService[method]).toHaveBeenCalledExactlyOnceWith('user-2', {
        skipErrorToast: true,
      })
      expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith(message)
      expect(state.userRelationsService.getUserProfile).toHaveBeenCalledTimes(2)
      expect(relationButton(wrapper, action).attributes('data-loading')).toBe('false')
    }
  )

  it.each(['follow', 'block'] as const)(
    'reports a current %s failure and releases the action',
    async (action) => {
      state.userRelationsService[
        action === 'follow' ? 'followUser' : 'blockUser'
      ].mockRejectedValueOnce(new Error('Operation failed'))
      const wrapper = mountPage()
      await flushPromises()
      await relationButton(wrapper, action).trigger('click')
      await flushPromises()
      expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(relationButton(wrapper, action).attributes('data-loading')).toBe('false')
    }
  )

  it.each([
    { action: 'follow', settle: 'success' },
    { action: 'follow', settle: 'failure' },
    { action: 'block', settle: 'success' },
    { action: 'block', settle: 'failure' },
  ] as const)('ignores the previous viewer’s $action $settle', async ({ action, settle }) => {
    const pending = Promise.withResolvers<void>()
    const method = action === 'follow' ? 'followUser' : 'blockUser'
    state.userRelationsService[method].mockReturnValueOnce(pending.promise)
    const wrapper = mountPage()
    await flushPromises()
    await relationButton(wrapper, action).trigger('click')
    state.authStore.user = { id: 'viewer-2' }
    await flushPromises()
    expect(state.userRelationsService.getUserProfile).toHaveBeenCalledTimes(2)

    if (settle === 'success') pending.resolve()
    else pending.reject(new Error('Previous viewer operation failed'))
    await flushPromises()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(state.toastStore.error).not.toHaveBeenCalled()
    expect(state.userRelationsService.getUserProfile).toHaveBeenCalledTimes(2)
    expect(relationButton(wrapper, action).attributes('data-loading')).toBe('false')
  })

  it('preserves a newer action while a same-account session’s earlier action finishes', async () => {
    const older = Promise.withResolvers<void>()
    const newer = Promise.withResolvers<void>()
    state.userRelationsService.followUser
      .mockReturnValueOnce(older.promise)
      .mockReturnValueOnce(newer.promise)
    const wrapper = mountPage()
    await flushPromises()
    await relationButton(wrapper, 'follow').trigger('click')
    transitionAuthSessionScope('viewer-1')
    await flushPromises()
    expect(relationButton(wrapper, 'follow').attributes('data-loading')).toBe('false')
    await relationButton(wrapper, 'follow').trigger('click')
    expect(state.userRelationsService.followUser).toHaveBeenCalledTimes(2)

    older.resolve()
    await flushPromises()
    expect(relationButton(wrapper, 'follow').attributes('data-loading')).toBe('true')
    expect(state.toastStore.success).not.toHaveBeenCalled()
    newer.resolve()
    await flushPromises()
    expect(relationButton(wrapper, 'follow').attributes('data-loading')).toBe('false')
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('profile.followSuccess')
  })

  it.each(['follow', 'block'] as const)(
    'ignores a completed %s action after switching to a different target profile',
    async (action) => {
      const pending = Promise.withResolvers<void>()
      state.userRelationsService[
        action === 'follow' ? 'followUser' : 'blockUser'
      ].mockReturnValueOnce(pending.promise)
      const wrapper = mountPage()
      await flushPromises()
      await relationButton(wrapper, action).trigger('click')
      state.userRelationsService.getUserProfile.mockResolvedValueOnce({
        id: 'user-3',
        username: 'Next profile',
      })
      state.route.params.id = 'user-3'
      await flushPromises()
      expect(relationButton(wrapper, action).attributes('data-loading')).toBe('false')

      pending.resolve()
      await flushPromises()
      expect(wrapper.text()).toContain('Next profile')
      expect(state.userRelationsService.getUserProfile).toHaveBeenCalledTimes(2)
      expect(state.toastStore.success).not.toHaveBeenCalled()
    }
  )

  it.each([
    { action: 'follow', settle: 'success' },
    { action: 'follow', settle: 'failure' },
    { action: 'block', settle: 'success' },
    { action: 'block', settle: 'failure' },
  ] as const)('ignores a late $action $settle after unmount', async ({ action, settle }) => {
    const pending = Promise.withResolvers<void>()
    state.userRelationsService[
      action === 'follow' ? 'followUser' : 'blockUser'
    ].mockReturnValueOnce(pending.promise)
    const wrapper = mountPage()
    await flushPromises()
    await relationButton(wrapper, action).trigger('click')
    wrapper.unmount()

    if (settle === 'success') pending.resolve()
    else pending.reject(new Error('Unmounted operation failed'))
    await flushPromises()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(state.toastStore.error).not.toHaveBeenCalled()
    expect(state.userRelationsService.getUserProfile).toHaveBeenCalledTimes(1)
  })

  describe('feedback through the real relation service and error mapper', () => {
    const profileId = '019ab001-0000-7000-8000-000000000001'

    function responseFor(endpoint: string) {
      const relation = {
        is_following: false,
        is_followed_by: false,
        is_blocking: false,
        is_blocked_by: false,
      }
      if (!endpoint.startsWith('/users/')) return relation
      const id = endpoint.split('/')[2]
      return {
        ...relation,
        id,
        username: id === 'user-3' ? 'Next profile' : 'alice',
        follower_count: 3,
        following_count: 4,
        created_at: '2026-04-01T00:00:00Z',
      }
    }

    function serverFailure() {
      return new Response(JSON.stringify({ message: 'Temporary profile failure' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    beforeEach(() => {
      for (const method of [
        'getUserProfile',
        'getRelation',
        'followUser',
        'unfollowUser',
        'blockUser',
        'unblockUser',
      ] as const) {
        state.userRelationsService[method].mockImplementation(realRelationsService[method])
      }
      transport.get.mockReset().mockImplementation(async (endpoint) => responseFor(endpoint))
      transport.post.mockReset().mockResolvedValue(undefined)
      transport.delete.mockReset().mockResolvedValue(undefined)
    })

    it('redirects self visits across UUID case without loading a public relation', async () => {
      state.authStore.user = { id: profileId }
      transitionAuthSessionScope(profileId)
      state.route.params.id = profileId.toUpperCase()
      mountPage()
      await flushPromises()

      expect(state.router.replace).toHaveBeenCalledExactlyOnceWith('/profile')
      expect(transport.get).not.toHaveBeenCalled()
    })

    it.each(['follow', 'block'] as const)(
      'allows %s for an equivalent UUID profile and keeps the returned ID on writes',
      async (action) => {
        state.route.params.id = profileId.toUpperCase()
        transport.get.mockImplementation(async (url) => responseFor(url.toLowerCase()))
        const wrapper = mountPage()
        await flushPromises()

        expect(transport.get.mock.calls.map(([url]) => url)).toEqual([
          '/users/' + profileId.toUpperCase() + '/public-profile',
          '/relations/status/' + profileId.toUpperCase(),
        ])
        await relationButton(wrapper, action).trigger('click')
        await flushPromises()
        expect(transport.post).toHaveBeenCalledExactlyOnceWith(
          '/relations/' + action + '/' + profileId,
          undefined,
          { skipErrorToast: true }
        )
      }
    )

    it.each(['user-3', 'USER-2'])(
      'does not pair an unrelated profile (%s) with the requested relation and permits retry',
      async (wrongId) => {
        transport.get.mockResolvedValueOnce({
          ...responseFor('/users/user-2/public-profile'),
          id: wrongId,
          username: 'Wrong profile',
        })
        const wrapper = mountPage()
        await flushPromises()

        expect(wrapper.text()).not.toContain('Wrong profile')
        expect(wrapper.find('.action-list').exists()).toBe(false)
        expect(wrapper.get('.state-indicator-stub').text()).toBe('common.error')
        wrapper.getComponent({ name: 'StateIndicator' }).vm.$emit('action')
        await flushPromises()
        expect(wrapper.get('.profile-name').text()).toBe('alice')
        expect(relationButton(wrapper, 'follow').text()).toBe('profile.followAction')
      }
    )

    it.each(['target', 'viewer', 'renewal', 'away', 'unmount'] as const)(
      'cancels both obsolete reads on %s and gives replacement reads a live signal',
      async (transition) => {
        const older = Promise.withResolvers<void>()
        transport.get.mockImplementation(async (endpoint) => {
          await older.promise
          const response = responseFor(endpoint)
          return endpoint.startsWith('/users/')
            ? { ...response, username: 'Old profile' }
            : { ...response, is_following: true }
        })
        const wrapper = mountPage()
        await flushPromises()
        expect(transport.get).toHaveBeenCalledTimes(2)
        const signals = transport.get.mock.calls.map(([, config]) => config?.signal)
        expect(signals).toEqual([expect.any(AbortSignal), expect.any(AbortSignal)])
        expect(signals.every((signal) => !signal?.aborted)).toBe(true)

        transport.get.mockImplementation(async (endpoint) => responseFor(endpoint))
        if (transition === 'target') state.route.params.id = 'user-3'
        else if (transition === 'viewer') state.authStore.user = { id: 'viewer-2' }
        else if (transition === 'renewal') transitionAuthSessionScope('viewer-1')
        else if (transition === 'away') {
          state.route.name = 'discussion-detail'
          state.route.params.id = 'discussion-one'
        } else wrapper.unmount()
        await flushPromises()
        expect(signals.every((signal) => signal?.aborted)).toBe(true)

        older.resolve()
        await flushPromises()
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.toastStore.error).not.toHaveBeenCalled()
        expect(transport.get).toHaveBeenCalledTimes(
          transition === 'away' || transition === 'unmount' ? 2 : 4
        )
        if (transition === 'unmount') return
        expect(wrapper.text()).not.toContain('Old profile')
        expect(wrapper.find('.profile-name').exists()).toBe(transition !== 'away')
        if (transition === 'away') {
          state.route.name = 'user-public-profile'
          state.route.params.id = 'user-2'
          await flushPromises()
        }
        expect(transport.get).toHaveBeenCalledTimes(4)
        const replacements = transport.get.mock.calls.slice(2).map(([, config]) => config?.signal)
        expect(replacements).toEqual([expect.any(AbortSignal), expect.any(AbortSignal)])
        for (const signal of replacements) {
          expect(signal?.aborted).toBe(false)
          expect(signals).not.toContain(signal)
        }
        expect(wrapper.text()).toContain(transition === 'target' ? 'Next profile' : 'alice')
        expect(relationButton(wrapper, 'follow').text()).toBe('profile.followAction')
      }
    )

    it('keeps newer pending reads cancellable after older responses settle', async () => {
      const older = Promise.withResolvers<void>()
      const newer = Promise.withResolvers<void>()
      transport.get.mockImplementation(async (endpoint) => {
        await (endpoint.includes('user-2') ? older.promise : newer.promise)
        return responseFor(endpoint)
      })
      const wrapper = mountPage()
      await flushPromises()
      state.route.params.id = 'user-3'
      await flushPromises()
      const replacements = transport.get.mock.calls.slice(2).map(([, config]) => config?.signal)
      expect(replacements).toEqual([expect.any(AbortSignal), expect.any(AbortSignal)])
      older.resolve()
      await flushPromises()
      expect(replacements.every((signal) => !signal?.aborted)).toBe(true)
      expect(wrapper.find('.profile-skeleton').exists()).toBe(true)
      wrapper.unmount()
      expect(replacements.every((signal) => signal?.aborted)).toBe(true)
      newer.resolve()
      await flushPromises()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    })

    it.each(['/users/user-2/public-profile', '/relations/status/user-2'])(
      'cancels the other read when %s fails and leaves retry usable',
      async (endpoint) => {
        const failing = Promise.withResolvers<unknown>()
        const sibling = Promise.withResolvers<unknown>()
        transport.get.mockImplementation((url) =>
          url === endpoint ? failing.promise : sibling.promise
        )
        const wrapper = mountPage()
        await flushPromises()
        const signals = transport.get.mock.calls.map(([, config]) => config?.signal)
        expect(signals).toEqual([expect.any(AbortSignal), expect.any(AbortSignal)])
        failing.reject(new Error('Read failed'))
        await flushPromises()
        expect(signals.every((signal) => signal?.aborted)).toBe(true)
        expect(wrapper.get('.state-indicator-stub').text()).toBe('common.error')
        expect(state.toastStore.error).not.toHaveBeenCalled()

        transport.get.mockImplementation(async (url) => responseFor(url))
        wrapper.getComponent({ name: 'StateIndicator' }).vm.$emit('action')
        await flushPromises()
        expect(transport.get).toHaveBeenCalledTimes(4)
        const replacements = transport.get.mock.calls.slice(2).map(([, config]) => config?.signal)
        expect(replacements).toEqual([expect.any(AbortSignal), expect.any(AbortSignal)])
        expect(replacements.every((signal) => !signal?.aborted)).toBe(true)
        sibling.reject(new DOMException('Aborted', 'AbortError'))
        await flushPromises()
        expect(replacements.every((signal) => !signal?.aborted)).toBe(true)
        expect(wrapper.text()).toContain('alice')
        expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
      }
    )

    it.each([
      { resource: 'profile', endpoint: '/users/user-2/public-profile' },
      { resource: 'relation', endpoint: '/relations/status/user-2' },
    ])('suppresses an old $resource failure after switching target', async ({ endpoint }) => {
      const pending = Promise.withResolvers<Response>()
      transport.get.mockImplementation((url, config) =>
        url === endpoint
          ? pending.promise.then((response) =>
              handleErrorResponse(response, config?.skipErrorToast)
            )
          : Promise.resolve(responseFor(url))
      )
      const wrapper = mountPage()
      await flushPromises()
      state.route.params.id = 'user-3'
      await flushPromises()
      expect(wrapper.text()).toContain('Next profile')

      pending.resolve(serverFailure())
      await flushPromises()

      expect(wrapper.text()).toContain('Next profile')
      expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
      expect(state.toastStore.error).not.toHaveBeenCalled()
    })

    it.each([
      { resource: 'profile', endpoint: '/users/user-2/public-profile' },
      { resource: 'relation', endpoint: '/relations/status/user-2' },
    ])('keeps a current $resource failure visible in the page', async ({ endpoint }) => {
      transport.get.mockImplementation(async (url, config) =>
        url === endpoint
          ? handleErrorResponse(serverFailure(), config?.skipErrorToast)
          : responseFor(url)
      )
      const wrapper = mountPage()
      await flushPromises()

      expect(wrapper.get('.state-indicator-stub').text()).toBe('error.serverError')
      expect(state.toastStore.error).not.toHaveBeenCalled()
    })

    it.each([
      { action: 'follow', transition: 'current' },
      { action: 'follow', transition: 'target' },
      { action: 'follow', transition: 'unmount' },
      { action: 'block', transition: 'current' },
      { action: 'block', transition: 'target' },
      { action: 'block', transition: 'unmount' },
    ] as const)(
      'reports a $action failure only for the current view after $transition',
      async ({ action, transition }) => {
        const pending = Promise.withResolvers<Response>()
        transport.post.mockImplementation((_endpoint, _data, config) =>
          pending.promise.then((response) => handleErrorResponse(response, config?.skipErrorToast))
        )
        const wrapper = mountPage()
        await flushPromises()
        await relationButton(wrapper, action).trigger('click')
        if (transition === 'target') {
          state.route.params.id = 'user-3'
          await flushPromises()
        } else if (transition === 'unmount') {
          wrapper.unmount()
        }

        pending.resolve(serverFailure())
        await flushPromises()

        expect(state.toastStore.error.mock.calls.map(([message]) => message)).toEqual(
          transition === 'current' ? ['error.serverError'] : []
        )
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.userRelationsService.getUserProfile).toHaveBeenCalledTimes(
          transition === 'target' ? 2 : 1
        )
      }
    )
  })
})
