import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive, ref, toRefs } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CursorCollectionResponse, RequestConfig } from '@/api/client'
import type { UserListItem } from '@/api/userRelationsService'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

enableAutoUnmount(afterEach)

type ListRequest = (
  options?: { limit?: number; cursor?: string | null },
  config?: RequestConfig
) => Promise<CursorCollectionResponse<UserListItem>>

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  getFollowers: vi.fn<ListRequest>(),
  getFollowing: vi.fn<ListRequest>(),
  getBlockedUsers: vi.fn<ListRequest>(),
  getSummary: vi.fn<(config?: RequestConfig) => Promise<Record<string, unknown>>>(),
  unfollowUser: vi.fn<(userId: string, config?: RequestConfig) => Promise<void>>(),
  unblockUser: vi.fn<(userId: string, config?: RequestConfig) => Promise<void>>(),
  authStore: {
    user: {
      id: 'self-user',
    },
  },
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

const pageSize = ref(20)
const language = ref('')

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => (language.value ? `${language.value}:${key}` : key),
  }),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: state.routerPush,
  }),
}))

vi.mock('pinia', async () => {
  const actual = await vi.importActual<typeof import('pinia')>('pinia')
  return {
    ...actual,
    storeToRefs: <T extends object>(store: T) => toRefs(store),
  }
})

vi.mock('@/stores', () => {
  const authStore = reactive(state.authStore)
  return {
    useAuthStore: () => authStore,
    useToastStore: () => state.toastStore,
  }
})

vi.mock('@/api', () => {
  class MockApiError extends Error {}

  return {
    ApiError: MockApiError,
    userRelationsService: {
      getFollowers: state.getFollowers,
      getFollowing: state.getFollowing,
      getBlockedUsers: state.getBlockedUsers,
      getSummary: state.getSummary,
      unfollowUser: state.unfollowUser,
      unblockUser: state.unblockUser,
    },
  }
})

vi.mock('@/api/summaryCounts', () => ({
  normalizeRelationsSummaryCounts: vi.fn(
    (value: { followers?: number | null; following?: number | null; blocked?: number | null }) => ({
      followers: value.followers ?? null,
      following: value.following ?? null,
      blocked: value.blocked ?? null,
    })
  ),
}))

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))

vi.mock('@/utils/avatarPresentation', () => ({
  getAvatarFallbackLabel: vi.fn((username: string) => username.slice(0, 1).toUpperCase()),
  resolveAvatarSrc: vi.fn((value: string | null | undefined) => value ?? ''),
}))

vi.mock('@/components/profile/ProfileTabHeader.vue', () => ({
  default: {
    props: ['count'],
    template: '<div class="profile-tab-header-stub" :data-count="count" />',
  },
}))

vi.mock('@/components/ui/Avatar.vue', () => ({
  default: {
    props: ['src', 'alt', 'fallback'],
    template:
      '<div class="avatar-stub" :data-src="src" :data-alt="alt" :data-fallback="fallback" />',
  },
}))

vi.mock('@/components/ui/Button.vue', () => ({
  default: {
    props: ['loading', 'disabled', 'variant', 'size', 'type'],
    emits: ['click'],
    template:
      '<button type="button" class="button-stub" :disabled="disabled || loading" :data-loading="String(loading)" @click="$emit(\'click\')"><slot /></button>',
  },
}))

vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: {
    template: '<div class="skeleton-stub" />',
  },
}))

vi.mock('@/components/ui/StateIndicator.vue', () => ({
  default: {
    props: ['variant', 'description'],
    emits: ['action'],
    template:
      '<button type="button" class="state-indicator-stub" :data-variant="variant" :data-description="description" @click="$emit(\'action\')" />',
  },
}))

import { ApiError } from '@/api'
import ProfileRelationsTab from '../ProfileRelationsTab.vue'

describe('ProfileRelationsTab', () => {
  beforeEach(() => {
    pageSize.value = 20
    language.value = ''
    state.routerPush.mockReset()
    state.getFollowers.mockReset()
    state.getFollowing.mockReset()
    state.getBlockedUsers.mockReset()
    state.getSummary.mockReset()
    state.unfollowUser.mockReset()
    state.unblockUser.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
    state.authStore.user.id = 'self-user'
  })

  it('renders followers mode with self badge and routes the current user back to /profile', async () => {
    state.getFollowers.mockResolvedValue({
      items: [
        {
          id: 'self-user',
          username: 'me',
          bio: 'Owner account',
          follower_count: 10,
          following_count: 5,
          created_at: '2026-04-14T08:00:00.000Z',
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ followers: 1 })

    const wrapper = mount(ProfileRelationsTab, {
      props: {
        mode: 'followers',
        showHeader: false,
      },
      global: {
        mocks: {
          $t: (key: string, params?: { count?: number }) =>
            params?.count != null ? `${key}:${params.count}` : key,
        },
      },
    })

    await flushPromises()

    expect(wrapper.text()).toContain('me')
    expect(wrapper.text()).toContain('profile.you')
    expect(wrapper.text()).not.toContain('profile.unfollowAction')
    expect(wrapper.text()).not.toContain('profile.unblockAction')

    await wrapper.get('.button-stub').trigger('click')
    expect(state.routerPush).toHaveBeenCalledWith('/profile')
  })

  it('keeps a public profile available for retry after a failed navigation', async () => {
    state.getFollowing.mockResolvedValue(list('followed-user'))
    state.getSummary.mockResolvedValue({ following: 1 })
    state.routerPush.mockRejectedValueOnce(new Error('Navigation failed'))
    const wrapper = mountRelations()
    await flushPromises()
    const button = wrapper.get('.relation-actions .button-stub')
    await button.trigger('click')
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith(
      'toast.actionFailed',
      undefined,
      {
        title: 'profile.tabs.following',
      }
    )
    await button.trigger('click')
    await flushPromises()
    expect(state.routerPush).toHaveBeenCalledTimes(2)
    expect(state.routerPush).toHaveBeenLastCalledWith({
      name: 'user-public-profile',
      params: { id: 'followed-user' },
    })
    expect(state.toastStore.error).toHaveBeenCalledOnce()
    expect(state.unfollowUser).not.toHaveBeenCalled()
  })

  it('ignores an old profile navigation error after leaving and returning to the same list', async () => {
    const pending = Promise.withResolvers<void>()
    state.getFollowing.mockResolvedValue(list('followed-user'))
    state.getFollowers.mockResolvedValue(list('follower'))
    state.getSummary.mockResolvedValue({ following: 1, followers: 1 })
    state.routerPush.mockReturnValueOnce(pending.promise)
    const wrapper = mountRelations()
    await flushPromises()
    await wrapper.get('.relation-actions .button-stub').trigger('click')
    expect(state.routerPush).toHaveBeenCalledOnce()
    await wrapper.setProps({ mode: 'followers' })
    await wrapper.setProps({ mode: 'following' })
    pending.reject(new Error('Previous navigation failed'))
    await flushPromises()
    expect(state.toastStore.error).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('followed-user')
  })

  it('handles following mode actions by removing the target locally and emitting a single success toast', async () => {
    state.getFollowing.mockResolvedValue({
      items: [
        {
          id: 'followed-user',
          username: 'alice',
          bio: 'Followed account',
          follower_count: 3,
          following_count: 7,
          created_at: '2026-04-14T09:00:00.000Z',
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ following: 1 })
    state.unfollowUser.mockResolvedValue(undefined)

    const wrapper = mount(ProfileRelationsTab, {
      props: {
        mode: 'following',
        showHeader: false,
      },
      global: {
        mocks: {
          $t: (key: string, params?: { count?: number }) =>
            params?.count != null ? `${key}:${params.count}` : key,
        },
      },
    })

    await flushPromises()

    const buttons = wrapper.findAll('.button-stub')
    await buttons[1]!.trigger('click')
    await flushPromises()

    expect(state.unfollowUser).toHaveBeenCalledExactlyOnceWith('followed-user', {
      skipErrorToast: true,
    })
    expect(wrapper.findAll('.relation-card')).toHaveLength(0)
    expect(state.toastStore.success).toHaveBeenCalledWith('profile.unfollowSuccess')
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('handles blocked mode actions by unblocking the target and preserving single-path feedback', async () => {
    state.getBlockedUsers.mockResolvedValue({
      items: [
        {
          id: 'blocked-user',
          username: 'bob',
          bio: null,
          follower_count: 0,
          following_count: 1,
          created_at: '2026-04-14T10:00:00.000Z',
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ blocked: 1 })
    state.unblockUser.mockResolvedValue(undefined)

    const wrapper = mount(ProfileRelationsTab, {
      props: {
        mode: 'blocked',
        showHeader: false,
      },
      global: {
        mocks: {
          $t: (key: string, params?: { count?: number }) =>
            params?.count != null ? `${key}:${params.count}` : key,
        },
      },
    })

    await flushPromises()

    const buttons = wrapper.findAll('.button-stub')
    await buttons[1]!.trigger('click')
    await flushPromises()

    expect(state.unblockUser).toHaveBeenCalledExactlyOnceWith('blocked-user', {
      skipErrorToast: true,
    })
    expect(wrapper.findAll('.relation-card')).toHaveLength(0)
    expect(state.toastStore.success).toHaveBeenCalledWith('profile.unblockSuccess')
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('does not restore the following count from a summary request after unfollow succeeds', async () => {
    const pendingSummary = Promise.withResolvers<Record<string, unknown>>()
    state.getFollowing.mockResolvedValue(list('target-user'))
    state.getSummary.mockReturnValueOnce(pendingSummary.promise)
    state.unfollowUser.mockResolvedValue(undefined)

    const wrapper = mountRelations()
    await flushPromises()
    const summarySignal = state.getSummary.mock.calls[0]?.[0]?.signal

    await wrapper.findAll('.button-stub')[1]!.trigger('click')
    await flushPromises()
    pendingSummary.resolve({ following: 1 })
    await flushPromises()

    expect(wrapper.findAll('.relation-card')).toHaveLength(0)
    expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBeUndefined()
    expect(summarySignal?.aborted).toBe(true)
    wrapper.unmount()
  })

  it.each(['following', 'blocked'] as const)(
    'does not subtract twice when a %s summary reflects a pending removal',
    async (mode) => {
      const pendingSummary = Promise.withResolvers<Record<string, unknown>>()
      const pendingAction = Promise.withResolvers<void>()
      const firstPage = {
        items: [...list('target-user').items, ...list('remaining-user').items],
        has_more: true,
        next_cursor: 'page-2',
      }
      const getList = mode === 'following' ? state.getFollowing : state.getBlockedUsers
      const remove = mode === 'following' ? state.unfollowUser : state.unblockUser
      getList
        .mockResolvedValueOnce(firstPage)
        .mockResolvedValueOnce({ ...firstPage, items: list('remaining-user').items })
      state.getSummary
        .mockResolvedValueOnce({ [mode]: 50 })
        .mockReturnValueOnce(pendingSummary.promise)
      remove.mockReturnValueOnce(pendingAction.promise)
      const wrapper = mountRelations(mode)
      await flushPromises()
      expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('50')

      await wrapper.findAll('.button-stub')[1]!.trigger('click')
      pageSize.value = 30
      await flushPromises()
      pendingSummary.resolve({ [mode]: 49 })
      await flushPromises()
      expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('49')

      pendingAction.resolve()
      await flushPromises()

      expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('49')
      expect(wrapper.findAll('.relation-name').map((name) => name.text())).toEqual([
        'remaining-user',
      ])
      expect(wrapper.find('.load-more-btn').exists()).toBe(true)
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it.each(['following', 'blocked'] as const)(
    'keeps an unknown %s total unknown when its initial summary overlaps removal',
    async (mode) => {
      const pendingSummary = Promise.withResolvers<Record<string, unknown>>()
      const pendingAction = Promise.withResolvers<void>()
      const getList = mode === 'following' ? state.getFollowing : state.getBlockedUsers
      const remove = mode === 'following' ? state.unfollowUser : state.unblockUser
      getList.mockResolvedValue({
        items: [...list('target-user').items, ...list('remaining-user').items],
        has_more: true,
        next_cursor: 'page-2',
      })
      state.getSummary.mockReturnValueOnce(pendingSummary.promise)
      remove.mockReturnValueOnce(pendingAction.promise)
      const wrapper = mountRelations(mode)
      await flushPromises()

      await wrapper.findAll('.button-stub')[1]!.trigger('click')
      pendingSummary.resolve({ [mode]: 49 })
      await flushPromises()
      pendingAction.resolve()
      await flushPromises()

      expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('1')
      expect(wrapper.find('.progress-value').exists()).toBe(false)
      expect(wrapper.find('.load-more-btn').exists()).toBe(true)
      expect(wrapper.text()).not.toContain('target-user')
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('ignores an in-flight following page after unfollow removes a listed user', async () => {
    const pendingPage = Promise.withResolvers<CursorCollectionResponse<UserListItem>>()
    const firstPage = {
      ...list('target-user'),
      items: [
        { id: 'target-user', username: 'target-user', created_at: '2026-04-14T10:00:00.000Z' },
        { id: 'first-user', username: 'first-user', created_at: '2026-04-14T10:00:00.000Z' },
      ],
      has_more: true,
      next_cursor: 'page-2',
    }
    const secondPage = {
      ...list('target-user'),
      items: [
        { id: 'target-user', username: 'target-user', created_at: '2026-04-14T10:00:00.000Z' },
        { id: 'second-user', username: 'second-user', created_at: '2026-04-14T10:00:00.000Z' },
      ],
    }
    state.getFollowing.mockResolvedValueOnce(firstPage).mockReturnValueOnce(pendingPage.promise)
    state.getSummary.mockResolvedValue({ following: 2 })
    state.unfollowUser.mockResolvedValue(undefined)

    const wrapper = mountRelations()
    await flushPromises()

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    const pageSignal = state.getFollowing.mock.calls[1]?.[1]?.signal

    await wrapper.findAll('.button-stub')[1]!.trigger('click')
    await flushPromises()
    expect(pageSignal?.aborted).toBe(true)
    expect(wrapper.findAll('.relation-card')).toHaveLength(1)
    expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeUndefined()

    pendingPage.resolve(secondPage)
    await flushPromises()

    expect(wrapper.text()).not.toContain('target-user')
    expect(wrapper.text()).toContain('first-user')
    expect(wrapper.text()).not.toContain('second-user')
    expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('1')
    wrapper.unmount()
  })

  function list(username: string): CursorCollectionResponse<UserListItem> {
    return {
      items: [{ id: username, username, created_at: '2026-04-14T10:00:00.000Z' }],
      has_more: false,
      next_cursor: null,
    }
  }

  function mountRelations(mode: 'followers' | 'following' | 'blocked' = 'following') {
    return mount(ProfileRelationsTab, {
      props: { mode },
      global: { mocks: { $t: (key: string) => key } },
    })
  }

  it.each(['first page', 'next page'])(
    'updates a generic %s error after changing language without refetching',
    async (page) => {
      if (page === 'next page')
        state.getFollowing.mockResolvedValueOnce({
          ...list('followed-user'),
          has_more: true,
          next_cursor: 'page-2',
        })
      state.getFollowing.mockRejectedValueOnce(new Error('Following unavailable'))
      state.getSummary.mockResolvedValue({ following: 2 })
      const wrapper = mountRelations()
      await flushPromises()
      if (page === 'next page') {
        await wrapper.get('.load-more-btn').trigger('click')
        await flushPromises()
      }
      const errorText = () =>
        page === 'first page'
          ? wrapper.get('.state-indicator-stub').attributes('data-description')
          : wrapper.get('[role="status"]').text()
      expect(errorText()).toBe('common.error')

      language.value = 'changed'
      await flushPromises()

      expect(errorText()).toBe('changed:common.error')
      expect(state.getFollowing).toHaveBeenCalledTimes(page === 'first page' ? 1 : 2)
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('preserves a server error message after changing language', async () => {
    state.getFollowing.mockRejectedValueOnce(new ApiError('Following unavailable', 503))
    const wrapper = mountRelations()
    await flushPromises()

    language.value = 'changed'
    await flushPromises()

    expect(wrapper.get('.state-indicator-stub').attributes('data-description')).toBe(
      'Following unavailable'
    )
    expect(state.getFollowing).toHaveBeenCalledOnce()
  })

  it.each(['followers', 'following', 'blocked'] as const)(
    'updates the loaded %s count after the summary request fails',
    async (mode) => {
      const request = {
        followers: state.getFollowers,
        following: state.getFollowing,
        blocked: state.getBlockedUsers,
      }[mode]
      request
        .mockResolvedValueOnce({ ...list('first-user'), has_more: true, next_cursor: 'page-2' })
        .mockResolvedValueOnce(list('second-user'))
      state.getSummary.mockRejectedValueOnce(new Error('Summary unavailable'))
      const wrapper = mountRelations(mode)
      await flushPromises()
      expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('1')

      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()

      expect(request).toHaveBeenLastCalledWith(
        { limit: 20, cursor: 'page-2' },
        expect.objectContaining({ signal: expect.any(AbortSignal), skipErrorToast: true })
      )
      expect(wrapper.findAll('.relation-card')).toHaveLength(2)
      expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('2')
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    }
  )

  it('reloads the remaining blocked users when the last visible user is unblocked', async () => {
    const remaining = Promise.withResolvers<CursorCollectionResponse<UserListItem>>()
    state.getBlockedUsers
      .mockResolvedValueOnce({ ...list('target-user'), has_more: true, next_cursor: 'page-2' })
      .mockReturnValueOnce(remaining.promise)
      .mockResolvedValueOnce(list('remaining-user'))
    state.getSummary.mockResolvedValueOnce({ blocked: 2 }).mockResolvedValueOnce({ blocked: 1 })
    state.unblockUser.mockResolvedValue(undefined)
    const wrapper = mountRelations('blocked')
    await flushPromises()

    await wrapper.findAll('.button-stub')[1]!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    expect(wrapper.find('.relations-skeleton').exists()).toBe(true)
    expect(state.getBlockedUsers.mock.calls[1]?.[0]).toEqual({ limit: 20, cursor: null })

    remaining.reject(new Error('Refresh unavailable'))
    await flushPromises()
    expect(wrapper.get('.state-indicator-stub').attributes('data-variant')).toBe('error')
    await wrapper.get('.state-indicator-stub').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('remaining-user')
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
    expect(state.unblockUser).toHaveBeenCalledOnce()
    expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('profile.unblockSuccess')
  })

  it('reports a failed page-size refresh when all followers are already visible', async () => {
    state.getFollowers
      .mockResolvedValueOnce(list('follower'))
      .mockRejectedValueOnce(new ApiError('Refresh unavailable', 503))
    state.getSummary.mockResolvedValue({ followers: 1 })
    const wrapper = mountRelations('followers')
    await flushPromises()

    pageSize.value = 30
    await flushPromises()
    expect(state.getFollowers.mock.calls[1]?.[0]).toEqual({ limit: 30, cursor: null })
    expect(wrapper.get('.relation-name').text()).toBe('follower')
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('Refresh unavailable')
  })

  it('keeps load more available after a failed refresh without offering a pagination retry', async () => {
    state.getFollowing
      .mockResolvedValueOnce({ ...list('first-user'), has_more: true, next_cursor: 'page-2' })
      .mockRejectedValueOnce(new Error('Refresh unavailable'))
      .mockResolvedValueOnce(list('next-user'))
    state.getSummary.mockResolvedValue({ following: 2 })
    const wrapper = mountRelations()
    await flushPromises()

    pageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.load-more-btn').text()).toContain('common.loadMore')
    expect(wrapper.get('[role="status"]').text()).toBe('')
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getFollowing.mock.calls[2]?.[0]).toEqual({ limit: 30, cursor: 'page-2' })
    expect(wrapper.findAll('.relation-name').map((name) => name.text())).toEqual([
      'first-user',
      'next-user',
    ])
  })

  it('keeps the cursor when unfollowing interrupts a page-size refresh', async () => {
    const refresh = Promise.withResolvers<CursorCollectionResponse<UserListItem>>()
    const next = Promise.withResolvers<CursorCollectionResponse<UserListItem>>()
    state.getFollowing
      .mockResolvedValueOnce({
        items: [...list('target-user').items, ...list('first-user').items],
        has_more: true,
        next_cursor: 'page-2',
      })
      .mockReturnValueOnce(refresh.promise)
      .mockReturnValueOnce(next.promise)
    state.getSummary.mockResolvedValue({ following: 3 })
    state.unfollowUser.mockResolvedValue(undefined)
    const wrapper = mountRelations()
    await flushPromises()

    pageSize.value = 30
    await flushPromises()
    await wrapper.findAll('.button-stub')[1]!.trigger('click')
    await flushPromises()
    expect(state.getFollowing.mock.calls[1]?.[1]?.signal?.aborted).toBe(true)
    await wrapper.get('.load-more-btn').trigger('click')
    expect(state.getFollowing.mock.calls[2]?.[0]).toEqual({ limit: 30, cursor: 'page-2' })

    refresh.resolve(list('target-user'))
    await flushPromises()
    expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeDefined()
    next.resolve(list('next-user'))
    await flushPromises()
    expect(wrapper.text()).not.toContain('target-user')
    expect(wrapper.text()).toContain('first-user')
    expect(wrapper.text()).toContain('next-user')
  })

  it('shows an initial loading error and retries the current mode', async () => {
    state.getBlockedUsers
      .mockRejectedValueOnce(new Error('List unavailable'))
      .mockResolvedValueOnce(list('blocked-user'))
    state.getSummary.mockResolvedValue({ blocked: 1 })
    const wrapper = mountRelations('blocked')
    await flushPromises()
    expect(wrapper.get('.state-indicator-stub').attributes('data-variant')).toBe('error')

    await wrapper.get('.state-indicator-stub').trigger('click')
    await flushPromises()
    expect(state.getBlockedUsers).toHaveBeenCalledTimes(2)
    expect(state.getBlockedUsers.mock.calls[1]?.[0]).toEqual({ limit: 20, cursor: null })
    expect(wrapper.text()).toContain('blocked-user')
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
  })

  it('retries the same cursor when an empty followers page has a continuation', async () => {
    state.getFollowers
      .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'more' })
      .mockRejectedValueOnce(new Error('Page unavailable'))
      .mockResolvedValueOnce(list('follower'))
    state.getSummary.mockResolvedValue({ followers: 1 })
    const wrapper = mountRelations('followers')
    await flushPromises()
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getFollowers.mock.calls[2]?.[0]?.cursor).toBe('more')
    expect(wrapper.get('.relation-name').text()).toBe('follower')
  })

  it.each(['page-2', '  ', null])(
    'rejects invalid continuation %j before appending users and retries from the last page',
    async (cursor) => {
      state.getFollowing
        .mockResolvedValueOnce({ ...list('first'), has_more: true, next_cursor: 'page-2' })
        .mockResolvedValueOnce({ ...list('discarded'), has_more: true, next_cursor: cursor })
        .mockResolvedValueOnce(list('second'))
      state.getSummary.mockResolvedValue({ following: 2 })
      const wrapper = mountRelations()
      await flushPromises()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(wrapper.findAll('.relation-card')).toHaveLength(1)
      expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(state.getFollowing.mock.calls[2]?.[0]?.cursor).toBe('page-2')
      expect(wrapper.findAll('.relation-name').map((name) => name.text())).toEqual([
        'first',
        'second',
      ])
    }
  )

  it('shows each blocked user once within and across pages', async () => {
    const first = list('first').items
    const second = list('second').items
    state.getBlockedUsers
      .mockResolvedValueOnce({ items: [...first, ...first], has_more: true, next_cursor: 'more' })
      .mockResolvedValueOnce({ items: [...first, ...second, ...second], has_more: false })
    state.getSummary.mockResolvedValue({ blocked: 2 })
    const wrapper = mountRelations('blocked')
    await flushPromises()
    expect(wrapper.findAll('.relation-card')).toHaveLength(1)
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.relation-name').map((name) => name.text())).toEqual([
      'first',
      'second',
    ])
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
  })

  it('keeps the loaded users and cursor for a visible pagination retry', async () => {
    const pending = Promise.withResolvers<CursorCollectionResponse<UserListItem>>()
    state.getFollowing
      .mockResolvedValueOnce({ ...list('first-user'), has_more: true, next_cursor: 'page-2' })
      .mockRejectedValueOnce(new Error('Next page unavailable'))
      .mockReturnValueOnce(pending.promise)
    state.getSummary.mockResolvedValue({ following: 2 })
    const wrapper = mountRelations()
    await flushPromises()

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.relation-card')).toHaveLength(1)
    expect(wrapper.text()).toContain('first-user')
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    expect(wrapper.get('[role="status"]').text()).toBe('common.error')
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    expect(state.getFollowing.mock.calls[1]?.[0]).toEqual({ limit: 20, cursor: 'page-2' })

    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toBe('')
    expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeDefined()
    expect(state.getFollowing.mock.calls[2]?.[0]).toEqual({ limit: 20, cursor: 'page-2' })
    pending.resolve(list('second-user'))
    await flushPromises()
    expect(wrapper.findAll('.relation-card')).toHaveLength(2)
    expect(wrapper.text()).toContain('first-user')
    expect(wrapper.text()).toContain('second-user')
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
  })

  it('clears a pagination error when switching to a different list', async () => {
    state.getFollowing
      .mockResolvedValueOnce({ ...list('followed-user'), has_more: true, next_cursor: 'page-2' })
      .mockRejectedValueOnce(new Error('Next page unavailable'))
    state.getBlockedUsers.mockResolvedValueOnce(list('blocked-user'))
    state.getSummary.mockResolvedValue({ following: 2, blocked: 1 })
    const wrapper = mountRelations()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toBe('common.error')

    await wrapper.setProps({ mode: 'blocked' })
    await flushPromises()
    expect(wrapper.text()).toContain('blocked-user')
    expect(wrapper.text()).not.toContain('followed-user')
    expect(wrapper.text()).not.toContain('common.error')
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
  })

  it.each(['resolve', 'reject'] as const)(
    'ignores a previous mode action that %ss without clearing a newer action',
    async (completion) => {
      const older = Promise.withResolvers<void>()
      const newer = Promise.withResolvers<void>()
      state.getFollowing.mockResolvedValue(list('target-user'))
      state.getBlockedUsers.mockResolvedValue(list('target-user'))
      state.getSummary.mockResolvedValue({ following: 5, blocked: 3 })
      state.unfollowUser.mockReturnValueOnce(older.promise)
      state.unblockUser.mockReturnValueOnce(newer.promise)
      const wrapper = mountRelations()
      await flushPromises()
      await wrapper.findAll('.button-stub')[1]!.trigger('click')

      await wrapper.setProps({ mode: 'blocked' })
      await flushPromises()
      const action = wrapper.findAll('.button-stub')[1]!
      expect(action.attributes('disabled')).toBeUndefined()
      await action.trigger('click')
      expect(state.unblockUser).toHaveBeenCalledOnce()

      if (completion === 'resolve') older.resolve()
      else older.reject(new Error('Old action failed'))
      await flushPromises()
      expect(wrapper.text()).toContain('target-user')
      expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('3')
      expect(action.attributes('data-loading')).toBe('true')
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()

      newer.resolve()
      await flushPromises()
      expect(wrapper.findAll('.relation-card')).toHaveLength(0)
      expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('2')
      expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('profile.unblockSuccess')
    }
  )

  async function startRemovalAndLeave(mode: 'following' | 'blocked' = 'following') {
    const pending = Promise.withResolvers<void>()
    const getList = mode === 'following' ? state.getFollowing : state.getBlockedUsers
    const remove = mode === 'following' ? state.unfollowUser : state.unblockUser
    getList.mockResolvedValue(list('target-user'))
    state.getSummary.mockResolvedValue({ [mode]: 1 })
    remove.mockReturnValueOnce(pending.promise).mockResolvedValue(undefined)
    const first = mountRelations(mode)
    await flushPromises()
    await first.get('.relation-actions button:last-child').trigger('click')
    first.unmount()
    return { pending, remove }
  }

  it.each(['following', 'blocked'] as const)(
    'refreshes after returning to %s without requiring a repeated action',
    async (mode) => {
      const { pending, remove } = await startRemovalAndLeave(mode)
      const getList = mode === 'following' ? state.getFollowing : state.getBlockedUsers
      const current = mountRelations(mode)
      await flushPromises()
      expect(current.text()).toContain('target-user')

      getList.mockResolvedValueOnce(list('remaining-user'))
      state.getSummary.mockResolvedValueOnce({ [mode]: 3 })
      pending.resolve()
      await flushPromises()

      expect(remove).toHaveBeenCalledOnce()
      expect(getList).toHaveBeenCalledTimes(3)
      expect(current.text()).not.toContain('target-user')
      expect(current.text()).toContain('remaining-user')
      expect(current.get('.profile-tab-header-stub').attributes('data-count')).toBe('3')
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('does not restore an old total when a second removal overlaps the first one', async () => {
    const { pending, remove } = await startRemovalAndLeave()
    const second = Promise.withResolvers<void>()
    remove.mockReturnValueOnce(second.promise)
    const others = [...list('other-user').items, ...list('remaining-user').items]
    state.getFollowing
      .mockResolvedValueOnce({
        ...list('target-user'),
        items: [...list('target-user').items, ...others],
      })
      .mockResolvedValueOnce({ ...list('other-user'), items: others })
      .mockResolvedValueOnce(list('remaining-user'))
    state.getSummary
      .mockResolvedValueOnce({ following: 3 })
      .mockResolvedValueOnce({ following: 2 })
      .mockResolvedValueOnce({ following: 1 })
    const current = mountRelations()
    await flushPromises()
    await current.findAll('.relation-actions button:last-child')[1]!.trigger('click')
    pending.resolve()
    await flushPromises()
    expect(current.get('.relation-actions button:last-child').attributes('disabled')).toBeDefined()
    second.resolve()
    await flushPromises()

    expect(current.get('.profile-tab-header-stub').attributes('data-count')).toBe('1')
    expect(current.get('.relation-name').text()).toBe('remaining-user')
    expect(state.toastStore.success).toHaveBeenCalledOnce()
    expect(remove).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['following', null],
    ['following', 'page-2'],
    ['blocked', 'page-2'],
  ] as const)(
    'retries %s from the first page after a late removal leaves no cards (cursor: %s)',
    async (mode, cursor) => {
      const { pending, remove } = await startRemovalAndLeave(mode)
      const getList = mode === 'following' ? state.getFollowing : state.getBlockedUsers
      getList
        .mockResolvedValueOnce({
          ...list('target-user'),
          has_more: cursor !== null,
          next_cursor: cursor,
        })
        .mockRejectedValueOnce(new Error('List unavailable'))
        .mockResolvedValueOnce(list('remaining-user'))
      const current = mountRelations(mode)
      await flushPromises()
      pending.resolve()
      await flushPromises()
      expect(current.text()).not.toContain('target-user')
      expect(current.find('.load-more-btn').exists()).toBe(false)
      const retry = current.get('.state-indicator-stub')
      expect(retry.attributes('data-variant')).toBe('error')
      await retry.trigger('click')
      await flushPromises()
      expect(getList.mock.calls[3]?.[0]?.cursor).toBeNull()
      expect(current.get('.relation-name').text()).toBe('remaining-user')
      expect(remove).toHaveBeenCalledOnce()
    }
  )

  it('preserves other cards and their cursor if the refresh after a late removal fails', async () => {
    const { pending, remove } = await startRemovalAndLeave()
    state.getFollowing
      .mockResolvedValueOnce({
        items: [...list('target-user').items, ...list('other-user').items],
        has_more: true,
        next_cursor: 'page-2',
      })
      .mockRejectedValueOnce(new Error('List unavailable'))
      .mockResolvedValueOnce(list('next-user'))
    const current = mountRelations()
    await flushPromises()
    pending.resolve()
    await flushPromises()

    expect(current.text()).not.toContain('target-user')
    expect(current.get('.relation-name').text()).toBe('other-user')
    await current.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getFollowing.mock.calls[3]?.[0]?.cursor).toBe('page-2')
    expect(current.findAll('.relation-name').map((name) => name.text())).toEqual([
      'other-user',
      'next-user',
    ])
    expect(remove).toHaveBeenCalledOnce()
  })

  it('discards a pending returning list when the earlier removal completes first', async () => {
    const { pending } = await startRemovalAndLeave()
    const page = Promise.withResolvers<ReturnType<typeof list>>()
    state.getFollowing
      .mockReturnValueOnce(page.promise)
      .mockResolvedValueOnce(list('remaining-user'))
    const current = mountRelations()
    await flushPromises()
    const signal = state.getFollowing.mock.calls[1]?.[1]?.signal

    pending.resolve()
    await flushPromises()
    expect(signal?.aborted).toBe(true)
    page.resolve(list('target-user'))
    await flushPromises()
    expect(current.text()).toContain('remaining-user')
    expect(current.text()).not.toContain('target-user')
    expect(state.getSummary).toHaveBeenCalledTimes(2)
  })

  it.each(['failure', 'new session', 'another list', 'unmounted'] as const)(
    'skips a returning list refresh after %s',
    async (scenario) => {
      const { pending } = await startRemovalAndLeave()
      try {
        if (scenario === 'new session') transitionAuthSessionScope('self-user')
        state.getFollowers.mockResolvedValue(list('follower'))
        const current = mountRelations(scenario === 'another list' ? 'followers' : 'following')
        await flushPromises()
        if (scenario === 'unmounted') current.unmount()
        if (scenario === 'failure') pending.reject(new Error('Temporary failure'))
        else pending.resolve()
        await flushPromises()

        expect(state.getFollowing).toHaveBeenCalledTimes(scenario === 'another list' ? 1 : 2)
        expect(state.getFollowers).toHaveBeenCalledTimes(scenario === 'another list' ? 1 : 0)
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.toastStore.error).not.toHaveBeenCalled()
      } finally {
        if (scenario === 'new session') transitionAuthSessionScope(null)
      }
    }
  )

  it.each(['following', 'blocked'] as const)(
    'shares a pending removal when the same %s action is requested after remount',
    async (mode) => {
      const { pending, remove } = await startRemovalAndLeave(mode)
      const current = mountRelations(mode)
      await flushPromises()
      const action = current.get('.relation-actions button:last-child')
      await action.trigger('click')
      expect(remove).toHaveBeenCalledOnce()
      expect(action.attributes('data-loading')).toBe('true')
      pending.resolve()
      await flushPromises()

      expect(current.find('.relation-card').exists()).toBe(false)
      const getList = mode === 'following' ? state.getFollowing : state.getBlockedUsers
      expect(getList).toHaveBeenCalledTimes(2)
      expect(state.toastStore.success).toHaveBeenCalledOnce()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('allows a retry after a repeated removal fails in the new view', async () => {
    const { pending, remove } = await startRemovalAndLeave()
    const current = mountRelations()
    await flushPromises()
    const action = current.get('.relation-actions button:last-child')
    await action.trigger('click')
    pending.reject(new Error('Temporary failure'))
    await flushPromises()

    expect(remove).toHaveBeenCalledOnce()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
    expect(action.attributes('disabled')).toBeUndefined()
    await action.trigger('click')
    await flushPromises()
    expect(remove).toHaveBeenCalledTimes(2)
    expect(current.find('.relation-card').exists()).toBe(false)
  })

  it('keeps removal requests separate across sessions for the same account', async () => {
    transitionAuthSessionScope('self-user')
    try {
      const { pending, remove } = await startRemovalAndLeave()
      transitionAuthSessionScope('self-user')
      const current = mountRelations()
      await flushPromises()
      await current.get('.relation-actions button:last-child').trigger('click')
      await flushPromises()
      expect(remove).toHaveBeenCalledTimes(2)
      expect(current.find('.relation-card').exists()).toBe(false)
      pending.reject(new Error('Previous session'))
      await flushPromises()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      expect(state.toastStore.success).toHaveBeenCalledOnce()
    } finally {
      transitionAuthSessionScope(null)
    }
  })

  it('ignores an old action after leaving and returning to the same mode', async () => {
    const pending = Promise.withResolvers<void>()
    state.getFollowing.mockResolvedValue(list('target-user'))
    state.getBlockedUsers.mockResolvedValue(list('target-user'))
    state.getSummary.mockResolvedValue({ following: 2, blocked: 1 })
    state.unfollowUser.mockReturnValueOnce(pending.promise)
    const wrapper = mountRelations()
    await flushPromises()
    await wrapper.findAll('.button-stub')[1]!.trigger('click')

    await wrapper.setProps({ mode: 'blocked' })
    await flushPromises()
    await wrapper.setProps({ mode: 'following' })
    await flushPromises()
    pending.resolve()
    await flushPromises()
    expect(wrapper.text()).toContain('target-user')
    expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('2')
    expect(state.toastStore.success).not.toHaveBeenCalled()
  })

  it.each(['resolve', 'reject'] as const)(
    'suppresses action feedback when a request %ss after unmount',
    async (completion) => {
      const pending = Promise.withResolvers<void>()
      state.getBlockedUsers.mockResolvedValue(list('target-user'))
      state.getSummary.mockResolvedValue({ blocked: 1 })
      state.unblockUser.mockReturnValueOnce(pending.promise)
      const wrapper = mountRelations('blocked')
      await flushPromises()
      await wrapper.findAll('.button-stub')[1]!.trigger('click')

      wrapper.unmount()
      if (completion === 'resolve') pending.resolve()
      else pending.reject(new Error('Action failed after leaving'))
      await flushPromises()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('disables relation actions while pending and restores them for retry after failure', async () => {
    const pending = Promise.withResolvers<void>()
    const first = list('first-user')
    const second = list('second-user')
    state.getFollowing.mockResolvedValue({ ...first, items: [...first.items, ...second.items] })
    state.getSummary.mockResolvedValue({ following: 2 })
    state.unfollowUser.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(undefined)
    const wrapper = mountRelations()
    await flushPromises()
    const actions = wrapper.findAll('.relation-actions').map((row) => row.findAll('button')[1]!)

    await actions[0]!.trigger('click')
    expect(actions[0]!.attributes('data-loading')).toBe('true')
    expect(actions.every((action) => action.attributes('disabled') !== undefined)).toBe(true)
    await actions[1]!.trigger('click')
    expect(state.unfollowUser).toHaveBeenCalledOnce()
    pending.reject(new Error('Temporary failure'))
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
    expect(wrapper.findAll('.relation-card')).toHaveLength(2)
    expect(actions.every((action) => action.attributes('disabled') === undefined)).toBe(true)

    await actions[1]!.trigger('click')
    await flushPromises()
    expect(state.unfollowUser).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('first-user')
    expect(wrapper.text()).not.toContain('second-user')
  })

  it.each(['resolve', 'reject'] as const)(
    'ignores an old list that %ss after switching modes',
    async (completion) => {
      const older = Promise.withResolvers<CursorCollectionResponse<UserListItem>>()
      state.getFollowing.mockReturnValueOnce(older.promise)
      state.getBlockedUsers.mockResolvedValueOnce(list('blocked-user'))
      state.getSummary.mockResolvedValueOnce({ blocked: 4 })
      const wrapper = mountRelations()
      const signal = state.getFollowing.mock.calls[0]?.[1]?.signal

      await wrapper.setProps({ mode: 'blocked' })
      await flushPromises()
      expect(signal?.aborted).toBe(true)
      expect(wrapper.text()).toContain('blocked-user')
      expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('4')

      if (completion === 'resolve') older.resolve(list('old-user'))
      else older.reject(new Error('Old list failed'))
      await flushPromises()
      expect(wrapper.text()).not.toContain('old-user')
      expect(wrapper.text()).toContain('blocked-user')
      expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
      expect(state.getSummary).toHaveBeenCalledOnce()
    }
  )

  it('clears the previous mode immediately and ignores its late summary', async () => {
    const olderSummary = Promise.withResolvers<Record<string, unknown>>()
    const blocked = Promise.withResolvers<CursorCollectionResponse<UserListItem>>()
    state.getFollowing.mockResolvedValueOnce(list('followed-user'))
    state.getBlockedUsers.mockReturnValueOnce(blocked.promise)
    state.getSummary.mockReturnValueOnce(olderSummary.promise).mockResolvedValueOnce({ blocked: 3 })
    const wrapper = mountRelations()
    await flushPromises()
    const summarySignal = state.getSummary.mock.calls[0]?.[0]?.signal

    await wrapper.setProps({ mode: 'blocked' })
    expect(summarySignal?.aborted).toBe(true)
    expect(wrapper.text()).not.toContain('followed-user')
    expect(wrapper.find('.relations-skeleton').exists()).toBe(true)
    blocked.resolve(list('blocked-user'))
    await flushPromises()
    expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('3')
    olderSummary.resolve({ blocked: 99, following: 99 })
    await flushPromises()
    expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('3')
  })

  it('keeps a replacement list loading when an earlier page-size request finishes', async () => {
    const older = Promise.withResolvers<CursorCollectionResponse<UserListItem>>()
    const newer = Promise.withResolvers<CursorCollectionResponse<UserListItem>>()
    state.getFollowing.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise)
    state.getSummary.mockResolvedValue({ following: 1 })
    const wrapper = mountRelations()

    pageSize.value = 30
    await flushPromises()
    expect(state.getFollowing.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
    expect(state.getFollowing.mock.calls[1]?.[0]).toEqual({ limit: 30, cursor: null })
    older.resolve(list('old-user'))
    await flushPromises()
    expect(wrapper.find('.relations-skeleton').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('old-user')

    newer.resolve(list('new-user'))
    await flushPromises()
    expect(wrapper.find('.relations-skeleton').exists()).toBe(false)
    expect(wrapper.text()).toContain('new-user')
  })

  it('aborts a pending list on unmount without starting a summary', async () => {
    const pending = Promise.withResolvers<CursorCollectionResponse<UserListItem>>()
    state.getFollowing.mockReturnValueOnce(pending.promise)
    const wrapper = mountRelations()
    const signal = state.getFollowing.mock.calls[0]?.[1]?.signal

    wrapper.unmount()
    expect(signal?.aborted).toBe(true)
    pending.resolve(list('late-user'))
    await flushPromises()
    expect(state.getSummary).not.toHaveBeenCalled()
  })

  it('aborts a pending summary on unmount', async () => {
    const pending = Promise.withResolvers<Record<string, unknown>>()
    state.getFollowing.mockResolvedValueOnce(list('followed-user'))
    state.getSummary.mockReturnValueOnce(pending.promise)
    const wrapper = mountRelations()
    await flushPromises()
    const signal = state.getSummary.mock.calls[0]?.[0]?.signal

    wrapper.unmount()
    expect(signal?.aborted).toBe(true)
    pending.reject(new DOMException('Aborted', 'AbortError'))
    await flushPromises()
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })
})
