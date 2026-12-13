import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  apiDelete: vi.fn(),
  getMyComments: vi.fn(),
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
      deleteComment: state.apiDelete,
    },
    historyService: {
      getMyComments: state.getMyComments,
      getSummary: state.getSummary,
      getStats: state.getStats,
    },
  }
})

vi.mock('@/api/summaryCounts', () => ({
  normalizeHistorySummaryCounts: vi.fn((value: { comments?: number | null }) => ({
    comments: value.comments ?? null,
  })),
}))

const pageSize = ref(20)

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))

vi.mock('@/utils/date', () => ({
  formatRelativeTime: vi.fn((value: string | null | undefined) => `relative:${value ?? 'none'}`),
}))

vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    props: ['total'],
    emits: ['load-more'],
    template:
      '<button type="button" class="load-more-section-stub" :data-total="total ?? \'none\'" @click="$emit(\'load-more\')" />',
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

import ProfileCommentsTab from '../ProfileCommentsTab.vue'

describe('ProfileCommentsTab', () => {
  beforeEach(() => {
    pageSize.value = 20
    state.routerPush.mockReset()
    state.apiDelete.mockReset()
    state.getMyComments.mockReset()
    state.getSummary.mockReset()
    state.getStats.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
  })

  function mountComments() {
    return mount(ProfileCommentsTab, {
      global: {
        mocks: { $t: (key: string) => key },
        stubs: {
          MessageCircle: true,
          Trash2: true,
          ExternalLink: true,
          Heart: true,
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

  function comment(id: string, content = id) {
    return { id, content, created_at: '2026-04-14T00:00:00.000Z', like_count: 0, reply_count: 0 }
  }

  it('renders refreshed comment text even when the metadata is unchanged', async () => {
    state.getMyComments
      .mockResolvedValueOnce({ items: [comment('first', 'original')] })
      .mockResolvedValueOnce({ items: [comment('first', 'edited')] })
    state.getSummary.mockResolvedValue({ comments: 1 })
    const wrapper = mountComments()
    await flushPromises()
    expect(wrapper.get('.card-body').text()).toBe('original')
    pageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.card-body').text()).toBe('edited')
  })

  it('marks the selected comment and prevents overlapping deletes until a failure settles', async () => {
    const pending = Promise.withResolvers<void>()
    state.getMyComments.mockResolvedValue({ items: [comment('first'), comment('second')] })
    state.getSummary.mockResolvedValue({ comments: 2 })
    state.apiDelete.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(undefined)
    const wrapper = mountComments()
    await flushPromises()
    const buttons = wrapper.findAll('.delete-btn')
    await buttons[0]!.trigger('click')
    const confirm = wrapper.get('.confirm-dialog-confirm')
    await confirm.trigger('click')
    expect(wrapper.get('.timeline-item--deleting .card-body').text()).toBe('first')
    expect(buttons.every((button) => button.attributes('disabled') !== undefined)).toBe(true)
    await buttons[1]!.trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('false')
    await confirm.trigger('click')
    expect(state.apiDelete).toHaveBeenCalledOnce()

    pending.reject(new Error('Unavailable'))
    await flushPromises()
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('comment.error.deleteFailed')
    expect(wrapper.find('.timeline-item--deleting').exists()).toBe(false)
    expect(buttons.every((button) => button.attributes('disabled') === undefined)).toBe(true)
    await buttons[1]!.trigger('click')
    await confirm.trigger('click')
    await flushPromises()
    expect(state.apiDelete).toHaveBeenLastCalledWith('second', { skipErrorToast: true })
    expect(wrapper.get('.card-body').text()).toBe('first')
  })

  it.each(['resolve', 'reject'] as const)(
    'ignores deletion feedback when the request %ss after unmount',
    async (completion) => {
      const pending = Promise.withResolvers<void>()
      state.getMyComments.mockResolvedValue({ items: [comment('first')] })
      state.getSummary.mockResolvedValue({ comments: 1 })
      state.apiDelete.mockReturnValueOnce(pending.promise)
      const wrapper = mountComments()
      await flushPromises()
      await wrapper.get('.delete-btn').trigger('click')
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

  it('renders normalized comment history, routes to the source post, and removes the item after delete confirm', async () => {
    state.getMyComments.mockResolvedValue({
      items: [
        {
          id: 'comment-1',
          content: 'First saved comment',
          likes_count: 3,
          replies_count: 2,
          created_at: '2026-04-14T00:00:00.000Z',
          post_id: 'post-1',
          post_title: 'Post title',
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValue({ comments: 5 })
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mountComments()

    await flushPromises()

    expect(state.getMyComments).toHaveBeenCalledWith(
      { limit: 20, cursor: null },
      expect.objectContaining({ skipErrorToast: true, signal: expect.any(AbortSignal) })
    )
    expect(wrapper.text()).toContain('First saved comment')
    expect(wrapper.text()).toContain('relative:2026-04-14T00:00:00.000Z')
    expect(wrapper.text()).toContain('Post title')

    await wrapper.get('.post-link').trigger('click')
    expect(state.routerPush).toHaveBeenCalledWith('/post/post-1')

    await wrapper.get('.delete-btn').trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('true')
    expect(state.apiDelete).not.toHaveBeenCalled()
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(state.apiDelete).toHaveBeenCalledExactlyOnceWith('comment-1', { skipErrorToast: true })
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(state.toastStore.success).toHaveBeenCalledWith('comment.deleteSuccess')
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('does not restore a deleted comment count from an older summary request', async () => {
    state.getMyComments.mockResolvedValue({
      items: [
        {
          id: 'comment-1',
          content: 'Comment being deleted',
          likes_count: 0,
          replies_count: 0,
          created_at: '2026-04-14T00:00:00.000Z',
          post_id: 'post-1',
          post_title: 'Post title',
        },
      ],
      has_more: true,
      next_cursor: 'cursor-2',
    })
    const pendingSummary = Promise.withResolvers<{ comments: number }>()
    state.getSummary.mockReturnValueOnce(pendingSummary.promise)
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mountComments()

    await flushPromises()
    const summarySignal = state.getSummary.mock.calls[0]?.[0]?.signal as AbortSignal | undefined
    expect(summarySignal).toBeInstanceOf(AbortSignal)

    await wrapper.get('.delete-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    expect(summarySignal?.aborted).toBe(true)
    expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('none')

    pendingSummary.resolve({ comments: 1 })
    await flushPromises()

    expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('none')
    wrapper.unmount()
  })

  it('does not restore a deleted comment from a pending page load', async () => {
    const deletedComment = {
      id: 'comment-3',
      content: 'Comment deleted during pagination',
      likes_count: 0,
      replies_count: 0,
      created_at: '2026-04-14T08:00:00.000Z',
      post_id: 'post-pending-page',
      post_title: 'Pending page post',
    }
    const pendingPage = Promise.withResolvers<{
      items: Array<typeof deletedComment>
      has_more: boolean
      next_cursor: string | null
    }>()
    state.getMyComments.mockResolvedValueOnce({
      items: [deletedComment],
      has_more: true,
      next_cursor: 'next-page',
    })
    state.getMyComments.mockReturnValueOnce(pendingPage.promise)
    state.getSummary.mockResolvedValue({ comments: 2 })
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mountComments()

    await flushPromises()
    await wrapper.get('.load-more-section-stub').trigger('click')
    await vi.waitFor(() => expect(state.getMyComments).toHaveBeenCalledTimes(2))

    await wrapper.get('.delete-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)

    const pendingPageSignal = state.getMyComments.mock.calls[1]?.[1]?.signal as
      AbortSignal | undefined

    pendingPage.resolve({ items: [deletedComment], has_more: false, next_cursor: null })
    await flushPromises()

    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(pendingPageSignal?.aborted).toBe(true)
    expect(state.toastStore.error).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('dedupes load-more results and reports delete failures through a single error path', async () => {
    state.getMyComments
      .mockResolvedValueOnce({
        items: [
          {
            id: 'comment-1',
            content: 'Existing comment',
            likes_count: 1,
            replies_count: 0,
            created_at: '2026-04-14T01:00:00.000Z',
            post_id: 'post-1',
            post_title: 'Source post',
          },
        ],
        has_more: true,
        next_cursor: 'cursor-2',
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: 'comment-1',
            content: 'Existing comment',
            likes_count: 1,
            replies_count: 0,
            created_at: '2026-04-14T01:00:00.000Z',
            post_id: 'post-1',
            post_title: 'Source post',
          },
          {
            id: 'comment-2',
            content: 'New page comment',
            like_count: 4,
            reply_count: 1,
            created_at: '2026-04-14T02:00:00.000Z',
            post_uuid: 'post-2',
            post_title: 'Another source',
          },
        ],
        has_more: false,
        next_cursor: null,
      })
    state.getSummary.mockResolvedValue({ comments: null })
    state.getStats.mockResolvedValue({ comments: 2 })
    state.apiDelete.mockRejectedValue(new Error('delete-failed'))

    const wrapper = mountComments()

    await flushPromises()
    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()

    const items = wrapper.findAll('.timeline-item')
    expect(items).toHaveLength(2)
    expect(wrapper.text()).toContain('New page comment')

    await items[1]!.get('.delete-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(state.toastStore.error).toHaveBeenCalledWith('comment.error.deleteFailed')
    expect(state.toastStore.success).not.toHaveBeenCalled()
  })
})
