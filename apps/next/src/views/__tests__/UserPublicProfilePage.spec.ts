import { flushPromises, mount } from '@vue/test-utils'
import { reactive, toRefs } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserRelation } from '@/api'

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

vi.mock('@/api', () => {
  class MockApiError extends Error {}

  return {
    ApiError: MockApiError,
    userRelationsService: state.userRelationsService,
  }
})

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
      '<button :disabled="disabled" :data-loading="String(loading)" :type="type || \'button\'" @click="$emit(\'click\')"><slot /></button>',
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
    emits: ['action'],
    template: '<div class="state-indicator-stub" />',
  },
}))

import UserPublicProfilePage from '../UserPublicProfilePage.vue'

function pendingRelationAction() {
  let resolve!: () => void
  let reject!: (error: Error) => void
  const promise = new Promise<void>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

function mountPage() {
  return mount(UserPublicProfilePage, {
    global: {
      mocks: {
        $t: (key: string) => key,
      },
    },
  })
}

describe('UserPublicProfilePage', () => {
  beforeEach(() => {
    state.route = reactive({
      name: 'user-public-profile',
      params: { id: 'user-2' },
      fullPath: '/users/user-2',
    })
    state.router.push.mockReset()
    state.router.replace.mockReset()
    state.router.back.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
    state.authStore = reactive({ user: { id: 'viewer-1' }, isAuthenticated: true })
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

    expect(state.userRelationsService.getUserProfile).toHaveBeenCalledWith(
      'user-2',
      expect.objectContaining({ signal: expect.any(AbortSignal), skipErrorToast: true })
    )
    expect(state.userRelationsService.getRelation).toHaveBeenCalledWith(
      'user-2',
      expect.objectContaining({ signal: expect.any(AbortSignal), skipErrorToast: true })
    )
    expect(wrapper.text()).toContain('alice')
  })

  it('aborts old reads and reloads relation state when the viewer changes', async () => {
    const pendingRelation = Promise.withResolvers<UserRelation>()
    state.userRelationsService.getRelation
      .mockReturnValueOnce(pendingRelation.promise)
      .mockResolvedValueOnce({
        is_following: true,
        is_followed_by: false,
        is_blocking: false,
        is_blocked_by: false,
      })
    const wrapper = mountPage()
    await flushPromises()
    const profileRequest = state.userRelationsService.getUserProfile.mock.calls[0]?.[1]
    const relationRequest = state.userRelationsService.getRelation.mock.calls[0]?.[1]

    state.authStore.user = { id: 'viewer-2' }
    await flushPromises()

    expect(profileRequest?.signal.aborted).toBe(true)
    expect(relationRequest?.signal.aborted).toBe(true)
    expect(state.userRelationsService.getUserProfile).toHaveBeenCalledTimes(2)
    expect(state.userRelationsService.getRelation).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('profile.unfollowAction')

    pendingRelation.resolve({
      is_following: false,
      is_followed_by: false,
      is_blocking: true,
      is_blocked_by: false,
    })
    await flushPromises()

    expect(wrapper.text()).not.toContain('profile.relationshipBlocked')
    expect(wrapper.text()).toContain('profile.unfollowAction')
    wrapper.unmount()
  })

  it.each(['getUserProfile', 'getRelation'] as const)(
    'cancels the remaining read when %s fails and allows retry',
    async (failed) => {
      const pending = Promise.withResolvers<unknown>()
      const sibling = failed === 'getUserProfile' ? 'getRelation' : 'getUserProfile'
      state.userRelationsService[failed].mockRejectedValueOnce(new Error('Unavailable'))
      state.userRelationsService[sibling].mockReturnValueOnce(pending.promise)
      const wrapper = mountPage()

      try {
        await flushPromises()
        const signal = state.userRelationsService[sibling].mock.calls[0]?.[1]?.signal
        expect(signal?.aborted).toBe(true)
        expect(wrapper.find('.state-indicator-stub').exists()).toBe(true)
        expect(wrapper.find('.profile-hero').exists()).toBe(false)

        wrapper.findComponent({ name: 'StateIndicator' }).vm.$emit('action')
        await flushPromises()
        expect(wrapper.get('h1').text()).toBe('alice')
        expect(wrapper.find('.skeleton-stub').exists()).toBe(false)
        expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
        expect(state.userRelationsService.getUserProfile).toHaveBeenCalledTimes(2)
        expect(state.userRelationsService.getRelation).toHaveBeenCalledTimes(2)

        pending.resolve(undefined)
        await flushPromises()
        expect(wrapper.get('h1').text()).toBe('alice')
        expect(wrapper.text()).toContain('profile.followAction')
      } finally {
        pending.resolve(undefined)
        wrapper.unmount()
      }
    }
  )

  it('clears actions on logout and waits for a viewer before requesting relations again', async () => {
    const pendingBlock = Promise.withResolvers<void>()
    state.userRelationsService.blockUser.mockReturnValueOnce(pendingBlock.promise)
    const wrapper = mountPage()
    await flushPromises()
    const block = wrapper
      .findAll('button')
      .find((button) => button.text() === 'profile.blockAction')!
    await block.trigger('click')
    expect(state.userRelationsService.blockUser).toHaveBeenCalledOnce()

    state.authStore.user = null
    state.authStore.isAuthenticated = false
    await flushPromises()
    expect(wrapper.find('.profile-hero').exists()).toBe(false)
    expect(wrapper.find('.action-list').exists()).toBe(false)
    expect(state.userRelationsService.getUserProfile).toHaveBeenCalledOnce()
    expect(state.userRelationsService.getRelation).toHaveBeenCalledOnce()

    state.authStore.user = { id: 'viewer-2' }
    state.authStore.isAuthenticated = true
    await flushPromises()
    pendingBlock.resolve()
    await flushPromises()
    expect(wrapper.find('.action-list button:disabled').exists()).toBe(false)
    expect(wrapper.text()).toContain('profile.blockAction')
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(state.userRelationsService.getRelation).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('redirects when the viewer becomes the profile owner', async () => {
    const wrapper = mountPage()
    await flushPromises()

    state.authStore.user = { id: 'user-2' }
    await flushPromises()

    expect(state.router.replace).toHaveBeenCalledWith('/profile')
    wrapper.unmount()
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

  it.each(['success', 'failure'] as const)(
    'does not refresh or notify the next public profile when an earlier action returns %s',
    async (outcome) => {
      const pending = pendingRelationAction()
      state.userRelationsService.followUser.mockReturnValueOnce(pending.promise)
      const wrapper = mountPage()
      await flushPromises()
      await wrapper.get('.action-list button').trigger('click')
      expect(state.userRelationsService.followUser).toHaveBeenCalledWith('user-2', {
        skipErrorToast: true,
      })

      state.userRelationsService.getUserProfile.mockResolvedValueOnce({
        id: 'user-3',
        username: 'bob',
      })
      state.route.params.id = 'user-3'
      await flushPromises()
      expect(wrapper.get('h1').text()).toBe('bob')
      state.userRelationsService.getUserProfile.mockClear()
      state.userRelationsService.getRelation.mockClear()

      if (outcome === 'success') pending.resolve()
      else pending.reject(new Error('synthetic failure'))
      await flushPromises()

      expect(state.userRelationsService.getUserProfile).not.toHaveBeenCalled()
      expect(state.userRelationsService.getRelation).not.toHaveBeenCalled()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(wrapper.get('h1').text()).toBe('bob')
      wrapper.unmount()
    }
  )

  it('lets another profile act without releasing the pending lock on the original profile', async () => {
    const aliceFollow = pendingRelationAction()
    const bobBlock = pendingRelationAction()
    state.userRelationsService.followUser.mockReturnValueOnce(aliceFollow.promise)
    state.userRelationsService.blockUser.mockReturnValueOnce(bobBlock.promise)
    const wrapper = mountPage()
    await flushPromises()
    await wrapper.get('.action-list button').trigger('click')

    state.userRelationsService.getUserProfile.mockResolvedValueOnce({
      id: 'user-3',
      username: 'bob',
    })
    state.route.params.id = 'user-3'
    await flushPromises()
    await wrapper.get('.action-list button:last-child').trigger('click')
    expect(state.userRelationsService.blockUser).toHaveBeenCalledExactlyOnceWith('user-3', {
      skipErrorToast: true,
    })

    state.route.params.id = 'user-2'
    await flushPromises()
    await wrapper.get('.action-list button').trigger('click')
    expect(state.userRelationsService.followUser).toHaveBeenCalledExactlyOnceWith('user-2', {
      skipErrorToast: true,
    })

    bobBlock.resolve()
    await flushPromises()
    await wrapper.get('.action-list button').trigger('click')
    expect(state.userRelationsService.followUser).toHaveBeenCalledExactlyOnceWith('user-2', {
      skipErrorToast: true,
    })

    state.userRelationsService.getUserProfile.mockClear()
    aliceFollow.resolve()
    await flushPromises()
    expect(state.userRelationsService.getUserProfile).toHaveBeenCalledExactlyOnceWith('user-2', {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('profile.followSuccess')
    wrapper.unmount()
  })

  it('does not reload or report the previous viewer’s action after sign-out', async () => {
    state.authStore = reactive(state.authStore)
    const pending = pendingRelationAction()
    state.userRelationsService.blockUser.mockReturnValueOnce(pending.promise)
    const wrapper = mountPage()
    await flushPromises()
    await wrapper.get('.action-list button:last-child').trigger('click')
    expect(state.userRelationsService.blockUser).toHaveBeenCalledExactlyOnceWith('user-2', {
      skipErrorToast: true,
    })
    state.userRelationsService.getUserProfile.mockClear()
    state.userRelationsService.getRelation.mockClear()

    state.authStore.user = null
    await flushPromises()
    pending.resolve()
    await flushPromises()

    expect(wrapper.find('.action-list').exists()).toBe(false)
    expect(state.userRelationsService.getUserProfile).not.toHaveBeenCalled()
    expect(state.userRelationsService.getRelation).not.toHaveBeenCalled()
    expect(state.toastStore.success).not.toHaveBeenCalled()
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
    authWrapper.unmount()
  })

  it('resets a cached profile on id changes and ignores an earlier follow completion', async () => {
    state.route = reactive({ ...state.route, params: { ...state.route.params } })
    state.userRelationsService.getUserProfile.mockImplementation(async (id: string) => ({
      id,
      username: id,
      avatar_url: null,
      bio: 'hello',
      follower_count: 3,
      following_count: 4,
      is_following: false,
      is_followed_by: false,
      is_blocking: false,
      is_blocked_by: false,
      created_at: '2026-04-01T00:00:00Z',
    }))
    const pendingFollow = Promise.withResolvers<void>()
    state.userRelationsService.followUser.mockReturnValueOnce(pendingFollow.promise)
    const wrapper = mountPage()
    await flushPromises()

    const followButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('profile.followAction'))!
    await followButton.trigger('click')
    expect(followButton.attributes('disabled')).toBeDefined()
    const blockButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('profile.blockAction'))!
    expect(blockButton.attributes('disabled')).toBeDefined()

    state.route.params.id = 'user-3'
    await flushPromises()
    expect(wrapper.text()).toContain('user-3')
    expect(wrapper.text()).not.toContain('alice')
    expect(wrapper.text()).not.toContain('user-2')
    const newFollowButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('profile.followAction'))!
    expect(newFollowButton.attributes('data-loading')).toBe('false')
    expect(newFollowButton.attributes('disabled')).toBeUndefined()

    pendingFollow.resolve()
    await flushPromises()
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('user-3')
    expect(newFollowButton.attributes('data-loading')).toBe('false')
    expect(newFollowButton.attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it('aborts profile requests when the route id changes', async () => {
    state.route = reactive({ ...state.route, params: { ...state.route.params } })
    const pendingProfile =
      Promise.withResolvers<Awaited<ReturnType<typeof state.userRelationsService.getUserProfile>>>()
    const pendingRelation =
      Promise.withResolvers<Awaited<ReturnType<typeof state.userRelationsService.getRelation>>>()
    state.userRelationsService.getUserProfile.mockReturnValueOnce(pendingProfile.promise)
    state.userRelationsService.getRelation.mockReturnValueOnce(pendingRelation.promise)

    const wrapper = mountPage()
    await flushPromises()
    const profileRequest = state.userRelationsService.getUserProfile.mock.calls[0]?.[1]
    const relationRequest = state.userRelationsService.getRelation.mock.calls[0]?.[1]
    expect(profileRequest?.signal).toBeInstanceOf(AbortSignal)
    expect(relationRequest?.signal).toBeInstanceOf(AbortSignal)

    state.route.params.id = 'user-3'
    await flushPromises()

    expect(profileRequest.signal.aborted).toBe(true)
    expect(relationRequest.signal.aborted).toBe(true)
    wrapper.unmount()
  })

  it.each(['resolve', 'reject'] as const)(
    'does not emit action feedback when a mutation %ss after unmount',
    async (completion) => {
      const pendingFollow = Promise.withResolvers<void>()
      state.userRelationsService.followUser.mockReturnValueOnce(pendingFollow.promise)
      const wrapper = mountPage()
      await flushPromises()
      const followButton = wrapper
        .findAll('button')
        .find((button) => button.text().includes('profile.followAction'))!
      await followButton.trigger('click')
      wrapper.unmount()

      if (completion === 'resolve') pendingFollow.resolve()
      else pendingFollow.reject(new Error('Action failed after leaving'))
      await flushPromises()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('ignores an earlier action after leaving and returning to the same profile id', async () => {
    state.route = reactive({ ...state.route, params: { ...state.route.params } })
    const pendingFollow = Promise.withResolvers<void>()
    state.userRelationsService.followUser.mockReturnValueOnce(pendingFollow.promise)
    const wrapper = mountPage()
    await flushPromises()
    const followButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('profile.followAction'))!
    await followButton.trigger('click')

    state.route.name = 'discussion-detail'
    state.route.params.id = 'other-content'
    await flushPromises()
    state.route.name = 'user-public-profile'
    state.route.params.id = 'user-2'
    await flushPromises()

    pendingFollow.resolve()
    await flushPromises()
    expect(wrapper.text()).toContain('alice')
    expect(state.toastStore.success).not.toHaveBeenCalled()
    const currentFollowButton = wrapper
      .findAll('button')
      .find((button) => button.text().includes('profile.followAction'))!
    expect(currentFollowButton.attributes('data-loading')).toBe('false')
    wrapper.unmount()
  })

  it.each([
    { method: 'followUser', label: 'profile.followAction' },
    { method: 'unfollowUser', label: 'profile.unfollowAction' },
    { method: 'blockUser', label: 'profile.blockAction' },
    { method: 'unblockUser', label: 'profile.unblockAction' },
  ] as const)('owns $method error feedback and allows retry', async ({ method, label }) => {
    state.userRelationsService.getRelation.mockResolvedValueOnce({
      is_following: method === 'unfollowUser',
      is_followed_by: false,
      is_blocking: method === 'unblockUser',
      is_blocked_by: false,
    })
    const mutation = state.userRelationsService[method]
    mutation.mockRejectedValueOnce(new Error('Temporary failure')).mockResolvedValueOnce(undefined)
    const wrapper = mountPage()
    await flushPromises()
    const buttons = wrapper.findAll('.action-list button')
    const action = buttons.find((button) => button.text() === label)!

    await action.trigger('click')
    await flushPromises()
    expect(mutation).toHaveBeenCalledExactlyOnceWith('user-2', { skipErrorToast: true })
    expect(state.toastStore.error).toHaveBeenCalledOnce()
    expect(buttons).toHaveLength(2)
    for (const button of buttons) expect(button.attributes('disabled')).toBeUndefined()

    await action.trigger('click')
    await flushPromises()
    expect(mutation).toHaveBeenCalledTimes(2)
    expect(state.toastStore.success).toHaveBeenCalledOnce()
    wrapper.unmount()
  })
  it('redirects self visits across UUID casing without requesting another relation', async () => {
    state.route.params.id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a001'
    state.authStore.user = { id: state.route.params.id.toUpperCase() }
    const wrapper = mountPage()
    await flushPromises()
    expect(state.router.replace).toHaveBeenCalledWith('/profile')
    expect(state.userRelationsService.getUserProfile).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('keeps canonical response IDs on writes and refuses unrelated profile responses', async () => {
    const id = '0195fe30-6f9d-7f31-9e6f-c9a5c478a001'
    state.route.params.id = id
    state.userRelationsService.getUserProfile.mockResolvedValue({
      id: id.toUpperCase(),
      username: 'canonical',
    })
    const wrapper = mountPage()
    await flushPromises()
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'profile.followAction')!
      .trigger('click')
    await flushPromises()
    expect(state.userRelationsService.followUser).toHaveBeenCalledWith(id.toUpperCase(), {
      skipErrorToast: true,
    })
    state.route.params.id = 'another-user'
    state.userRelationsService.getUserProfile.mockResolvedValue({
      id: 'unrelated',
      username: 'wrong',
    })
    await flushPromises()
    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'profile.followAction')!
      .trigger('click')
    expect(state.userRelationsService.followUser).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
})
