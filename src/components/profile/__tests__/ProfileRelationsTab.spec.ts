import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive, ref, toRefs } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CursorCollectionResponse, RequestConfig } from '@/api/client'
import { handleErrorResponse } from '@/api/client/error-mapping'
import { userRelationsService as realRelationsService } from '@/api/userRelationsService'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

enableAutoUnmount(afterEach)

type RelationMode = 'followers' | 'following' | 'blocked'
type RelationsResponse = CursorCollectionResponse<UserListItem>
type RelationsSummary = { followers?: number; following?: number; blocked?: number }
type RelationsRequest = (
  options?: { limit?: number; cursor?: string | null },
  config?: RequestConfig
) => Promise<RelationsResponse>

const pageSize = ref(20)

const transport = vi.hoisted(() => ({
  delete: vi.fn<(endpoint: string, config?: RequestConfig) => Promise<void>>(),
}))

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  getFollowers: vi.fn<RelationsRequest>(),
  getFollowing: vi.fn<RelationsRequest>(),
  getBlockedUsers: vi.fn<RelationsRequest>(),
  getSummary: vi.fn<(config?: RequestConfig) => Promise<RelationsSummary>>(),
  unfollowUser: vi.fn(),
  unblockUser: vi.fn(),
  authStore: {
    user: null as null | { id: string },
  },
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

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
  return {
    useAuthStore: () => state.authStore,
    useToastStore: () => state.toastStore,
  }
})

vi.mock('@/api/client', () => ({ apiClient: transport }))

vi.mock('@/i18n', () => ({ default: { global: { t: (key: string) => key } } }))

vi.mock('@/stores/toast', () => ({ useToastStore: () => state.toastStore }))

vi.mock('@/api', async () => {
  return {
    ApiError: (await import('@/api/client/error-mapping')).ApiError,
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
    template: '<div class="profile-tab-header-stub" />',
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
    props: ['total', 'loading'],
    emits: ['load-more'],
    template:
      '<button type="button" class="load-more-section-stub" :data-total="total" :data-loading="String(loading)" @click="$emit(\'load-more\')" />',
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

import { ApiError, type UserListItem } from '@/api'
import ProfileRelationsTab from '../ProfileRelationsTab.vue'

function relationPage(id = 'initial'): RelationsResponse {
  return {
    items: [{ id, username: id, created_at: '2026-04-14T08:00:00.000Z' }],
    has_more: true,
    next_cursor: `${id}-next`,
  }
}

function mountRelationsTab(mode: RelationMode = 'followers') {
  return mount(ProfileRelationsTab, {
    props: { mode, showHeader: false },
    global: { mocks: { $t: (key: string) => key } },
  })
}

function publishedState(wrapper: ReturnType<typeof mountRelationsTab>) {
  const users: UserListItem[] = Reflect.get(wrapper.vm, 'users')
  return {
    users: users.map((item) => item.id),
    total: Reflect.get(wrapper.vm, 'total') as unknown,
    error: Reflect.get(wrapper.vm, 'error') as unknown,
    cursor: Reflect.get(wrapper.vm, 'nextCursor') as unknown,
    loading: Reflect.get(wrapper.vm, 'isLoading') as unknown,
    loadingMore: Reflect.get(wrapper.vm, 'isLoadingMore') as unknown,
    action: Reflect.get(wrapper.vm, 'actionUserId') as unknown,
  }
}

describe('ProfileRelationsTab', () => {
  const userId = '019ab001-0000-7000-8000-000000000001'

  beforeEach(() => {
    pageSize.value = 20
    state.routerPush.mockReset()
    state.getFollowers.mockReset()
    state.getFollowing.mockReset()
    state.getBlockedUsers.mockReset()
    state.getSummary.mockReset()
    state.unfollowUser.mockReset()
    state.unblockUser.mockReset()
    state.unfollowUser.mockResolvedValue(undefined)
    state.unblockUser.mockResolvedValue(undefined)
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
    state.authStore = reactive({ user: { id: 'self-user' } })
    transitionAuthSessionScope('self-user')
    state.getFollowers.mockResolvedValue(relationPage())
    state.getFollowing.mockResolvedValue(relationPage())
    state.getBlockedUsers.mockResolvedValue(relationPage())
    state.getSummary.mockResolvedValue({ followers: 40, following: 50, blocked: 60 })
  })

  it('merges equivalent UUID forms in relation pages without folding other IDs', async () => {
    state.getFollowers.mockResolvedValueOnce({
      ...relationPage(),
      items: [...relationPage(userId).items, ...relationPage('other').items],
    })
    const wrapper = mountRelationsTab()
    await flushPromises()
    state.getFollowers.mockResolvedValueOnce({
      items: [...relationPage(userId.toUpperCase()).items, ...relationPage('OTHER').items],
      has_more: false,
    })
    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.relation-name').map((node) => node.text())).toEqual([
      userId,
      'other',
      'OTHER',
    ])
  })

  it('recognizes a UUID owner in a different case and offers no self action', async () => {
    state.authStore.user = { id: userId }
    transitionAuthSessionScope(userId)
    state.getFollowing.mockResolvedValueOnce(relationPage(userId.toUpperCase()))
    const wrapper = mountRelationsTab('following')
    await flushPromises()
    expect.soft(wrapper.find('.self-badge').exists()).toBe(true)
    expect.soft(wrapper.find('.relation-action').exists()).toBe(false)
    await wrapper.get('.button-stub').trigger('click')
    expect(state.routerPush).toHaveBeenCalledExactlyOnceWith('/profile')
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

    expect(state.unfollowUser).toHaveBeenCalledWith('followed-user', { skipErrorToast: true })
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

    expect(state.unblockUser).toHaveBeenCalledWith('blocked-user', { skipErrorToast: true })
    expect(wrapper.findAll('.relation-card')).toHaveLength(0)
    expect(state.toastStore.success).toHaveBeenCalledWith('profile.unblockSuccess')
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it.each([
    { mode: 'followers', count: 40, method: 'getFollowers' },
    { mode: 'following', count: 50, method: 'getFollowing' },
    { mode: 'blocked', count: 60, method: 'getBlockedUsers' },
  ] as const)(
    'loads $mode and its count with independent silent requests',
    async ({ mode, count, method }) => {
      const wrapper = mountRelationsTab(mode)
      await flushPromises()

      expect(wrapper.get('.relation-name').text()).toBe('initial')
      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe(String(count))
      expect(state[method]).toHaveBeenCalledWith(
        { limit: 20, cursor: null },
        { signal: expect.any(AbortSignal), skipErrorToast: true }
      )
      expect(state.getSummary).toHaveBeenCalledWith({
        signal: expect.any(AbortSignal),
        skipErrorToast: true,
      })
      expect(state[method].mock.calls[0]?.[1]?.signal).not.toBe(
        state.getSummary.mock.calls[0]?.[0]?.signal
      )
    }
  )

  it.each([
    { failure: new ApiError('List unavailable', 503), message: 'List unavailable' },
    { failure: new Error('Unexpected failure'), message: 'common.error' },
  ])(
    'shows the current initial failure as $message without a toast',
    async ({ failure, message }) => {
      state.getFollowers.mockRejectedValueOnce(failure)
      const wrapper = mountRelationsTab()
      await flushPromises()

      expect(wrapper.get('.state-indicator-stub').attributes('data-description')).toBe(message)
      expect(state.getSummary).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('keeps loaded users and shows one pagination error, then retries the same cursor', async () => {
    const wrapper = mountRelationsTab()
    await flushPromises()
    state.getFollowers.mockRejectedValueOnce(new ApiError('Next page unavailable', 503))

    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()

    expect(wrapper.get('.relation-name').text()).toBe('initial')
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('Next page unavailable')
    expect(wrapper.get('.load-more-section-stub').attributes('data-loading')).toBe('false')
    expect(state.getFollowers).toHaveBeenLastCalledWith(
      { limit: 20, cursor: 'initial-next' },
      { signal: expect.any(AbortSignal), skipErrorToast: true }
    )

    state.getFollowers.mockResolvedValueOnce({
      items: [...relationPage().items, ...relationPage('appended').items],
      has_more: false,
      next_cursor: null,
    })
    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.relation-name').map((item) => item.text())).toEqual([
      'initial',
      'appended',
    ])
    expect(state.getFollowers.mock.calls.slice(1).map(([options]) => options?.cursor)).toEqual([
      'initial-next',
      'initial-next',
    ])
    expect(state.getSummary).toHaveBeenCalledTimes(1)
    expect(state.toastStore.error).toHaveBeenCalledTimes(1)
  })

  it('continues from the loaded cursor with the new page size after a failed refresh', async () => {
    const wrapper = mountRelationsTab()
    await flushPromises()
    state.getFollowers.mockRejectedValueOnce(new ApiError('Refresh unavailable', 503))

    pageSize.value = 30
    await flushPromises()

    expect(wrapper.get('.relation-name').text()).toBe('initial')
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('Refresh unavailable')
    state.getFollowers.mockResolvedValueOnce(relationPage('appended'))
    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()

    expect(state.getFollowers.mock.calls.map(([options]) => options)).toEqual([
      { limit: 20, cursor: null },
      { limit: 30, cursor: null },
      { limit: 30, cursor: 'initial-next' },
    ])
    expect(wrapper.findAll('.relation-name').map((item) => item.text())).toEqual([
      'initial',
      'appended',
    ])
  })

  it('keeps the loaded count current across pages when the summary fails', async () => {
    state.getSummary.mockRejectedValueOnce(new Error('Summary unavailable'))
    const wrapper = mountRelationsTab()
    await flushPromises()

    expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('1')
    state.getFollowers.mockResolvedValueOnce(relationPage('appended'))
    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()
    expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('2')
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  describe.each([
    { mode: 'following', method: 'getFollowing', action: 'unfollowUser', count: 50 },
    { mode: 'blocked', method: 'getBlockedUsers', action: 'unblockUser', count: 60 },
  ] as const)('after removing a $mode relation', ({ mode, method, action, count }) => {
    it.each(['removal', 'refresh'] as const)(
      'keeps a removal across changes in UUID case during a refresh (%s finishes first)',
      async (first) => {
        const removal = Promise.withResolvers<void>()
        const refresh = Promise.withResolvers<RelationsResponse>()
        state[method]
          .mockResolvedValueOnce(relationPage(userId))
          .mockReturnValueOnce(refresh.promise)
        state[action].mockReturnValueOnce(removal.promise)
        const wrapper = mountRelationsTab(mode)
        await flushPromises()
        await wrapper.get('.relation-action').trigger('click')
        pageSize.value = 30
        await nextTick()
        expect(state[action]).toHaveBeenCalledExactlyOnceWith(userId, { skipErrorToast: true })
        expect(state[method]).toHaveBeenCalledTimes(2)

        if (first === 'removal') {
          removal.resolve()
          await flushPromises()
        }
        refresh.resolve({
          ...relationPage('remaining'),
          items: [...relationPage(userId.toUpperCase()).items, ...relationPage('remaining').items],
        })
        await flushPromises()
        expect(wrapper.find('.relation-action[aria-busy="true"]').exists()).toBe(
          first === 'refresh'
        )
        if (first === 'refresh') {
          removal.resolve()
          await flushPromises()
        }
        expect(wrapper.findAll('.relation-name').map((node) => node.text())).toEqual(['remaining'])
        expect(state.toastStore.success).toHaveBeenCalledTimes(1)
      }
    )

    it('keeps the next page available when the last visible relation is removed', async () => {
      const wrapper = mountRelationsTab(mode)
      await flushPromises()
      await wrapper.get('.relation-actions .button-stub:nth-child(2)').trigger('click')
      await flushPromises()
      expect(wrapper.find('.relation-card').exists()).toBe(false)
      expect.soft(wrapper.find('.state-indicator-stub').exists()).toBe(false)

      state[method].mockRejectedValueOnce(new ApiError('Page unavailable', 503))
      await wrapper.get('.load-more-section-stub').trigger('click')
      await flushPromises()
      expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
      expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('Page unavailable')

      state[method].mockResolvedValueOnce({ items: [], has_more: false, next_cursor: null })
      await wrapper.get('.load-more-section-stub').trigger('click')
      await flushPromises()
      expect(state[method].mock.calls.map(([options]) => options?.cursor)).toEqual([
        null,
        'initial-next',
        'initial-next',
      ])
      expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
      expect(wrapper.get('.state-indicator-stub').attributes('data-variant')).toBe('empty')
    })

    it.each(['reset', 'pagination'] as const)(
      'keeps the confirmed removal when an older %s list finishes and preserves pagination',
      async (stage) => {
        const wrapper = mountRelationsTab(mode)
        await flushPromises()
        const pending = Promise.withResolvers<RelationsResponse>()
        state[method].mockReturnValueOnce(pending.promise)
        if (stage === 'reset') {
          pageSize.value = 30
          await nextTick()
        } else {
          await wrapper.get('.load-more-section-stub').trigger('click')
        }

        state.getSummary.mockResolvedValue({ [mode]: count - 1 })
        await wrapper.get('.relation-actions .button-stub:nth-child(2)').trigger('click')
        await flushPromises()
        expect(state[action]).toHaveBeenCalledExactlyOnceWith('initial', { skipErrorToast: true })
        expect(wrapper.findAll('.relation-card')).toHaveLength(0)
        expect(publishedState(wrapper).total).toBe(count - 1)

        pending.resolve({
          items: [...relationPage().items, ...relationPage('remaining').items],
          has_more: true,
          next_cursor: 'remaining-next',
        })
        await flushPromises()

        expect(wrapper.findAll('.relation-name').map((item) => item.text())).toEqual(['remaining'])
        expect(publishedState(wrapper).total).toBe(count - 1)
        expect(state.toastStore.success).toHaveBeenCalledTimes(1)
        expect(state.toastStore.error).not.toHaveBeenCalled()

        state[method].mockResolvedValueOnce({
          ...relationPage('last'),
          has_more: false,
          next_cursor: null,
        })
        await wrapper.get('.load-more-section-stub').trigger('click')
        await flushPromises()

        expect(state[method]).toHaveBeenLastCalledWith(
          { limit: stage === 'reset' ? 30 : 20, cursor: 'remaining-next' },
          { signal: expect.any(AbortSignal), skipErrorToast: true }
        )
        expect(wrapper.findAll('.relation-name').map((item) => item.text())).toEqual([
          'remaining',
          'last',
        ])
        expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
      }
    )

    it.each(['success', 'failure'] as const)(
      'ignores an older summary %s while refreshing the confirmed count',
      async (outcome) => {
        const wrapper = mountRelationsTab(mode)
        await flushPromises()
        const pending = Promise.withResolvers<RelationsSummary>()
        const current = Promise.withResolvers<RelationsSummary>()
        state.getSummary.mockReturnValueOnce(pending.promise).mockReturnValueOnce(current.promise)
        pageSize.value = 30
        await flushPromises()
        const oldConfig = state.getSummary.mock.lastCall?.[0]

        await wrapper.get('.relation-actions .button-stub:nth-child(2)').trigger('click')
        await flushPromises()
        expect(publishedState(wrapper).total).toBe(count - 1)

        if (outcome === 'success') pending.resolve({ [mode]: count })
        else pending.reject(new Error('Old summary failed'))
        await flushPromises()

        expect(publishedState(wrapper).total).toBe(count - 1)
        expect(oldConfig?.signal?.aborted).toBe(true)
        expect(state.getSummary).toHaveBeenCalledTimes(3)

        current.resolve({ [mode]: count - 1 })
        await flushPromises()
        expect(publishedState(wrapper).total).toBe(count - 1)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )

    it('keeps the relation when removal fails during a reload', async () => {
      const wrapper = mountRelationsTab(mode)
      await flushPromises()
      const pending = Promise.withResolvers<RelationsResponse>()
      state[method].mockReturnValueOnce(pending.promise)
      pageSize.value = 30
      await nextTick()
      state[action].mockRejectedValueOnce(new ApiError('Removal failed', 503))

      await wrapper.get('.relation-actions .button-stub:nth-child(2)').trigger('click')
      await flushPromises()
      pending.resolve(relationPage())
      await flushPromises()

      expect(wrapper.get('.relation-name').text()).toBe('initial')
      expect(publishedState(wrapper).total).toBe(count)
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('Removal failed')
    })

    it.each(['missing count', 'request failure'])(
      'keeps the confirmed total after a summary refresh with %s',
      async (outcome) => {
        const wrapper = mountRelationsTab(mode)
        await flushPromises()
        if (outcome === 'missing count') state.getSummary.mockResolvedValueOnce({})
        else state.getSummary.mockRejectedValueOnce(new Error('Summary unavailable'))

        await wrapper.get('.relation-actions .button-stub:nth-child(2)').trigger('click')
        await flushPromises()

        expect(publishedState(wrapper).total).toBe(count - 1)
        expect(wrapper.findAll('.relation-card')).toHaveLength(0)
        expect(state.toastStore.success).toHaveBeenCalledTimes(1)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )

    it('accepts an explicit zero total after removing the last relation', async () => {
      const wrapper = mountRelationsTab(mode)
      await flushPromises()
      state.getSummary.mockResolvedValueOnce({ [mode]: 0 })

      await wrapper.get('.relation-actions .button-stub:nth-child(2)').trigger('click')
      await flushPromises()

      expect(publishedState(wrapper).total).toBe(0)
    })

    it.each(['success', 'failure'] as const)(
      'ignores a removal %s after unmount without starting another summary',
      async (outcome) => {
        const wrapper = mountRelationsTab(mode)
        await flushPromises()
        const pending = Promise.withResolvers<void>()
        state[action].mockReturnValueOnce(pending.promise)
        await wrapper.get('.relation-actions .button-stub:nth-child(2)').trigger('click')
        wrapper.unmount()
        const previous = publishedState(wrapper)

        if (outcome === 'success') pending.resolve()
        else pending.reject(new ApiError('Old removal failed', 503))
        await flushPromises()

        expect(publishedState(wrapper)).toEqual(previous)
        expect(state.getSummary).toHaveBeenCalledTimes(1)
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )
  })

  describe.each([
    { mode: 'following', action: 'unfollowUser', count: 50 },
    { mode: 'blocked', action: 'unblockUser', count: 60 },
  ] as const)('real service failure feedback for $mode', ({ mode, action, count }) => {
    beforeEach(() => {
      state[action].mockImplementation(realRelationsService[action])
      transport.delete.mockReset()
    })

    it.each(['current', 'another account', 'new session', 'unmount'] as const)(
      'reports a removal failure only for the current view after %s',
      async (transition) => {
        const pending = Promise.withResolvers<Response>()
        transport.delete.mockImplementation((_endpoint, config) =>
          pending.promise.then((response) => handleErrorResponse(response, config?.skipErrorToast))
        )
        const wrapper = mountRelationsTab(mode)
        await flushPromises()
        await wrapper.get('.relation-actions .button-stub:nth-child(2)').trigger('click')
        expect(publishedState(wrapper).action).toBe('initial')

        if (transition === 'another account' || transition === 'new session') {
          const owner = transition === 'another account' ? 'another-user' : 'self-user'
          transitionAuthSessionScope(owner)
          state.authStore.user = { id: owner }
          await flushPromises()
        } else if (transition === 'unmount') {
          wrapper.unmount()
        }
        const previous = publishedState(wrapper)

        pending.resolve(
          new Response(JSON.stringify({ message: 'Temporary removal failure' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          })
        )
        await flushPromises()

        expect(state.toastStore.error.mock.calls.map(([message]) => message)).toEqual(
          transition === 'current' ? ['error.serverError'] : []
        )
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.getSummary).toHaveBeenCalledTimes(
          transition === 'another account' || transition === 'new session' ? 2 : 1
        )
        expect(publishedState(wrapper).total).toBe(count)
        expect(publishedState(wrapper)).toEqual({
          ...previous,
          action: transition === 'current' ? null : previous.action,
        })
      }
    )
  })

  describe('session changes', () => {
    it.each([
      { mode: 'followers', method: 'getFollowers', count: 40 },
      { mode: 'following', method: 'getFollowing', count: 50 },
      { mode: 'blocked', method: 'getBlockedUsers', count: 60 },
    ] as const)(
      'clears and reloads the $mode list for another account',
      async ({ mode, method, count }) => {
        const wrapper = mountRelationsTab(mode)
        await flushPromises()
        const current = Promise.withResolvers<RelationsResponse>()
        state[method].mockReturnValueOnce(current.promise)

        transitionAuthSessionScope('another-user')
        state.authStore.user = { id: 'another-user' }
        await nextTick()

        expect(publishedState(wrapper)).toEqual({
          users: [],
          total: null,
          error: null,
          cursor: null,
          loading: true,
          loadingMore: false,
          action: null,
        })
        expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
        expect(state[method]).toHaveBeenLastCalledWith(
          { limit: 20, cursor: null },
          { signal: expect.any(AbortSignal), skipErrorToast: true }
        )

        current.resolve(relationPage('current'))
        await flushPromises()
        expect(wrapper.get('.relation-name').text()).toBe('current')
        expect(publishedState(wrapper).total).toBe(count)
        expect(state[method]).toHaveBeenCalledTimes(2)
      }
    )

    it('reloads for a new session of the same account', async () => {
      const wrapper = mountRelationsTab('following')
      await flushPromises()
      state.getFollowing.mockResolvedValueOnce(relationPage('new-session'))

      transitionAuthSessionScope('self-user')
      await flushPromises()

      expect(wrapper.get('.relation-name').text()).toBe('new-session')
      expect(publishedState(wrapper).cursor).toBe('new-session-next')
      expect(state.getFollowing).toHaveBeenCalledTimes(2)
      expect(state.getSummary).toHaveBeenCalledTimes(2)
    })

    describe.each([
      { mode: 'following', method: 'getFollowing', action: 'unfollowUser' },
      { mode: 'blocked', method: 'getBlockedUsers', action: 'unblockUser' },
    ] as const)('before the $mode session watcher runs', ({ mode, method, action }) => {
      it.each(['another account', 'same account session', 'account only'] as const)(
        'rejects old row actions, pagination and summaries after %s',
        async (transition) => {
          const wrapper = mountRelationsTab(mode)
          await flushPromises()
          const oldAction = wrapper.get('.relation-actions .button-stub:nth-child(2)')
          const current = Promise.withResolvers<RelationsResponse>()
          state[method].mockReturnValueOnce(current.promise)

          if (transition === 'same account session') transitionAuthSessionScope('self-user')
          else {
            if (transition === 'another account') transitionAuthSessionScope('another-user')
            state.authStore.user = { id: 'another-user' }
          }
          oldAction.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
          const pagination: Promise<void> = Reflect.get(wrapper.vm, 'loadMore')()
          const summary: Promise<void> = Reflect.get(wrapper.vm, 'refreshRelationsSummary')()

          expect.soft(state[action]).not.toHaveBeenCalled()
          expect.soft(state[method]).toHaveBeenCalledTimes(1)
          expect.soft(state.getSummary).toHaveBeenCalledTimes(1)
          expect.soft(publishedState(wrapper).action).toBeNull()

          await flushPromises()
          current.resolve(relationPage('current'))
          await Promise.all([pagination, summary])
          await flushPromises()
          expect(state[method]).toHaveBeenCalledTimes(2)
          expect(state[method]).toHaveBeenLastCalledWith(
            { limit: 20, cursor: null },
            { signal: expect.any(AbortSignal), skipErrorToast: true }
          )
          expect(wrapper.get('.relation-name').text()).toBe('current')
          expect(state.toastStore.success).not.toHaveBeenCalled()
          expect(state.toastStore.error).not.toHaveBeenCalled()
        }
      )
    })

    describe.each(['initial list', 'pagination', 'summary'] as const)(
      'with a pending %s',
      (stage) => {
        it.each(['success', 'failure'] as const)(
          'ignores old %s while the next account loads',
          async (outcome) => {
            const oldList = Promise.withResolvers<RelationsResponse>()
            const oldSummary = Promise.withResolvers<RelationsSummary>()
            if (stage === 'initial list') state.getFollowing.mockReturnValueOnce(oldList.promise)
            if (stage === 'summary') state.getSummary.mockReturnValueOnce(oldSummary.promise)
            const wrapper = mountRelationsTab('following')
            await flushPromises()
            if (stage === 'pagination') {
              state.getFollowing.mockReturnValueOnce(oldList.promise)
              await wrapper.get('.load-more-section-stub').trigger('click')
            }
            const oldSignal =
              stage === 'summary'
                ? state.getSummary.mock.lastCall?.[0]?.signal
                : state.getFollowing.mock.lastCall?.[1]?.signal
            const current = Promise.withResolvers<RelationsResponse>()
            state.getFollowing.mockReturnValueOnce(current.promise)

            transitionAuthSessionScope('another-user')
            state.authStore.user = { id: 'another-user' }
            await nextTick()
            const previous = publishedState(wrapper)
            if (stage === 'summary') {
              if (outcome === 'success') oldSummary.resolve({ following: 99 })
              else oldSummary.reject(new Error('Old summary failed'))
            } else if (outcome === 'success') oldList.resolve(relationPage('stale'))
            else oldList.reject(new ApiError('Old list failed', 503))
            await flushPromises()

            expect(publishedState(wrapper)).toEqual(previous)
            expect(previous.users).toEqual([])
            expect(previous.loading).toBe(true)
            expect(oldSignal?.aborted).toBe(true)
            expect(state.toastStore.error).not.toHaveBeenCalled()
            current.resolve(relationPage('current'))
            await flushPromises()
            expect(wrapper.get('.relation-name').text()).toBe('current')
            expect(publishedState(wrapper).total).toBe(50)
          }
        )
      }
    )

    describe.each([
      { mode: 'following', action: 'unfollowUser', count: 50 },
      { mode: 'blocked', action: 'unblockUser', count: 60 },
    ] as const)('with a pending $mode removal', ({ mode, action, count }) => {
      describe.each(['another account', 'a new session'] as const)(
        'after moving to %s',
        (transition) => {
          it.each(['success', 'failure'] as const)(
            'ignores old %s and keeps a current removal pending',
            async (outcome) => {
              const wrapper = mountRelationsTab(mode)
              await flushPromises()
              const pending = Promise.withResolvers<void>()
              state[action].mockReturnValueOnce(pending.promise)
              await wrapper.get('.relation-actions .button-stub:nth-child(2)').trigger('click')

              const owner = transition === 'another account' ? 'another-user' : 'self-user'
              transitionAuthSessionScope(owner)
              state.authStore.user = { id: owner }
              await flushPromises()
              const current = Promise.withResolvers<void>()
              state[action].mockReturnValueOnce(current.promise)
              await wrapper.get('.relation-actions .button-stub:nth-child(2)').trigger('click')
              expect(state[action]).toHaveBeenCalledTimes(2)
              const previous = publishedState(wrapper)

              if (outcome === 'success') pending.resolve()
              else pending.reject(new ApiError('Old removal failed', 503))
              await flushPromises()

              expect(publishedState(wrapper)).toEqual(previous)
              expect(previous.action).toBe('initial')
              expect(state.getSummary).toHaveBeenCalledTimes(2)
              expect(state.toastStore.success).not.toHaveBeenCalled()
              expect(state.toastStore.error).not.toHaveBeenCalled()

              state.getSummary.mockResolvedValue({ [mode]: count - 1 })
              current.resolve()
              await flushPromises()
              expect(publishedState(wrapper).users).toEqual([])
              expect(publishedState(wrapper).action).toBeNull()
              expect(publishedState(wrapper).total).toBe(count - 1)
              expect(state.toastStore.success).toHaveBeenCalledTimes(1)
            }
          )
        }
      )
    })

    it('clears private state on logout and ignores a pending removal', async () => {
      const wrapper = mountRelationsTab('following')
      await flushPromises()
      const pending = Promise.withResolvers<void>()
      state.unfollowUser.mockReturnValueOnce(pending.promise)
      await wrapper.get('.relation-actions .button-stub:nth-child(2)').trigger('click')

      transitionAuthSessionScope(null)
      state.authStore.user = null
      await nextTick()
      pending.resolve()
      await flushPromises()
      pageSize.value = 30
      await flushPromises()

      expect(publishedState(wrapper)).toEqual({
        users: [],
        total: null,
        error: null,
        cursor: null,
        loading: false,
        loadingMore: false,
        action: null,
      })
      expect(state.getFollowing).toHaveBeenCalledTimes(1)
      expect(state.getSummary).toHaveBeenCalledTimes(1)
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    })

    it('does not load private relations without an account', async () => {
      state.authStore.user = null
      transitionAuthSessionScope(null)
      const wrapper = mountRelationsTab('following')
      await flushPromises()

      expect(publishedState(wrapper).users).toEqual([])
      expect(publishedState(wrapper).loading).toBe(false)
      expect(state.getFollowing).not.toHaveBeenCalled()
      expect(state.getSummary).not.toHaveBeenCalled()
    })
  })

  describe.each(['initial', 'pagination'] as const)('with a pending %s list', (stage) => {
    it.each(['success', 'failure'] as const)(
      'ignores %s after unmount without starting a summary',
      async (outcome) => {
        const pending = Promise.withResolvers<RelationsResponse>()
        if (stage === 'initial') state.getFollowers.mockReturnValueOnce(pending.promise)
        const wrapper = mountRelationsTab()
        await flushPromises()
        if (stage === 'pagination') {
          state.getFollowers.mockReturnValueOnce(pending.promise)
          await wrapper.get('.load-more-section-stub').trigger('click')
        }
        const config = state.getFollowers.mock.lastCall?.[1]
        wrapper.unmount()
        const previous = publishedState(wrapper)

        if (outcome === 'success') pending.resolve(relationPage('stale'))
        else pending.reject(new ApiError('Old list failed', 503))
        await flushPromises()

        expect(publishedState(wrapper)).toEqual(previous)
        expect(state.getSummary).toHaveBeenCalledTimes(stage === 'initial' ? 0 : 1)
        expect(config?.signal?.aborted).toBe(true)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )

    it.each(['success', 'failure'] as const)(
      'ignores old %s while a page size reset is loading',
      async (outcome) => {
        const pending = Promise.withResolvers<RelationsResponse>()
        const current = Promise.withResolvers<RelationsResponse>()
        if (stage === 'initial') state.getFollowers.mockReturnValueOnce(pending.promise)
        const wrapper = mountRelationsTab()
        await flushPromises()
        if (stage === 'pagination') {
          state.getFollowers.mockReturnValueOnce(pending.promise)
          await wrapper.get('.load-more-section-stub').trigger('click')
        }
        const oldConfig = state.getFollowers.mock.lastCall?.[1]
        state.getFollowers.mockReturnValueOnce(current.promise)
        pageSize.value = 30
        await nextTick()
        const currentConfig = state.getFollowers.mock.lastCall?.[1]
        const previous = publishedState(wrapper)

        if (outcome === 'success') pending.resolve(relationPage('stale'))
        else pending.reject(new ApiError('Old list failed', 503))
        await flushPromises()

        expect(publishedState(wrapper)).toEqual(previous)
        expect(state.getSummary).toHaveBeenCalledTimes(stage === 'initial' ? 0 : 1)
        expect(oldConfig?.signal?.aborted).toBe(true)
        expect(currentConfig?.signal?.aborted).toBe(false)

        current.resolve(relationPage('current'))
        await flushPromises()
        expect(wrapper.get('.relation-name').text()).toBe('current')
        expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')
        expect(state.getFollowers).toHaveBeenLastCalledWith(
          { limit: 30, cursor: null },
          { signal: expect.any(AbortSignal), skipErrorToast: true }
        )
        expect(state.getSummary).toHaveBeenCalledTimes(stage === 'initial' ? 1 : 2)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )
  })

  describe.each(['unmount', 'page size reset'] as const)(
    'with a pending summary on %s',
    (transition) => {
      it.each(['success', 'failure'] as const)('ignores the old summary %s', async (outcome) => {
        const pending = Promise.withResolvers<RelationsSummary>()
        const currentList = Promise.withResolvers<RelationsResponse>()
        state.getSummary.mockReturnValueOnce(pending.promise)
        const wrapper = mountRelationsTab()
        await flushPromises()
        const config = state.getSummary.mock.lastCall?.[0]

        if (transition === 'unmount') wrapper.unmount()
        else {
          state.getFollowers.mockReturnValueOnce(currentList.promise)
          pageSize.value = 30
          await nextTick()
        }
        expect.soft(config?.signal?.aborted).toBe(true)
        expect(state.getSummary).toHaveBeenCalledTimes(1)

        if (transition === 'page size reset') {
          currentList.resolve(relationPage('current'))
          await flushPromises()
        }
        const previous = publishedState(wrapper)
        expect(previous.total).toBe(transition === 'unmount' ? null : 40)

        if (outcome === 'success') pending.resolve({ followers: 99 })
        else pending.reject(new Error('Old summary failed'))
        await flushPromises()

        expect(publishedState(wrapper)).toEqual(previous)
        expect(state.getSummary).toHaveBeenCalledTimes(transition === 'unmount' ? 1 : 2)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      })
    }
  )
})
