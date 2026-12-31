import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CursorCollectionResponse, RequestConfig } from '@/api/client'
import type { MyCommentHistoryItem } from '@/api/historyService'
import { transitionAuthSessionScope } from '@/services/authSessionScope'
import { assertUuidV7String } from '@/types/publicId'

enableAutoUnmount(afterEach)

type CommentsSummary = { comments?: number | null }
type CommentsResponse = CursorCollectionResponse<MyCommentHistoryItem>

const pageSize = ref(20)
const locale = ref('en')

const state = vi.hoisted(() => ({
  routerPush: vi.fn(),
  apiDelete: vi.fn(),
  getMyComments: vi.fn(),
  getSummary: vi.fn<(config?: RequestConfig) => Promise<CommentsSummary>>(),
  getStats: vi.fn<(config?: RequestConfig) => Promise<CommentsSummary>>(),
  authStore: {
    user: null as { id: string } | null,
  },
  toastStore: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    locale,
    t: (key: string) => key,
  }),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: state.routerPush,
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

vi.mock('@/composables/usePreferredPageSize', () => ({
  usePreferredPageSize: () => pageSize,
}))

vi.mock('@/utils/date', () => ({
  formatRelativeTime: vi.fn((value: string | null | undefined) => `relative:${value ?? 'none'}`),
}))

vi.mock('@/components/ui/LoadMoreSection.vue', () => ({
  default: {
    props: ['total', 'loading', 'errorMessage'],
    emits: ['load-more'],
    template:
      '<button type="button" class="load-more-section-stub" :data-total="total" :data-error="errorMessage" :disabled="loading" @click="$emit(\'load-more\')" />',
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

function commentsPage(content: string, index = 1): CommentsResponse {
  return {
    items: [
      {
        id: assertUuidV7String(`019cdb39-1000-7000-8000-${String(index).padStart(12, '0')}`),
        content,
        like_count: 0,
        reply_count: 0,
        created_at: '2026-04-14T00:00:00.000Z',
        post_id: 'post-1',
      },
    ],
    has_more: true,
    next_cursor: `${content}-next`,
  }
}

function mountSessionCommentsTab() {
  return mount(ProfileCommentsTab, {
    global: {
      mocks: { $t: (key: string) => key },
      stubs: { AsyncComponentWrapper: true },
    },
  })
}

function publishedCommentsState(wrapper: ReturnType<typeof mountSessionCommentsTab>) {
  const comments: Array<{ id: string }> = Reflect.get(wrapper.vm, 'comments')
  return {
    comments: comments.map((item) => item.id),
    total: Reflect.get(wrapper.vm, 'total') as unknown,
    error: Reflect.get(wrapper.vm, 'error') as unknown,
    cursor: Reflect.get(wrapper.vm, 'nextCursor') as unknown,
    hasMore: Reflect.get(wrapper.vm, 'hasMore') as unknown,
    loading: Reflect.get(wrapper.vm, 'isLoading') as unknown,
    loadingMore: Reflect.get(wrapper.vm, 'isLoadingMore') as unknown,
    confirmationOpen: Reflect.get(wrapper.vm, 'showConfirmDialog') as unknown,
    pendingDelete: Reflect.get(wrapper.vm, 'pendingDeleteId') as unknown,
    deleting: [...(Reflect.get(wrapper.vm, 'deletingIds') as Set<string>)],
  }
}

function changeSession(transition: 'another account' | 'a new session') {
  const owner = transition === 'another account' ? 'another-user' : 'self-user'
  transitionAuthSessionScope(owner)
  state.authStore.user = { id: owner }
}

async function invokeSetupMethod(wrapper: ReturnType<typeof mount>, method: string) {
  const vm = wrapper.vm
  let candidate: unknown = Reflect.get(vm, method)
  if (candidate === undefined || candidate === null) {
    const instance: unknown = Reflect.get(vm, '$')
    const setupState: unknown =
      typeof instance === 'object' && instance !== null
        ? Reflect.get(instance, 'setupState')
        : undefined
    candidate =
      typeof setupState === 'object' && setupState !== null
        ? Reflect.get(setupState, method)
        : undefined
  }
  if (typeof candidate !== 'function') {
    throw new Error(`Missing setup method: ${method}`)
  }

  await candidate()
}

describe('ProfileCommentsTab', () => {
  beforeEach(() => {
    pageSize.value = 20
    locale.value = 'en'
    state.routerPush.mockReset()
    state.apiDelete.mockReset()
    state.getMyComments.mockReset()
    state.getSummary.mockReset()
    state.getStats.mockReset()
    state.toastStore.success.mockReset()
    state.toastStore.error.mockReset()
    state.authStore = reactive({ user: { id: 'self-user' } })
    transitionAuthSessionScope('self-user')
  })

  it('renders normalized comment history, routes to the source post, and removes the item after delete confirm', async () => {
    state.getMyComments.mockResolvedValue({
      items: [
        {
          id: 'comment-1',
          content: 'First saved comment',
          likes_count: 3,
          replies_count: 2,
          created_at: '2026-04-14T00:00:00.000Z',
          post_id: '0195fe30-6f9d-7f31-9e6f-c9a5c478b001',
          post_title: 'Post title',
        },
      ],
      has_more: false,
      next_cursor: null,
    })
    state.getSummary.mockResolvedValueOnce({ comments: 5 }).mockResolvedValue({ comments: 4 })
    state.apiDelete.mockResolvedValue(undefined)

    const wrapper = mount(ProfileCommentsTab, {
      global: {
        mocks: {
          $t: (key: string) => key,
        },
        stubs: {
          MessageCircle: true,
          Trash2: true,
          ExternalLink: true,
          Heart: true,
          AsyncComponentWrapper: {
            props: ['isOpen', 'title', 'message', 'confirmText'],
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

    expect(state.getMyComments).toHaveBeenCalledWith(
      { limit: 20, cursor: null },
      expect.objectContaining({ skipErrorToast: true, signal: expect.any(AbortSignal) })
    )
    expect(wrapper.text()).toContain('First saved comment')
    expect(wrapper.text()).toContain('relative:2026-04-14T00:00:00.000Z')
    expect(wrapper.text()).toContain('Post title')

    await wrapper.get('.post-link').trigger('click')
    expect(state.routerPush).toHaveBeenCalledWith('/post/0195fe30-6f9d-7f31-9e6f-c9a5c478b001')

    await wrapper.get('.delete-btn').trigger('click')
    await invokeSetupMethod(wrapper, 'confirmDelete')
    await flushPromises()

    expect(state.apiDelete).toHaveBeenCalledWith('comment-1', {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(wrapper.findAll('.timeline-item')).toHaveLength(0)
    expect(Reflect.get(wrapper.vm, 'total')).toBe(4)
    expect(Reflect.get(wrapper.vm, 'pendingDeleteId')).toBeNull()
    expect(Reflect.get(wrapper.vm, 'deletingIds')).toEqual(new Set())
    expect(state.toastStore.success).toHaveBeenCalledWith('comment.deleteSuccess')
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

    const wrapper = mount(ProfileCommentsTab, {
      global: {
        mocks: {
          $t: (key: string) => key,
        },
        stubs: {
          MessageCircle: true,
          Trash2: true,
          ExternalLink: true,
          Heart: true,
          AsyncComponentWrapper: {
            props: ['isOpen', 'title', 'message', 'confirmText'],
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
    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()

    const items = wrapper.findAll('.timeline-item')
    expect(items).toHaveLength(2)
    expect(wrapper.text()).toContain('New page comment')

    await items[1]!.get('.delete-btn').trigger('click')
    await invokeSetupMethod(wrapper, 'confirmDelete')
    await flushPromises()

    expect(state.apiDelete).toHaveBeenCalledWith('comment-2', {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
    expect(Reflect.get(wrapper.vm, 'total')).toBe(2)
    expect(Reflect.get(wrapper.vm, 'pendingDeleteId')).toBeNull()
    expect(Reflect.get(wrapper.vm, 'deletingIds')).toEqual(new Set())
    expect(state.toastStore.error).toHaveBeenCalledWith('comment.error.deleteFailed')
    expect(state.toastStore.error).toHaveBeenCalledTimes(1)
    expect(state.toastStore.success).not.toHaveBeenCalled()
  })

  describe('delete requests', () => {
    beforeEach(() => {
      state.getMyComments.mockResolvedValue({
        items: [
          {
            id: 'comment-1',
            content: 'First comment',
            created_at: '2026-04-14',
            post_id: 'post-1',
          },
          {
            id: 'comment-2',
            content: 'Second comment',
            created_at: '2026-04-15',
            post_id: 'post-2',
          },
        ],
        has_more: false,
        next_cursor: null,
      })
      state.getSummary.mockResolvedValueOnce({ comments: 2 }).mockResolvedValue({ comments: 1 })
    })

    function mountCommentsTab() {
      return mount(ProfileCommentsTab, {
        global: {
          mocks: { $t: (key: string) => `${locale.value}:${key}` },
          stubs: { AsyncComponentWrapper: true },
        },
      })
    }

    it('updates the delete label on existing comments when the locale changes', async () => {
      const wrapper = mountCommentsTab()
      await flushPromises()
      expect(wrapper.get('.delete-btn').attributes('aria-label')).toBe('en:common.delete')

      locale.value = 'zh'
      await nextTick()

      expect(wrapper.get('.delete-btn').attributes('aria-label')).toBe('zh:common.delete')
      expect(state.getMyComments).toHaveBeenCalledTimes(1)
      expect(state.getSummary).toHaveBeenCalledTimes(1)
    })

    it('disables only the comment being deleted and restores it on failure', async () => {
      const pending = Promise.withResolvers<void>()
      state.apiDelete.mockReturnValueOnce(pending.promise)
      const wrapper = mountCommentsTab()
      await flushPromises()
      const row = wrapper.get('.timeline-item')
      const deleteButton = row.get('.delete-btn')

      expect(deleteButton.attributes('aria-disabled')).toBeUndefined()
      expect(row.classes()).not.toContain('timeline-item--deleting')

      await deleteButton.trigger('click')
      const operation = invokeSetupMethod(wrapper, 'confirmDelete')
      await flushPromises()

      expect(deleteButton.attributes('aria-disabled')).toBe('true')
      expect(deleteButton.attributes('disabled')).toBeUndefined()
      expect(row.classes()).toContain('timeline-item--deleting')
      expect(wrapper.findAll('.delete-btn[aria-disabled="true"]')).toHaveLength(1)

      pending.reject(new Error('Delete failed'))
      await operation
      await flushPromises()

      expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
      expect(deleteButton.attributes('aria-disabled')).toBeUndefined()
      expect(row.classes()).not.toContain('timeline-item--deleting')
    })

    it.each(['resolve', 'reject'] as const)(
      'ignores a pending delete after unmount when it %ss',
      async (outcome) => {
        const pending = Promise.withResolvers<void>()
        state.apiDelete.mockReturnValueOnce(pending.promise)
        const wrapper = mountCommentsTab()
        await flushPromises()
        await wrapper.get('.delete-btn').trigger('click')
        const operation = invokeSetupMethod(wrapper, 'confirmDelete')
        const config: RequestConfig | undefined = state.apiDelete.mock.calls[0]?.[1]
        const comments: unknown = Reflect.get(wrapper.vm, 'comments')

        wrapper.unmount()
        if (outcome === 'resolve') pending.resolve()
        else pending.reject(new Error('Late delete failure'))
        await operation
        await flushPromises()

        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.toastStore.error).not.toHaveBeenCalled()
        expect(Reflect.get(wrapper.vm, 'comments')).toBe(comments)
        expect(Reflect.get(wrapper.vm, 'total')).toBe(2)
        expect(config).toEqual({ signal: expect.any(AbortSignal), skipErrorToast: true })
        expect(config?.signal?.aborted).toBe(false)
      }
    )

    it.each([
      { firstOutcome: 'resolve', firstToFinish: 0 },
      { firstOutcome: 'reject', firstToFinish: 0 },
      { firstOutcome: 'resolve', firstToFinish: 1 },
      { firstOutcome: 'reject', firstToFinish: 1 },
    ] as const)(
      'handles independent deletes when request $firstToFinish finishes first and the first outcome is $firstOutcome',
      async ({ firstOutcome, firstToFinish }) => {
        const pending = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
        state.apiDelete
          .mockReturnValueOnce(pending[0]!.promise)
          .mockReturnValueOnce(pending[1]!.promise)
        const wrapper = mountCommentsTab()
        await flushPromises()
        let remaining = 2
        state.getSummary.mockImplementation(async () => ({ comments: remaining }))

        await wrapper.get('.delete-btn').trigger('click')
        const firstOperation = invokeSetupMethod(wrapper, 'confirmDelete')
        await wrapper.findAll('.delete-btn')[1]!.trigger('click')
        const secondOperation = invokeSetupMethod(wrapper, 'confirmDelete')
        await flushPromises()

        expect(state.apiDelete).toHaveBeenCalledTimes(2)
        expect(state.apiDelete.mock.calls.map(([id]) => id)).toEqual(['comment-1', 'comment-2'])
        expect(state.apiDelete.mock.calls.map(([, config]) => config.signal.aborted)).toEqual([
          false,
          false,
        ])
        expect(wrapper.findAll('.delete-btn[aria-disabled="true"]')).toHaveLength(2)
        await invokeSetupMethod(wrapper, 'confirmDelete')
        expect(state.apiDelete).toHaveBeenCalledTimes(2)

        const operations = [firstOperation, secondOperation]
        for (const [position, index] of [firstToFinish, 1 - firstToFinish].entries()) {
          if (index === 0 && firstOutcome === 'reject') {
            pending[index]!.reject(new Error('First delete failed'))
          } else {
            remaining -= 1
            pending[index]!.resolve()
          }
          await operations[index]
          await flushPromises()

          expect(wrapper.findAll('.timeline-item')).toHaveLength(remaining)
          expect(wrapper.findAll('.delete-btn[aria-disabled="true"]')).toHaveLength(
            position === 0 ? 1 : 0
          )
          expect(Reflect.get(wrapper.vm, 'total')).toBe(remaining)
        }

        expect(wrapper.text().includes('First comment')).toBe(firstOutcome === 'reject')
        expect(wrapper.text()).not.toContain('Second comment')
        expect(Reflect.get(wrapper.vm, 'pendingDeleteId')).toBeNull()
        expect(state.toastStore.success).toHaveBeenCalledTimes(firstOutcome === 'resolve' ? 2 : 1)
        expect(state.toastStore.error).toHaveBeenCalledTimes(firstOutcome === 'reject' ? 1 : 0)
      }
    )

    it.each([
      { transition: 'unmount', outcome: 'resolve' },
      { transition: 'unmount', outcome: 'reject' },
      { transition: 'another account', outcome: 'resolve' },
      { transition: 'another account', outcome: 'reject' },
      { transition: 'a new session', outcome: 'resolve' },
      { transition: 'a new session', outcome: 'reject' },
    ] as const)(
      'only cancels deletes on session changes and ignores late $outcome after $transition',
      async ({ transition, outcome }) => {
        const first = Promise.withResolvers<void>()
        const second = Promise.withResolvers<void>()
        const current = Promise.withResolvers<void>()
        state.apiDelete
          .mockReturnValueOnce(first.promise)
          .mockReturnValueOnce(second.promise)
          .mockReturnValueOnce(current.promise)
        const wrapper = mountCommentsTab()
        await flushPromises()
        await wrapper.get('.delete-btn').trigger('click')
        const firstOperation = invokeSetupMethod(wrapper, 'confirmDelete')
        await wrapper.findAll('.delete-btn')[1]!.trigger('click')
        const secondOperation = invokeSetupMethod(wrapper, 'confirmDelete')
        const previousConfigs = state.apiDelete.mock.calls.map(
          ([, config]) => config as RequestConfig
        )
        expect(previousConfigs.map((config) => config.signal?.aborted)).toEqual([false, false])

        let currentOperation: Promise<void> | undefined
        if (transition === 'unmount') {
          wrapper.unmount()
        } else {
          changeSession(transition)
          await flushPromises()
          await wrapper.get('.delete-btn').trigger('click')
          currentOperation = invokeSetupMethod(wrapper, 'confirmDelete')
          await nextTick()
        }
        expect(previousConfigs.map((config) => config.signal?.aborted)).toEqual(
          transition === 'unmount' ? [false, false] : [true, true]
        )
        const before = publishedCommentsState(wrapper)

        if (outcome === 'resolve') {
          first.resolve()
          second.resolve()
        } else {
          first.reject(new Error('Late first delete failure'))
          second.reject(new Error('Late second delete failure'))
        }
        await Promise.all([firstOperation, secondOperation])
        await flushPromises()

        expect(publishedCommentsState(wrapper)).toEqual(before)
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.toastStore.error).not.toHaveBeenCalled()
        if (!currentOperation) return
        expect(wrapper.findAll('.delete-btn[aria-disabled="true"]')).toHaveLength(1)
        expect(wrapper.get('.timeline-item').classes()).toContain('timeline-item--deleting')
        current.resolve()
        await currentOperation
        await flushPromises()
        expect(wrapper.text()).not.toContain('First comment')
        expect(wrapper.text()).toContain('Second comment')
        expect(wrapper.findAll('.delete-btn[aria-disabled="true"]')).toHaveLength(0)
        expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.deleteSuccess')
      }
    )

    it.each(['resolve', 'reject'] as const)(
      'keeps the next confirmation available when the previous delete %ss before it is confirmed',
      async (outcome) => {
        const previous = Promise.withResolvers<void>()
        const current = Promise.withResolvers<void>()
        state.apiDelete.mockReturnValueOnce(previous.promise).mockReturnValueOnce(current.promise)
        const wrapper = mountCommentsTab()
        await flushPromises()
        state.getSummary
          .mockResolvedValueOnce({ comments: 1 })
          .mockResolvedValueOnce({ comments: 0 })

        await wrapper.get('.delete-btn').trigger('click')
        const previousOperation = invokeSetupMethod(wrapper, 'confirmDelete')

        await wrapper.get('.timeline-item:nth-child(2) .delete-btn').trigger('click')
        expect(Reflect.get(wrapper.vm, 'pendingDeleteId')).toBe('comment-2')

        if (outcome === 'resolve') previous.resolve()
        else previous.reject(new Error('Previous delete failed'))
        await previousOperation
        await flushPromises()

        expect(Reflect.get(wrapper.vm, 'total')).toBe(outcome === 'resolve' ? 1 : 2)
        expect(Reflect.get(wrapper.vm, 'pendingDeleteId')).toBe('comment-2')
        expect(state.apiDelete).toHaveBeenCalledTimes(1)

        const currentOperation = invokeSetupMethod(wrapper, 'confirmDelete')
        await flushPromises()

        expect(state.apiDelete).toHaveBeenCalledTimes(2)
        expect(state.apiDelete.mock.calls[1]?.[0]).toBe('comment-2')
        expect(Reflect.get(wrapper.vm, 'deletingIds')).toEqual(new Set(['comment-2']))

        current.resolve()
        await currentOperation
        await flushPromises()

        expect(wrapper.text()).not.toContain('Second comment')
        expect(Reflect.get(wrapper.vm, 'pendingDeleteId')).toBeNull()
        expect(Reflect.get(wrapper.vm, 'deletingIds')).toEqual(new Set())
        expect(Reflect.get(wrapper.vm, 'total')).toBe(outcome === 'resolve' ? 0 : 1)
        expect(state.toastStore.success).toHaveBeenCalledTimes(outcome === 'resolve' ? 2 : 1)
        expect(wrapper.text().includes('First comment')).toBe(outcome === 'reject')
        expect(state.toastStore.error).toHaveBeenCalledTimes(outcome === 'reject' ? 1 : 0)
      }
    )
  })

  describe('summary counts while deletes are pending', () => {
    const firstPage = commentsPage('First comment')
    const remainingPage = commentsPage('Remaining comment', 2)

    beforeEach(() => {
      state.getMyComments.mockResolvedValue({
        ...firstPage,
        items: [...firstPage.items, ...remainingPage.items],
      })
      state.getSummary.mockResolvedValue({ comments: 40 })
    })

    it('keeps the confirmed total when a reset finishes before the delete response', async () => {
      const pendingDelete = Promise.withResolvers<void>()
      let writeStarted = false
      let writeSettled = false
      state.apiDelete.mockImplementationOnce(async () => {
        writeStarted = true
        await pendingDelete.promise
        writeSettled = true
      })
      state.getSummary.mockImplementation(async () => {
        if (writeSettled) throw new Error('Final summary unavailable')
        return { comments: writeStarted ? 39 : 40 }
      })
      const wrapper = mountSessionCommentsTab()
      await flushPromises()
      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')

      await wrapper.get('.delete-btn').trigger('click')
      const operation = invokeSetupMethod(wrapper, 'confirmDelete')
      await nextTick()
      state.getMyComments.mockResolvedValueOnce(remainingPage)
      pageSize.value = 30
      await flushPromises()

      expect(wrapper.findAll('.card-body').map((item) => item.text())).toEqual([
        'Remaining comment',
      ])
      expect(state.getMyComments).toHaveBeenLastCalledWith(
        { limit: 30, cursor: null },
        { signal: expect.any(AbortSignal), skipErrorToast: true }
      )
      expect.soft(state.getSummary).toHaveBeenCalledTimes(1)
      expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')
      expect(state.getStats).not.toHaveBeenCalled()
      expect(state.apiDelete.mock.calls.map(([id]) => id)).toEqual(
        firstPage.items.map((item) => String(item.id))
      )
      expect(state.apiDelete.mock.calls[0]?.[1]).toEqual({
        signal: expect.any(AbortSignal),
        skipErrorToast: true,
      })
      expect(state.apiDelete.mock.calls[0]?.[1].signal.aborted).toBe(false)

      pendingDelete.resolve()
      await operation
      await flushPromises()

      expect.soft(state.getSummary).toHaveBeenCalledTimes(2)
      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('39')
      expect(wrapper.get('.card-body').text()).toBe('Remaining comment')
      expect(state.apiDelete).toHaveBeenCalledTimes(1)
      expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith('comment.deleteSuccess')
      expect(state.toastStore.error).not.toHaveBeenCalled()
    })

    it('refreshes once after the last delete fails when another delete already succeeded', async () => {
      const firstDelete = Promise.withResolvers<void>()
      const lastDelete = Promise.withResolvers<void>()
      let firstSettled = false
      let lastSettled = false
      const summaryPhases: string[] = []
      state.apiDelete
        .mockReturnValueOnce(firstDelete.promise)
        .mockReturnValueOnce(lastDelete.promise)
      state.getSummary.mockImplementation(async () => {
        summaryPhases.push(firstSettled ? (lastSettled ? 'settled' : 'pending') : 'initial')
        return { comments: firstSettled ? 39 : 40 }
      })
      const wrapper = mountSessionCommentsTab()
      await flushPromises()
      await wrapper.get('.delete-btn').trigger('click')
      const firstOperation = invokeSetupMethod(wrapper, 'confirmDelete')
      await wrapper.get('.timeline-item:nth-child(2) .delete-btn').trigger('click')
      const lastOperation = invokeSetupMethod(wrapper, 'confirmDelete')
      await nextTick()
      expect(state.apiDelete).toHaveBeenCalledTimes(2)

      firstSettled = true
      firstDelete.resolve()
      await firstOperation
      await flushPromises()

      expect.soft(state.getSummary).toHaveBeenCalledTimes(1)
      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('39')
      expect(wrapper.get('.card-body').text()).toBe('Remaining comment')
      expect(wrapper.get('.delete-btn').attributes('aria-disabled')).toBe('true')
      expect(state.apiDelete.mock.calls.map(([, config]) => config.signal.aborted)).toEqual([
        false,
        false,
      ])

      lastSettled = true
      lastDelete.reject(new Error('Last delete failed'))
      await lastOperation
      await flushPromises()

      expect(summaryPhases).toEqual(['initial', 'settled'])
      expect(state.getSummary).toHaveBeenCalledTimes(2)
      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('39')
      expect(wrapper.get('.delete-btn').attributes('aria-disabled')).toBeUndefined()
      expect(state.toastStore.success).toHaveBeenCalledTimes(1)
      expect(state.toastStore.error).toHaveBeenCalledTimes(1)
    })

    it.each(['summary', 'stats'] as const)(
      'resumes a cancelled %s read after the delete fails',
      async (stage) => {
        const pendingCount = Promise.withResolvers<CommentsSummary>()
        const pendingDelete = Promise.withResolvers<void>()
        let refreshing = false
        let writeSettled = false
        state.getSummary.mockImplementation(async () => {
          if (!refreshing || writeSettled) return { comments: 40 }
          return stage === 'summary' ? pendingCount.promise : {}
        })
        state.getStats.mockImplementation(() => pendingCount.promise)
        state.apiDelete.mockImplementationOnce(async () => {
          try {
            await pendingDelete.promise
          } finally {
            writeSettled = true
          }
        })
        const wrapper = mountSessionCommentsTab()
        await flushPromises()
        refreshing = true
        pageSize.value = 30
        await flushPromises()
        const previousConfig =
          stage === 'summary'
            ? state.getSummary.mock.lastCall?.[0]
            : state.getStats.mock.lastCall?.[0]
        expect(previousConfig).toEqual({ signal: expect.any(AbortSignal), skipErrorToast: true })
        expect(previousConfig?.signal?.aborted).toBe(false)

        await wrapper.get('.delete-btn').trigger('click')
        const operation = invokeSetupMethod(wrapper, 'confirmDelete')
        await nextTick()
        expect.soft(previousConfig?.signal?.aborted).toBe(true)
        pendingCount.resolve({ comments: 999 })
        await flushPromises()
        expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')

        pendingDelete.reject(new Error('Delete failed'))
        await operation
        await flushPromises()

        expect.soft(state.getSummary).toHaveBeenCalledTimes(3)
        expect(state.getStats).toHaveBeenCalledTimes(stage === 'stats' ? 1 : 0)
        expect(state.getSummary.mock.lastCall?.[0]?.signal).not.toBe(previousConfig?.signal)
        expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('40')
        expect(wrapper.findAll('.card-body').map((item) => item.text())).toEqual([
          'First comment',
          'Remaining comment',
        ])
        expect(state.apiDelete).toHaveBeenCalledTimes(1)
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.toastStore.error).toHaveBeenCalledTimes(1)
      }
    )
  })

  describe('delete/read interleaving', () => {
    const firstComment = {
      id: 'comment-1',
      content: 'First comment',
      created_at: '2026-04-14',
      post_id: 'post-1',
    }
    const secondComment = {
      id: 'comment-2',
      content: 'Second comment',
      created_at: '2026-04-15',
      post_id: 'post-2',
    }
    const firstPage = {
      items: [firstComment, secondComment],
      has_more: true,
      next_cursor: 'cursor-2',
    }

    beforeEach(() => {
      state.getMyComments.mockResolvedValue(firstPage)
      state.getSummary.mockResolvedValue({ comments: 4 })
      state.apiDelete.mockResolvedValue(undefined)
    })

    function mountCommentsTab() {
      return mount(ProfileCommentsTab, {
        global: {
          mocks: { $t: (key: string) => key },
          stubs: { AsyncComponentWrapper: true },
        },
      })
    }

    it.each([
      { stage: 'summary', outcome: 'count' },
      { stage: 'summary', outcome: 'missing count' },
      { stage: 'summary', outcome: 'failure' },
      { stage: 'stats', outcome: 'count' },
      { stage: 'stats', outcome: 'missing count' },
      { stage: 'stats', outcome: 'failure' },
    ] as const)(
      'keeps the fresh delete count when the old $stage returns $outcome',
      async ({ stage, outcome }) => {
        const previous = Promise.withResolvers<CommentsSummary>()
        const fresh = Promise.withResolvers<CommentsSummary>()
        if (stage === 'summary') {
          state.getSummary.mockReturnValueOnce(previous.promise).mockReturnValueOnce(fresh.promise)
          state.getStats.mockResolvedValue({ comments: 99 })
        } else {
          state.getSummary.mockResolvedValueOnce({}).mockReturnValueOnce(fresh.promise)
          state.getStats.mockReturnValueOnce(previous.promise)
        }
        const wrapper = mountCommentsTab()
        await flushPromises()
        const previousConfig =
          stage === 'summary'
            ? state.getSummary.mock.calls[0]?.[0]
            : state.getStats.mock.calls[0]?.[0]

        await wrapper.get('.delete-btn').trigger('click')
        await invokeSetupMethod(wrapper, 'confirmDelete')
        await flushPromises()

        expect.soft(previousConfig?.signal?.aborted).toBe(true)
        expect.soft(state.getSummary).toHaveBeenCalledTimes(2)
        expect.soft(wrapper.findAll('.timeline-item')).toHaveLength(1)

        fresh.resolve({ comments: 3 })
        await flushPromises()
        expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('3')

        if (outcome === 'failure') previous.reject(new Error('Old summary unavailable'))
        else previous.resolve(outcome === 'count' ? { comments: 99 } : {})
        await flushPromises()

        expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('3')
        expect(Reflect.get(wrapper.vm, 'total')).toBe(3)
        expect(wrapper.text()).not.toContain('First comment')
        expect(wrapper.text()).toContain('Second comment')
        expect(state.getSummary).toHaveBeenCalledTimes(2)
        expect(state.getStats).toHaveBeenCalledTimes(stage === 'summary' ? 0 : 1)
        expect(previousConfig?.signal?.aborted).toBe(true)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )

    it.each(['page size reset', 'load more'] as const)(
      'keeps a deleted comment out of an in-flight %s response and follows its next cursor',
      async (transition) => {
        const previousPage = Promise.withResolvers<unknown>()
        state.getMyComments
          .mockReset()
          .mockResolvedValueOnce(firstPage)
          .mockReturnValueOnce(previousPage.promise)
          .mockResolvedValueOnce({
            items: [
              {
                id: 'comment-3',
                content: 'Third comment',
                created_at: '2026-04-16',
                post_id: 'post-3',
              },
            ],
            has_more: false,
            next_cursor: null,
          })
        state.getSummary.mockResolvedValueOnce({ comments: 4 }).mockResolvedValue({ comments: 3 })
        const wrapper = mountCommentsTab()
        await flushPromises()

        if (transition === 'page size reset') {
          pageSize.value = 30
          await nextTick()
        } else {
          await wrapper.get('.load-more-section-stub').trigger('click')
        }
        expect(state.getMyComments).toHaveBeenCalledTimes(2)

        await wrapper.get('.delete-btn').trigger('click')
        await invokeSetupMethod(wrapper, 'confirmDelete')
        await flushPromises()
        expect(wrapper.text()).not.toContain('First comment')

        previousPage.resolve({
          items: [firstComment, secondComment],
          has_more: true,
          next_cursor: 'cursor-3',
        })
        await flushPromises()

        expect.soft(wrapper.findAll('.timeline-item')).toHaveLength(1)
        expect.soft(wrapper.text()).not.toContain('First comment')
        expect.soft(wrapper.text()).toContain('Second comment')
        expect.soft(Reflect.get(wrapper.vm, 'nextCursor')).toBe('cursor-3')
        expect.soft(Reflect.get(wrapper.vm, 'hasMore')).toBe(true)

        await wrapper.get('.load-more-section-stub').trigger('click')
        await flushPromises()

        expect(state.getMyComments).toHaveBeenLastCalledWith(
          { limit: transition === 'page size reset' ? 30 : 20, cursor: 'cursor-3' },
          expect.objectContaining({ signal: expect.any(AbortSignal), skipErrorToast: true })
        )
        expect(wrapper.findAll('.timeline-item')).toHaveLength(2)
        expect(wrapper.text()).not.toContain('First comment')
        expect(wrapper.text()).toContain('Second comment')
        expect(wrapper.text()).toContain('Third comment')
        expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
      }
    )

    it.each(['summary', 'stats'] as const)(
      'keeps the known decremented total when the fresh %s fails after deletion',
      async (stage) => {
        const refresh = Promise.withResolvers<void>()
        const failRefresh = async () => {
          await refresh.promise
          throw new Error('Fresh count unavailable')
        }
        if (stage === 'summary') {
          state.getSummary
            .mockResolvedValueOnce({ comments: 8 })
            .mockImplementationOnce(failRefresh)
        } else {
          state.getSummary.mockResolvedValueOnce({ comments: 8 }).mockResolvedValueOnce({})
          state.getStats.mockImplementationOnce(failRefresh)
        }
        const wrapper = mountCommentsTab()
        await flushPromises()
        expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('8')

        await wrapper.get('.delete-btn').trigger('click')
        await invokeSetupMethod(wrapper, 'confirmDelete')
        await flushPromises()
        expect.soft(state.getSummary).toHaveBeenCalledTimes(2)
        expect.soft(state.getStats).toHaveBeenCalledTimes(stage === 'summary' ? 0 : 1)

        refresh.resolve()
        await flushPromises()

        expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('7')
        expect(Reflect.get(wrapper.vm, 'total')).toBe(7)
        expect(wrapper.findAll('.timeline-item')).toHaveLength(1)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )
  })

  it('keeps the known total while fresh fallback stats are pending and have no count', async () => {
    const stats = Promise.withResolvers<CommentsSummary>()
    state.getMyComments.mockResolvedValue({
      items: [{ id: 'comment-1', content: 'Deleted comment', created_at: '2026-04-14' }],
      has_more: true,
      next_cursor: 'cursor-2',
    })
    state.getSummary.mockResolvedValueOnce({ comments: 8 }).mockResolvedValueOnce({})
    state.getStats.mockReturnValueOnce(stats.promise)
    state.apiDelete.mockResolvedValue(undefined)
    const wrapper = mount(ProfileCommentsTab, {
      global: {
        mocks: { $t: (key: string) => key },
        stubs: { AsyncComponentWrapper: true },
      },
    })
    await flushPromises()

    await wrapper.get('.delete-btn').trigger('click')
    await invokeSetupMethod(wrapper, 'confirmDelete')
    await flushPromises()
    expect(state.getStats).toHaveBeenCalledTimes(1)
    expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('7')

    stats.resolve({})
    await flushPromises()

    expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('7')
    expect(state.toastStore.error).not.toHaveBeenCalled()
  })

  it.each(['retained', 'deleted'] as const)(
    'retries the failed page from its cursor with the last visible comment %s',
    async (lastComment) => {
      const retry = Promise.withResolvers<CommentsResponse>()
      state.getMyComments
        .mockResolvedValueOnce(commentsPage('First'))
        .mockRejectedValueOnce(new Error('Page failed'))
        .mockReturnValueOnce(retry.promise)
      state.getSummary.mockResolvedValue({ comments: 3 })
      const wrapper = mountSessionCommentsTab()
      await flushPromises()

      if (lastComment === 'deleted') {
        await wrapper.get('.delete-btn').trigger('click')
        await invokeSetupMethod(wrapper, 'confirmDelete')
        await flushPromises()
      }
      expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
      const retained = lastComment === 'retained' ? ['First'] : []
      const button = wrapper.get('.load-more-section-stub')
      await button.trigger('click')
      await flushPromises()
      expect(wrapper.findAll('.card-body').map((item) => item.text())).toEqual(retained)
      expect(button.attributes('data-error')).toBe('journal.browse.moreRetryHint')
      expect(button.attributes('disabled')).toBeUndefined()

      await button.trigger('click')
      expect(button.attributes('data-error')).toBeUndefined()
      expect(button.attributes('disabled')).toBe('')
      expect(state.getMyComments.mock.calls.slice(1).map(([options]) => options)).toEqual([
        { limit: 20, cursor: 'First-next' },
        { limit: 20, cursor: 'First-next' },
      ])
      retry.resolve(commentsPage('Second', 2))
      await flushPromises()
      expect(wrapper.findAll('.card-body').map((item) => item.text())).toEqual([
        ...retained,
        'Second',
      ])
      expect(button.attributes('data-error')).toBeUndefined()
    }
  )

  it('can refresh and resume paging after deleting the last visible comment', async () => {
    state.getMyComments
      .mockResolvedValueOnce(commentsPage('First'))
      .mockRejectedValueOnce(new Error('Refresh failed'))
      .mockResolvedValueOnce(commentsPage('Second', 2))
    state.getSummary.mockResolvedValue({ comments: 2 })
    const wrapper = mountSessionCommentsTab()
    await flushPromises()
    await wrapper.get('.delete-btn').trigger('click')
    await invokeSetupMethod(wrapper, 'confirmDelete')
    await flushPromises()

    pageSize.value = 30
    await flushPromises()
    expect(state.getMyComments.mock.lastCall?.[0]).toEqual({ limit: 30, cursor: null })
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()
    expect(state.getMyComments.mock.lastCall?.[0]).toEqual({ limit: 30, cursor: 'First-next' })
    expect(wrapper.get('.card-body').text()).toBe('Second')
  })

  it('continues from the loaded cursor with the new page size after a failed refresh', async () => {
    const refresh = Promise.withResolvers<CommentsResponse>()
    state.getMyComments
      .mockResolvedValueOnce(commentsPage('First'))
      .mockReturnValueOnce(refresh.promise)
      .mockResolvedValueOnce(commentsPage('Second', 2))
    state.getSummary.mockResolvedValue({ comments: 3 })
    const wrapper = mountSessionCommentsTab()
    await flushPromises()

    pageSize.value = 30
    await nextTick()
    expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
    refresh.reject(new Error('Refresh failed'))
    await flushPromises()
    expect(wrapper.get('.card-body').text()).toBe('First')
    expect(wrapper.get('.load-more-section-stub').attributes('data-error')).toBeUndefined()

    await wrapper.get('.load-more-section-stub').trigger('click')
    await flushPromises()
    expect(state.getMyComments.mock.calls.map(([options]) => options)).toEqual([
      { limit: 20, cursor: null },
      { limit: 30, cursor: null },
      { limit: 30, cursor: 'First-next' },
    ])
    expect(wrapper.findAll('.card-body').map((item) => item.text())).toEqual(['First', 'Second'])
  })

  it('updates the rendered content for the same comment after a page-size reset', async () => {
    const comment = {
      id: 'comment-1',
      content: 'Original comment',
      created_at: '2026-04-14T01:00:00.000Z',
      post_id: 'post-1',
    }
    const page = { items: [comment], has_more: false, next_cursor: null }
    state.getMyComments.mockResolvedValueOnce(page).mockResolvedValueOnce({
      ...page,
      items: [{ ...comment, content: 'Updated comment' }],
    })
    state.getSummary.mockResolvedValue({ comments: 1 })
    const wrapper = mount(ProfileCommentsTab, {
      global: {
        mocks: { $t: (key: string) => key },
        stubs: { AsyncComponentWrapper: true },
      },
    })
    await flushPromises()
    const row = wrapper.get('.timeline-item').element
    expect(wrapper.get('.card-body').text()).toBe('Original comment')

    pageSize.value = 30
    await flushPromises()

    expect(wrapper.get('.timeline-item').element).toBe(row)
    expect(wrapper.get('.card-body').text()).toBe('Updated comment')
  })

  describe('session changes', () => {
    beforeEach(() => {
      state.getMyComments.mockResolvedValue(commentsPage('Initial comment'))
      state.getSummary.mockResolvedValue({ comments: 8 })
      state.getStats.mockResolvedValue({ comments: 8 })
    })

    it.each(['another account', 'a new session'] as const)(
      'clears private state and reloads after moving to %s',
      async (transition) => {
        const wrapper = mountSessionCommentsTab()
        await flushPromises()
        await wrapper.get('.delete-btn').trigger('click')
        const current = Promise.withResolvers<CommentsResponse>()
        state.getMyComments.mockReturnValueOnce(current.promise)

        changeSession(transition)
        await nextTick()

        expect(publishedCommentsState(wrapper)).toEqual({
          comments: [],
          total: null,
          error: null,
          cursor: null,
          hasMore: false,
          loading: true,
          loadingMore: false,
          confirmationOpen: false,
          pendingDelete: null,
          deleting: [],
        })
        expect(wrapper.find('.load-more-section-stub').exists()).toBe(false)
        expect(state.getMyComments).toHaveBeenLastCalledWith(
          { limit: 20, cursor: null },
          { signal: expect.any(AbortSignal), skipErrorToast: true }
        )

        current.resolve(commentsPage('Current comment', 2))
        await flushPromises()

        expect(wrapper.text()).toContain('Current comment')
        expect(wrapper.text()).not.toContain('Initial comment')
        expect(publishedCommentsState(wrapper).total).toBe(8)
        expect(state.getMyComments).toHaveBeenCalledTimes(2)
        expect(state.getSummary).toHaveBeenCalledTimes(2)
      }
    )

    describe.each(['another account', 'a new session'] as const)(
      'after moving to %s',
      (transition) => {
        describe.each(['initial list', 'pagination'] as const)('with a pending %s', (stage) => {
          it.each(['success', 'failure'] as const)(
            'ignores old %s while the current list loads',
            async (outcome) => {
              const previous = Promise.withResolvers<CommentsResponse>()
              if (stage === 'initial list') {
                state.getMyComments.mockReturnValueOnce(previous.promise)
              }
              const wrapper = mountSessionCommentsTab()
              await flushPromises()
              if (stage === 'pagination') {
                state.getMyComments.mockReturnValueOnce(previous.promise)
                await wrapper.get('.load-more-section-stub').trigger('click')
              }
              const previousConfig: RequestConfig | undefined =
                state.getMyComments.mock.lastCall?.[1]
              const current = Promise.withResolvers<CommentsResponse>()
              state.getMyComments.mockReturnValueOnce(current.promise)

              changeSession(transition)
              await nextTick()
              const before = publishedCommentsState(wrapper)

              if (outcome === 'success') previous.resolve(commentsPage('Stale comment', 3))
              else previous.reject(new Error('Old comments failed'))
              await flushPromises()

              expect(publishedCommentsState(wrapper)).toEqual(before)
              expect(before.comments).toEqual([])
              expect(before.loading).toBe(true)
              expect(previousConfig?.signal?.aborted).toBe(true)
              expect(state.getSummary).toHaveBeenCalledTimes(stage === 'initial list' ? 0 : 1)

              current.resolve(commentsPage('Current comment', 2))
              await flushPromises()
              expect(wrapper.text()).toContain('Current comment')
              expect(wrapper.text()).not.toContain('Stale comment')
              expect(
                wrapper.get('.load-more-section-stub').attributes('data-error')
              ).toBeUndefined()
              expect(publishedCommentsState(wrapper).total).toBe(8)
              expect(state.toastStore.error).not.toHaveBeenCalled()
            }
          )
        })

        it.each([
          { stage: 'summary', outcome: 'count' },
          { stage: 'summary', outcome: 'missing count' },
          { stage: 'summary', outcome: 'failure' },
          { stage: 'stats', outcome: 'count' },
          { stage: 'stats', outcome: 'failure' },
        ] as const)(
          'ignores an old $stage returning $outcome while the new summary is pending',
          async ({ stage, outcome }) => {
            const previous = Promise.withResolvers<CommentsSummary>()
            const current = Promise.withResolvers<CommentsSummary>()
            if (stage === 'summary') {
              state.getSummary
                .mockReturnValueOnce(previous.promise)
                .mockReturnValueOnce(current.promise)
            } else {
              state.getSummary.mockResolvedValueOnce({}).mockReturnValueOnce(current.promise)
              state.getStats.mockReturnValueOnce(previous.promise)
            }
            const wrapper = mountSessionCommentsTab()
            await flushPromises()
            const previousConfig =
              stage === 'summary'
                ? state.getSummary.mock.lastCall?.[0]
                : state.getStats.mock.lastCall?.[0]
            state.getMyComments.mockResolvedValueOnce(commentsPage('Current comment', 2))

            changeSession(transition)
            await flushPromises()
            const before = publishedCommentsState(wrapper)

            if (outcome === 'failure') previous.reject(new Error('Old summary failed'))
            else previous.resolve(outcome === 'count' ? { comments: 99 } : {})
            await flushPromises()

            expect(publishedCommentsState(wrapper)).toEqual(before)
            expect(before.comments).toEqual(
              commentsPage('Current comment', 2).items.map((c) => c.id)
            )
            expect(before.total).toBeNull()
            expect(previousConfig?.signal?.aborted).toBe(true)
            expect(state.getSummary).toHaveBeenCalledTimes(2)
            expect(state.getStats).toHaveBeenCalledTimes(stage === 'summary' ? 0 : 1)

            current.resolve({ comments: 7 })
            await flushPromises()
            expect(publishedCommentsState(wrapper).total).toBe(7)
            expect(state.toastStore.error).not.toHaveBeenCalled()
          }
        )

        it.each(['success', 'failure'] as const)(
          'ignores an old delete %s and preserves a current delete',
          async (outcome) => {
            const previous = Promise.withResolvers<void>()
            const current = Promise.withResolvers<void>()
            state.apiDelete
              .mockReturnValueOnce(previous.promise)
              .mockReturnValueOnce(current.promise)
            const wrapper = mountSessionCommentsTab()
            await flushPromises()
            await wrapper.get('.delete-btn').trigger('click')
            const previousOperation = invokeSetupMethod(wrapper, 'confirmDelete')
            const previousConfig: RequestConfig | undefined = state.apiDelete.mock.calls[0]?.[1]
            state.getMyComments.mockResolvedValueOnce(commentsPage('Current comment', 2))

            changeSession(transition)
            await flushPromises()
            await wrapper.get('.delete-btn').trigger('click')
            const currentOperation = invokeSetupMethod(wrapper, 'confirmDelete')
            const currentConfig: RequestConfig | undefined = state.apiDelete.mock.calls[1]?.[1]
            const before = publishedCommentsState(wrapper)

            if (outcome === 'success') previous.resolve()
            else previous.reject(new Error('Old delete failed'))
            await previousOperation
            await flushPromises()

            expect(publishedCommentsState(wrapper)).toEqual(before)
            expect(before.deleting).toEqual([commentsPage('Current comment', 2).items[0]?.id])
            expect(previousConfig?.signal?.aborted).toBe(true)
            expect(currentConfig?.signal?.aborted).toBe(false)
            expect(state.getSummary).toHaveBeenCalledTimes(2)
            expect(state.toastStore.success).not.toHaveBeenCalled()
            expect(state.toastStore.error).not.toHaveBeenCalled()

            state.getSummary.mockResolvedValueOnce({ comments: 7 })
            current.resolve()
            await currentOperation
            await flushPromises()

            expect(publishedCommentsState(wrapper).comments).toEqual([])
            expect(publishedCommentsState(wrapper).total).toBe(7)
            expect(publishedCommentsState(wrapper).pendingDelete).toBeNull()
            expect(publishedCommentsState(wrapper).deleting).toEqual([])
            expect(state.toastStore.success).toHaveBeenCalledExactlyOnceWith(
              'comment.deleteSuccess'
            )
          }
        )
      }
    )

    it.each(['another account', 'a new session', 'store change only'] as const)(
      'rejects an old confirmation before the watcher handles %s',
      async (transition) => {
        const wrapper = mountSessionCommentsTab()
        await flushPromises()
        await wrapper.get('.delete-btn').trigger('click')

        if (transition === 'store change only') state.authStore.user = { id: 'another-user' }
        else changeSession(transition)
        await invokeSetupMethod(wrapper, 'confirmDelete')
        await flushPromises()

        expect(state.apiDelete).not.toHaveBeenCalled()
        expect(publishedCommentsState(wrapper).confirmationOpen).toBe(false)
        expect(publishedCommentsState(wrapper).pendingDelete).toBeNull()
        expect(state.toastStore.success).not.toHaveBeenCalled()
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )

    it.each(['another account', 'a new session', 'store change only'] as const)(
      'rejects old row actions and pagination before the watcher handles %s',
      async (transition) => {
        const wrapper = mountSessionCommentsTab()
        await flushPromises()
        const oldDeleteButton = wrapper.get('.delete-btn')

        if (transition === 'store change only') state.authStore.user = { id: 'another-user' }
        else changeSession(transition)
        oldDeleteButton.element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        const confirm = invokeSetupMethod(wrapper, 'confirmDelete')
        const loadMore = invokeSetupMethod(wrapper, 'loadMore')
        const summary = invokeSetupMethod(wrapper, 'refreshCommentsSummary')

        expect(state.apiDelete).not.toHaveBeenCalled()
        expect(state.getMyComments).toHaveBeenCalledTimes(1)
        expect(state.getSummary).toHaveBeenCalledTimes(1)
        expect(publishedCommentsState(wrapper).confirmationOpen).toBe(false)
        expect(publishedCommentsState(wrapper).pendingDelete).toBeNull()

        await Promise.all([confirm, loadMore, summary])
        await flushPromises()
        expect(state.getMyComments).toHaveBeenCalledTimes(2)
        expect(state.getMyComments).toHaveBeenLastCalledWith(
          { limit: 20, cursor: null },
          { signal: expect.any(AbortSignal), skipErrorToast: true }
        )
      }
    )

    describe.each(['initial list', 'summary', 'stats', 'delete'] as const)(
      'when an old %s settles ahead of the session watcher',
      (stage) => {
        it.each(['success', 'failure'] as const)(
          'suppresses %s after the owner changes in the same tick',
          async (outcome) => {
            const oldList = Promise.withResolvers<CommentsResponse>()
            const oldSummary = Promise.withResolvers<CommentsSummary>()
            const oldDelete = Promise.withResolvers<void>()
            if (stage === 'initial list') state.getMyComments.mockReturnValueOnce(oldList.promise)
            if (stage === 'summary') state.getSummary.mockReturnValueOnce(oldSummary.promise)
            if (stage === 'stats') {
              state.getSummary.mockResolvedValueOnce({})
              state.getStats.mockReturnValueOnce(oldSummary.promise)
            }
            const wrapper = mountSessionCommentsTab()
            await flushPromises()
            if (stage === 'delete') {
              state.apiDelete.mockReturnValueOnce(oldDelete.promise)
              await wrapper.get('.delete-btn').trigger('click')
              void invokeSetupMethod(wrapper, 'confirmDelete')
              await nextTick()
            }
            const previous = publishedCommentsState(wrapper)
            const oldPromise =
              stage === 'initial list'
                ? oldList.promise
                : stage === 'delete'
                  ? oldDelete.promise
                  : oldSummary.promise
            const beforeWatcher = oldPromise.then(
              () => publishedCommentsState(wrapper),
              () => publishedCommentsState(wrapper)
            )
            state.getMyComments.mockReturnValueOnce(
              Promise.withResolvers<CommentsResponse>().promise
            )

            if (outcome === 'failure') {
              if (stage === 'initial list') oldList.reject(new Error('Late comments failed'))
              else if (stage === 'delete') oldDelete.reject(new Error('Late delete failed'))
              else oldSummary.reject(new Error('Late summary failed'))
            } else if (stage === 'initial list') oldList.resolve(commentsPage('Stale comment', 3))
            else if (stage === 'delete') oldDelete.resolve()
            else oldSummary.resolve({ comments: 99 })
            state.authStore.user = { id: 'another-user' }

            expect(await beforeWatcher).toEqual(previous)
            await flushPromises()
            expect(state.toastStore.success).not.toHaveBeenCalled()
            expect(state.toastStore.error).not.toHaveBeenCalled()
          }
        )
      }
    )

    it('clears private state on logout and ignores a pending deletion without reading again', async () => {
      const pending = Promise.withResolvers<void>()
      state.apiDelete.mockReturnValueOnce(pending.promise)
      const wrapper = mountSessionCommentsTab()
      await flushPromises()
      await wrapper.get('.delete-btn').trigger('click')
      const operation = invokeSetupMethod(wrapper, 'confirmDelete')
      const config: RequestConfig | undefined = state.apiDelete.mock.lastCall?.[1]

      transitionAuthSessionScope(null)
      state.authStore.user = null
      await nextTick()
      pending.resolve()
      await operation
      await invokeSetupMethod(wrapper, 'fetchComments')
      await invokeSetupMethod(wrapper, 'refreshCommentsSummary')
      pageSize.value = 30
      await flushPromises()

      expect(publishedCommentsState(wrapper)).toEqual({
        comments: [],
        total: null,
        error: null,
        cursor: null,
        hasMore: false,
        loading: false,
        loadingMore: false,
        confirmationOpen: false,
        pendingDelete: null,
        deleting: [],
      })
      expect(state.getMyComments).toHaveBeenCalledTimes(1)
      expect(state.getSummary).toHaveBeenCalledTimes(1)
      expect(state.getStats).not.toHaveBeenCalled()
      expect(config?.signal?.aborted).toBe(true)
      expect(state.toastStore.success).not.toHaveBeenCalled()
      expect(state.toastStore.error).not.toHaveBeenCalled()
    })

    it('does not read private comments without an account', async () => {
      transitionAuthSessionScope(null)
      state.authStore.user = null
      const wrapper = mountSessionCommentsTab()
      await flushPromises()

      expect(publishedCommentsState(wrapper).comments).toEqual([])
      expect(publishedCommentsState(wrapper).loading).toBe(false)
      expect(state.getMyComments).not.toHaveBeenCalled()
      expect(state.getSummary).not.toHaveBeenCalled()
      expect(state.getStats).not.toHaveBeenCalled()
    })

    it('unsubscribes from session transitions on unmount', async () => {
      const wrapper = mountSessionCommentsTab()
      await flushPromises()
      wrapper.unmount()
      const previous = publishedCommentsState(wrapper)

      changeSession('a new session')
      await flushPromises()

      expect(publishedCommentsState(wrapper)).toEqual(previous)
      expect(state.getMyComments).toHaveBeenCalledTimes(1)
      expect(state.getSummary).toHaveBeenCalledTimes(1)
    })
  })

  describe('loaded row estimates after count failures', () => {
    const loadedRows = Array.from(
      { length: 4 },
      (_, index) => commentsPage(`Loaded comment ${index + 1}`, index + 1).items
    ).flat()

    beforeEach(() => {
      state.getMyComments
        .mockResolvedValueOnce({
          items: loadedRows.slice(0, 2),
          has_more: true,
          next_cursor: 'before-count-reset',
        })
        .mockResolvedValue({
          items: loadedRows,
          has_more: true,
          next_cursor: 'after-count-reset',
        })
    })

    describe.each(['summary', 'stats'] as const)('after the first %s fails', (initialStage) => {
      it.each(['summary failure', 'stats failure', 'missing count'] as const)(
        'uses all refreshed rows while the next count is pending and after %s',
        async (outcome) => {
          const pendingCount = Promise.withResolvers<CommentsSummary>()
          if (initialStage === 'summary') {
            state.getSummary.mockRejectedValueOnce(new Error('Initial summary unavailable'))
          } else {
            state.getSummary.mockResolvedValueOnce({})
            state.getStats.mockRejectedValueOnce(new Error('Initial stats unavailable'))
          }
          if (outcome === 'summary failure') {
            state.getSummary.mockReturnValueOnce(pendingCount.promise)
          } else {
            state.getSummary.mockResolvedValueOnce({})
            state.getStats.mockReturnValueOnce(pendingCount.promise)
          }
          const wrapper = mountSessionCommentsTab()
          await flushPromises()

          expect(wrapper.findAll('.card-body')).toHaveLength(2)
          expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('2')
          expect.soft(Reflect.get(wrapper.vm, 'total')).toBeNull()
          expect(state.getSummary).toHaveBeenCalledTimes(1)
          expect(state.getStats).toHaveBeenCalledTimes(initialStage === 'stats' ? 1 : 0)
          const initialStatsConfig = state.getStats.mock.lastCall?.[0]

          pageSize.value = 30
          await flushPromises()

          expect(wrapper.findAll('.card-body').map((row) => row.text())).toEqual([
            'Loaded comment 1',
            'Loaded comment 2',
            'Loaded comment 3',
            'Loaded comment 4',
          ])
          expect(state.getMyComments).toHaveBeenCalledTimes(2)
          expect(state.getMyComments).toHaveBeenLastCalledWith(
            { limit: 30, cursor: null },
            { signal: expect.any(AbortSignal), skipErrorToast: true }
          )
          expect(state.getSummary).toHaveBeenCalledTimes(2)
          expect(state.getStats).toHaveBeenCalledTimes(
            (initialStage === 'stats' ? 1 : 0) + (outcome === 'summary failure' ? 0 : 1)
          )
          expect.soft(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('4')
          expect.soft(Reflect.get(wrapper.vm, 'total')).toBeNull()
          expect(state.getStats.mock.lastCall?.[0]).toBe(
            outcome === 'summary failure' ? initialStatsConfig : state.getSummary.mock.lastCall?.[0]
          )

          if (outcome === 'missing count') pendingCount.resolve({})
          else pendingCount.reject(new Error('Refreshed count unavailable'))
          await flushPromises()

          expect.soft(Reflect.get(wrapper.vm, 'total')).toBeNull()
          expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('4')
          expect(wrapper.findAll('.card-body')).toHaveLength(4)
          expect(state.apiDelete).not.toHaveBeenCalled()
          expect(state.toastStore.error).not.toHaveBeenCalled()
          expect(state.toastStore.success).not.toHaveBeenCalled()
        }
      )
    })
  })

  describe('summary requests', () => {
    beforeEach(() => {
      state.getMyComments.mockResolvedValue({
        items: [
          {
            id: 'comment-1',
            content: 'Existing comment',
            created_at: '2026-04-14T01:00:00.000Z',
            post_id: 'post-1',
          },
        ],
        has_more: true,
        next_cursor: 'next-page',
      })
      state.getSummary.mockResolvedValue({ comments: 120 })
    })

    function mountCommentsTab() {
      return mount(ProfileCommentsTab, {
        global: {
          mocks: { $t: (key: string) => key },
          stubs: { AsyncComponentWrapper: true },
        },
      })
    }

    it('publishes the summary count with an independent cancellable, silent request', async () => {
      const wrapper = mountCommentsTab()
      await flushPromises()

      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('120')
      expect(state.getStats).not.toHaveBeenCalled()
      expect(state.getSummary).toHaveBeenCalledWith({
        signal: expect.any(AbortSignal),
        skipErrorToast: true,
      })
      expect(state.getSummary.mock.calls[0]?.[0]?.signal).not.toBe(
        state.getMyComments.mock.calls[0]?.[1]?.signal
      )
    })

    it('uses the same cancellable, silent request for fallback stats', async () => {
      state.getSummary.mockResolvedValue({})
      state.getStats.mockResolvedValue({ comments: 24 })
      const wrapper = mountCommentsTab()
      await flushPromises()

      expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('24')
      expect(state.getStats).toHaveBeenCalledWith({
        signal: expect.any(AbortSignal),
        skipErrorToast: true,
      })
      expect(state.getStats.mock.calls[0]?.[0]).toBe(state.getSummary.mock.calls[0]?.[0])
    })

    it.each(['summary', 'stats'] as const)(
      'uses the loaded count when the current %s request fails',
      async (stage) => {
        if (stage === 'summary') {
          state.getSummary.mockRejectedValueOnce(new Error('Summary unavailable'))
        } else {
          state.getSummary.mockResolvedValueOnce({})
          state.getStats.mockRejectedValueOnce(new Error('Stats unavailable'))
        }
        const wrapper = mountCommentsTab()
        await flushPromises()

        expect(wrapper.get('.load-more-section-stub').attributes('data-total')).toBe('1')
        expect(Reflect.get(wrapper.vm, 'total')).toBeNull()
        expect(state.getStats).toHaveBeenCalledTimes(stage === 'summary' ? 0 : 1)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      }
    )

    describe.each(['page size reset', 'unmount'] as const)('after %s', (transition) => {
      it.each([
        { stage: 'summary', outcome: 'count' },
        { stage: 'summary', outcome: 'missing count' },
        { stage: 'summary', outcome: 'failure' },
        { stage: 'stats', outcome: 'count' },
        { stage: 'stats', outcome: 'failure' },
      ] as const)('ignores the old $stage request with $outcome', async ({ stage, outcome }) => {
        const pending = Promise.withResolvers<CommentsSummary>()
        if (stage === 'summary') {
          state.getSummary.mockReturnValueOnce(pending.promise)
        } else {
          state.getSummary.mockResolvedValueOnce({})
          state.getStats.mockReturnValueOnce(pending.promise)
        }
        const wrapper = mountCommentsTab()
        await flushPromises()

        const config =
          stage === 'summary'
            ? state.getSummary.mock.calls[0]?.[0]
            : state.getStats.mock.calls[0]?.[0]
        const nextList = Promise.withResolvers<unknown>()
        if (transition === 'page size reset') {
          state.getMyComments.mockReturnValueOnce(nextList.promise)
          pageSize.value = 30
          await nextTick()
        } else {
          wrapper.unmount()
        }
        expect.soft(config?.signal?.aborted).toBe(true)
        expect(state.getSummary).toHaveBeenCalledTimes(1)
        if (transition === 'page size reset') {
          nextList.resolve({
            items: [{ id: 'comment-2', content: 'New comment', created_at: '2026-04-14' }],
            has_more: true,
            next_cursor: 'next-reset-page',
          })
          await flushPromises()
        }
        const publishedTotal: unknown = Reflect.get(wrapper.vm, 'total')
        expect(publishedTotal).toBe(transition === 'page size reset' ? 120 : null)

        if (outcome === 'failure') {
          pending.reject(new Error('Old request failed'))
        } else {
          pending.resolve(outcome === 'count' ? { comments: 99 } : {})
        }
        await flushPromises()

        expect(Reflect.get(wrapper.vm, 'total')).toBe(publishedTotal)
        expect(state.getStats).toHaveBeenCalledTimes(stage === 'summary' ? 0 : 1)
        expect(state.getSummary).toHaveBeenCalledTimes(transition === 'page size reset' ? 2 : 1)
        expect(config).toEqual({ signal: expect.any(AbortSignal), skipErrorToast: true })
        expect(config?.signal?.aborted).toBe(true)
        expect(state.toastStore.error).not.toHaveBeenCalled()
      })
    })
  })
  it.each([1, 2])(
    'updates a parent reply count (%i) across pages only after a successful retry',
    async (count) => {
      const comment = (id: string) => ({ id, content: id, created_at: '2026-04-14T00:00:00Z' })
      state.getMyComments
        .mockResolvedValueOnce({
          items: [{ ...comment('reply'), parent_id: 'parent' }],
          has_more: true,
          next_cursor: 'older',
        })
        .mockResolvedValueOnce({
          items: [
            { ...comment('parent'), reply_count: count },
            { ...comment('other'), replies_count: 3 },
          ],
          has_more: false,
          next_cursor: null,
        })
      state.getSummary.mockResolvedValue({ comments: 3 })
      state.apiDelete
        .mockRejectedValueOnce(new Error('Retry later'))
        .mockResolvedValueOnce(undefined)
      const wrapper = mountSessionCommentsTab()
      await flushPromises()
      await wrapper.get('.load-more-section-stub').trigger('click')
      await flushPromises()
      await wrapper.get('.delete-btn').trigger('click')
      await invokeSetupMethod(wrapper, 'confirmDelete')
      expect(wrapper.findAll('.timeline-item')).toHaveLength(3)
      expect(wrapper.get('.reply-count').text()).toBe(count + ' comment.replies')

      await wrapper.get('.delete-btn').trigger('click')
      await invokeSetupMethod(wrapper, 'confirmDelete')
      await flushPromises()
      expect(wrapper.get('.card-body').text()).toBe('parent')
      expect(wrapper.findAll('.reply-count').map((badge) => badge.text())).toEqual(
        count === 1 ? ['3 comment.replies'] : ['1 comment.replies', '3 comment.replies']
      )
    }
  )

  it('preserves the refreshed parent count if its pending reply has already disappeared', async () => {
    const pending = Promise.withResolvers<void>()
    const parent = { id: 'parent', content: 'parent', created_at: '2026-04-14T00:00:00Z' }
    state.getMyComments
      .mockResolvedValueOnce({
        items: [
          {
            id: 'reply',
            content: 'reply',
            parent_id: 'parent',
            created_at: '2026-04-14T00:00:00Z',
          },
          { ...parent, replies_count: 2 },
        ],
        has_more: false,
        next_cursor: null,
      })
      .mockResolvedValueOnce({
        items: [{ ...parent, replies_count: 1 }],
        has_more: false,
        next_cursor: null,
      })
    state.getSummary.mockResolvedValue({ comments: 2 })
    state.apiDelete.mockReturnValueOnce(pending.promise)
    const wrapper = mountSessionCommentsTab()
    await flushPromises()
    await wrapper.get('.delete-btn').trigger('click')
    const removal = invokeSetupMethod(wrapper, 'confirmDelete')
    pageSize.value = 30
    await flushPromises()
    expect(wrapper.get('.card-body').text()).toBe('parent')
    pending.resolve()
    await removal
    await flushPromises()
    expect(wrapper.get('.reply-count').text()).toBe('1 comment.replies')
  })
})
