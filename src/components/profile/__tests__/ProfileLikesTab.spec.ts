import { enableAutoUnmount, flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  authStore: { user: { id: 'alice' } as { id: string } | null },
  apiDelete: vi.fn(),
  getMyLikes: vi.fn(),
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
      unlikeComment: state.apiDelete,
    },
    historyService: {
      getMyLikes: state.getMyLikes,
      getSummary: state.getSummary,
      getStats: state.getStats,
    },
  }
})

vi.mock('@/api/summaryCounts', () => ({
  normalizeHistorySummaryCounts: vi.fn((value: { likes?: number | null }) => ({
    likes: value.likes ?? null,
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

import ProfileLikesTab from '../ProfileLikesTab.vue'
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'

const RemovalDialogStub = {
  name: 'RemovalDialogStub',
  props: ['isOpen'],
  emits: ['confirm', 'update:isOpen'],
  template:
    '<div v-if="isOpen" role="alertdialog"><button type="button" class="refresh-confirm" @click="$emit(\'confirm\')">Confirm</button></div>',
}

describe('ProfileLikesTab', () => {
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
      state.getMyLikes.mockResolvedValueOnce(page([first, sibling]))
      if (result === 'failed') state.getMyLikes.mockRejectedValueOnce(new Error('offline'))
      else
        state.getMyLikes.mockResolvedValueOnce(
          page(result === 'empty' ? [] : result === 'retained' ? [first, sibling] : [sibling])
        )
      state.getSummary.mockResolvedValue({ comments: 2, likes: 2, commentFavorites: 2 })
      const wrapper = mount(ProfileLikesTab, {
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
      await wrapper.get('.unlike-btn').trigger('click')
      wrapper.get<HTMLButtonElement>('.refresh-confirm').element.focus()
      preferredPageSize.value = 30
      await flushPromises()

      const removed = result === 'removed' || result === 'empty'
      expect(wrapper.find('[role="alertdialog"]').exists()).toBe(!removed)
      const target = removed
        ? result === 'empty'
          ? wrapper.element
          : wrapper.get('.unlike-btn').element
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
    state.getMyLikes.mockReset()
    state.getSummary.mockReset()
    state.getStats.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
  })

  function mountLikes(showHeader = true) {
    return mount(ProfileLikesTab, {
      props: { showHeader },
      global: {
        mocks: { $t: (key: string) => key },
        stubs: {
          RouterLink: RouterLinkStub,
          Heart: true,
          MessageCircle: true,
          HeartOff: true,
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
      items: [{ comment_id: id, comment_content: id, liked_at: '2026-04-14T03:00:00.000Z' }],
      has_more: cursor !== null,
      next_cursor: cursor,
    }
  }

  it('retries the initial request without a cursor when no likes are available yet', async () => {
    state.getMyLikes
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValueOnce(page('first'))
    state.getSummary.mockResolvedValue({ likes: 1 })
    const wrapper = mountLikes()
    await flushPromises()
    expect(wrapper.get('.state-indicator-stub').attributes('data-variant')).toBe('error')
    await wrapper.get('.state-indicator-stub').trigger('click')
    await flushPromises()
    expect(state.getMyLikes.mock.calls[1]?.[0]).toEqual({ limit: 20, cursor: null })
    expect(wrapper.get('.comment-text').text()).toBe('first')
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
  })

  it('retries from the next cursor after an empty first page of likes', async () => {
    state.getMyLikes
      .mockResolvedValueOnce({ items: [], has_more: true, next_cursor: 'page-2' })
      .mockRejectedValueOnce(new Error('Page unavailable'))
      .mockResolvedValueOnce(page('second'))
    const wrapper = mountLikes()
    await flushPromises()
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getMyLikes.mock.calls[2]?.[0]?.cursor).toBe('page-2')
    expect(wrapper.get('.comment-text').text()).toBe('second')
  })

  it('keeps previous likes visible and retries a failed page using the same cursor', async () => {
    const retry = Promise.withResolvers<ReturnType<typeof page>>()
    state.getMyLikes
      .mockResolvedValueOnce(page('first', 'page-2'))
      .mockRejectedValueOnce(new Error('Page unavailable'))
      .mockReturnValueOnce(retry.promise)
    state.getSummary.mockResolvedValue({ likes: 2 })
    const wrapper = mountLikes()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('.comment-text').text()).toBe('first')
    expect(wrapper.get('[role="status"]').text()).toBe('common.error')
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    expect(state.toastStore.error).not.toHaveBeenCalled()

    await wrapper.get('.load-more-btn').trigger('click')
    expect(wrapper.get('[role="status"]').text()).toBe('')
    expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeDefined()
    expect(state.getMyLikes.mock.calls[2]?.[0]).toEqual({ limit: 20, cursor: 'page-2' })
    retry.resolve(page('second'))
    await flushPromises()
    expect(wrapper.findAll('.comment-text').map((card) => card.text())).toEqual(['first', 'second'])
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
  })

  it('deduplicates legacy numeric likes by comment ID and keeps the first copy', async () => {
    state.getMyLikes.mockResolvedValue({
      has_more: false,
      next_cursor: null,
      items: [
        { comment_id: 10, comment_content: 'original' },
        { comment_id: '10', comment_content: 'duplicate' },
      ],
    })
    state.getSummary.mockResolvedValue({ likes: 1 })
    const wrapper = mountLikes()
    await flushPromises()
    expect(wrapper.findAll('.comment-text').map((card) => card.text())).toEqual(['original'])
  })

  it.each(['summary', 'stats'] as const)(
    'updates the loaded count during pagination when %s is unavailable',
    async (failure) => {
      state.getMyLikes
        .mockResolvedValueOnce(page('first', 'next-page'))
        .mockResolvedValueOnce(page('second'))
      if (failure === 'summary') state.getSummary.mockRejectedValueOnce(new Error('Unavailable'))
      else {
        state.getSummary.mockResolvedValueOnce({ likes: null })
        state.getStats.mockRejectedValueOnce(new Error('Unavailable'))
      }
      const wrapper = mountLikes()
      await flushPromises()
      expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('1')

      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()

      expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
      expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('2')
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('preserves the last successful cursor when the new page size fails to load', async () => {
    state.getMyLikes
      .mockResolvedValueOnce(page('first', 'page-2'))
      .mockRejectedValueOnce(new Error('Refresh unavailable'))
      .mockResolvedValueOnce(page('second'))
    state.getSummary.mockResolvedValue({ likes: 2 })
    const wrapper = mountLikes()
    await flushPromises()
    preferredPageSize.value = 30
    await flushPromises()
    expect(state.getMyLikes.mock.calls[1]?.[0]).toEqual({ limit: 30, cursor: null })
    expect(wrapper.get('.comment-text').text()).toBe('first')
    expect(wrapper.get('.load-more-btn').text()).toContain('common.loadMore')
    expect(wrapper.get('[role="status"]').text()).toBe('')
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getMyLikes.mock.calls[2]?.[0]).toEqual({ limit: 30, cursor: 'page-2' })
    expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
  })

  it('shows edited text when refreshing a liked comment with unchanged metadata', async () => {
    const initial = page('original')
    state.getMyLikes.mockResolvedValueOnce(initial).mockResolvedValueOnce({
      ...initial,
      items: [{ ...initial.items[0], comment_content: 'edited' }],
    })
    state.getSummary.mockResolvedValue({ likes: 1 })
    const wrapper = mountLikes()
    await flushPromises()
    expect(wrapper.get('.comment-text').text()).toBe('original')
    preferredPageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.comment-text').text()).toBe('edited')
  })

  it('prevents overlapping unlikes and re-enables other actions after failure', async () => {
    const pending = Promise.withResolvers<void>()
    state.getMyLikes.mockResolvedValue({
      ...page('first'),
      items: [...page('first').items, ...page('second').items],
    })
    state.getSummary.mockResolvedValue({ likes: 2 })
    state.apiDelete.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(undefined)
    const wrapper = mountLikes()
    await flushPromises()
    const buttons = wrapper.findAll('.unlike-btn')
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
    expect(state.apiDelete).toHaveBeenLastCalledWith('second', { skipErrorToast: true })
    expect(wrapper.get('.comment-text').text()).toBe('first')
  })

  it.each(['resolve', 'reject'] as const)(
    'ignores unlike feedback when the request %ss after unmount',
    async (completion) => {
      const pending = Promise.withResolvers<void>()
      state.getMyLikes.mockResolvedValue(page('leaving'))
      state.getSummary.mockResolvedValue({ likes: 1 })
      state.apiDelete.mockReturnValueOnce(pending.promise)
      const wrapper = mountLikes()
      await flushPromises()
      await wrapper.get('.unlike-btn').trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      expect(state.apiDelete).toHaveBeenCalledOnce()
      wrapper.unmount()

      if (completion === 'resolve') pending.resolve()
      else pending.reject(new Error('Late failure'))
      await flushPromises()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it.each(['resolve', 'reject'] as const)(
    'refreshes reopened likes after the pending unlike %ss and allows retry on failure',
    async (completion) => {
      const pending = Promise.withResolvers<void>()
      state.getMyLikes.mockResolvedValue(page('leaving'))
      state.getSummary.mockResolvedValue({ likes: 1 })
      state.apiDelete.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(undefined)
      const first = mountLikes()
      await flushPromises()
      await first.get('.unlike-btn').trigger('click')
      await first.get('.confirm-dialog-confirm').trigger('click')
      first.unmount()

      const current = mountLikes()
      await flushPromises()
      expect(current.find('.loading-skeleton').exists()).toBe(true)
      expect(current.find('.unlike-btn').exists()).toBe(false)
      expect(state.getMyLikes).toHaveBeenCalledOnce()
      if (completion === 'resolve') {
        state.getMyLikes.mockResolvedValueOnce(page('remaining'))
        pending.resolve()
      } else pending.reject(new Error('Late failure'))
      await flushPromises()
      expect(state.getMyLikes).toHaveBeenCalledTimes(2)
      expect(state.apiDelete).toHaveBeenCalledOnce()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
      const visible = completion === 'resolve' ? 'remaining' : 'leaving'
      expect(current.get('.comment-text').text()).toBe(visible)
      await current.get('.unlike-btn').trigger('click')
      await current.get('.confirm-dialog-confirm').trigger('click')
      await flushPromises()
      expect(state.apiDelete).toHaveBeenCalledTimes(2)
      expect(state.apiDelete).toHaveBeenLastCalledWith(visible, { skipErrorToast: true })
      expect(current.find('.unlike-btn').exists()).toBe(false)
      expect(state.toastStore.success).toHaveBeenCalledOnce()
    }
  )

  it('links a like to the comment instead of the history record even without a post title', async () => {
    const postId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    const commentId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
    state.getMyLikes.mockResolvedValue({
      has_more: false,
      next_cursor: null,
      items: [
        {
          ...page(commentId).items[0],
          id: '0195fe30-6f9d-7f31-9e6f-c9a5c478a338',
          post_uuid: postId,
        },
      ],
    })
    state.getSummary.mockResolvedValue({ likes: 1 })
    const wrapper = mountLikes(false)
    await flushPromises()

    const link = wrapper.getComponent(RouterLinkStub)
    expect(link.props('to')).toBe(`/post/${postId}#comment-${commentId}`)
    expect(link.text()).toBe('nav.postDetail')
  })

  it('opens the post for a legacy numeric comment and removes likes after confirm', async () => {
    const postId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    state.getMyLikes.mockResolvedValue({
      items: [
        {
          id: 'like-7',
          comment_id: 10,
          liked_at: '2026-04-14T03:00:00.000Z',
          comment_content: 'Liked comment body',
          post_id: postId,
          post_title: 'Liked post',
          like_count: 8,
          reply_count: 2,
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ likes: 4 })
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mountLikes(false)

    await flushPromises()

    expect(wrapper.text()).toContain('Liked comment body')
    expect(wrapper.text()).toContain('Liked post')
    expect(wrapper.text()).toContain('relative:2026-04-14T03:00:00.000Z')

    expect(wrapper.getComponent(RouterLinkStub).props('to')).toBe(`/post/${postId}`)

    await wrapper.get('.unlike-btn').trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('true')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(state.apiDelete).toHaveBeenCalledExactlyOnceWith('10', { skipErrorToast: true })
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(state.getMyLikes).toHaveBeenCalledOnce()
    expect(state.toastStore.success).toHaveBeenCalledWith('profile.unlikeSuccess')
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('surfaces unlike failures without also reporting success', async () => {
    state.getMyLikes.mockResolvedValue({
      items: [
        {
          id: '11',
          created_at: '2026-04-14T04:00:00.000Z',
          content: 'Failure path',
          post_uuid: 'post-fail',
          post_title: 'Failure post',
          like_count: 1,
          reply_count: 0,
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ likes: 1 })
    state.apiDelete.mockRejectedValue(new Error('unlike-failed'))

    const wrapper = mountLikes(false)

    await flushPromises()
    await wrapper.get('.unlike-btn').trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('true')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(state.toastStore.error).toHaveBeenCalledWith('common.error')
    expect(state.toastStore.success).not.toHaveBeenCalled()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
  })

  it('does not restore the like count from a pending summary after unlike succeeds', async () => {
    state.getMyLikes.mockResolvedValue({
      items: [
        {
          id: '12',
          created_at: '2026-04-14T07:00:00.000Z',
          content: 'Like being removed',
          post_uuid: 'post-stale-like',
          post_title: 'Stale like post',
          like_count: 1,
          reply_count: 0,
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    const pendingSummary = Promise.withResolvers<{ likes: number }>()
    state.getSummary.mockReturnValueOnce(pendingSummary.promise)
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mountLikes()

    await flushPromises()
    const summarySignal = state.getSummary.mock.calls[0]?.[0]?.signal as AbortSignal | undefined
    await wrapper.get('.unlike-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    pendingSummary.resolve({ likes: 1 })
    await flushPromises()

    expect(wrapper.get('.profile-tab-header-stub').attributes('data-count')).toBe('none')
    expect(summarySignal?.aborted).toBe(true)
    wrapper.unmount()
  })

  it.each([50, null])(
    'keeps the pre-unlike total when a summary finishes during removal (previous total %s)',
    async (previousTotal) => {
      const removal = Promise.withResolvers<void>()
      const summary = Promise.withResolvers<{ likes: number }>()
      state.getMyLikes.mockResolvedValue({
        ...page('removed', 'next-page'),
        items: [...page('removed').items, ...page('kept').items],
      })
      if (previousTotal !== null) state.getSummary.mockResolvedValueOnce({ likes: previousTotal })
      state.getSummary.mockReturnValueOnce(summary.promise)
      state.apiDelete.mockReturnValueOnce(removal.promise)
      const wrapper = mountLikes(false)
      await flushPromises()
      const progress = wrapper.getComponent(LoadMoreSection)
      expect(progress.props('total')).toBe(previousTotal ?? 2)

      await wrapper.get('.unlike-btn').trigger('click')
      await wrapper.get('.confirm-dialog-confirm').trigger('click')
      expect(state.apiDelete).toHaveBeenCalledExactlyOnceWith('removed', { skipErrorToast: true })
      if (previousTotal !== null) {
        preferredPageSize.value = 30
        await flushPromises()
      }
      expect(state.getMyLikes.mock.lastCall?.[0]).toEqual({
        limit: previousTotal === null ? 20 : 30,
        cursor: null,
      })
      expect(state.getSummary).toHaveBeenCalledTimes(previousTotal === null ? 1 : 2)
      summary.resolve({ likes: 49 })
      await flushPromises()
      expect(progress.props('total')).toBe(49)

      removal.resolve()
      await flushPromises()
      expect(wrapper.get('.comment-text').text()).toBe('kept')
      expect(progress.props('total')).toBe(previousTotal === null ? 1 : 49)
      expect(wrapper.find('.progress-value').exists()).toBe(previousTotal !== null)
    }
  )

  it('resumes pagination after unlike while the cancelled page is still pending', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof page>>()
    state.getMyLikes
      .mockResolvedValueOnce({
        ...page('first', 'next-page'),
        items: [...page('first').items, ...page('kept').items],
      })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(page('another'))
    state.getSummary.mockResolvedValue({ likes: 3 })
    state.apiDelete.mockResolvedValue(undefined)
    const wrapper = mountLikes()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await wrapper.get('.unlike-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    expect(wrapper.get('.comment-text').text()).toBe('kept')
    expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeUndefined()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getMyLikes.mock.calls[2]?.[0]).toEqual({ limit: 20, cursor: 'next-page' })
    pending.reject(new Error('Cancelled page'))
    await flushPromises()
    expect(wrapper.findAll('.comment-text').map((card) => card.text())).toEqual(['kept', 'another'])
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
  })

  it('reloads remaining likes without restoring the removed comment from a pending page', async () => {
    const pendingPage = Promise.withResolvers<ReturnType<typeof page>>()
    const remaining = Promise.withResolvers<ReturnType<typeof page>>()
    state.getMyLikes
      .mockResolvedValueOnce(page('removed', 'next-page'))
      .mockReturnValueOnce(pendingPage.promise)
      .mockReturnValueOnce(remaining.promise)
    state.getSummary.mockResolvedValueOnce({ likes: 2 }).mockResolvedValueOnce({ likes: 1 })
    state.apiDelete.mockResolvedValue(undefined)
    const wrapper = mountLikes(false)

    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    expect(state.getMyLikes).toHaveBeenCalledTimes(2)

    await wrapper.get('.unlike-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    expect(wrapper.find('.loading-skeleton').exists()).toBe(true)
    expect(state.getMyLikes.mock.calls[2]?.[0]).toEqual({ limit: 20, cursor: null })

    const pendingPageSignal = state.getMyLikes.mock.calls[1]?.[1]?.signal as AbortSignal | undefined

    pendingPage.resolve(page('removed'))
    await flushPromises()

    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(pendingPageSignal?.aborted).toBe(true)
    expect(wrapper.find('.loading-skeleton').exists()).toBe(true)
    remaining.resolve(page('remaining'))
    await flushPromises()
    expect(wrapper.get('.comment-text').text()).toBe('remaining')
    expect(state.apiDelete).toHaveBeenCalledOnce()
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('reloads private rows for a new session of the same account and ignores the old read', async () => {
    const old = Promise.withResolvers<{ items: never[]; has_more: boolean; next_cursor: null }>()
    state.getMyLikes.mockReturnValueOnce(old.promise).mockResolvedValue({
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
    const wrapper = mount(ProfileLikesTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    transitionAuthSessionScope('alice')
    await flushPromises()
    expect(state.getMyLikes).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('New private row')
    old.resolve({ items: [], has_more: false, next_cursor: null })
    await flushPromises()
    expect(wrapper.text()).toContain('New private row')
    state.authStore.user = null
    await flushPromises()
    expect(wrapper.text()).not.toContain('New private row')
    expect(state.getMyLikes).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })
})
