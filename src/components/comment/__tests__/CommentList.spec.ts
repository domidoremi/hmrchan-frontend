// @vitest-environment jsdom

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick, reactive, ref } from 'vue'
import { routeLocationKey } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import CommentList from '../CommentList.vue'
import { getCommentScrollPosition } from '@/router/commentAnchor'

const { fetchCommentsMock, loadMoreCommentsMock, getThread } = vi.hoisted(() => ({
  fetchCommentsMock: vi.fn(),
  loadMoreCommentsMock: vi.fn(),
  getThread: vi.fn(),
}))

vi.mock('@/api/commentService', () => ({ commentService: { getCommentThread: getThread } }))

const authState = ref(true)
const scrollComment = vi.fn()
const commentState = reactive({
  isLoading: false,
  readVersion: 0,
  nextCursor: null as string | null,
  comments: [] as Array<{ id: string; replies?: Array<unknown> }>,
})

vi.mock('pinia', () => ({
  storeToRefs: (store: Record<string, unknown>) => store,
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('@/stores', () => ({
  useAuthStore: () => ({
    isAuthenticated: authState,
  }),
  useCommentsStore: () => ({
    get isLoading() {
      return commentState.isLoading
    },
    get commentReadVersion() {
      return commentState.readVersion
    },
    getCommentsByPostId: () => commentState.comments,
    getConfirmedComments: () => [],
    getCommentsCount: () =>
      commentState.comments.reduce(
        (total, comment) => total + 1 + (comment.replies?.length ?? 0),
        0
      ),
    getNextCommentsCursor: () => commentState.nextCursor,
    fetchComments: fetchCommentsMock,
    loadMoreComments: loadMoreCommentsMock,
  }),
}))

vi.mock('../CommentCard.vue', () => ({
  default: {
    name: 'CommentCard',
    props: ['comment'],
    setup: () => ({
      replyDraft: ref(''),
      bindAnchor(el: unknown) {
        if (el instanceof HTMLElement) el.scrollIntoView = scrollComment
      },
    }),
    template: `
      <article :id="'comment-' + comment.id" :ref="bindAnchor" class="comment-card-stub">
        {{ comment.id }}<article v-for="reply in comment.replies" :key="reply.id" :id="'comment-' + reply.id" :ref="bindAnchor" />
        <textarea v-model="replyDraft" />
      </article>
    `,
  },
}))

vi.mock('../CommentForm.vue', () => ({
  default: {
    name: 'CommentForm',
    emits: ['submitted'],
    template: `
      <form class="comment-form-stub">
        <button
          type="button"
          class="comment-form-submit-stub"
          @click="$emit('submitted')"
        >
          submit
        </button>
      </form>
    `,
  },
}))

vi.mock('@/components/animation/AnimatedIcon.vue', () => ({
  default: {
    name: 'AnimatedIcon',
    template: '<span class="animated-icon-stub" />',
  },
}))

function mountList(
  postId = 'post-1',
  route = reactive({ name: 'post-detail', params: { id: postId }, hash: '' })
) {
  return mount(CommentList, {
    props: { postId },
    attachTo: document.body,
    global: {
      provide: { [routeLocationKey as symbol]: route },
      stubs: { DraftLeaveGuard: true },
    },
  })
}

function loaded(comments: typeof commentState.comments = [], nextCursor: string | null = null) {
  commentState.comments = comments
  commentState.nextCursor = nextCursor
  return { success: true, data: comments }
}

function appended(comments: typeof commentState.comments = [], nextCursor: string | null = null) {
  commentState.comments = [...commentState.comments, ...comments]
  commentState.nextCursor = nextCursor
  return { success: true, firstAddedId: comments[0]?.id ?? null }
}

const failed = { success: false, error: new Error('unavailable') }

enableAutoUnmount(afterEach)

describe('CommentList', () => {
  beforeEach(() => {
    authState.value = true
    commentState.isLoading = false
    commentState.readVersion = 0
    commentState.nextCursor = null
    commentState.comments = []
    fetchCommentsMock.mockReset()
    loadMoreCommentsMock.mockReset()
    getThread.mockReset()
    scrollComment.mockClear()
  })

  const postId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a336'
  const linkedId = '0195fe30-6f9d-7f31-9e6f-c9a5c478a337'
  const linked = {
    id: linkedId,
    content: 'Shared text',
    user: { username: 'Alice' },
    created_at: '2026-04-14T00:00:00Z',
  }

  function linkedRoute(hash = `#comment-${linkedId}`) {
    return reactive({ name: 'post-detail', params: { id: postId }, hash })
  }

  it.each([
    'resumed',
    'early retry',
    'reply',
    'wheel',
    'other hash',
    'returned hash',
    'other focus',
  ] as const)(
    'handles the linked first-page comment after an explicit retry: %s',
    async (action) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const retry = Promise.withResolvers<ReturnType<typeof loaded>>()
      fetchCommentsMock.mockResolvedValueOnce(failed).mockReturnValueOnce(retry.promise)
      const route = linkedRoute()
      const wrapper = mountList(postId, route)
      try {
        const initialScroll = getCommentScrollPosition(linkedId, 'instant')
        await vi.advanceTimersByTimeAsync(action === 'early retry' ? 0 : 10_000)
        const button = wrapper.get<HTMLButtonElement>('.comment-read-retry')
        const other = wrapper.get<HTMLButtonElement>('.comment-form-submit-stub')
        button.element.focus()
        await button.trigger('click')
        if (action === 'wheel') window.dispatchEvent(new WheelEvent('wheel'))
        if (action === 'other hash' || action === 'returned hash') route.hash = ''
        if (action === 'returned hash') route.hash = `#comment-${linkedId}`
        if (action === 'other focus') other.element.focus()

        retry.resolve(
          loaded([
            { id: 'first' },
            action === 'reply' ? { id: 'parent', replies: [linked] } : linked,
          ])
        )
        await flushPromises()
        await expect(initialScroll).resolves.toBe(false)
        const target = wrapper.get(`#comment-${linkedId}`).element
        const resumed = action === 'resumed' || action === 'early retry' || action === 'reply'
        expect(scrollComment.mock.contexts).toEqual(resumed ? [target] : [])
        expect(document.activeElement).toBe(
          resumed ? target : action === 'other focus' ? other.element : document.body
        )
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it('previews a shared comment outside the first page without counting it or changing page order', async () => {
    const first = Promise.withResolvers<ReturnType<typeof loaded>>()
    const thread = Promise.withResolvers<unknown>()
    fetchCommentsMock.mockReturnValueOnce(first.promise)
    getThread.mockReturnValueOnce(thread.promise)
    loadMoreCommentsMock.mockImplementationOnce(async () => appended([{ id: 'middle' }, linked]))
    const wrapper = mountList(postId, linkedRoute())
    expect(getThread).not.toHaveBeenCalled()
    first.resolve(loaded([{ id: 'first' }], 'next'))
    await flushPromises()

    expect(getThread).toHaveBeenCalledExactlyOnceWith(linkedId, {
      signal: expect.any(AbortSignal),
      skipErrorToast: true,
    })
    expect(wrapper.get('.comments-list').text()).toBe('first')
    expect(wrapper.find('.spinner').exists()).toBe(false)
    thread.resolve({ post_id: postId, thread: [{ id: 'parent' }, linked] })
    await flushPromises()
    expect(wrapper.get('.linked-comment-preview').text()).toBe(linkedId)
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('1')
    await wrapper.get('.load-more-btn').trigger('click')
    await flushPromises()

    expect(wrapper.find('.linked-comment-preview').exists()).toBe(false)
    expect(wrapper.findAll('.comment-card-stub').map((card) => card.text())).toEqual([
      'first',
      'middle',
      linkedId,
    ])
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('3')
    expect(getThread).toHaveBeenCalledOnce()
  })

  it('does not announce an empty list alongside a shared comment', async () => {
    fetchCommentsMock.mockImplementationOnce(async () => loaded())
    const thread = Promise.withResolvers<unknown>()
    getThread.mockReturnValueOnce(thread.promise)
    const wrapper = mountList(postId, linkedRoute())
    await flushPromises()

    expect(wrapper.findAll('[role="status"]')).toHaveLength(1)
    expect(wrapper.get('[role="status"]').text()).toBe('common.loading')
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(wrapper.find('.spinner').exists()).toBe(true)
    thread.resolve({ post_id: postId, thread: [linked] })
    await flushPromises()

    expect(wrapper.get('.linked-comment-preview').text()).toBe(linkedId)
    expect(wrapper.text()).not.toContain('comment.empty')
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(wrapper.find('.comment-sort').exists()).toBe(false)
    expect(wrapper.find('.comments-list').exists()).toBe(false)
  })

  it('keeps the current shared lookup loading and announces unavailable without an empty state', async () => {
    fetchCommentsMock.mockImplementationOnce(async () => loaded())
    const first = Promise.withResolvers<unknown>()
    const second = Promise.withResolvers<unknown>()
    getThread.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const route = linkedRoute()
    const wrapper = mountList(postId, route)
    await flushPromises()
    route.hash = `#comment-${postId}`
    await flushPromises()
    first.resolve({ post_id: postId, thread: [linked] })
    await flushPromises()

    expect(wrapper.get('[role="status"]').text()).toBe('common.loading')
    expect(wrapper.find('.spinner').exists()).toBe(true)
    second.reject(new Error('unavailable'))
    await flushPromises()

    expect(wrapper.find('.spinner').exists()).toBe(false)
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(wrapper.findAll('[role="status"]')).toHaveLength(1)
    expect(wrapper.get('[role="status"]').text()).toBe('comment.sharedUnavailable')
    expect(wrapper.get('[role="status"]').attributes('id')).toBe(`comment-${postId}`)
    route.hash = ''
    await flushPromises()
    expect(wrapper.get('.empty-state').text()).toContain('comment.empty')
  })

  it('skips invalid anchors, loaded replies and loaded root comments', async () => {
    fetchCommentsMock.mockImplementationOnce(async () =>
      loaded([{ id: postId, replies: [linked] }])
    )
    const route = linkedRoute('#comment-not-an-id')
    mountList(postId, route)
    await flushPromises()
    route.hash = `#comment-${linkedId}`
    await flushPromises()
    route.hash = `#comment-${postId}`
    await flushPromises()
    expect(getThread).not.toHaveBeenCalled()
  })

  it('cancels an in-flight preview when a page includes the reply and never resurrects a deletion', async () => {
    fetchCommentsMock.mockImplementationOnce(async () => loaded([{ id: 'first' }], 'next'))
    const pending = Promise.withResolvers<unknown>()
    getThread.mockReturnValueOnce(pending.promise)
    const wrapper = mountList(postId, linkedRoute())
    await flushPromises()
    const signal = getThread.mock.calls[0]![1].signal as AbortSignal
    appended([{ id: 'parent', replies: [linked] }])
    await nextTick()
    expect(signal.aborted).toBe(true)
    loaded([{ id: 'first' }])
    pending.resolve({ post_id: postId, thread: [linked] })
    await flushPromises()

    expect(getThread).toHaveBeenCalledOnce()
    expect(wrapper.find('.linked-comment-preview').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('comment.sharedUnavailable')
  })

  it.each([
    { post_id: 'other', thread: [linked] },
    { post_id: postId, thread: [{ ...linked, post_id: 'other' }] },
    { post_id: postId, thread: [{ ...linked, id: 'unrelated' }] },
    { post_id: postId, thread: [{ id: linkedId }] },
  ])('keeps the normal list usable when a shared thread does not match %#', async (response) => {
    fetchCommentsMock.mockImplementationOnce(async () => loaded([{ id: 'first' }], 'next'))
    getThread.mockResolvedValueOnce(response)
    const wrapper = mountList(postId, linkedRoute())
    await flushPromises()

    expect(wrapper.find('.linked-comment-preview').exists()).toBe(false)
    expect(wrapper.text()).toContain('comment.sharedUnavailable')
    expect(wrapper.get('.comments-list').text()).toBe('first')
    expect(wrapper.find('.load-more-btn').exists()).toBe(true)
  })

  it('discards a late preview after following another link and cancels on unmount', async () => {
    fetchCommentsMock.mockImplementationOnce(async () => loaded([{ id: 'first' }]))
    const pending = Promise.withResolvers<unknown>()
    getThread.mockReturnValueOnce(pending.promise).mockReturnValueOnce(new Promise(() => {}))
    const route = linkedRoute()
    const wrapper = mountList(postId, route)
    await flushPromises()
    const signal = getThread.mock.calls[0]![1].signal as AbortSignal
    route.hash = `#comment-${postId}`
    await nextTick()
    expect(signal.aborted).toBe(true)
    pending.resolve({ post_id: postId, thread: [linked] })
    await flushPromises()
    expect(wrapper.find('.linked-comment-preview').exists()).toBe(false)
    const nextSignal = getThread.mock.calls[1]![1].signal as AbortSignal
    wrapper.unmount()
    expect(nextSignal.aborted).toBe(true)
  })

  it('renders the empty state after the initial fetch resolves with no comments', async () => {
    fetchCommentsMock.mockImplementation(async () => loaded())
    const wrapper = mountList()
    await flushPromises()
    expect(fetchCommentsMock).toHaveBeenCalledWith('post-1', 'popular', expect.any(Object))
    expect(wrapper.get('.empty-state').text()).toContain('comment.empty')
    expect(wrapper.find('.comments-list').exists()).toBe(false)
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('0')
  })

  it('keeps pagination available after deleting the last visible comment until the cursor ends', async () => {
    fetchCommentsMock.mockImplementationOnce(async () => loaded([{ id: 'mine' }], 'page-2'))
    loadMoreCommentsMock
      .mockResolvedValueOnce(failed)
      .mockImplementationOnce(async () => appended())
    const wrapper = mountList()
    await flushPromises()
    commentState.comments = []
    await nextTick()

    expect(wrapper.find('.empty-state').exists()).toBe(false)
    expect(wrapper.find('.comments-list').exists()).toBe(false)
    expect(wrapper.find('.comment-thread-header__count').exists()).toBe(false)
    expect(wrapper.find('.comment-sort').exists()).toBe(true)
    const more = wrapper.get<HTMLButtonElement>('button.load-more-btn')
    more.element.focus()
    await more.trigger('click')
    await flushPromises()
    expect(more.text()).toBe('common.retry')
    expect(wrapper.text()).not.toContain('comment.empty')
    expect(document.activeElement).toBe(more.element)

    await more.trigger('click')
    await flushPromises()
    expect(wrapper.find('.load-more-btn').exists()).toBe(false)
    expect(wrapper.get('.empty-state').text()).toContain('comment.empty')
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('0')
    expect(document.activeElement).toBe(wrapper.get('.comment-read-status').element)
  })

  it('focuses the continuation after a retry returns an empty first page with a cursor', async () => {
    fetchCommentsMock
      .mockResolvedValueOnce(failed)
      .mockImplementationOnce(async () => loaded([], 'page-2'))
    loadMoreCommentsMock.mockImplementationOnce(async () => appended([{ id: 'next' }]))
    const wrapper = mountList()
    await flushPromises()
    const retry = wrapper.get<HTMLButtonElement>('button.comment-read-retry')
    retry.element.focus()
    await retry.trigger('click')
    await flushPromises()
    const more = wrapper.get<HTMLButtonElement>('button.load-more-btn')
    expect(document.activeElement).toBe(more.element)
    expect(wrapper.find('.empty-state').exists()).toBe(false)
    await more.trigger('click')
    await flushPromises()
    expect(wrapper.get('.comment-card-stub').text()).toBe('next')
    expect(document.activeElement).toBe(wrapper.get('.comment-card-stub').element)
  })

  it('renders the threaded list and sort controls when comments are returned', async () => {
    fetchCommentsMock.mockImplementation(async () =>
      loaded([{ id: 'comment-1' }, { id: 'comment-2', replies: [{ id: 'reply-1' }] }])
    )
    const wrapper = mountList()
    await flushPromises()
    expect(wrapper.get('.comments-list').findAll('.comment-card-stub')).toHaveLength(2)
    expect(wrapper.find('.comment-sort').exists()).toBe(true)
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('3')
  })

  it('keeps the list visible during a submit and reflects the updated store', async () => {
    fetchCommentsMock.mockImplementation(async () => loaded([{ id: 'comment-1' }]))
    const wrapper = mountList()
    await flushPromises()
    commentState.isLoading = true
    await nextTick()
    expect(wrapper.get('.comment-card-stub').text()).toBe('comment-1')

    loaded([{ id: 'comment-new' }, { id: 'comment-1' }])
    commentState.isLoading = false
    await wrapper.get('.comment-form-submit-stub').trigger('click')
    expect(wrapper.findAll('.comment-card-stub').map((card) => card.text())).toEqual([
      'comment-new',
      'comment-1',
    ])
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('2')
  })

  it.each([false, true])(
    'separates a read failure from an empty list (signed in: %s)',
    async (member) => {
      authState.value = member
      const request = Promise.withResolvers<typeof failed>()
      fetchCommentsMock.mockReturnValueOnce(request.promise)
      const wrapper = mountList()
      const status = wrapper.get('[role="status"]')
      expect(status.text()).toBe('common.loading')
      expect(wrapper.find('.comment-thread-header__count').exists()).toBe(false)
      request.resolve(failed)
      await flushPromises()
      expect(wrapper.get('[role="status"]').element).toBe(status.element)
      expect(status.text()).toBe('comment.error.fetchFailed')
      expect(wrapper.get('button.comment-read-retry').attributes('aria-describedby')).toBe(
        status.attributes('id')
      )
      expect(wrapper.find('.empty-state').exists()).toBe(false)
      expect(wrapper.find('.comment-thread-header__count').exists()).toBe(false)
    }
  )

  it('keeps the retry focus through another failure and hands it to the first recovered comment', async () => {
    const retry = Promise.withResolvers<typeof failed>()
    fetchCommentsMock
      .mockResolvedValueOnce(failed)
      .mockReturnValueOnce(retry.promise)
      .mockImplementationOnce(async () => loaded([{ id: 'recovered-comment' }]))
    const wrapper = mountList()
    await flushPromises()
    const button = wrapper.get<HTMLButtonElement>('button.comment-read-retry')
    expect(button.attributes('type')).toBe('button')
    button.element.focus()
    button.element.click()
    button.element.click()
    await nextTick()
    await button.trigger('click')
    expect(fetchCommentsMock).toHaveBeenCalledTimes(2)
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(wrapper.get('[role="status"]').text()).toBe('common.loading')
    expect(document.activeElement).toBe(button.element)

    retry.resolve(failed)
    await flushPromises()
    expect(wrapper.get('button.comment-read-retry').element).toBe(button.element)
    expect(button.attributes('aria-disabled')).toBeUndefined()
    expect(document.activeElement).toBe(button.element)
    await button.trigger('click')
    await flushPromises()

    for (const call of [2, 3]) {
      expect(fetchCommentsMock).toHaveBeenNthCalledWith(call, 'post-1', 'popular', {
        signal: expect.any(AbortSignal),
        recoveryScope: expect.any(Object),
      })
    }
    expect(wrapper.find('.comment-read-retry').exists()).toBe(false)
    expect(wrapper.get('.comment-card-stub').text()).toBe('recovered-comment')
    expect(document.activeElement).toBe(wrapper.get('.comment-card-stub').element)
  })

  it.each([false, true])(
    'handles focus after a successful empty retry (focus moved: %s)',
    async (moveFocus) => {
      authState.value = false
      const retry = Promise.withResolvers<ReturnType<typeof loaded>>()
      fetchCommentsMock.mockResolvedValueOnce(failed).mockReturnValueOnce(retry.promise)
      const wrapper = mountList()
      await flushPromises()
      const button = wrapper.get<HTMLButtonElement>('button.comment-read-retry')
      const other = wrapper.get<HTMLButtonElement>('.comment-form-submit-stub')
      button.element.focus()
      await button.trigger('click')
      if (moveFocus) other.element.focus()
      retry.resolve(loaded())
      await flushPromises()
      const status = wrapper.get('[role="status"]')
      expect(status.text()).toBe('comment.empty')
      expect(wrapper.get('.comment-thread-header__count').text()).toBe('0')
      expect(document.activeElement).toBe(moveFocus ? other.element : status.element)
    }
  )

  it('keeps sort controls available and retries the selected order', async () => {
    const request = Promise.withResolvers<typeof failed>()
    fetchCommentsMock
      .mockImplementationOnce(async () => loaded([{ id: 'popular-comment' }]))
      .mockReturnValueOnce(request.promise)
      .mockImplementationOnce(async () => loaded([{ id: 'latest-comment' }]))
    const wrapper = mountList()
    await flushPromises()
    const newest = wrapper.findAll<HTMLButtonElement>('.sort-btn')[0]!
    newest.element.focus()
    await newest.trigger('click')
    expect(document.activeElement).toBe(newest.element)
    expect(wrapper.find('.comments-list:not([hidden])').exists()).toBe(false)
    request.resolve(failed)
    await flushPromises()
    await wrapper.get('.comment-read-retry').trigger('click')
    await flushPromises()
    for (const call of [2, 3]) {
      expect(fetchCommentsMock).toHaveBeenNthCalledWith(
        call,
        'post-1',
        'newest',
        expect.any(Object)
      )
    }
    expect(wrapper.get('.comment-card-stub').text()).toBe('latest-comment')
  })

  it('keeps a reply draft for a comment that remains after changing sort and retrying', async () => {
    const request = Promise.withResolvers<typeof failed>()
    fetchCommentsMock
      .mockImplementationOnce(async () => loaded([{ id: 'first' }, { id: 'second' }]))
      .mockReturnValueOnce(request.promise)
      .mockImplementationOnce(async () => loaded([{ id: 'second' }, { id: 'first' }]))
    const wrapper = mountList()
    await flushPromises()
    await wrapper.get('#comment-first textarea').setValue('Draft reply')

    await wrapper.get('.sort-btn').trigger('click')
    expect(wrapper.find('.comments-list:not([hidden])').exists()).toBe(false)
    request.resolve(failed)
    await flushPromises()
    expect(wrapper.find('.comments-list:not([hidden])').exists()).toBe(false)
    await wrapper.get('.comment-read-retry').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.comment-card-stub').map((card) => card.text())).toEqual([
      'second',
      'first',
    ])
    const draft = wrapper.get<HTMLTextAreaElement>('#comment-first textarea')
    expect(draft.isVisible()).toBe(true)
    expect(draft.element.value).toBe('Draft reply')
  })

  it.each(['post', 'session'] as const)(
    'discards the previous reply draft on a %s change',
    async (scope) => {
      fetchCommentsMock.mockImplementation(async () => loaded([{ id: 'first' }]))
      const wrapper = mountList()
      await flushPromises()
      await wrapper.get('#comment-first textarea').setValue('Previous draft')

      if (scope === 'post') await wrapper.setProps({ postId: 'post-2' })
      else commentState.readVersion += 1
      await flushPromises()

      expect(wrapper.get<HTMLTextAreaElement>('#comment-first textarea').element.value).toBe('')
    }
  )

  it.each(['post', 'session'] as const)(
    'ignores a retry invalidated by a %s change',
    async (scope) => {
      const retry = Promise.withResolvers<typeof failed>()
      fetchCommentsMock
        .mockResolvedValueOnce(failed)
        .mockReturnValueOnce(retry.promise)
        .mockImplementationOnce(async () => loaded([{ id: 'current-comment' }]))
      const wrapper = mountList()
      await flushPromises()
      await wrapper.get('.comment-read-retry').trigger('click')
      if (scope === 'post') {
        await wrapper.setProps({ postId: 'post-2' })
      } else {
        commentState.readVersion += 1
        await nextTick()
      }
      retry.resolve(failed)
      await flushPromises()
      expect(fetchCommentsMock.mock.calls[1]?.[2].signal.aborted).toBe(true)
      expect(fetchCommentsMock).toHaveBeenNthCalledWith(
        3,
        scope === 'post' ? 'post-2' : 'post-1',
        'popular',
        expect.any(Object)
      )
      expect(wrapper.find('.comment-read-retry').exists()).toBe(false)
      expect(wrapper.get('.comment-card-stub').text()).toBe('current-comment')
    }
  )

  it('offers a continuation for twenty comments and retries a failed page in place', async () => {
    const firstPage = Array.from({ length: 20 }, (_, index) => ({ id: `comment-${index + 1}` }))
    const pending = Promise.withResolvers<typeof failed>()
    const retry = Promise.withResolvers<ReturnType<typeof appended>>()
    fetchCommentsMock.mockImplementationOnce(async () => loaded(firstPage, 'opaque+/='))
    loadMoreCommentsMock.mockReturnValueOnce(pending.promise).mockReturnValueOnce(retry.promise)

    const wrapper = mountList()
    await flushPromises()
    const button = wrapper.get<HTMLButtonElement>('button.load-more-btn')
    const status = wrapper.get('.comment-page-status[role="status"]')
    expect(button.text()).toBe('common.viewMore')
    expect(wrapper.findAll('.comment-card-stub')).toHaveLength(20)

    button.element.focus()
    button.element.click()
    button.element.click()
    await nextTick()
    await button.trigger('click')
    expect(loadMoreCommentsMock).toHaveBeenCalledTimes(1)
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(button.text()).toBe('common.loadingMore')
    expect(document.activeElement).toBe(button.element)

    pending.resolve(failed)
    await flushPromises()
    expect(wrapper.get('button.load-more-btn').element).toBe(button.element)
    expect(wrapper.get('.comment-page-status').element).toBe(status.element)
    expect(status.text()).toBe('comment.pagination.failed')
    expect(button.attributes('aria-describedby')).toBe(status.attributes('id'))
    expect(button.text()).toBe('common.retry')
    expect(wrapper.findAll('.comment-card-stub')).toHaveLength(20)
    expect(wrapper.find('.comment-read-retry').exists()).toBe(false)
    expect(document.activeElement).toBe(button.element)

    await button.trigger('click')
    await button.trigger('click')
    expect(loadMoreCommentsMock).toHaveBeenCalledTimes(2)
    expect(fetchCommentsMock).toHaveBeenCalledTimes(1)
    expect(loadMoreCommentsMock).toHaveBeenLastCalledWith('post-1', 'popular', {
      signal: expect.any(AbortSignal),
    })
    retry.resolve(appended([{ id: 'comment-21' }], 'next-cursor'))
    await flushPromises()
    expect(wrapper.findAll('.comment-card-stub')).toHaveLength(21)
    expect(wrapper.get('button.load-more-btn').element).toBe(button.element)
    expect(button.text()).toBe('common.viewMore')
    expect(button.attributes('aria-describedby')).toBeUndefined()
    const anchor = wrapper.get('.comment-page-anchor')
    expect(anchor.text()).toBe('comment-21')
    expect(document.activeElement).toBe(anchor.element)
  })

  it.each([
    { hasNextPage: false, moveFocus: false },
    { hasNextPage: false, moveFocus: true },
    { hasNextPage: true, moveFocus: false },
    { hasNextPage: true, moveFocus: true },
  ])(
    'hands focus to the first added comment only from the load button (next page: $hasNextPage, moved: $moveFocus)',
    async ({ hasNextPage, moveFocus }) => {
      const request = Promise.withResolvers<ReturnType<typeof appended>>()
      fetchCommentsMock.mockImplementationOnce(async () => loaded([{ id: 'existing' }], 'last'))
      loadMoreCommentsMock.mockReturnValueOnce(request.promise)
      const wrapper = mountList()
      await flushPromises()
      const button = wrapper.get<HTMLButtonElement>('button.load-more-btn')
      const other = wrapper.get<HTMLButtonElement>('.comment-form-submit-stub')
      button.element.focus()
      await button.trigger('click')
      if (moveFocus) other.element.focus()
      request.resolve(
        appended([{ id: 'new-first' }, { id: 'new-second' }], hasNextPage ? 'another-page' : null)
      )
      await flushPromises()

      expect(wrapper.find('.load-more-btn').exists()).toBe(hasNextPage)
      expect(wrapper.get('.comment-page-status').text()).toBe(
        hasNextPage ? 'comment.loaded' : 'comment.pagination.finished'
      )
      const firstAdded = wrapper
        .findAll('.comment-card-stub')
        .find((card) => card.text() === 'new-first')
      expect(firstAdded).toBeDefined()
      expect(document.activeElement).toBe(moveFocus ? other.element : firstAdded?.element)
    }
  )

  it('focuses the completion message when the terminal page adds no comments', async () => {
    fetchCommentsMock.mockImplementationOnce(async () => loaded([{ id: 'existing' }], 'last'))
    loadMoreCommentsMock.mockImplementationOnce(async () => appended())
    const wrapper = mountList()
    await flushPromises()
    const button = wrapper.get<HTMLButtonElement>('button.load-more-btn')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()

    const status = wrapper.get('.comment-page-status')
    expect(status.text()).toBe('comment.pagination.finished')
    expect(wrapper.find('.comment-page-anchor').exists()).toBe(false)
    expect(wrapper.findAll('.comment-card-stub')).toHaveLength(1)
    expect(document.activeElement).toBe(status.element)

    commentState.comments = []
    await nextTick()
    expect(wrapper.get('.empty-state').text()).toContain('comment.empty')
    expect(wrapper.find('.comment-page-footer').exists()).toBe(false)
  })

  it('keeps continuation available when a page advances without adding comments', async () => {
    fetchCommentsMock.mockImplementationOnce(async () => loaded([{ id: 'existing' }], 'page-2'))
    loadMoreCommentsMock
      .mockImplementationOnce(async () => appended([], 'page-3'))
      .mockImplementationOnce(async () => appended([{ id: 'new' }]))
    const wrapper = mountList()
    await flushPromises()
    const button = wrapper.get<HTMLButtonElement>('button.load-more-btn')
    button.element.focus()
    await button.trigger('click')
    await flushPromises()

    const status = wrapper.get('.comment-page-status')
    expect(status.text()).toBe('comment.pagination.unchanged')
    expect(status.classes()).not.toContain('sr-only')
    expect(button.text()).toBe('common.viewMore')
    expect(document.activeElement).toBe(button.element)
    expect(loadMoreCommentsMock).toHaveBeenCalledTimes(1)
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.comment-card-stub').map((card) => card.text())).toEqual([
      'existing',
      'new',
    ])
  })

  it.each(['post', 'sort', 'session'] as const)(
    'discards a late continuation failure after a %s change',
    async (scope) => {
      const oldPage = Promise.withResolvers<typeof failed>()
      fetchCommentsMock
        .mockImplementationOnce(async () => loaded([{ id: 'previous' }], 'previous-cursor'))
        .mockImplementationOnce(async () => loaded([{ id: 'current' }], 'current-cursor'))
      loadMoreCommentsMock.mockReturnValueOnce(oldPage.promise)
      const wrapper = mountList()
      await flushPromises()
      await wrapper.get('.load-more-btn').trigger('click')

      if (scope === 'post') await wrapper.setProps({ postId: 'post-2' })
      if (scope === 'sort') await wrapper.findAll('.sort-btn')[2]!.trigger('click')
      if (scope === 'session') {
        commentState.readVersion += 1
        await nextTick()
      }
      oldPage.resolve(failed)
      await flushPromises()

      expect(loadMoreCommentsMock.mock.calls[0]?.[2].signal.aborted).toBe(true)
      expect(fetchCommentsMock).toHaveBeenLastCalledWith(
        scope === 'post' ? 'post-2' : 'post-1',
        scope === 'sort' ? 'oldest' : 'popular',
        { signal: expect.any(AbortSignal), recoveryScope: expect.any(Object) }
      )
      expect(wrapper.get('.comment-card-stub').text()).toBe('current')
      expect(wrapper.get('.load-more-btn').text()).toBe('common.viewMore')
      expect(wrapper.get('.comment-page-status').text()).toBe('')
    }
  )
})
