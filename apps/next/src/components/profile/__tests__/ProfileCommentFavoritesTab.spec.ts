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

const preferredPageSize = ref(20)
vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => preferredPageSize,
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

const RemovalDialogStub = {
  name: 'RemovalDialogStub',
  props: ['isOpen'],
  emits: ['confirm', 'update:isOpen'],
  template:
    '<div v-if="isOpen" role="alertdialog"><button type="button" class="refresh-confirm" @click="$emit(\'confirm\')">Confirm</button></div>',
}

describe('ProfileCommentFavoritesTab', () => {
  it.each(['removed', 'empty', 'retained', 'failed'] as const)(
    'keeps the removal confirmation consistent when a refresh is %s',
    async (result) => {
      const first = {
        id: 'comment-1',
        comment_id: 'comment-1',
        content: 'First comment',
        created_at: '2026-04-14T00:00:00Z',
        favorited_at: '2026-04-14T00:00:00Z',
        liked_at: '2026-04-14T00:00:00Z',
        post_id: 'post-1',
      }
      const sibling = { ...first, id: 'comment-2', comment_id: 'comment-2', content: 'Sibling' }
      const page = (items: (typeof first)[]) => ({ items, has_more: false, next_cursor: null })
      state.getMyCommentFavorites.mockResolvedValueOnce(page([first, sibling]))
      if (result === 'failed')
        state.getMyCommentFavorites.mockRejectedValueOnce(new Error('offline'))
      else
        state.getMyCommentFavorites.mockResolvedValueOnce(
          page(result === 'empty' ? [] : result === 'retained' ? [first, sibling] : [sibling])
        )
      state.getSummary.mockResolvedValue({ comments: 2, likes: 2, commentFavorites: 2 })
      const wrapper = mount(ProfileCommentFavoritesTab, {
        attachTo: document.body,
        global: {
          mocks: { $t: (key: string) => key },
          stubs: {
            ConfirmDialog: RemovalDialogStub,
            AsyncComponentWrapper: RemovalDialogStub,
          },
        },
      })
      await flushPromises()
      await wrapper.get('.unfav-btn').trigger('click')
      wrapper.get<HTMLButtonElement>('.refresh-confirm').element.focus()
      preferredPageSize.value = 30
      await flushPromises()

      const removed = result === 'removed' || result === 'empty'
      expect(wrapper.find('[role="alertdialog"]').exists()).toBe(!removed)
      const target = removed
        ? result === 'empty'
          ? wrapper.element
          : wrapper.get('.unfav-btn').element
        : wrapper.get('.refresh-confirm').element
      expect(document.activeElement).toBe(target)
      wrapper.getComponent(RemovalDialogStub).vm.$emit('confirm')
      await flushPromises()
      expect(state.apiDelete).toHaveBeenCalledTimes(removed ? 0 : 1)
      wrapper.unmount()
    }
  )

  beforeEach(() => {
    preferredPageSize.value = 20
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
})
