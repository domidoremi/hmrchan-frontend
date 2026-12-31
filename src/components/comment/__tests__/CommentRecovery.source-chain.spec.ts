import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia } from 'pinia'
import { reactive } from 'vue'
import { createI18n } from 'vue-i18n'
import { expect, it, onTestFinished, vi } from 'vitest'
import { commentService, type CommentListResponse } from '@/api'
import { useCommentsStore } from '@/stores/comments'
import type { Comment } from '@/types'
import CommentList from '../CommentList.vue'

vi.mock('@/api', () => ({
  commentService: {
    getPostComments: vi.fn(),
    createComment: vi.fn(),
    deleteComment: vi.fn().mockResolvedValue(undefined),
    likeComment: vi.fn().mockResolvedValue(undefined),
  },
}))
vi.mock('@/utils/security', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/security')>()),
  commentRateLimiter: { canProceed: () => true, record: vi.fn() },
}))
vi.mock('@/stores', async () => {
  const { useCommentsStore } = await import('@/stores/comments')
  const { ref } = await import('vue')
  const auth = reactive({ user: ref({ id: 'reader' }), isAuthenticated: ref(true) })
  return { useCommentsStore, useAuthStore: () => auth }
})
vi.mock('vue-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('vue-router')>()),
  useRoute: () => ({}),
  useRouter: () => ({}),
}))

function comment(id: string, extra: Partial<Comment> = {}): Comment {
  return {
    id,
    content: 'Comment ' + id,
    parent_id: null,
    user: { id: 'reader', username: 'Reader' },
    created_at: '2026-04-10T00:00:00Z',
    like_count: 0,
    reply_count: 0,
    is_liked: false,
    is_favorited: false,
    ...extra,
  }
}

function page(...items: Comment[]): CommentListResponse {
  return { items, has_more: false, next_cursor: null }
}

function mountThread(pinia: ReturnType<typeof createPinia>) {
  return mount(CommentList, {
    props: { postId: 'post' },
    global: {
      plugins: [pinia, createI18n({ legacy: false, locale: 'en', missingWarn: false })],
      stubs: {
        AnimatedIcon: true,
        CommentForm: true,
        DraftLeaveGuard: true,
        CommentCard: {
          props: ['comment'],
          template: `<article :id="'comment-' + comment.id">{{ comment.content }}<textarea /></article>`,
        },
      },
    },
  })
}

async function renderThread() {
  const pinia = createPinia()
  const wrapper = mountThread(pinia)
  onTestFinished(() => {
    wrapper.unmount()
    disposePinia(pinia)
    vi.resetAllMocks()
  })
  await flushPromises()
  return { wrapper, store: useCommentsStore(pinia), pinia }
}

it.each([false, true])(
  'keeps a confirmed comment visible through a first-page retry (echo: %s)',
  async (echo) => {
    const retry = Promise.withResolvers<CommentListResponse>()
    const mine = comment('mine')
    vi.mocked(commentService.getPostComments)
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(retry.promise)
    vi.mocked(commentService.createComment).mockResolvedValueOnce(mine)
    const { wrapper, store } = await renderThread()
    await expect(store.addComment('post', { content: mine.content })).resolves.toMatchObject({
      success: true,
    })
    await flushPromises()

    const card = wrapper.get('#comment-mine')
    expect(card.isVisible()).toBe(true)
    expect(wrapper.get('.comment-read-retry').isVisible()).toBe(true)
    expect(wrapper.get('.comment-thread-header__count').text()).toBe('1')
    const draft = card.get<HTMLTextAreaElement>('textarea')
    await draft.setValue('Reply draft')
    await wrapper.get('.comment-read-retry').trigger('click')
    expect(wrapper.get('#comment-mine').isVisible()).toBe(true)
    retry.resolve(page(comment('server'), ...(echo ? [mine] : [])))
    await flushPromises()

    expect(
      store
        .getCommentsByPostId('post')
        .map(({ id }) => id)
        .sort()
    ).toEqual(['mine', 'server'])
    expect(wrapper.findAll('#comment-mine')).toHaveLength(1)
    expect(wrapper.get('#comment-mine textarea').element).toBe(draft.element)
    expect(draft.element.value).toBe('Reply draft')
    expect(wrapper.find('.comment-read-retry').exists()).toBe(false)
  }
)

it('carries only confirmed writes through another sort after a sorted first page fails', async () => {
  const sorting = Promise.withResolvers<CommentListResponse>()
  const mine = comment('mine')
  vi.mocked(commentService.getPostComments)
    .mockResolvedValueOnce(page(comment('old')))
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(sorting.promise)
  vi.mocked(commentService.createComment).mockResolvedValueOnce(mine)
  const { wrapper, store } = await renderThread()
  await wrapper.get('.sort-btn').trigger('click')
  await flushPromises()
  await store.addComment('post', { content: mine.content })
  await flushPromises()
  expect(wrapper.get('#comment-mine').isVisible()).toBe(true)
  expect(wrapper.get('#comment-old').isVisible()).toBe(false)
  await wrapper.findAll('.sort-btn')[2]!.trigger('click')
  expect(wrapper.get('#comment-mine').isVisible()).toBe(true)
  expect(wrapper.get('#comment-old').isVisible()).toBe(false)
  sorting.resolve(page(comment('server')))
  await flushPromises()
  expect(store.getCommentsByPostId('post').map(({ id }) => id)).toEqual(['mine', 'server'])
  expect(wrapper.find('#comment-old').exists()).toBe(false)
})

it.each([false, true])(
  'finishes create loading while a failed first page is recoverable (create fails: %s)',
  async (fails) => {
    vi.mocked(commentService.getPostComments).mockRejectedValueOnce(new Error('offline'))
    const { store } = await renderThread()
    if (fails) vi.mocked(commentService.createComment).mockRejectedValueOnce(new Error('offline'))
    else vi.mocked(commentService.createComment).mockResolvedValueOnce(comment('mine'))
    await store.addComment('post', { content: 'Comment mine' })
    expect(store.isLoading).toBe(false)
  }
)

it('keeps an editor mounted when the initial in-flight read finishes after a create', async () => {
  const first = Promise.withResolvers<CommentListResponse>()
  vi.mocked(commentService.getPostComments).mockReturnValueOnce(first.promise)
  vi.mocked(commentService.createComment).mockResolvedValueOnce(comment('mine'))
  const { wrapper, store } = await renderThread()
  await store.addComment('post', { content: 'Comment mine' })
  await flushPromises()
  const draft = wrapper.get<HTMLTextAreaElement>('#comment-mine textarea')
  await draft.setValue('Keep this reply')
  first.resolve(page(comment('server')))
  await flushPromises()
  expect(wrapper.get('#comment-mine textarea').element).toBe(draft.element)
  expect(draft.element.value).toBe('Keep this reply')
})

it.each(['post', 'session', 'remount'] as const)(
  'does not carry a recovery across a %s boundary',
  async (boundary) => {
    const next = Promise.withResolvers<CommentListResponse>()
    vi.mocked(commentService.getPostComments)
      .mockRejectedValueOnce(new Error('offline'))
      .mockReturnValueOnce(next.promise)
    vi.mocked(commentService.createComment).mockResolvedValueOnce(comment('mine'))
    const { wrapper, store, pinia } = await renderThread()
    await store.addComment('post', { content: 'Comment mine' })
    await flushPromises()
    expect(wrapper.get('#comment-mine').isVisible()).toBe(true)
    let current = wrapper
    if (boundary === 'post') await wrapper.setProps({ postId: 'other-post' })
    else if (boundary === 'session') store.clearAllComments()
    else {
      wrapper.unmount()
      current = mountThread(pinia)
      onTestFinished(() => current.unmount())
    }
    await flushPromises()
    expect(current.findAll('#comment-mine').some((row) => row.isVisible())).toBe(false)
    next.resolve(page())
    await flushPromises()
    expect(current.find('#comment-mine').exists()).toBe(false)
    expect(current.get('.comment-thread-header__count').text()).toBe('0')
  }
)

it('ends the recovery after success and does not pin its creates into subsequent sorts', async () => {
  vi.mocked(commentService.getPostComments)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(page())
    .mockResolvedValueOnce(page(comment('server')))
  vi.mocked(commentService.createComment).mockResolvedValueOnce(comment('mine'))
  const { wrapper, store } = await renderThread()
  await store.addComment('post', { content: 'Comment mine' })
  await flushPromises()
  await wrapper.get('.comment-read-retry').trigger('click')
  await flushPromises()
  expect(wrapper.get('#comment-mine').isVisible()).toBe(true)
  await wrapper.get('.sort-btn').trigger('click')
  await flushPromises()
  expect(store.getCommentsByPostId('post').map(({ id }) => id)).toEqual(['server'])
  expect(commentService.getPostComments).toHaveBeenLastCalledWith(
    'post',
    { sort: 'newest' },
    { signal: expect.any(AbortSignal), skipErrorToast: true }
  )
})

it('does not resurrect a recovered comment deleted before its retry', async () => {
  const mine = comment('mine')
  vi.mocked(commentService.getPostComments)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(page(mine))
  vi.mocked(commentService.createComment).mockResolvedValueOnce(mine)
  const { wrapper, store } = await renderThread()
  await store.addComment('post', { content: mine.content })
  await store.deleteComment('post', mine.id)
  await flushPromises()
  await wrapper.get('.comment-read-retry').trigger('click')
  await flushPromises()
  expect(store.getCommentsByPostId('post')).toEqual([])
  expect(wrapper.find('#comment-mine').exists()).toBe(false)
})

it('retains a reply confirmed while its root is shown during recovery', async () => {
  const mine = comment('mine')
  const reply = comment('reply', { parent_id: mine.id })
  vi.mocked(commentService.getPostComments)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(page(mine))
  vi.mocked(commentService.createComment).mockResolvedValueOnce(mine).mockResolvedValueOnce(reply)
  const { wrapper, store } = await renderThread()
  await store.addComment('post', { content: mine.content })
  await store.addComment('post', { content: reply.content, parent_id: mine.id })
  await flushPromises()
  await wrapper.get('.comment-read-retry').trigger('click')
  await flushPromises()
  expect(store.getCommentsByPostId('post')).toMatchObject([{ id: mine.id, replies: [reply] }])
  expect(wrapper.get('.comment-thread-header__count').text()).toBe('2')
})

it('keeps a confirmed reaction when the retry echoes an older version of the new root', async () => {
  const mine = comment('mine', { is_liked: false })
  vi.mocked(commentService.getPostComments)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(page(mine))
  vi.mocked(commentService.createComment).mockResolvedValueOnce(mine)
  const { wrapper, store } = await renderThread()
  await store.addComment('post', { content: mine.content })
  await store.likeComment(mine.id)
  await flushPromises()
  await wrapper.get('.comment-read-retry').trigger('click')
  await flushPromises()
  expect(store.getCommentsByPostId('post')).toMatchObject([
    { id: mine.id, is_liked: true, like_count: 1 },
  ])
})

it('carries confirmation through an interrupted retry and ignores its late response', async () => {
  const retry = Promise.withResolvers<CommentListResponse>()
  const sorting = Promise.withResolvers<CommentListResponse>()
  vi.mocked(commentService.getPostComments)
    .mockRejectedValueOnce(new Error('offline'))
    .mockReturnValueOnce(retry.promise)
    .mockReturnValueOnce(sorting.promise)
  vi.mocked(commentService.createComment).mockResolvedValueOnce(comment('mine'))
  const { wrapper, store } = await renderThread()
  await store.addComment('post', { content: 'Comment mine' })
  await flushPromises()
  await wrapper.get('.comment-read-retry').trigger('click')
  expect(store.isLoading).toBe(true)
  const retrySignal = vi.mocked(commentService.getPostComments).mock.calls[1]?.[2]?.signal
  await wrapper.get('.sort-btn').trigger('click')
  expect(retrySignal?.aborted).toBe(true)
  expect(wrapper.get('#comment-mine').isVisible()).toBe(true)
  retry.resolve(page(comment('stale')))
  await flushPromises()
  expect(store.isLoading).toBe(true)
  sorting.resolve(page(comment('server')))
  await flushPromises()
  expect(store.getCommentsByPostId('post').map(({ id }) => id)).toEqual(['mine', 'server'])
  expect(store.isLoading).toBe(false)
})
