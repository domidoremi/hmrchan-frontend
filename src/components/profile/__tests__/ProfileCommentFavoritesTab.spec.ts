import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RequestConfig } from '@/api/client'

enableAutoUnmount(afterEach)

type FavoritesSummary = { commentFavorites?: number | null }

const pageSize = ref(20)

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  apiDelete: vi.fn(),
  getMyCommentFavorites: vi.fn(),
  getSummary: vi.fn<(config?: RequestConfig) => Promise<FavoritesSummary>>(),
  getStats: vi.fn<(config?: RequestConfig) => Promise<FavoritesSummary>>(),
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

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))

vi.mock('@/utils/date', () => ({
  formatRelativeTime: vi.fn((value: string | null | undefined) => `relative:${value ?? 'none'}`),
}))

vi.mock('@/components/profile/ProfileTabHeader.vue', () => ({
  default: {
    template: '<div class="profile-tab-header-stub" />',
  },
}))

vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    template: '<div class="load-more-section-stub" />',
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

  it.each(['content', 'comment_content'] as const)(
    'updates the rendered %s for the same favorited comment after a page-size reset',
    async (contentField) => {
      const comment = {
        comment_id: 'fav-comment-1',
        favorited_at: '2026-04-14T05:00:00.000Z',
        [contentField]: 'Original favorited comment',
        post_id: 'post-favorite',
      }
      const page = { items: [comment], has_more: false, next_cursor: null }
      state.getMyCommentFavorites.mockResolvedValueOnce(page).mockResolvedValueOnce({
        ...page,
        items: [{ ...comment, [contentField]: 'Updated favorited comment' }],
      })
      state.getSummary.mockResolvedValue({ commentFavorites: 1 })
      const wrapper = mount(ProfileCommentFavoritesTab, {
        props: { showHeader: false },
        global: {
          mocks: { $t: (key: string) => key },
          stubs: { AsyncComponentWrapper: true },
        },
      })
      await flushPromises()
      const row = wrapper.get('.timeline-item').element
      expect(wrapper.get('.card-text').text()).toBe('Original favorited comment')

      pageSize.value = 30
      await flushPromises()

      expect(wrapper.get('.timeline-item').element).toBe(row)
      expect(wrapper.get('.card-text').text()).toBe('Updated favorited comment')
    }
  )

  describe('summary requests', () => {
    beforeEach(() => {
      state.getMyCommentFavorites.mockResolvedValue({
        items: [
          {
            id: 'summary-favorite',
            content: 'Summary favorite',
            created_at: '2026-04-14T05:00:00.000Z',
            post_uuid: 'post-summary',
          },
        ],
        has_more: true,
        next_cursor: 'summary-next',
      })
      state.getSummary.mockResolvedValue({ commentFavorites: 12 })
    })

    function mountCommentFavoritesTab() {
      return mount(ProfileCommentFavoritesTab, {
        props: { showHeader: false },
        global: {
          mocks: { $t: (key: string) => key },
          stubs: { AsyncComponentWrapper: true },
        },
      })
    }

    describe.each(['page size reset', 'unmount'] as const)('after %s', (transition) => {
      it.each([
        { stage: 'summary', outcome: 'count' },
        { stage: 'summary', outcome: 'failure' },
        { stage: 'stats', outcome: 'count' },
        { stage: 'stats', outcome: 'failure' },
      ] as const)('ignores the old $stage request with $outcome', async ({ stage, outcome }) => {
        const pending = Promise.withResolvers<FavoritesSummary>()
        if (stage === 'summary') {
          state.getSummary
            .mockReturnValueOnce(pending.promise)
            .mockResolvedValueOnce({ commentFavorites: 12 })
        } else {
          state.getSummary.mockResolvedValueOnce({}).mockResolvedValueOnce({ commentFavorites: 12 })
          state.getStats.mockReturnValueOnce(pending.promise)
        }

        const wrapper = mountCommentFavoritesTab()
        await flushPromises()
        const config =
          stage === 'summary'
            ? state.getSummary.mock.calls[0]?.[0]
            : state.getStats.mock.calls[0]?.[0]
        const initialSummaryCalls = state.getSummary.mock.calls.length

        if (transition === 'page size reset') {
          pageSize.value = 30
          await nextTick()
          await flushPromises()
        } else {
          wrapper.unmount()
        }

        const publishedTotal: unknown = Reflect.get(wrapper.vm, 'total')
        expect.soft(config?.signal?.aborted).toBe(true)
        expect(publishedTotal).toBe(transition === 'page size reset' ? 12 : null)

        if (outcome === 'failure') {
          pending.reject(new Error('Old request failed'))
        } else {
          pending.resolve({ commentFavorites: 99 })
        }
        await flushPromises()

        expect(Reflect.get(wrapper.vm, 'total')).toBe(publishedTotal)
        expect(state.getSummary).toHaveBeenCalledTimes(
          transition === 'page size reset' ? initialSummaryCalls + 1 : initialSummaryCalls
        )
        expect(state.getStats).toHaveBeenCalledTimes(stage === 'stats' ? 1 : 0)
        expect(config?.signal?.aborted).toBe(true)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      })
    })
  })
})
