import { enableAutoUnmount, flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  authStore: { user: { id: 'alice' } as { id: string } | null },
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

vi.mock('@/stores', () => ({
  useAuthStore: () => state.authStore,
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
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'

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
    state.authStore = reactive({ user: { id: 'alice' } })
    transitionAuthSessionScope('alice')
    preferredPageSize.value = 20
    state.apiDelete.mockReset()
    state.getMyCommentFavorites.mockReset()
    state.getSummary.mockReset()
    state.getStats.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
  })

  function mountFavorites(showHeader = true) {
    return mount(ProfileCommentFavoritesTab, {
      props: { showHeader },
      global: {
        mocks: { $t: (key: string) => key },
        stubs: {
          RouterLink: RouterLinkStub,
          Heart: true,
          Bookmark: true,
          BookmarkMinus: true,
          ConfirmDialog: {
            props: ['isOpen'],
            emits: ['update:isOpen', 'confirm'],
            template: `
              <div class="confirm-dialog-stub" :data-open="String(isOpen)">
                <button type="button" class="confirm-dialog-confirm" @click="$emit('confirm'); $emit('update:isOpen', false)" />
              </div>
            `,
          },
        },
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

  it('retries from the next cursor after an empty first page of favorites', async () => {
    state.getMyCommentFavorites
      .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'page-2' })
      .mockRejectedValueOnce(new Error('Page unavailable'))
      .mockResolvedValueOnce(page('second'))
    const wrapper = mountFavorites()
    await flushPromises()
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getMyCommentFavorites.mock.calls[2]?.[0]?.cursor).toBe('page-2')
    expect(wrapper.get('.card-text').text()).toBe('second')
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

  it.each([null, '   '])(
    'allows retry when a favorites page has an invalid cursor %j',
    async (cursor) => {
      state.getMyCommentFavorites
        .mockResolvedValueOnce(page('first', 'A'))
        .mockResolvedValueOnce({ ...page('invalid', cursor), has_more: true })
        .mockResolvedValueOnce(page('second'))
      state.getSummary.mockResolvedValue({ commentFavorites: 2 })
      const wrapper = mountFavorites()
      await flushPromises()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(wrapper.findAll('.card-text').map((card) => card.text())).toEqual(['first'])
      expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')

      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()
      expect(state.getMyCommentFavorites.mock.calls[2]?.[0]).toEqual({ limit: 20, cursor: 'A' })
      expect(wrapper.findAll('.card-text').map((card) => card.text())).toEqual(['first', 'second'])
    }
  )

  it.each(['summary', 'stats'] as const)(
    'updates the loaded count during pagination when %s is unavailable',
    async (failure) => {
      state.getMyCommentFavorites
        .mockResolvedValueOnce(page('first', 'next-page'))
        .mockResolvedValueOnce(page('second'))
      if (failure === 'summary') state.getSummary.mockRejectedValueOnce(new Error('Unavailable'))
      else {
        state.getSummary.mockResolvedValueOnce({ commentFavorites: null })
        state.getStats.mockRejectedValueOnce(new Error('Unavailable'))
      }
      const wrapper = mountFavorites()
      await flushPromises()
      expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('1')

      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()

      expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
      expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('2')
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('preserves the last successful cursor when a page-size refresh fails', async () => {
    state.getMyCommentFavorites
      .mockResolvedValueOnce(page('first-comment', 'page-2'))
      .mockRejectedValueOnce(new Error('Refresh unavailable'))
      .mockResolvedValueOnce(page('second-comment'))
    state.getSummary.mockResolvedValue({ commentFavorites: 2 })
    const wrapper = mountFavorites()
    await flushPromises()

    preferredPageSize.value = 30
    await flushPromises()
    expect(state.getMyCommentFavorites.mock.calls[1]?.[0]).toEqual({ limit: 30, cursor: null })
    expect(wrapper.get('.card-text').text()).toBe('first-comment')
    expect(wrapper.get('.load-more-btn').text()).toContain('common.loadMore')
    expect(wrapper.get('[role="status"]').text()).toBe('')
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getMyCommentFavorites.mock.calls[2]?.[0]).toEqual({ limit: 30, cursor: 'page-2' })
    expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
  })

  it('updates edited comment text even when the other fields do not change', async () => {
    const initial = page('original')
    state.getMyCommentFavorites.mockResolvedValueOnce(initial).mockResolvedValueOnce({
      ...initial,
      items: [{ ...initial.items[0], comment_content: 'edited' }],
    })
    state.getSummary.mockResolvedValue({ commentFavorites: 1 })
    const wrapper = mountFavorites()
    await flushPromises()
    expect(wrapper.get('.card-text').text()).toBe('original')
    preferredPageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.card-text').text()).toBe('edited')
  })

  it('shows the history author and removes the comment by its ID even with a separate favorite ID', async () => {
    const favorite = page('comment-42')
    state.getMyCommentFavorites.mockResolvedValue({
      ...favorite,
      items: [{ ...favorite.items[0], id: 'favorite-7', comment_author: 'alice' }],
    })
    state.getSummary.mockResolvedValue({ commentFavorites: 1 })
    state.apiDelete.mockResolvedValue(undefined)
    const wrapper = mountFavorites()
    await flushPromises()
    expect(wrapper.get('.card-author').text()).toBe('@alice')
    await wrapper.get('.unfav-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    expect(state.apiDelete).toHaveBeenCalledExactlyOnceWith('comment-42', { skipErrorToast: true })
  })

  it('blocks overlapping confirmations and lets another item be removed after a failure', async () => {
    const pending = Promise.withResolvers<void>()
    state.getMyCommentFavorites.mockResolvedValue({
      ...page('first'),
      items: [...page('first').items, ...page('second').items],
    })
    state.getSummary.mockResolvedValue({ commentFavorites: 2 })
    state.apiDelete.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(undefined)
    const wrapper = mountFavorites()
    await flushPromises()
    const buttons = wrapper.findAll('.unfav-btn')
    await buttons[0]!.trigger('click')
    const confirm = wrapper.get('.confirm-dialog-confirm')
    await confirm.trigger('click')
    expect(buttons.every((button) => button.attributes('disabled') !== undefined)).toBe(true)
    await buttons[1]!.trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('false')
    await confirm.trigger('click')
    expect(state.apiDelete).toHaveBeenCalledOnce()

    pending.reject(new Error('Unavailable'))
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
    expect(buttons.every((button) => button.attributes('disabled') === undefined)).toBe(true)
    await buttons[1]!.trigger('click')
    await confirm.trigger('click')
    await flushPromises()
    expect(state.apiDelete).toHaveBeenCalledTimes(2)
    expect(wrapper.get('.card-text').text()).toBe('first')
  })

  it.each(['resolve', 'reject'] as const)(
    'ignores unfavorite feedback when the request %ss after unmount',
    async (completion) => {
      const pending = await startRemovalAndLeave()
      expect(state.apiDelete).toHaveBeenCalledOnce()

      if (completion === 'resolve') pending.resolve()
      else pending.reject(new Error('Late failure'))
      await flushPromises()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  async function startRemovalAndLeave() {
    const pending = Promise.withResolvers<void>()
    state.getMyCommentFavorites.mockResolvedValue(page('leaving'))
    state.getSummary.mockResolvedValue({ commentFavorites: 1 })
    state.apiDelete.mockReturnValueOnce(pending.promise)
    const first = mountFavorites()
    await flushPromises()
    await first.get('.unfav-btn').trigger('click')
    await first.get('.confirm-dialog-confirm').trigger('click')
    first.unmount()
    return pending
  }

  it.each(['resolve', 'reject'] as const)(
    'loads reopened favorites once after the pending removal %ss',
    async (completion) => {
      const pending = await startRemovalAndLeave()
      const current = mountFavorites()
      await flushPromises()
      preferredPageSize.value = 30
      await flushPromises()
      expect(current.find('.loading-skeleton').exists()).toBe(true)
      expect(current.find('.unfav-btn').exists()).toBe(false)
      expect(state.getMyCommentFavorites).toHaveBeenCalledOnce()
      expect(state.getSummary).toHaveBeenCalledOnce()

      if (completion === 'resolve') {
        state.getMyCommentFavorites.mockResolvedValueOnce(page('remaining'))
        pending.resolve()
      } else pending.reject(new Error('Late failure'))
      await flushPromises()
      expect(state.getMyCommentFavorites).toHaveBeenCalledTimes(2)
      expect(state.getMyCommentFavorites.mock.lastCall?.[0]).toEqual({ limit: 30, cursor: null })
      expect(state.getSummary).toHaveBeenCalledTimes(2)
      expect(current.get('.card-text').text()).toBe(
        completion === 'resolve' ? 'remaining' : 'leaving'
      )
      expect(state.apiDelete).toHaveBeenCalledOnce()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('does not fetch for an abandoned favorites view after the previous removal', async () => {
    const pending = await startRemovalAndLeave()
    const current = mountFavorites()
    await flushPromises()
    current.unmount()
    pending.resolve()
    await flushPromises()
    expect(state.getMyCommentFavorites).toHaveBeenCalledOnce()
    expect(state.getSummary).toHaveBeenCalledOnce()
  })

  it('isolates a previous removal across new sessions for the same account', async () => {
    transitionAuthSessionScope('alice')
    try {
      const old = await startRemovalAndLeave()
      const abandoned = mountFavorites()
      await flushPromises()
      abandoned.unmount()
      transitionAuthSessionScope('alice')
      const recent = await startRemovalAndLeave()
      old.resolve()
      await flushPromises()
      const current = mountFavorites()
      await flushPromises()
      expect(state.getMyCommentFavorites).toHaveBeenCalledTimes(2)
      expect(abandoned.find('.unfav-btn').exists()).toBe(false)
      expect(current.find('.loading-skeleton').exists()).toBe(true)
      state.getMyCommentFavorites.mockResolvedValueOnce(page('new-session'))
      recent.resolve()
      await flushPromises()
      expect(current.get('.card-text').text()).toBe('new-session')
      expect(state.getMyCommentFavorites).toHaveBeenCalledTimes(3)
    } finally {
      transitionAuthSessionScope(null)
    }
  })

  it('links a favorited reply by its fallback id and updates local state after unfavorite', async () => {
    const postId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    const commentId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
    state.getMyCommentFavorites.mockResolvedValue({
      items: [
        {
          id: commentId,
          created_at: '2026-04-14T05:00:00.000Z',
          content: 'Favorited reply',
          author_username: 'alice',
          post_uuid: postId,
          post_title: 'Thread source',
          likes_count: 6,
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ commentFavorites: 3 })
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mountFavorites(false)

    await flushPromises()

    expect(wrapper.text()).toContain('Favorited reply')
    expect(wrapper.text()).toContain('@alice')
    expect(wrapper.text()).toContain('Thread source')

    expect(wrapper.getComponent(RouterLinkStub).props('to')).toBe(
      `/post/${postId}#comment-${commentId}`
    )

    await wrapper.get('.unfav-btn').trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('true')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(state.apiDelete).toHaveBeenCalledExactlyOnceWith(commentId, {
      skipErrorToast: true,
    })
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(state.getMyCommentFavorites).toHaveBeenCalledOnce()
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

    const wrapper = mountFavorites(false)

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

    const wrapper = mountFavorites()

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

  it.each([50, null])(
    'keeps the pre-unfavorite total when a summary finishes during removal (previous total %s)',
    async (previousTotal) => {
      const removal = Promise.withResolvers<void>()
      const summary = Promise.withResolvers<{ commentFavorites: number }>()
      state.getMyCommentFavorites.mockResolvedValue({
        ...page('removed', 'next-page'),
        items: [...page('removed').items, ...page('kept').items],
      })
      if (previousTotal !== null)
        state.getSummary.mockResolvedValueOnce({ commentFavorites: previousTotal })
      state.getSummary.mockReturnValueOnce(summary.promise)
      state.apiDelete.mockReturnValueOnce(removal.promise)
      const wrapper = mountFavorites(false)
      await flushPromises()
      const progress = wrapper.getComponent(LoadMoreSection)
      expect(progress.props('total')).toBe(previousTotal ?? 2)

      await wrapper.get('.unfav-btn').trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      expect(state.apiDelete).toHaveBeenCalledExactlyOnceWith('removed', { skipErrorToast: true })
      if (previousTotal !== null) {
        preferredPageSize.value = 30
        await flushPromises()
      }
      expect(state.getMyCommentFavorites.mock.lastCall?.[0]).toEqual({
        limit: previousTotal === null ? 20 : 30,
        cursor: null,
      })
      expect(state.getSummary).toHaveBeenCalledTimes(previousTotal === null ? 1 : 2)
      summary.resolve({ commentFavorites: 49 })
      await flushPromises()
      expect(progress.props('total')).toBe(49)

      removal.resolve()
      await flushPromises()
      expect(wrapper.get('.card-text').text()).toBe('kept')
      expect(progress.props('total')).toBe(previousTotal === null ? 1 : 49)
      expect(wrapper.find('.progress-value').exists()).toBe(previousTotal !== null)
    }
  )

  it('resumes pagination immediately when other comments remain after removal', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof page>>()
    state.getMyCommentFavorites
      .mockResolvedValueOnce({
        ...page('removed', 'next-page'),
        items: [...page('removed').items, ...page('kept').items],
      })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(page('another'))
    state.getSummary.mockResolvedValue({ commentFavorites: 3 })
    state.apiDelete.mockResolvedValue(undefined)
    const wrapper = mountFavorites()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await wrapper.get('.unfav-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    expect(wrapper.get('.card-text').text()).toBe('kept')
    expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeUndefined()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getMyCommentFavorites.mock.calls[2]?.[0]).toEqual({
      limit: 20,
      cursor: 'next-page',
    })
    pending.reject(new Error('Aborted page'))
    await flushPromises()
    expect(wrapper.findAll('.card-text').map((card) => card.text())).toEqual(['kept', 'another'])
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
  })

  it('reloads remaining favorites without restoring the removed comment from a pending page', async () => {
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
    const remaining = Promise.withResolvers<ReturnType<typeof page>>()
    state.getMyCommentFavorites
      .mockReturnValueOnce(pendingPage.promise)
      .mockReturnValueOnce(remaining.promise)
    state.getSummary
      .mockResolvedValueOnce({ commentFavorites: 2 })
      .mockResolvedValueOnce({ commentFavorites: 1 })
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mountFavorites(false)

    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await vi.waitFor(() => expect(state.getMyCommentFavorites).toHaveBeenCalledTimes(2))

    await wrapper.get('.unfav-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    expect(wrapper.find('.loading-skeleton').exists()).toBe(true)
    expect(state.getMyCommentFavorites.mock.calls[2]?.[0]).toEqual({ limit: 20, cursor: null })

    const pendingPageSignal = state.getMyCommentFavorites.mock.calls[1]?.[1]?.signal as
      AbortSignal | undefined

    pendingPage.resolve({ items: [favoritedComment], has_more: false, next_cursor: null })
    await flushPromises()

    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(pendingPageSignal?.aborted).toBe(true)
    expect(wrapper.find('.loading-skeleton').exists()).toBe(true)
    remaining.resolve(page('remaining'))
    await flushPromises()
    expect(wrapper.get('.card-text').text()).toBe('remaining')
    expect(state.apiDelete).toHaveBeenCalledOnce()
    expect(state.toastStore.error).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('reloads private rows for a new session of the same account and ignores the old read', async () => {
    const old = Promise.withResolvers<{ items: never[]; has_more: boolean; next_cursor: null }>()
    state.getMyCommentFavorites.mockReturnValueOnce(old.promise).mockResolvedValue({
      items: [
        {
          id: 'new-row',
          comment_id: 'new-row',
          content: 'New private row',
          created_at: '2026-04-14T00:00:00Z',
          liked_at: '2026-04-14T00:00:00Z',
          favorited_at: '2026-04-14T00:00:00Z',
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ comments: 1, likes: 1, commentFavorites: 1 })
    const wrapper = mount(ProfileCommentFavoritesTab, {
      global: { mocks: { $t: (key: string) => key } },
    })
    await flushPromises()
    transitionAuthSessionScope('alice')
    await flushPromises()
    expect(state.getMyCommentFavorites).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('New private row')
    old.resolve({ items: [], has_more: false, next_cursor: null })
    await flushPromises()
    expect(wrapper.text()).toContain('New private row')
    state.authStore.user = null
    await flushPromises()
    expect(wrapper.text()).not.toContain('New private row')
    expect(state.getMyCommentFavorites).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })
})
