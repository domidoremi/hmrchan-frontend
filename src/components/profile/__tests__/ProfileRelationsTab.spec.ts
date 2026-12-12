import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { reactive, ref, toRefs } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CursorCollectionResponse, RequestConfig } from '@/api/client'
import type { UserListItem } from '@/api/userRelationsService'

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
  unfollowUser: vi.fn(),
  unblockUser: vi.fn(),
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

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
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
    props: ['loading', 'variant', 'size', 'type'],
    emits: ['click'],
    template:
      '<button type="button" class="button-stub" :data-loading="String(loading)" @click="$emit(\'click\')"><slot /></button>',
  },
}))

vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    template: '<div class="load-more-section-stub" />',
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
    template:
      '<div class="state-indicator-stub" :data-variant="variant" :data-description="description" />',
  },
}))

import ProfileRelationsTab from '../ProfileRelationsTab.vue'

describe('ProfileRelationsTab', () => {
  beforeEach(() => {
    pageSize.value = 20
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

    expect(state.unfollowUser).toHaveBeenCalledWith('followed-user')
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

    expect(state.unblockUser).toHaveBeenCalledWith('blocked-user')
    expect(wrapper.findAll('.relation-card')).toHaveLength(0)
    expect(state.toastStore.success).toHaveBeenCalledWith('profile.unblockSuccess')
    expect(state.toastStore.error).not.toHaveBeenCalled()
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
