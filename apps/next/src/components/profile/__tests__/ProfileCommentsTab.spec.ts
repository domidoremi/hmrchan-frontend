import { enableAutoUnmount, flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { transitionAuthSessionScope } from '@/services/authSessionScope'

enableAutoUnmount(afterEach)

const state = vi.hoisted(() => ({
  authStore: { user: { id: 'alice' } as { id: string } | null },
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

vi.mock('@/stores', () => ({
  useAuthStore: () => state.authStore,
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

const preferredPageSize = ref(20)
vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => preferredPageSize,
}))

vi.mock('@/utils/date', () => ({
  formatRelativeTime: vi.fn((value: string | null | undefined) => `relative:${value ?? 'none'}`),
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
import LoadMoreSection from '@/components/ui/LoadMoreSection.vue'

const RemovalDialogStub = {
  name: 'RemovalDialogStub',
  props: ['isOpen'],
  emits: ['confirm', 'update:isOpen'],
  template:
    '<div v-if="isOpen" role="alertdialog"><button type="button" class="refresh-confirm" @click="$emit(\'confirm\')">Confirm</button></div>',
}

describe('ProfileCommentsTab', () => {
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
      state.getMyComments.mockResolvedValueOnce(page([first, sibling]))
      if (result === 'failed') state.getMyComments.mockRejectedValueOnce(new Error('offline'))
      else
        state.getMyComments.mockResolvedValueOnce(
          page(result === 'empty' ? [] : result === 'retained' ? [first, sibling] : [sibling])
        )
      state.getSummary.mockResolvedValue({ comments: 2, likes: 2, commentFavorites: 2 })
      const wrapper = mount(ProfileCommentsTab, {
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
      await wrapper.get('.delete-btn').trigger('click')
      wrapper.get<HTMLButtonElement>('.refresh-confirm').element.focus()
      preferredPageSize.value = 30
      await flushPromises()

      const removed = result === 'removed' || result === 'empty'
      expect(wrapper.find('[role="alertdialog"]').exists()).toBe(!removed)
      const target = removed
        ? result === 'empty'
          ? wrapper.element
          : wrapper.get('.delete-btn').element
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
          RouterLink: RouterLinkStub,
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

  function page(ids: string[], cursor: string | null = null) {
    return { items: ids.map((id) => comment(id)), has_more: cursor !== null, next_cursor: cursor }
  }

  it('retries the first page from the error state when no comments have loaded', async () => {
    state.getMyComments
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValueOnce(page(['first']))
    state.getSummary.mockResolvedValue({ comments: 1 })
    const wrapper = mountComments()
    await flushPromises()
    expect(wrapper.get('.state-indicator-stub').attributes('data-variant')).toBe('error')
    await wrapper.get('.state-indicator-stub').trigger('click')
    await flushPromises()
    expect(state.getMyComments.mock.calls[1]?.[0]).toEqual({ limit: 20, cursor: null })
    expect(wrapper.get('.card-body').text()).toBe('first')
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
  })

  it('retries from the next cursor after an empty first page of comments', async () => {
    state.getMyComments
      .mockResolvedValueOnce(page([], 'next'))
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValueOnce(page(['second']))
    const wrapper = mountComments()
    await flushPromises()
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getMyComments.mock.calls[2]?.[0]?.cursor).toBe('next')
    expect(wrapper.get('.card-body').text()).toBe('second')
  })

  it('retains visible comments and retries the failed page with the previous cursor', async () => {
    const retry = Promise.withResolvers<ReturnType<typeof page>>()
    state.getMyComments
      .mockResolvedValueOnce(page(['first'], 'next'))
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockReturnValueOnce(retry.promise)
    state.getSummary.mockResolvedValue({ comments: 2 })
    const wrapper = mountComments()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.get('.card-body').text()).toBe('first')
    expect(wrapper.get('[role="status"]').text()).toBe('common.error')
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    expect(state.toastStore.error).not.toHaveBeenCalled()
    await wrapper.get('.load-more-btn').trigger('click')
    expect(wrapper.get('[role="status"]').text()).toBe('')
    expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeDefined()
    expect(state.getMyComments.mock.calls[2]?.[0]).toEqual({ limit: 20, cursor: 'next' })
    retry.resolve(page(['second']))
    await flushPromises()
    expect(wrapper.findAll('.card-body').map((card) => card.text())).toEqual(['first', 'second'])
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
  })

  it('rejects a cursor cycle before adding comments and retries from the last valid page', async () => {
    state.getMyComments
      .mockResolvedValueOnce(page(['first'], 'A'))
      .mockResolvedValueOnce(page(['second'], 'B'))
      .mockResolvedValueOnce(page(['invalid'], 'A'))
      .mockResolvedValueOnce(page(['third']))
    state.getSummary.mockResolvedValue({ comments: 3 })
    const wrapper = mountComments()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.card-body').map((card) => card.text())).toEqual(['first', 'second'])
    expect(wrapper.get('.load-more-btn').text()).toContain('common.retry')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getMyComments.mock.calls[3]?.[0]).toEqual({ limit: 20, cursor: 'B' })
    expect(wrapper.findAll('.card-body').map((card) => card.text())).toEqual([
      'first',
      'second',
      'third',
    ])
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
  })

  it('keeps one copy per comment and permits the same cursor after a refresh', async () => {
    state.getMyComments
      .mockResolvedValueOnce(page(['old', 'old'], 'A'))
      .mockResolvedValueOnce(page(['new'], 'A'))
      .mockResolvedValueOnce(page(['new', 'next', 'next']))
    state.getSummary.mockResolvedValue({ comments: 2 })
    const wrapper = mountComments()
    await flushPromises()
    expect(wrapper.findAll('.card-body')).toHaveLength(1)

    preferredPageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.card-body').text()).toBe('new')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.card-body').map((card) => card.text())).toEqual(['new', 'next'])
  })

  it.each(['summary', 'stats'] as const)(
    'updates the loaded count during pagination when %s is unavailable',
    async (failure) => {
      state.getMyComments
        .mockResolvedValueOnce(page(['first'], 'next-page'))
        .mockResolvedValueOnce(page(['second'], 'last-page'))
      if (failure === 'summary') state.getSummary.mockRejectedValueOnce(new Error('Unavailable'))
      else {
        state.getSummary.mockResolvedValueOnce({ comments: null })
        state.getStats.mockRejectedValueOnce(new Error('Unavailable'))
      }
      const wrapper = mountComments()
      await flushPromises()
      expect(wrapper.getComponent(LoadMoreSection).props('total')).toBe(1)

      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()

      expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
      expect(wrapper.getComponent(LoadMoreSection).props('total')).toBe(2)
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('retains the cursor after a failed page size change', async () => {
    state.getMyComments
      .mockResolvedValueOnce(page(['first'], 'next'))
      .mockRejectedValueOnce(new Error('Refresh unavailable'))
      .mockResolvedValueOnce(page(['second']))
    state.getSummary.mockResolvedValue({ comments: 2 })
    const wrapper = mountComments()
    await flushPromises()
    preferredPageSize.value = 30
    await flushPromises()
    expect(state.getMyComments.mock.calls[1]?.[0]).toEqual({ limit: 30, cursor: null })
    expect(wrapper.get('.card-body').text()).toBe('first')
    expect(wrapper.get('.load-more-btn').text()).toContain('common.loadMore')
    expect(wrapper.get('[role="status"]').text()).toBe('')
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getMyComments.mock.calls[2]?.[0]).toEqual({ limit: 30, cursor: 'next' })
    expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
  })

  it('reports a failed page-size refresh when all comments are already visible', async () => {
    state.getMyComments
      .mockResolvedValueOnce(page(['first']))
      .mockRejectedValueOnce(new Error('Refresh unavailable'))
    state.getSummary.mockResolvedValue({ comments: 1 })
    const wrapper = mountComments()
    await flushPromises()

    preferredPageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.card-body').text()).toBe('first')
    expect(wrapper.find('.load-more-section').exists()).toBe(false)
    expect(state.toastStore.error).toHaveBeenCalledExactlyOnceWith('common.error')
  })

  it('renders refreshed comment text even when the metadata is unchanged', async () => {
    state.getMyComments
      .mockResolvedValueOnce({
        has_more: false,
        next_cursor: null,
        items: [comment('first', 'original')],
      })
      .mockResolvedValueOnce({
        has_more: false,
        next_cursor: null,
        items: [comment('first', 'edited')],
      })
    state.getSummary.mockResolvedValue({ comments: 1 })
    const wrapper = mountComments()
    await flushPromises()
    expect(wrapper.get('.card-body').text()).toBe('original')
    preferredPageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.card-body').text()).toBe('edited')
  })

  it('marks the selected comment and prevents overlapping deletes until a failure settles', async () => {
    const pending = Promise.withResolvers<void>()
    state.getMyComments.mockResolvedValue({
      has_more: false,
      next_cursor: null,
      items: [comment('first'), comment('second')],
    })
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
      state.getMyComments.mockResolvedValue({
        has_more: false,
        next_cursor: null,
        items: [comment('first')],
      })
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

  it.each(['resolve', 'reject'] as const)(
    'reloads reopened comments and reply counts after the pending deletion %ss',
    async (completion) => {
      const pending = Promise.withResolvers<void>()
      state.getMyComments.mockResolvedValue({
        items: [
          { ...comment('reply'), parent_id: 'parent' },
          { ...comment('parent'), replies_count: 2 },
        ],
        next_cursor: 'older',
        has_more: true,
      })
      state.getSummary.mockResolvedValue({ comments: 6 })
      state.apiDelete.mockReturnValueOnce(pending.promise)
      const first = mountComments()
      await flushPromises()
      await first.get('.delete-btn').trigger('click')
      await first.get('.confirm-dialog-confirm').trigger('click')
      first.unmount()

      const current = mountComments()
      await flushPromises()
      expect(current.find('.skeleton-timeline').exists()).toBe(true)
      expect(current.find('.delete-btn').exists()).toBe(false)
      expect(state.getMyComments).toHaveBeenCalledOnce()
      if (completion === 'resolve') {
        state.getMyComments.mockResolvedValueOnce({
          ...page([], 'older'),
          items: [{ ...comment('parent'), replies_count: 1 }],
        })
        state.getSummary.mockResolvedValueOnce({ comments: 5 })
        pending.resolve()
      } else pending.reject(new Error('Deletion failed'))
      await flushPromises()

      const deleted = completion === 'resolve'
      expect(state.getMyComments).toHaveBeenCalledTimes(2)
      expect(state.apiDelete).toHaveBeenCalledExactlyOnceWith('reply', { skipErrorToast: true })
      expect(current.findAll('.card-body').map((el) => el.text())).toEqual(
        deleted ? ['parent'] : ['reply', 'parent']
      )
      expect(current.get('.reply-count').text()).toBe(`${deleted ? 1 : 2} comment.replies`)
      expect(current.getComponent(LoadMoreSection).props('total')).toBe(deleted ? 5 : 6)
      expect(current.get('.delete-btn').attributes('disabled')).toBeUndefined()
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    }
  )

  it('aborts the superseded summary before a page-size refresh can start fallback stats', async () => {
    const pending = Promise.withResolvers<{ comments: null }>()
    const refreshed = Promise.withResolvers<ReturnType<typeof page>>()
    state.getMyComments
      .mockResolvedValueOnce(page(['first'], 'next'))
      .mockReturnValueOnce(refreshed.promise)
    state.getSummary.mockReturnValueOnce(pending.promise).mockResolvedValueOnce({ comments: 4 })
    const wrapper = mountComments()
    await flushPromises()
    const signal = state.getSummary.mock.calls[0]?.[0]?.signal as AbortSignal
    preferredPageSize.value = 30
    await flushPromises()
    pending.resolve({ comments: null })
    await flushPromises()
    expect(signal.aborted).toBe(true)
    expect(state.getStats).not.toHaveBeenCalled()
    refreshed.resolve(page(['new'], 'older'))
    await flushPromises()
    expect(wrapper.get('.card-body').text()).toBe('new')
    expect(wrapper.getComponent(LoadMoreSection).props('total')).toBe(4)
  })

  it('keeps the source title as text when a comment has no valid post', async () => {
    state.getMyComments.mockResolvedValue({
      has_more: false,
      next_cursor: null,
      items: [{ ...comment('orphan'), post_id: 'invalid', post_title: 'Original title' }],
    })
    state.getSummary.mockResolvedValue({ comments: 1 })
    const wrapper = mountComments()
    await flushPromises()

    expect(wrapper.get('.card-footer').text()).toContain('Original title')
    expect(wrapper.findComponent(RouterLinkStub).exists()).toBe(false)
  })

  it('links history to the original comment and removes the item after delete confirm', async () => {
    const postId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
    const commentId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
    state.getMyComments.mockResolvedValue({
      items: [
        {
          id: commentId,
          content: 'First saved comment',
          likes_count: 3,
          replies_count: 2,
          created_at: '2026-04-14T00:00:00.000Z',
          post_uuid: 'invalid',
          post_id: postId,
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

    expect(wrapper.text()).toContain('First saved comment')
    expect(wrapper.text()).toContain('relative:2026-04-14T00:00:00.000Z')
    expect(wrapper.text()).toContain('Post title')

    expect(wrapper.getComponent(RouterLinkStub).props('to')).toBe(
      `/post/${postId}#comment-${commentId}`
    )

    await wrapper.get('.delete-btn').trigger('click')
    expect(wrapper.get('.confirm-dialog-stub').attributes('data-open')).toBe('true')
    expect(state.apiDelete).not.toHaveBeenCalled()
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()

    expect(state.apiDelete).toHaveBeenCalledExactlyOnceWith(commentId, { skipErrorToast: true })
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(state.getMyComments).toHaveBeenCalledExactlyOnceWith(
      { limit: 20, cursor: null },
      expect.objectContaining({ skipErrorToast: true, signal: expect.any(AbortSignal) })
    )
    expect(state.toastStore.success).toHaveBeenCalledWith('comment.deleteSuccess')
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it.each([1, 2])(
    'updates the parent reply count (%i) across pages only after a successful retry',
    async (count) => {
      state.getMyComments
        .mockResolvedValueOnce({
          items: [{ ...comment('reply'), parent_id: 'parent' }],
          has_more: true,
          next_cursor: 'older',
        })
        .mockResolvedValueOnce({
          has_more: false,
          next_cursor: null,
          items: [
            { ...comment('parent'), reply_count: count },
            { ...comment('other'), replies_count: 3 },
          ],
        })
      state.getSummary.mockResolvedValue({ comments: 3 })
      state.apiDelete
        .mockRejectedValueOnce(new Error('Retry later'))
        .mockResolvedValueOnce(undefined)
      const wrapper = mountComments()
      await flushPromises()
      await wrapper.get('.load-more-btn').trigger('click')
      await flushPromises()

      const removeReply = async () => {
        await wrapper.get('.delete-btn').trigger('click')
        await wrapper.get('.confirm-dialog-confirm').trigger('click')
        await flushPromises()
      }
      await removeReply()
      expect(wrapper.findAll('.timeline-item')).toHaveLength(3)
      expect(wrapper.get('.reply-count').text()).toBe(`${count} comment.replies`)

      await removeReply()
      expect(wrapper.get('.card-body').text()).toBe('parent')
      const counts = wrapper.findAll('.reply-count').map((badge) => badge.text())
      expect(counts).toEqual(
        count === 1 ? ['3 comment.replies'] : ['1 comment.replies', '3 comment.replies']
      )
    }
  )

  it('preserves a refreshed parent reply count when the reply has already disappeared', async () => {
    const pending = Promise.withResolvers<void>()
    state.getMyComments
      .mockResolvedValueOnce({
        has_more: false,
        next_cursor: null,
        items: [
          { ...comment('reply'), parent_id: 'parent' },
          { ...comment('parent'), replies_count: 2 },
        ],
      })
      .mockResolvedValueOnce({
        has_more: false,
        next_cursor: null,
        items: [{ ...comment('parent'), replies_count: 1 }],
      })
    state.getSummary.mockResolvedValueOnce({ comments: 2 }).mockResolvedValueOnce({ comments: 1 })
    state.apiDelete.mockReturnValueOnce(pending.promise)
    const wrapper = mountComments()
    await flushPromises()
    await wrapper.get('.delete-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    preferredPageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.card-body').text()).toBe('parent')

    pending.resolve()
    await flushPromises()
    expect(wrapper.get('.reply-count').text()).toBe('1 comment.replies')
  })

  it('does not restore a deleted comment count from an older summary request', async () => {
    state.getMyComments
      .mockResolvedValueOnce(page(['removed'], 'cursor-2'))
      .mockResolvedValueOnce(page(['remaining'], 'cursor-3'))
    const pendingSummary = Promise.withResolvers<{ comments: number }>()
    state.getSummary
      .mockReturnValueOnce(pendingSummary.promise)
      .mockResolvedValueOnce({ comments: 4 })
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mountComments()

    await flushPromises()
    const summarySignal = state.getSummary.mock.calls[0]?.[0]?.signal as AbortSignal | undefined
    expect(summarySignal).toBeInstanceOf(AbortSignal)

    await wrapper.get('.delete-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    expect(summarySignal?.aborted).toBe(true)
    expect(wrapper.get('.progress-value').text()).toBe('25%')

    pendingSummary.resolve({ comments: 1 })
    await flushPromises()

    expect(wrapper.get('.progress-value').text()).toBe('25%')
  })

  it('does not subtract twice when a refreshed summary already includes the pending deletion', async () => {
    const pendingSummary = Promise.withResolvers<{ comments: number }>()
    const pendingDelete = Promise.withResolvers<void>()
    state.getMyComments
      .mockResolvedValueOnce(page(['removed', 'kept'], 'next-page'))
      .mockResolvedValueOnce(page(['kept'], 'next-page'))
    state.getSummary
      .mockResolvedValueOnce({ comments: 6 })
      .mockReturnValueOnce(pendingSummary.promise)
    state.apiDelete.mockReturnValueOnce(pendingDelete.promise)
    const wrapper = mountComments()
    await flushPromises()

    await wrapper.get('.delete-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    preferredPageSize.value = 30
    await flushPromises()
    pendingSummary.resolve({ comments: 5 })
    await flushPromises()
    expect(wrapper.get('.progress-value').text()).toBe('20%')

    pendingDelete.resolve()
    await flushPromises()

    expect(wrapper.get('.progress-value').text()).toBe('20%')
    expect(wrapper.get('.card-body').text()).toBe('kept')
    expect(wrapper.find('.load-more-btn').exists()).toBe(true)
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('keeps the total unknown when the initial summary overlaps deletion', async () => {
    const pendingSummary = Promise.withResolvers<{ comments: number }>()
    const pendingDelete = Promise.withResolvers<void>()
    state.getMyComments.mockResolvedValue(page(['removed', 'kept'], 'next-page'))
    state.getSummary.mockReturnValueOnce(pendingSummary.promise)
    state.apiDelete.mockReturnValueOnce(pendingDelete.promise)
    const wrapper = mountComments()
    await flushPromises()

    await wrapper.get('.delete-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    pendingSummary.resolve({ comments: 5 })
    await flushPromises()
    pendingDelete.resolve()
    await flushPromises()

    expect(wrapper.find('.progress-value').exists()).toBe(false)
    expect(wrapper.get('.progress-label').text()).toBe('common.loadedCount')
    expect(wrapper.get('.card-body').text()).toBe('kept')
    expect(wrapper.find('.load-more-btn').exists()).toBe(true)
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it('resumes pagination without waiting for the cancelled page after deletion', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof page>>()
    state.getMyComments
      .mockResolvedValueOnce(page(['removed', 'kept'], 'next-page'))
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(page(['another']))
    state.getSummary.mockResolvedValue({ comments: 3 })
    state.apiDelete.mockResolvedValue(undefined)
    const wrapper = mountComments()
    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    await wrapper.get('.delete-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    expect(wrapper.get('.card-body').text()).toBe('kept')
    expect(wrapper.get('.load-more-btn').attributes('disabled')).toBeUndefined()
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()
    expect(state.getMyComments.mock.calls[2]?.[0]).toEqual({ limit: 20, cursor: 'next-page' })
    pending.reject(new Error('Cancelled page'))
    await flushPromises()
    expect(wrapper.findAll('.card-body').map((card) => card.text())).toEqual(['kept', 'another'])
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
  })

  it('retries from the start if reloading after the last visible deletion fails', async () => {
    state.getMyComments
      .mockResolvedValueOnce(page(['removed'], 'old-cursor'))
      .mockRejectedValueOnce(new Error('Reload unavailable'))
      .mockResolvedValueOnce(page(['remaining']))
    state.apiDelete.mockResolvedValue(undefined)
    const wrapper = mountComments()
    await flushPromises()
    await wrapper.get('.delete-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    expect(wrapper.get('.state-indicator-stub').attributes('data-variant')).toBe('error')
    await wrapper.get('.state-indicator-stub').trigger('click')
    await flushPromises()
    expect(state.getMyComments.mock.calls[2]?.[0]?.cursor).toBeNull()
    expect(wrapper.get('.card-body').text()).toBe('remaining')
  })

  it('reloads remaining comments without restoring a deleted comment from a pending page', async () => {
    const pendingPage = Promise.withResolvers<ReturnType<typeof page>>()
    const remaining = Promise.withResolvers<ReturnType<typeof page>>()
    state.getMyComments
      .mockResolvedValueOnce(page(['removed'], 'next-page'))
      .mockReturnValueOnce(pendingPage.promise)
      .mockReturnValueOnce(remaining.promise)
    state.getSummary.mockResolvedValueOnce({ comments: 2 }).mockResolvedValueOnce({ comments: 1 })
    state.apiDelete.mockResolvedValue(undefined)
    const wrapper = mountComments()

    await flushPromises()
    await wrapper.get('.load-more-btn').trigger('click')
    expect(state.getMyComments).toHaveBeenCalledTimes(2)

    await wrapper.get('.delete-btn').trigger('click')
    await wrapper.get('.confirm-dialog-confirm').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    expect(wrapper.find('.skeleton-timeline').exists()).toBe(true)
    expect(state.getMyComments.mock.calls[2]?.[0]).toEqual({ limit: 20, cursor: null })

    const pendingPageSignal = state.getMyComments.mock.calls[1]?.[1]?.signal as
      AbortSignal | undefined

    pendingPage.resolve(page(['removed']))
    await flushPromises()

    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(pendingPageSignal?.aborted).toBe(true)
    expect(wrapper.find('.skeleton-timeline').exists()).toBe(true)
    remaining.resolve(page(['remaining']))
    await flushPromises()
    expect(wrapper.get('.card-body').text()).toBe('remaining')
    expect(state.apiDelete).toHaveBeenCalledOnce()
    expect(state.toastStore.error).not.toHaveBeenCalled()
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
    await wrapper.get('.load-more-btn').trigger('click')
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

  it('reloads private rows for a new session of the same account and ignores the old read', async () => {
    const old = Promise.withResolvers<{ items: never[]; has_more: boolean; next_cursor: null }>()
    state.getMyComments.mockReturnValueOnce(old.promise).mockResolvedValue({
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
    const wrapper = mount(ProfileCommentsTab, { global: { mocks: { $t: (key: string) => key } } })
    await flushPromises()
    transitionAuthSessionScope('alice')
    await flushPromises()
    expect(state.getMyComments).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('New private row')
    old.resolve({ items: [], has_more: false, next_cursor: null })
    await flushPromises()
    expect(wrapper.text()).toContain('New private row')
    state.authStore.user = null
    await flushPromises()
    expect(wrapper.text()).not.toContain('New private row')
    expect(state.getMyComments).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })
})
