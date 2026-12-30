// @vitest-environment jsdom

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { inject, nextTick, reactive, ref, type Plugin } from 'vue'
import { createI18n } from 'vue-i18n'
import { routeLocationKey } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import en from '@/i18n/locales/en.json'
import ja from '@/i18n/locales/ja.json'
import DiscussionCommentList from '../DiscussionCommentList.vue'
import { discussionCommentTreeContextKey } from '../discussionCommentTreeContext'

const authState = ref(true)
const state = vi.hoisted(() => {
  class MockApiError extends Error {
    status: number
    messageKey: string | undefined

    constructor(message: string, status = 500, messageKey?: string) {
      super(message)
      this.status = status
      this.messageKey = messageKey
    }
  }

  return {
    ApiError: MockApiError,
    getCommentsMock: vi.fn(),
    getThread: vi.fn(),
  }
})

vi.mock('pinia', () => ({
  storeToRefs: (store: Record<string, unknown>) => store,
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => ({
    isAuthenticated: authState,
  }),
}))

vi.mock('@/api', () => ({
  discussionService: {
    getComments: state.getCommentsMock,
    getCommentThread: state.getThread,
  },
  ApiError: state.ApiError,
}))

vi.mock('../DiscussionCommentForm.vue', () => ({
  default: {
    name: 'DiscussionCommentForm',
    emits: ['submitted'],
    template: `
      <form class="discussion-comment-form-stub">
        <button
          type="button"
          class="discussion-comment-form-submit-stub"
          @click="$emit('submitted', {
            id: 'discussion-comment-new',
            content: 'new root',
            created_at: '2026-04-14T00:00:00Z',
            user: { id: 'u2', username: 'bob', avatar_url: null },
            is_pinned: false,
            is_featured: false,
            replies: []
          })"
        >
          submit
        </button>
      </form>
    `,
  },
}))

vi.mock('../DiscussionCommentCard.vue', () => ({
  default: {
    name: 'DiscussionCommentCard',
    props: ['comment'],
    setup(props: { comment: Record<string, unknown> }) {
      const context = inject(discussionCommentTreeContextKey, null) as {
        onDeleted?: (commentId: string) => void
        onLikeUpdated?: (payload: {
          commentId: string
          isLiked: boolean
          likeCount: number
        }) => void
        onRepliesLoaded?: (payload: {
          commentId: string
          replies: Array<Record<string, unknown>>
          append: boolean
        }) => void
        onReplySubmitted?: (payload: { parentId: string; comment: Record<string, unknown> }) => void
      } | null

      return { context, props }
    },
    template: `
      <article
        class="discussion-comment-card-stub"
        :data-id="String(props.comment.id)"
        :data-liked="String(props.comment.is_liked ?? false)"
        :data-replies="String((props.comment.replies || []).length)"
      >
        {{ props.comment.id }}
        <button
          type="button"
          class="reply-submit-btn"
          @click="context?.onReplySubmitted?.({
            parentId: String(props.comment.id),
            comment: {
              id: 'reply-added',
              content: 'reply',
              created_at: '2026-04-14T00:00:00Z',
              user: { id: 'u3', username: 'sam', avatar_url: null }
            }
          })"
        >
          reply
        </button>
        <button
          type="button"
          class="delete-btn"
          @click="context?.onDeleted?.('nested-1')"
        >
          delete
        </button>
        <button
          type="button"
          class="delete-root-btn"
          @click="context?.onDeleted?.(String(props.comment.id))"
        >
          delete root
        </button>
        <button
          type="button"
          class="like-btn"
          @click="context?.onLikeUpdated?.({
            commentId: String(props.comment.id),
            isLiked: true,
            likeCount: 9
          })"
        >
          like
        </button>
        <button
          type="button"
          class="replies-btn"
          @click="context?.onRepliesLoaded?.({
            commentId: String(props.comment.id),
            replies: [
              {
                id: 'reply-added',
                content: 'reply',
                created_at: '2026-04-14T00:00:00Z',
                user: { id: 'u3', username: 'sam', avatar_url: null }
              },
              {
                id: 'reply-added-2',
                content: 'reply-2',
                created_at: '2026-04-14T00:00:00Z',
                user: { id: 'u4', username: 'max', avatar_url: null }
              }
            ],
            append: true
          })"
        >
          replies
        </button>
      </article>
    `,
  },
}))

vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: {
    name: 'AnimatedIcon',
    template: '<span class="animated-icon-stub" />',
  },
}))

function makeComment(overrides: Record<string, unknown> = {}) {
  return {
    id: 'discussion-comment-1',
    content: 'hello',
    created_at: '2026-04-14T00:00:00Z',
    like_count: 1,
    is_liked: false,
    is_pinned: false,
    is_featured: false,
    reply_count: 1,
    replies: [
      {
        id: 'nested-1',
        content: 'nested',
        created_at: '2026-04-14T00:00:00Z',
        user: { id: 'u9', username: 'nested', avatar_url: null },
      },
    ],
    user: { id: 'u1', username: 'alice', avatar_url: null },
    ...overrides,
  }
}

function commentPage(id: string, nextCursor: string | null = null) {
  return {
    items: [makeComment({ id, replies: [] })],
    next_cursor: nextCursor,
    has_more: nextCursor !== null,
  }
}

async function flushUi() {
  await flushPromises()
  await nextTick()
  await flushPromises()
}

function mountDiscussionCommentList(
  discussionId: string,
  i18n: Plugin = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: {} },
    missingWarn: false,
  }),
  route = reactive({ name: 'discussion-detail', params: { id: discussionId }, hash: '' })
) {
  return mount(DiscussionCommentList, {
    attachTo: document.body,
    props: { discussionId },
    global: {
      plugins: [i18n],
      provide: { [routeLocationKey as symbol]: route },
    },
  })
}

function rootIds(wrapper: ReturnType<typeof mountDiscussionCommentList>) {
  return wrapper.findAll('.discussion-comment-card-stub').map((card) => card.attributes('data-id'))
}

enableAutoUnmount(afterEach)

describe('DiscussionCommentList', () => {
  beforeEach(() => {
    authState.value = true
    state.getCommentsMock.mockReset()
    state.getThread.mockReset()
  })

  afterEach(() => {
    authState.value = true
    state.getCommentsMock.mockReset()
    state.getThread.mockReset()
  })

  const discussionId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
  const linkedId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
  const linked = makeComment({ id: linkedId, discussion_id: discussionId, replies: [] })

  function linkedRoute() {
    return reactive({
      name: 'discussion-detail',
      params: { id: discussionId },
      hash: `#comment-${linkedId}`,
    })
  }

  it('shows loading instead of an empty list while finding a shared comment', async () => {
    state.getCommentsMock.mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })
    const thread = Promise.withResolvers<unknown>()
    state.getThread.mockReturnValueOnce(thread.promise)
    const wrapper = mountDiscussionCommentList(discussionId, undefined, linkedRoute())
    await flushUi()

    expect(state.getThread).toHaveBeenCalledExactlyOnceWith(discussionId, linkedId, {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(wrapper.get('[role="status"]').text()).toBe('common.loading')
    expect(wrapper.find('.spinner').exists()).toBe(true)
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    thread.resolve({ discussion_id: discussionId, thread: [linked] })
    await flushUi()

    expect(wrapper.get('.linked-comment-preview').attributes('data-id')).toBe(linkedId)
    expect(wrapper.find('.spinner').exists()).toBe(false)
    expect(wrapper.find('.empty-state').exists()).toBe(false)
  })

  it('announces an unavailable shared comment without an empty state until its link is cleared', async () => {
    state.getCommentsMock.mockResolvedValueOnce({ items: [], next_cursor: null, has_more: false })
    const thread = Promise.withResolvers<unknown>()
    state.getThread.mockReturnValueOnce(thread.promise)
    const route = linkedRoute()
    const wrapper = mountDiscussionCommentList(discussionId, undefined, route)
    await flushUi()
    thread.reject(new Error('unavailable'))
    await flushUi()

    expect(wrapper.find('.spinner').exists()).toBe(false)
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(wrapper.findAll('[role="status"]')).toHaveLength(1)
    expect(wrapper.get('[role="status"]').text()).toBe('comment.sharedUnavailable')
    expect(wrapper.get('[role="status"]').attributes('id')).toBe(`comment-${linkedId}`)
    route.hash = ''
    await flushUi()
    expect(wrapper.get('.empty-state').text()).toBe('comment.empty')
  })

  it('keeps the normal discussion list usable during a shared comment lookup', async () => {
    state.getCommentsMock.mockResolvedValueOnce(commentPage('first', 'next'))
    const thread = Promise.withResolvers<unknown>()
    state.getThread.mockReturnValueOnce(thread.promise)
    const wrapper = mountDiscussionCommentList(discussionId, undefined, linkedRoute())
    await flushUi()

    expect(rootIds(wrapper)).toEqual(['first'])
    expect(wrapper.find('.spinner').exists()).toBe(false)
    expect(wrapper.find('.load-more-btn').exists()).toBe(true)
    thread.resolve({ discussion_id: discussionId, thread: [linked] })
    await flushUi()
    expect(rootIds(wrapper)).toEqual([linkedId, 'first'])
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('1')
  })

  it('renders the empty state after the initial fetch resolves with no comments', async () => {
    state.getCommentsMock.mockResolvedValue({
      items: [],
      next_cursor: null,
      has_more: false,
    })

    const wrapper = mountDiscussionCommentList('discussion-1')
    expect(wrapper.get('.comment-thread-header__title').text()).toBe('comment.title')
    expect(wrapper.find('.comment-thread-header__count').exists()).toBe(false)
    await flushUi()

    expect(state.getCommentsMock).toHaveBeenCalledWith(
      'discussion-1',
      {
        limit: 20,
        cursor: null,
      },
      expect.any(Object)
    )
    expect(wrapper.find('.empty-state').exists()).toBe(true)
    expect(wrapper.find('.comments-list').exists()).toBe(false)
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('0')
  })

  it('renders the server error and a retry action after a failed first read', async () => {
    state.getCommentsMock
      .mockRejectedValueOnce(new state.ApiError('load failed'))
      .mockResolvedValueOnce({
        items: [makeComment()],
        next_cursor: null,
        has_more: false,
      })

    const wrapper = mountDiscussionCommentList('discussion-2')

    await flushUi()
    expect(wrapper.get('[role="status"]').text()).toBe('load failed')
    expect(wrapper.get('.retry-btn').text()).toBe('common.retry')
    expect(wrapper.find('.comment-thread-header__count').exists()).toBe(false)

    await wrapper.find('.retry-btn').trigger('click')
    await flushUi()
    expect(state.getCommentsMock).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('.discussion-comment-card-stub')).toHaveLength(1)
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('2')
  })

  it.each([
    {
      kind: 'client fallback',
      error: new Error('offline'),
      english: en.comment.error.fetchFailed,
      japanese: ja.comment.error.fetchFailed,
    },
    {
      kind: 'translated API error',
      error: new state.ApiError(en.error.serviceUnavailable, 503, 'error.serviceUnavailable'),
      english: en.error.serviceUnavailable,
      japanese: ja.error.serviceUnavailable,
    },
    {
      kind: 'literal API error',
      error: new state.ApiError('error.serviceUnavailable', 503),
      english: 'error.serviceUnavailable',
      japanese: 'error.serviceUnavailable',
    },
  ])(
    'keeps retry focused across locale changes for a $kind',
    async ({ error, english, japanese }) => {
      state.getCommentsMock.mockRejectedValueOnce(error)
      const i18n = createI18n({ legacy: false, locale: 'en', messages: { en, ja } })
      const wrapper = mountDiscussionCommentList('discussion-2', i18n)
      await flushUi()

      const retry = wrapper.get<HTMLButtonElement>('.retry-btn')
      const status = wrapper.get('[role="status"]')
      expect(status.text()).toBe(english)
      retry.element.focus()
      i18n.global.locale.value = 'ja'
      await nextTick()

      expect(status.text()).toBe(japanese)
      expect(retry.text()).toBe(ja.common.retry)
      expect(wrapper.get('.retry-btn').element).toBe(retry.element)
      expect(document.activeElement).toBe(retry.element)
      expect(retry.attributes('aria-describedby')).toBe(status.attributes('id'))
      expect(state.getCommentsMock).toHaveBeenCalledTimes(1)
    }
  )

  it('keeps the retry button focused until the first recovered comment is ready', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof commentPage>>()
    state.getCommentsMock
      .mockRejectedValueOnce(new state.ApiError('unavailable'))
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(commentPage('recovered', 'more'))
    const wrapper = mountDiscussionCommentList('discussion-retry-focus')
    await flushUi()
    const button = wrapper.get<HTMLButtonElement>('.retry-btn')
    button.element.focus()
    button.element.click()
    button.element.click()
    await nextTick()
    expect(document.activeElement).toBe(button.element)
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(wrapper.get('[role="status"]').text()).toBe('common.loading')
    await button.trigger('click')
    expect(state.getCommentsMock).toHaveBeenCalledTimes(2)

    pending.reject(new state.ApiError('still unavailable'))
    await flushUi()
    expect(wrapper.get('.retry-btn').element).toBe(button.element)
    expect(button.attributes('aria-disabled')).toBeUndefined()
    const status = wrapper.get('[role="status"]')
    expect(status.text()).toBe('still unavailable')
    expect(button.attributes('aria-describedby')).toBe(status.attributes('id'))
    expect(document.activeElement).toBe(button.element)
    await button.trigger('click')
    await flushUi()
    expect(wrapper.find('.retry-btn').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('[data-id="recovered"]').element)
  })

  it.each([
    { nextCursor: null, moved: false },
    { nextCursor: null, moved: true },
    { nextCursor: 'next', moved: false },
    { nextCursor: 'next', moved: true },
  ])(
    'hands off focus after an empty retry (next: $nextCursor, moved: $moved)',
    async ({ nextCursor, moved }) => {
      const pending = Promise.withResolvers<ReturnType<typeof commentPage>>()
      state.getCommentsMock
        .mockRejectedValueOnce(new state.ApiError(''))
        .mockReturnValueOnce(pending.promise)
      const wrapper = mountDiscussionCommentList('discussion-empty-retry')
      await flushUi()
      expect(wrapper.get('[role="status"]').text()).toBe('comment.error.fetchFailed')
      const button = wrapper.get<HTMLButtonElement>('.retry-btn')
      const form = wrapper.get<HTMLButtonElement>('.discussion-comment-form-submit-stub')
      button.element.focus()
      await button.trigger('click')
      if (moved) form.element.focus()
      pending.resolve({ items: [], has_more: nextCursor !== null, next_cursor: nextCursor })
      await flushUi()
      const target = wrapper.get(nextCursor ? '.load-more-btn' : '.empty-title')
      expect(document.activeElement).toBe(moved ? form.element : target.element)
      expect(wrapper.find('.empty-state').exists()).toBe(nextCursor === null)
      expect(wrapper.find('.comment-thread-header__count').exists()).toBe(nextCursor === null)
    }
  )

  it.each(['before', 'after'])(
    'keeps a comment submitted %s the initial failure visible through retries',
    async (timing) => {
      const initial = Promise.withResolvers<ReturnType<typeof commentPage>>()
      const retry = Promise.withResolvers<ReturnType<typeof commentPage>>()
      state.getCommentsMock
        .mockReturnValueOnce(initial.promise)
        .mockReturnValueOnce(retry.promise)
        .mockResolvedValueOnce(commentPage('first-page', 'more'))
        .mockResolvedValueOnce(commentPage('second-page'))
      const wrapper = mountDiscussionCommentList('discussion-local-retry')
      const submit = wrapper.get('.discussion-comment-form-submit-stub')
      if (timing === 'before') await submit.trigger('click')
      expect(wrapper.find('.comment-thread-header__count').exists()).toBe(false)
      initial.reject(new state.ApiError('unavailable'))
      await flushUi()
      if (timing === 'after') await submit.trigger('click')

      expect(rootIds(wrapper)).toEqual(['discussion-comment-new'])
      expect(wrapper.find('.comment-thread-header__count').exists()).toBe(false)
      const card = wrapper.get('[data-id="discussion-comment-new"]')
      await card.get('.like-btn').trigger('click')
      await card.get('.reply-submit-btn').trigger('click')
      await wrapper.get('.retry-btn').trigger('click')
      expect(wrapper.find('.loading-state').exists()).toBe(true)
      expect(wrapper.find('.comment-thread-header__count').exists()).toBe(false)
      expect(wrapper.get('[data-id="discussion-comment-new"]').element).toBe(card.element)

      retry.reject(new state.ApiError('still unavailable'))
      await flushUi()
      expect(wrapper.get('[data-id="discussion-comment-new"]').element).toBe(card.element)
      const retryButton = wrapper.get<HTMLButtonElement>('.retry-btn')
      retryButton.element.focus()
      await retryButton.trigger('click')
      await flushUi()
      expect(wrapper.find('.retry-btn').exists()).toBe(false)
      expect(rootIds(wrapper)).toEqual(['discussion-comment-new', 'first-page'])
      expect(document.activeElement).toBe(wrapper.get('[data-id="first-page"]').element)
      expect(wrapper.get('[data-id="discussion-comment-new"]').element).toBe(card.element)
      expect(card.attributes('data-liked')).toBe('true')
      expect(card.attributes('data-replies')).toBe('1')
      expect(wrapper.get('.comment-thread-header__count').text()).toBe('3')

      await wrapper.get('.load-more-btn').trigger('click')
      await flushUi()
      expect(rootIds(wrapper)).toEqual(['discussion-comment-new', 'first-page', 'second-page'])
    }
  )

  it('cancels the retry and lets the new discussion keep focus when the old page arrives', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof commentPage>>()
    state.getCommentsMock
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(commentPage('new'))
    const wrapper = mountDiscussionCommentList('first')
    await flushUi()
    const button = wrapper.get<HTMLButtonElement>('.retry-btn')
    button.element.focus()
    await button.trigger('click')
    const signal: AbortSignal = state.getCommentsMock.mock.calls[1]?.[2].signal
    await wrapper.setProps({ discussionId: 'second' })
    await flushUi()
    expect(signal.aborted).toBe(true)
    expect(wrapper.find('.retry-btn').exists()).toBe(false)
    const form = wrapper.get<HTMLButtonElement>('.discussion-comment-form-submit-stub')
    form.element.focus()
    pending.resolve(commentPage('old'))
    await flushUi()
    expect(rootIds(wrapper)).toEqual(['new'])
    expect(document.activeElement).toBe(form.element)
  })

  it('keeps deletions across first-page retries and clears them when switching discussions', async () => {
    const page = commentPage('discussion-comment-new')
    state.getCommentsMock
      .mockRejectedValueOnce(new state.ApiError('unavailable'))
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce(page)
    const wrapper = mountDiscussionCommentList('discussion-retry')
    await flushUi()
    await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')
    await wrapper.get('.delete-root-btn').trigger('click')
    await wrapper.get('.retry-btn').trigger('click')
    await flushUi()

    expect(wrapper.find('.empty-state').exists()).toBe(true)
    expect(rootIds(wrapper)).toEqual([])
    await wrapper.setProps({ discussionId: 'another-discussion' })
    await flushUi()
    expect(rootIds(wrapper)).toEqual(['discussion-comment-new'])
  })

  it.each(
    [null, 'initial-next-page'].flatMap((nextCursor) =>
      [false, true].map((echoesSubmittedComment) => ({ nextCursor, echoesSubmittedComment }))
    )
  )(
    'keeps comments submitted while the initial page is pending (next: $nextCursor, echoed: $echoesSubmittedComment)',
    async ({ nextCursor, echoesSubmittedComment }) => {
      const pending = Promise.withResolvers<ReturnType<typeof commentPage>>()
      state.getCommentsMock
        .mockReturnValueOnce(pending.promise)
        .mockResolvedValueOnce(commentPage('continued-root'))

      const wrapper = mountDiscussionCommentList('discussion-pending-initial')
      expect(wrapper.find('.loading-state').exists()).toBe(true)
      await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')

      const items = [
        makeComment({ id: 'initial-root', replies: [] }),
        makeComment({ id: 'pinned-root', is_pinned: true, replies: [] }),
      ]
      if (echoesSubmittedComment) {
        items.push(makeComment({ id: 'discussion-comment-new', replies: [] }))
      }
      pending.resolve({ ...commentPage('unused', nextCursor), items })
      await flushUi()

      expect(wrapper.find('.loading-state').exists()).toBe(false)
      expect(rootIds(wrapper)).toEqual(['pinned-root', 'discussion-comment-new', 'initial-root'])
      expect(wrapper.get('[data-id="discussion-comment-new"]').attributes('data-replies')).toBe('0')
      expect(wrapper.get('.comment-thread-header__count').text()).toBe('3')
      expect(wrapper.find('.load-more-btn').exists()).toBe(nextCursor !== null)

      if (nextCursor) {
        await wrapper.get('.load-more-btn').trigger('click')
        await flushUi()
      }
      expect(state.getCommentsMock).toHaveBeenCalledTimes(nextCursor ? 2 : 1)
      expect(state.getCommentsMock.mock.calls[1]?.[0]).toBe(
        nextCursor ? 'discussion-pending-initial' : undefined
      )
      expect(state.getCommentsMock.mock.calls[1]?.[1]).toEqual(
        nextCursor ? { limit: 20, cursor: nextCursor } : undefined
      )
      expect(rootIds(wrapper)).toEqual(
        nextCursor
          ? ['pinned-root', 'discussion-comment-new', 'initial-root', 'continued-root']
          : ['pinned-root', 'discussion-comment-new', 'initial-root']
      )
    }
  )

  it('preserves the order, likes and replies when a late submission is already on the page', async () => {
    const page = commentPage('first')
    page.items.push(makeComment({ id: 'discussion-comment-new' }))
    state.getCommentsMock.mockResolvedValueOnce(page)
    const wrapper = mountDiscussionCommentList('discussion-late-submission')
    await flushUi()

    await wrapper.get('[data-id="discussion-comment-new"] .like-btn').trigger('click')
    await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')

    expect(rootIds(wrapper)).toEqual(['first', 'discussion-comment-new'])
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('3')
    const retained = wrapper.get('[data-id="discussion-comment-new"]')
    expect(retained.attributes('data-liked')).toBe('true')
    expect(retained.attributes('data-replies')).toBe('1')
  })

  it('ignores a late submission for a root already deleted from the page', async () => {
    state.getCommentsMock.mockResolvedValueOnce(commentPage('discussion-comment-new'))
    const wrapper = mountDiscussionCommentList('discussion-deleted-root')
    await flushUi()
    await wrapper.get('.delete-root-btn').trigger('click')
    await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')

    expect(rootIds(wrapper)).toEqual([])
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('0')
    expect(wrapper.find('.empty-state').exists()).toBe(true)
  })

  it('waits for the last page before showing zero after the only visible root is deleted', async () => {
    state.getCommentsMock
      .mockResolvedValueOnce(commentPage('deleted', 'next-page'))
      .mockResolvedValueOnce(commentPage('deleted', 'last-page'))
      .mockResolvedValueOnce({ items: [], has_more: false, next_cursor: null })
    const wrapper = mountDiscussionCommentList('discussion-deleted-root')
    await flushUi()
    await wrapper.get('.delete-root-btn').trigger('click')

    expect(rootIds(wrapper)).toEqual([])
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(wrapper.find('.comment-thread-header__count').exists()).toBe(false)
    const more = wrapper.get<HTMLButtonElement>('.load-more-btn')
    more.element.focus()
    await more.trigger('click')
    await flushUi()
    expect(document.activeElement).toBe(more.element)
    expect(wrapper.get('[role="status"]').text()).toBe('comment.pagination.unchanged')
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(wrapper.find('.comment-thread-header__count').exists()).toBe(false)

    await more.trigger('click')
    await flushUi()
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    expect(wrapper.find('.comment-pagination__status').exists()).toBe(false)
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('0')
    expect(wrapper.get('.empty-title').text()).toBe('comment.empty')
    expect(document.activeElement).toBe(wrapper.get('.empty-title').element)
  })

  it.each([false, true])(
    'keeps one submitted root after a slower first page (echoed: %s)',
    async (echoed) => {
      const pending = Promise.withResolvers<ReturnType<typeof commentPage>>()
      state.getCommentsMock.mockReturnValueOnce(pending.promise)
      const wrapper = mountDiscussionCommentList('discussion-initial')
      await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')
      pending.resolve({
        ...commentPage('older', 'next'),
        items: [
          makeComment({ id: 'older', replies: [] }),
          makeComment({ id: 'pinned', is_pinned: true, replies: [] }),
          ...(echoed ? [makeComment({ id: 'discussion-comment-new', replies: [] })] : []),
        ],
      })
      await flushUi()

      expect(rootIds(wrapper)).toEqual(['pinned', 'discussion-comment-new', 'older'])
      expect(wrapper.get('.comment-thread-header__count').text()).toBe('3')
      expect(wrapper.find('.load-more-btn').exists()).toBe(true)
    }
  )

  it('keeps the existing row and its replies if the first page beats the submission result', async () => {
    state.getCommentsMock.mockResolvedValueOnce({
      ...commentPage('discussion-comment-new'),
      items: [makeComment({ id: 'discussion-comment-new', is_liked: true })],
    })
    const wrapper = mountDiscussionCommentList('discussion-echo')
    await flushUi()
    await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')

    expect(rootIds(wrapper)).toEqual(['discussion-comment-new'])
    expect(wrapper.get('.discussion-comment-card-stub').attributes('data-liked')).toBe('true')
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('2')
  })

  it('keeps submitted roots visible during a first-page error and retry, then clears them on navigation', async () => {
    const retry = Promise.withResolvers<ReturnType<typeof commentPage>>()
    state.getCommentsMock
      .mockRejectedValueOnce(new state.ApiError('unavailable'))
      .mockReturnValueOnce(retry.promise)
      .mockResolvedValueOnce(commentPage('other'))
    const wrapper = mountDiscussionCommentList('discussion-retry')
    await flushUi()
    await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')
    expect(rootIds(wrapper)).toEqual(['discussion-comment-new'])
    await wrapper.get('.retry-btn').trigger('click')
    await wrapper.get('.like-btn').trigger('click')
    retry.resolve(commentPage('older'))
    await flushUi()
    expect(rootIds(wrapper)).toEqual(['discussion-comment-new', 'older'])
    expect(wrapper.get('[data-id="discussion-comment-new"]').attributes('data-liked')).toBe('true')

    await wrapper.setProps({ discussionId: 'another-discussion' })
    await flushUi()
    expect(rootIds(wrapper)).toEqual(['other'])
  })

  it('does not restore a newly submitted root deleted before the first page returns', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof commentPage>>()
    state.getCommentsMock.mockReturnValueOnce(pending.promise)
    const wrapper = mountDiscussionCommentList('discussion-delete')
    await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')
    await wrapper.get('.delete-root-btn').trigger('click')
    pending.resolve(commentPage('discussion-comment-new'))
    await flushUi()
    expect(rootIds(wrapper)).toEqual([])
    expect(wrapper.find('.empty-state').exists()).toBe(true)
  })

  it('appends paginated comments through load-more using canonical cursor params only', async () => {
    state.getCommentsMock
      .mockResolvedValueOnce({
        items: [makeComment({ id: 'comment-a', replies: [] })],
        next_cursor: 'cursor-2',
        has_more: true,
      })
      .mockResolvedValueOnce({
        items: [makeComment({ id: 'comment-b', replies: [] })],
        next_cursor: null,
        has_more: false,
      })

    const wrapper = mountDiscussionCommentList('discussion-4')

    await flushUi()
    await wrapper.find('.load-more-btn').trigger('click')
    await flushUi()

    expect(state.getCommentsMock).toHaveBeenNthCalledWith(
      2,
      'discussion-4',
      {
        limit: 20,
        cursor: 'cursor-2',
      },
      expect.any(Object)
    )

    const ids = wrapper
      .findAll('.discussion-comment-card-stub')
      .map((card) => card.attributes('data-id'))
    expect(ids).toEqual(['comment-a', 'comment-b'])
  })

  it('keeps the pagination button focused and retries a failed page with the same cursor', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof commentPage>>()
    const retry = Promise.withResolvers<ReturnType<typeof commentPage>>()
    const cursor = 'opaque/+ =:?%'
    state.getCommentsMock
      .mockResolvedValueOnce(commentPage('comment-a', cursor))
      .mockReturnValueOnce(pending.promise)
      .mockReturnValueOnce(retry.promise)
      .mockResolvedValueOnce(commentPage('comment-c'))

    const wrapper = mountDiscussionCommentList('discussion-pagination')
    await flushUi()

    const button = wrapper.get<HTMLButtonElement>('button.load-more-btn')
    const status = wrapper.get('[role="status"]')
    expect(button.attributes('type')).toBe('button')
    expect(button.text()).toBe('common.viewMore')
    expect(status.text()).toBe('')
    button.element.focus()
    await button.trigger('click')

    expect(document.activeElement).toBe(button.element)
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(button.text()).toBe('common.loading')
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('1')
    await button.trigger('click')
    expect(state.getCommentsMock).toHaveBeenCalledTimes(2)

    pending.reject(new state.ApiError('unavailable', 503))
    await flushUi()

    expect(
      wrapper.findAll('.discussion-comment-card-stub').map((card) => card.attributes('data-id'))
    ).toEqual(['comment-a'])
    expect(wrapper.find('.retry-btn').exists()).toBe(false)
    expect(status.element).toBe(wrapper.get('[role="status"]').element)
    expect(status.text()).toBe('comment.pagination.failed')
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('1')
    expect(button.attributes('aria-describedby')).toBe(status.attributes('id'))
    expect(button.attributes('aria-disabled')).not.toBe('true')
    expect(button.text()).toBe('common.retry')
    expect(document.activeElement).toBe(button.element)
    expect(state.getCommentsMock).toHaveBeenCalledTimes(2)

    await button.trigger('click')
    await button.trigger('click')
    expect(state.getCommentsMock).toHaveBeenCalledTimes(3)
    for (const call of [2, 3]) {
      expect(state.getCommentsMock).toHaveBeenNthCalledWith(
        call,
        'discussion-pagination',
        { limit: 20, cursor },
        expect.objectContaining({ skipErrorToast: true })
      )
    }

    retry.resolve(commentPage('comment-b', 'next-page'))
    await flushUi()
    expect(
      wrapper.findAll('.discussion-comment-card-stub').map((card) => card.attributes('data-id'))
    ).toEqual(['comment-a', 'comment-b'])
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('2')
    expect(status.text()).not.toBe('comment.pagination.failed')
    expect(button.attributes('aria-describedby')).toBeUndefined()
    expect(wrapper.get('button.load-more-btn').element).toBe(button.element)
    expect(button.text()).toBe('common.viewMore')
    expect(document.activeElement).toBe(wrapper.get('[data-id="comment-b"]').element)

    button.element.focus()
    await button.trigger('click')
    await flushUi()
    expect(state.getCommentsMock).toHaveBeenNthCalledWith(
      4,
      'discussion-pagination',
      { limit: 20, cursor: 'next-page' },
      expect.any(Object)
    )
  })

  it.each([
    { nextCursor: null, movedFocus: false },
    { nextCursor: null, movedFocus: true },
    { nextCursor: 'page-3', movedFocus: false },
    { nextCursor: 'page-3', movedFocus: true },
  ])(
    'hands off focus after adding comments only if the user has not moved it (next: $nextCursor, moved: $movedFocus)',
    async ({ nextCursor, movedFocus }) => {
      const pending = Promise.withResolvers<ReturnType<typeof commentPage>>()
      state.getCommentsMock
        .mockResolvedValueOnce(commentPage('comment-a', 'page-2'))
        .mockReturnValueOnce(pending.promise)

      const wrapper = mountDiscussionCommentList('discussion-page-focus')
      await flushUi()

      const button = wrapper.get<HTMLButtonElement>('button.load-more-btn')
      const otherButton = wrapper.get<HTMLButtonElement>('.discussion-comment-form-submit-stub')
      button.element.focus()
      await button.trigger('click')
      if (movedFocus) otherButton.element.focus()

      pending.resolve({
        ...commentPage('comment-b', nextCursor),
        items: [...commentPage('comment-b').items, ...commentPage('comment-c').items],
      })
      await flushUi()

      const nextButton = wrapper.find('button.load-more-btn')
      expect(nextButton.exists() ? nextButton.element : null).toBe(
        nextCursor ? button.element : null
      )
      expect(wrapper.get('[role="status"]').text()).toBe(
        nextCursor ? '' : 'comment.pagination.finished'
      )
      expect(wrapper.findAll('.discussion-comment-card-stub')).toHaveLength(3)
      const firstAdded = wrapper.get('[data-id="comment-b"]')
      expect(firstAdded.attributes('tabindex')).toBe('-1')
      expect(wrapper.get('[data-id="comment-c"]').attributes('tabindex')).toBeUndefined()
      expect(document.activeElement).toBe(movedFocus ? otherButton.element : firstAdded.element)
    }
  )

  it('focuses the completion status if the last page contains no new comments', async () => {
    state.getCommentsMock
      .mockResolvedValueOnce(commentPage('comment-a', 'last-page'))
      .mockResolvedValueOnce({ ...commentPage('unused'), items: [] })

    const wrapper = mountDiscussionCommentList('discussion-empty-last-page')
    await flushUi()
    const button = wrapper.get<HTMLButtonElement>('button.load-more-btn')
    button.element.focus()
    await button.trigger('click')
    await flushUi()

    const status = wrapper.get('[role="status"]')
    expect(status.text()).toBe('comment.pagination.finished')
    expect(document.activeElement).toBe(status.element)
  })

  it.each([
    { hasNewRoot: true, movedFocus: false },
    { hasNewRoot: true, movedFocus: true },
    { hasNewRoot: false, movedFocus: false },
    { hasNewRoot: false, movedFocus: true },
  ])(
    'skips overlap on a cursorless final page (new root: $hasNewRoot, moved focus: $movedFocus)',
    async ({ hasNewRoot, movedFocus }) => {
      const items = commentPage('comment-a').items
      if (hasNewRoot) items.push(...commentPage('comment-b').items)
      const lastPage = { has_more: false, items }
      const pending = Promise.withResolvers<typeof lastPage>()
      state.getCommentsMock
        .mockResolvedValueOnce(commentPage('comment-a', 'last-page'))
        .mockReturnValueOnce(pending.promise)

      const wrapper = mountDiscussionCommentList('discussion-overlap')
      await flushUi()

      const original = wrapper.get('[data-id="comment-a"]')
      const button = wrapper.get<HTMLButtonElement>('button.load-more-btn')
      const otherButton = wrapper.get<HTMLButtonElement>('.discussion-comment-form-submit-stub')
      button.element.focus()
      await button.trigger('click')
      await original.get('.like-btn').trigger('click')
      await original.get('.reply-submit-btn').trigger('click')
      if (movedFocus) otherButton.element.focus()

      pending.resolve(lastPage)
      await flushUi()

      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
      expect(rootIds(wrapper)).toEqual(hasNewRoot ? ['comment-a', 'comment-b'] : ['comment-a'])
      const existing = wrapper.get('[data-id="comment-a"]')
      expect(existing.element).toBe(original.element)
      expect(existing.attributes('data-liked')).toBe('true')
      expect(existing.attributes('data-replies')).toBe('1')
      expect(existing.attributes('tabindex')).toBeUndefined()
      const status = wrapper.get('[role="status"]')
      expect(status.text()).toBe('comment.pagination.finished')
      const target = hasNewRoot ? wrapper.get('[data-id="comment-b"]') : status
      expect(document.activeElement).toBe(movedFocus ? otherButton.element : target.element)
    }
  )

  it('does not restore deleted UUIDs or refocus existing roots with a different spelling', async () => {
    const removed = '019AB001-0000-7000-8000-000000000001'
    const kept = '019AB001-0000-7000-8000-000000000002'
    const page = (...ids: string[]) => ids.map((id) => makeComment({ id, replies: [] }))
    state.getCommentsMock
      .mockResolvedValueOnce({ items: page(removed, kept), has_more: true, next_cursor: 'more' })
      .mockResolvedValueOnce({
        items: page(removed.toLowerCase(), kept.toLowerCase(), 'next', 'NEXT'),
        has_more: false,
      })
    const wrapper = mountDiscussionCommentList('discussion-overlap')
    await flushUi()
    await wrapper.get('.delete-root-btn').trigger('click')
    const original = wrapper.get('.discussion-comment-card-stub')
    await original.get('.like-btn').trigger('click')
    const button = wrapper.get<HTMLButtonElement>('.load-more-btn')
    button.element.focus()
    await button.trigger('click')
    await flushUi()

    expect(rootIds(wrapper)).toEqual([kept, 'next', 'NEXT'])
    expect(wrapper.get('.discussion-comment-card-stub').element).toBe(original.element)
    expect(original.attributes('data-liked')).toBe('true')
    expect(document.activeElement).toBe(wrapper.get('[data-id="next"]').element)
  })

  it('keeps local root additions and deletions when a pending page overlaps them', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof commentPage>>()
    state.getCommentsMock
      .mockResolvedValueOnce(commentPage('deleted-root', 'last-page'))
      .mockReturnValueOnce(pending.promise)

    const wrapper = mountDiscussionCommentList('discussion-local-mutations')
    await flushUi()
    await wrapper.get('.load-more-btn').trigger('click')
    await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')
    await wrapper.get('[data-id="deleted-root"] .delete-root-btn').trigger('click')
    expect(rootIds(wrapper)).toEqual(['discussion-comment-new'])

    pending.resolve({
      ...commentPage('comment-b'),
      items: [
        makeComment({ id: 'deleted-root' }),
        makeComment({ id: 'discussion-comment-new' }),
        makeComment({ id: 'comment-b', replies: [] }),
      ],
    })
    await flushUi()

    expect(rootIds(wrapper)).toEqual(['discussion-comment-new', 'comment-b'])
    expect(wrapper.get('[data-id="discussion-comment-new"]').attributes('data-replies')).toBe('0')
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('2')
  })

  it('skips a root submitted and deleted while the next page is pending', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof commentPage>>()
    state.getCommentsMock
      .mockResolvedValueOnce(commentPage('comment-a', 'last-page'))
      .mockReturnValueOnce(pending.promise)

    const wrapper = mountDiscussionCommentList('discussion-deleted-submission')
    await flushUi()
    const button = wrapper.get<HTMLButtonElement>('button.load-more-btn')
    await button.trigger('click')
    await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')
    await wrapper.get('[data-id="discussion-comment-new"] .delete-root-btn').trigger('click')
    button.element.focus()

    const page = commentPage('comment-b')
    page.items.unshift(makeComment({ id: 'discussion-comment-new' }))
    pending.resolve(page)
    await flushUi()

    expect(rootIds(wrapper)).toEqual(['comment-a', 'comment-b'])
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('2')
    expect(document.activeElement).toBe(wrapper.get('[data-id="comment-b"]').element)
  })

  it.each([null, 'page-3'])(
    'retains pinned order and focuses the first displayed addition (next: %s)',
    async (nextCursor) => {
      state.getCommentsMock
        .mockResolvedValueOnce({
          ...commentPage('comment-a', 'page-2'),
          items: [
            makeComment({ id: 'comment-a' }),
            makeComment({ id: 'pinned-a', is_pinned: true }),
          ],
        })
        .mockResolvedValueOnce({
          ...commentPage('comment-b', nextCursor),
          items: [
            makeComment({ id: 'comment-a', is_pinned: true }),
            makeComment({ id: 'comment-b' }),
            makeComment({ id: 'pinned-b', is_pinned: true }),
            makeComment({ id: 'comment-b', is_pinned: true }),
          ],
        })

      const wrapper = mountDiscussionCommentList('discussion-pinned-overlap')
      await flushUi()
      expect(rootIds(wrapper)).toEqual(['pinned-a', 'comment-a'])
      const button = wrapper.get<HTMLButtonElement>('button.load-more-btn')
      button.element.focus()
      await button.trigger('click')
      await flushUi()

      expect(rootIds(wrapper)).toEqual(['pinned-a', 'pinned-b', 'comment-a', 'comment-b'])
      expect(document.activeElement).toBe(wrapper.get('[data-id="pinned-b"]').element)
    }
  )

  it('advances the cursor on an all-overlap nonterminal page without moving focus', async () => {
    const next = 'opaque/+ cursor:3'
    state.getCommentsMock
      .mockResolvedValueOnce(commentPage('comment-a', 'page-2'))
      .mockResolvedValueOnce(commentPage('comment-a', next))
      .mockResolvedValueOnce(commentPage('comment-b'))

    const wrapper = mountDiscussionCommentList('discussion-overlap-next')
    await flushUi()
    const button = wrapper.get<HTMLButtonElement>('button.load-more-btn')
    button.element.focus()
    await button.trigger('click')
    await flushUi()

    expect(rootIds(wrapper)).toEqual(['comment-a'])
    expect(wrapper.get('[role="status"]').text()).toBe('comment.pagination.unchanged')
    expect(document.activeElement).toBe(button.element)
    await button.trigger('click')
    await flushUi()
    expect(state.getCommentsMock).toHaveBeenNthCalledWith(
      3,
      'discussion-overlap-next',
      { limit: 20, cursor: next },
      expect.any(Object)
    )
    expect(rootIds(wrapper)).toEqual(['comment-a', 'comment-b'])
  })

  it.each([undefined, '  ', 'page-3', 'page-2'])(
    'keeps the failed request retryable if the next cursor is missing, blank, or repeated: %s',
    async (nextCursor) => {
      state.getCommentsMock
        .mockResolvedValueOnce(commentPage('comment-a', 'page-2'))
        .mockResolvedValueOnce(commentPage('comment-b', 'page-3'))
        .mockResolvedValueOnce({
          ...commentPage('ignored-root', 'unused'),
          next_cursor: nextCursor,
        })
        .mockResolvedValueOnce(commentPage('comment-c'))

      const wrapper = mountDiscussionCommentList('discussion-invalid-cursor')
      await flushUi()
      const button = wrapper.get<HTMLButtonElement>('button.load-more-btn')
      button.element.focus()
      await button.trigger('click')
      await flushUi()
      button.element.focus()
      await button.trigger('click')
      await flushUi()

      expect(rootIds(wrapper)).toEqual(['comment-a', 'comment-b'])
      expect(button.text()).toBe('common.retry')
      expect(document.activeElement).toBe(button.element)
      await button.trigger('click')
      await flushUi()

      expect(state.getCommentsMock).toHaveBeenNthCalledWith(
        4,
        'discussion-invalid-cursor',
        { limit: 20, cursor: 'page-3' },
        expect.any(Object)
      )
      expect(rootIds(wrapper)).toEqual(['comment-a', 'comment-b', 'comment-c'])
    }
  )

  it.each([null, 'old-next-page'])(
    'ignores a late page after switching discussions and keeps the new initial error (next: %s)',
    async (nextCursor) => {
      const pending = Promise.withResolvers<ReturnType<typeof commentPage>>()
      state.getCommentsMock
        .mockResolvedValueOnce(commentPage('old-comment', 'old-cursor'))
        .mockReturnValueOnce(pending.promise)
        .mockRejectedValueOnce(new state.ApiError('new discussion unavailable', 503))
        .mockResolvedValueOnce(commentPage('new-comment'))

      const wrapper = mountDiscussionCommentList('old-discussion')
      await flushUi()
      const button = wrapper.get<HTMLButtonElement>('button.load-more-btn')
      button.element.focus()
      await button.trigger('click')
      const signal: AbortSignal = state.getCommentsMock.mock.calls[1]![2].signal
      await wrapper.setProps({ discussionId: 'new-discussion' })
      const formButton = wrapper.get<HTMLButtonElement>('.discussion-comment-form-submit-stub')
      formButton.element.focus()
      pending.resolve(commentPage('late-comment', nextCursor))
      await flushUi()

      expect(signal.aborted).toBe(true)
      expect(wrapper.findAll('.discussion-comment-card-stub')).toHaveLength(0)
      expect(wrapper.find('.load-more-btn').exists()).toBe(false)
      expect(wrapper.find('.comment-pagination__status').exists()).toBe(false)
      expect(wrapper.get('[role="status"]').text()).toBe('new discussion unavailable')
      expect(wrapper.find('.comment-thread-header__count').exists()).toBe(false)
      expect(document.activeElement).toBe(formButton.element)
      await wrapper.get('.retry-btn').trigger('click')
      await flushUi()
      expect(state.getCommentsMock).toHaveBeenNthCalledWith(
        4,
        'new-discussion',
        { limit: 20, cursor: null },
        expect.any(Object)
      )
      expect(wrapper.get('.discussion-comment-card-stub').attributes('data-id')).toBe('new-comment')
    }
  )

  it('patches replies, likes, deletions, and prepends new root comments through the provided thread context', async () => {
    state.getCommentsMock.mockResolvedValue({
      items: [
        makeComment(),
        makeComment({ id: 'discussion-comment-2', replies: [], reply_count: 0 }),
      ],
      next_cursor: null,
      has_more: false,
    })

    const wrapper = mountDiscussionCommentList('discussion-5')

    await flushUi()

    const firstCard = wrapper.findAll('.discussion-comment-card-stub')[0]!
    const secondCard = wrapper.findAll('.discussion-comment-card-stub')[1]!

    await firstCard.find('.reply-submit-btn').trigger('click')
    await flushUi()
    expect(firstCard.attributes('data-replies')).toBe('2')

    await firstCard.find('.replies-btn').trigger('click')
    await flushUi()
    expect(firstCard.attributes('data-replies')).toBe('3')

    await firstCard.find('.delete-btn').trigger('click')
    await flushUi()
    expect(firstCard.attributes('data-replies')).toBe('2')

    await secondCard.find('.like-btn').trigger('click')
    await flushUi()
    expect(secondCard.attributes('data-liked')).toBe('true')

    await wrapper.find('.discussion-comment-form-submit-stub').trigger('click')
    await flushUi()

    const renderedIds = wrapper
      .findAll('.discussion-comment-card-stub')
      .map((node) => node.attributes('data-id'))
    expect(renderedIds).toEqual([
      'discussion-comment-new',
      'discussion-comment-1',
      'discussion-comment-2',
    ])
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('5')
  })

  it('keeps a newly published comment when an older first page arrives later', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof commentPage>>()
    state.getCommentsMock.mockReturnValueOnce(pending.promise)
    const wrapper = mountDiscussionCommentList('discussion-first-page')
    await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')

    pending.resolve({
      ...commentPage('older', 'page-2'),
      items: [
        makeComment({ id: 'older', replies: [] }),
        makeComment({ id: 'pin', is_pinned: true, replies: [] }),
      ],
    })
    await flushUi()
    expect(rootIds(wrapper)).toEqual(['pin', 'discussion-comment-new', 'older'])
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('3')
    expect(wrapper.find('.load-more-btn').exists()).toBe(true)
  })
  it('keeps the server row and its interactions when the publish receipt arrives last', async () => {
    state.getCommentsMock.mockResolvedValueOnce(commentPage('discussion-comment-new'))
    const wrapper = mountDiscussionCommentList('discussion-echo')
    await flushUi()
    await wrapper.get('.like-btn').trigger('click')
    await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')
    expect(rootIds(wrapper)).toEqual(['discussion-comment-new'])
    expect(wrapper.get('.discussion-comment-card-stub').attributes('data-liked')).toBe('true')
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('1')
  })
  it('shows a confirmed comment through a first-page error and retry without duplicating it', async () => {
    const retry = Promise.withResolvers<ReturnType<typeof commentPage>>()
    state.getCommentsMock
      .mockRejectedValueOnce(new state.ApiError('offline'))
      .mockReturnValueOnce(retry.promise)
    const wrapper = mountDiscussionCommentList('discussion-retry')
    await flushUi()
    await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')
    expect(rootIds(wrapper)).toEqual(['discussion-comment-new'])
    await wrapper.get('.reply-submit-btn').trigger('click')
    await wrapper.get('.retry-btn').trigger('click')
    expect(rootIds(wrapper)).toEqual(['discussion-comment-new'])
    expect(wrapper.find('.loading-state').exists()).toBe(true)
    retry.resolve(commentPage('discussion-comment-new'))
    await flushUi()
    expect(rootIds(wrapper)).toEqual(['discussion-comment-new'])
    expect(wrapper.get('.discussion-comment-card-stub').attributes('data-replies')).toBe('1')
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('2')
    expect(wrapper.find('.state-indicator-stub').exists()).toBe(false)
  })
  it('does not bring a deleted comment back from a late receipt or overlapping page', async () => {
    state.getCommentsMock
      .mockResolvedValueOnce(commentPage('discussion-comment-new', 'page-2'))
      .mockResolvedValueOnce(commentPage('discussion-comment-new'))
      .mockResolvedValueOnce(commentPage('discussion-comment-new'))
    const wrapper = mountDiscussionCommentList('discussion-delete')
    await flushUi()
    await wrapper.get('.delete-root-btn').trigger('click')
    await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')
    expect(rootIds(wrapper)).toEqual([])
    await wrapper.get('.load-more-btn').trigger('click')
    await flushUi()
    expect(rootIds(wrapper)).toEqual([])
    await wrapper.setProps({ discussionId: 'different-discussion' })
    await flushUi()
    expect(rootIds(wrapper)).toEqual(['discussion-comment-new'])
  })
  it('isolates pending first pages and publish receipts when changing discussions', async () => {
    const pending = Promise.withResolvers<ReturnType<typeof commentPage>>()
    state.getCommentsMock
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(commentPage('current'))
    const wrapper = mountDiscussionCommentList('old')
    const oldForm = wrapper.getComponent({ name: 'DiscussionCommentForm' })
    await wrapper.get('.discussion-comment-form-submit-stub').trigger('click')
    await wrapper.setProps({ discussionId: 'current-discussion' })
    pending.resolve(commentPage('old-page'))
    oldForm.vm.$emit('submitted', makeComment({ id: 'late-receipt' }))
    await flushUi()
    expect(rootIds(wrapper)).toEqual(['current'])
  })
  it('matches UUIDv7 receipts regardless of casing without rewriting the displayed id', async () => {
    const id = '019519db-587d-70ce-86d8-f3d85ceaef6d'
    state.getCommentsMock.mockResolvedValueOnce(commentPage(id))
    const wrapper = mountDiscussionCommentList('discussion-uuid')
    await flushUi()
    const form = wrapper.getComponent({ name: 'DiscussionCommentForm' })
    form.vm.$emit('submitted', makeComment({ id: id.toUpperCase() }))
    await nextTick()
    expect(rootIds(wrapper)).toEqual([id])
  })
})
