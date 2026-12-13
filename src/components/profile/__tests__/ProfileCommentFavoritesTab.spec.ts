import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  apiDelete: vi.fn(),
  getMyCommentFavorites: vi.fn(),
  getSummary: vi.fn(),
  getStats: vi.fn(),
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

vi.mock('@/stores', () => ({
  useToastStore: () => state.toastStore,
}))

vi.mock('@/api', () => {
  class MockApiError extends Error {}

  return {
    ApiError: MockApiError,
    commentService: {
      unfavoriteComment: state.apiDelete,
    },
    historyService: {
      getMyCommentFavorites: state.getMyCommentFavorites,
      getSummary: state.getSummary,
      getStats: state.getStats,
    },
  }
})

vi.mock('@/api/summaryCounts', () => ({
  normalizeHistorySummaryCounts: vi.fn((value: { commentFavorites?: number | null }) => ({
    commentFavorites: value.commentFavorites ?? null,
  })),
}))

const pageSize = ref(20)

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))

vi.mock('@/utils/date', () => ({
  formatRelativeTime: vi.fn((value: string | null | undefined) => `relative:${value ?? 'none'}`),
}))

vi.mock('@/components/profile/ProfileTabHeader.vue', () => ({
  default: {
    props: ['count'],
    template: '<div class="profile-tab-header-stub" :data-count="count ?? \'none\'" />',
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

vi.mock('@/components/ui/Skeleton.vue', () => ({
  default: {
    template: '<div class="skeleton-stub" />',
  },
}))

import ProfileCommentFavoritesTab from '../ProfileCommentFavoritesTab.vue'

describe('ProfileCommentFavoritesTab', () => {
  beforeEach(() => {
    pageSize.value = 20
    state.routerPush.mockReset()
    state.apiDelete.mockReset()
    state.getMyCommentFavorites.mockReset()
    state.getSummary.mockReset()
    state.getStats.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
  })

  function mountFavorites() {
    return mount(ProfileCommentFavoritesTab, {
      global: {
        mocks: { $t: (key: string) => key },
        stubs: { ConfirmDialog: true },
      },
    })
  }

  function page(id: string, cursor: string | null = null) {
    return {
      items: [{ comment_id: id, comment_content: id, favorited_at: '2026-04-14T05:00:00.000Z' }],
      has_more: cursor !== null,
      next_cursor: cursor,
    }
  }

  it('retries a failed initial request from the first page', async () => {
    state.getMyCommentFavorites
      .mockRejectedValueOnce(new Error('Favorites unavailable'))
      .mockResolvedValueOnce(page('first-comment'))
    state.getSummary.mockResolvedValue({ commentFavorites: 1 })
    const wrapper = mountFavorites()
    await flushPromises()
    expect(wrapper.get('.state-indicator-stub').attributes('data-variant')).toBe('error')

    await wrapper.get('.state-indicator-stub').trigger('click')
    await flushPromises()
    expect(state.getMyCommentFavorites.mock.calls[1]?.[0]).toEqual({ limit: 20, cursor: null })
    expect(wrapper.get('.card-text').text()).toBe('first-comment')
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
  })

  it('keeps loaded comments visible and retries the failed page with its cursor', async () => {
    const retry = Promise.withResolvers<ReturnType<typeof page>>()
    state.getMyCommentFavorites
      .mockResolvedValueOnce(page('first-comment', 'page-2'))
      .mockRejectedValueOnce(new Error('Next page unavailable'))
      .mockReturnValueOnce(retry.promise)
    state.getSummary.mockResolvedValue({ commentFavorites: 2 })
    const wrapper = mountFavorites()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('.card-text').text()).toBe('first-comment')
    expect(wrapper.get('[role="status"]').text()).toBe('common.error')
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    expect(state.toastStore.error).not.toHaveBeenCalled()

    await wrapper.get('.load-more-btn').trigger('click')
    expect(wrapper.get('[role="status"]').text()).toBe('')
    expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeDefined()
    expect(state.getMyCommentFavorites.mock.calls[2]?.[0]).toEqual({ limit: 20, cursor: 'page-2' })
    retry.resolve(page('second-comment'))
    await flushPromises()
    expect(wrapper.findAll('.card-text').map((card) => card.text())).toEqual([
      'first-comment',
      'second-comment',
    ])
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
  })

  it('preserves the last successful cursor when a page-size refresh fails', async () => {
    state.getMyCommentFavorites
      .mockResolvedValueOnce(page('first-comment', 'page-2'))
      .mockRejectedValueOnce(new Error('Refresh unavailable'))
      .mockResolvedValueOnce(page('second-comment'))
    state.getSummary.mockResolvedValue({ commentFavorites: 2 })
    const wrapper = mountFavorites()
    await flushPromises()

    pageSize.value = 30
    await flushPromises()
    expect(state.getMyCommentFavorites.mock.calls[1]?.[0]).toEqual({ limit: 30, cursor: null })
    expect(wrapper.get('.card-text').text()).toBe('first-comment')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getMyCommentFavorites.mock.calls[2]?.[0]).toEqual({ limit: 30, cursor: 'page-2' })
    expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
  })

  it('renders favorited comments, routes back to the post, and updates local state after unfavorite', async () => {
    state.getMyCommentFavorites.mockResolvedValue({
      items: [
        {
          id: 'fav-comment-1',
          created_at: '2026-04-14T05:00:00.000Z',
          content: 'Favorited reply',
          author_username: 'alice',
          post_uuid: 'post-88',
          post_title: 'Thread source',
          likes_count: 6,
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ commentFavorites: 3 })
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mount(ProfileCommentFavoritesTab, {
      props: {
        showHeader: false,
      },
      global: {
        mocks: {
          $t: (key: string) => key,
        },
        stubs: {
          Heart: true,
          Bookmark: true,
          BookmarkMinus: true,
          ConfirmDialog: {
            props: ['isOpen'],
            emits: ['update:isOpen', 'confirm'],
            template: `
              <div class="confirm-dialog-stub" :data-open="String(isOpen)">
                <button type="button" class="confirm-dialog-confirm" @click="$emit('confirm')" />
              </div>
            `,
          },
        },
      },
    })

    await flushPromises()

    expect(wrapper.text()).toContain('Favorited reply')
    expect(wrapper.text()).toContain('@alice')
    expect(wrapper.text()).toContain('Thread source')

    await wrapper.get('.post-link').trigger('click')
    expect(state.routerPush).toHaveBeenCalledWith('/post/post-88')

    await wrapper.get('.unfav-btn').trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('true')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(state.apiDelete).toHaveBeenCalledWith('fav-comment-1')
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(state.toastStore.success).toHaveBeenCalledWith('profile.unfavoriteSuccess')
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('reports unfavorite failures through the error toast only', async () => {
    state.getMyCommentFavorites.mockResolvedValue({
      items: [
        {
          id: 'fav-comment-2',
          created_at: '2026-04-14T06:00:00.000Z',
          content: 'Unfavorite failure',
          author_username: 'bob',
          post_id: 'post-99',
          post_title: 'Fallback post',
          likes_count: 0,
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ commentFavorites: 1 })
    state.apiDelete.mockRejectedValue(new Error('unfavorite-failed'))

    const wrapper = mount(ProfileCommentFavoritesTab, {
      props: {
        showHeader: false,
      },
      global: {
        mocks: {
          $t: (key: string) => key,
        },
        stubs: {
          Heart: true,
          Bookmark: true,
          BookmarkMinus: true,
          ConfirmDialog: {
            props: ['isOpen'],
            emits: ['update:isOpen', 'confirm'],
            template: `
              <div class="confirm-dialog-stub" :data-open="String(isOpen)">
                <button type="button" class="confirm-dialog-confirm" @click="$emit('confirm')" />
              </div>
            `,
          },
        },
      },
    })

    await flushPromises()
    await wrapper.get('.unfav-btn').trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('true')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(state.toastStore.error).toHaveBeenCalledWith('common.error')
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
  })

  it('does not restore the favorite count from a pending summary after unfavorite succeeds', async () => {
    state.getMyCommentFavorites.mockResolvedValue({
      items: [
        {
          id: 'fav-comment-3',
          created_at: '2026-04-14T07:00:00.000Z',
          content: 'Favorite being removed',
          author_username: 'carol',
          post_id: 'post-stale-favorite',
          post_title: 'Stale favorite post',
          likes_count: 1,
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    const pendingSummary = Promise.withResolvers<{ commentFavorites: number }>()
    state.getSummary.mockReturnValueOnce(pendingSummary.promise)
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mount(ProfileCommentFavoritesTab, {
      global: {
        mocks: { $t: (key: string) => key },
        stubs: {
          Heart: true,
          Bookmark: true,
          BookmarkMinus: true,
          ConfirmDialog: {
            props: ['isOpen'],
            emits: ['update:isOpen', 'confirm'],
            template:
              '<div><button type="button" class="confirm-dialog-confirm" @click="$emit(\'confirm\')" /></div>',
          },
        },
      },
    })

    await flushPromises()
    const summarySignal = state.getSummary.mock.calls[0]?.[0]?.signal as AbortSignal | undefined
    await wrapper.get('.unfav-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    pendingSummary.resolve({ commentFavorites: 1 })
    await flushPromises()

    expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('none')
    expect(summarySignal?.aborted).toBe(true)
    wrapper.unmount()
  })

  it('does not restore an unfavorited comment from a pending page load', async () => {
    const favoritedComment = {
      id: 'fav-comment-4',
      created_at: '2026-04-14T08:00:00.000Z',
      content: 'Favorite removed during pagination',
      author_username: 'dana',
      post_id: 'post-pending-page',
      post_title: 'Pending page post',
      likes_count: 1,
    }
    const pendingPage = Promise.withResolvers<{
      items: Array<typeof favoritedComment>
      has_more: boolean
      next_cursor: string | null
    }>()
    state.getMyCommentFavorites.mockResolvedValueOnce({
      items: [favoritedComment],
      has_more: true,
      next_cursor: 'next-page',
    })
    state.getMyCommentFavorites.mockReturnValueOnce(pendingPage.promise)
    state.getSummary.mockResolvedValue({ commentFavorites: 2 })
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mount(ProfileCommentFavoritesTab, {
      props: { showHeader: false },
      global: {
        mocks: { $t: (key: string) => key },
        stubs: {
          Heart: true,
          Bookmark: true,
          BookmarkMinus: true,
          ConfirmDialog: {
            props: ['isOpen'],
            emits: ['update:isOpen', 'confirm'],
            template:
              '<div><button type="button" class="confirm-dialog-confirm" @click="$emit(\'confirm\')" /></div>',
          },
        },
      },
    })

    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await vi.waitFor(() => expect(state.getMyCommentFavorites).toHaveBeenCalledTimes(2))

    await wrapper.get('.unfav-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)

    const pendingPageSignal = state.getMyCommentFavorites.mock.calls[1]?.[1]?.signal as
      AbortSignal | undefined

    pendingPage.resolve({ items: [favoritedComment], has_more: false, next_cursor: null })
    await flushPromises()

    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(pendingPageSignal?.aborted).toBe(true)
    expect(state.toastStore.error).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})
