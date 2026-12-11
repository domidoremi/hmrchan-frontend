import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { reactive, toRefs } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

enableAutoUnmount(afterEach)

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
    emits: ['action'],
    template: '<div class="state-indicator-stub" />',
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

    expect(state.userRelationsService.getUserProfile).toHaveBeenCalledWith('user-2')
    expect(state.userRelationsService.getRelation).toHaveBeenCalledWith('user-2')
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

    expect(state.userRelationsService.followUser).toHaveBeenCalledWith('user-2')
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
      expect(state.userRelationsService[method]).toHaveBeenCalledExactlyOnceWith('user-2')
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
})
